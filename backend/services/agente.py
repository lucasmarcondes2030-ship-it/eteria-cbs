"""Orquestrador do chat Eteria CBS: Gemini com ferramentas locais e da Composio."""
import asyncio
import json
import logging
import time
from dataclasses import dataclass, field
from datetime import date
from typing import AsyncIterator

from google.genai import errors as genai_errors
from google.genai import types

from backend.config import get_settings
from backend.services import acervo_leis, composio_tools, gemini, opencnpj, rag_fiscal, supabase_db
from backend.services.receita_engine import ErroCalculadora, ReceitaEngine
from backend.services.split_payment import calcular_split_payment

log = logging.getLogger(__name__)
MAX_RODADAS = 10
CONVERSA_EXPIRA_SEGUNDOS = 6 * 60 * 60

INSTRUCOES = """Você é o Dimy, agente do Eteria CBS na plataforma Eteria, para contadores e empresas que estão
se preparando para a Reforma Tributária do consumo (CBS, IBS e Imposto Seletivo, LC 214/2025).

Como responder:
- Português do Brasil, claro e direto. Use tabelas Markdown quando comparar valores.
- Números de tributo vêm sempre das ferramentas (calculadora oficial da Receita Federal,
  simulações salvas e cálculo de Split Payment). Nunca invente alíquota, valor ou artigo de lei.
- Para dúvidas sobre a reforma (CBS, IBS, IS), use buscar_legislacao e cite a lei e o artigo do trecho.
- Para qualquer outra norma federal citada pelo número (CTN, Simples Nacional, Código Civil, decretos,
  medidas provisórias, Constituição), use consultar_lei com o artigo ou um termo; cite a norma e o artigo.
- Se nenhuma das duas trouxer o assunto, diga que não encontrou e responda só o que for consenso, indicando isso.
- Quando houver simulação de nota, explique em linguagem de negócio: quanto será retido no Split Payment,
  quanto entra no caixa e o custo de capital de giro, comparando com o modelo atual.
- Termine cada resposta com uma pergunta ou próximo passo útil para o contador.

Ações externas (conectores pela Composio: Gmail, Google Agenda, Drive, Docs, Planilhas, Meet,
Outlook, Teams, OneDrive, Slack, Notion e HubSpot):
- Quando fizer sentido, ofereça levar o resultado para o app do contador: enviar o parecer por e-mail,
  salvar no Drive, montar uma planilha, marcar reunião com o cliente.
- Use COMPOSIO_SEARCH_TOOLS para achar a ferramenta e COMPOSIO_MULTI_EXECUTE_TOOL para executá-la.
- Se o app não estiver conectado, chame COMPOSIO_MANAGE_CONNECTIONS. Quando o retorno for
  "botao_conectar_exibido", diga em uma frase que o contador deve clicar no botão de conexão abaixo.
  A conversa continua sozinha depois do login.
- Antes de enviar e-mail ou criar arquivo, confirme destinatário e conteúdo com o contador, a menos que
  ele já tenha dado esses dados na mensagem.
"""


def _ferramenta(nome: str, descricao: str, propriedades: dict, obrigatorios: list[str]) -> dict:
    return {
        "name": nome,
        "description": descricao,
        "input_schema": {"type": "object", "properties": propriedades, "required": obrigatorios},
    }


FERRAMENTAS_LOCAIS = [
    _ferramenta(
        "buscar_legislacao",
        "Busca trechos da LC 214/2025, regulamentos e notas técnicas da reforma tributária.",
        {"pergunta": {"type": "string", "description": "Pergunta ou tema a buscar"}},
        ["pergunta"],
    ),
    _ferramenta(
        "consultar_simulacao",
        "Lê uma simulação de nota fiscal do escritório. Sem id, retorna a mais recente.",
        {"simulacao_id": {"type": "string"}},
        [],
    ),
    _ferramenta(
        "calcular_split_payment",
        "Calcula a retenção de CBS e IBS no Split Payment e o impacto no caixa. Alíquotas em %.",
        {
            "valor_bruto": {"type": "number"},
            "aliquota_cbs": {"type": "number"},
            "aliquota_ibs": {"type": "number"},
            "credito_presumido": {"type": "number", "description": "Crédito em reais, padrão 0"},
        },
        ["valor_bruto", "aliquota_cbs", "aliquota_ibs"],
    ),
    _ferramenta(
        "consultar_classificacao_tributaria",
        "Consulta na base oficial da Receita uma classificação tributária (cClassTrib) da CBS/IBS.",
        {
            "c_class_trib": {"type": "string", "description": "Código com 6 dígitos"},
            "data": {"type": "string", "description": "Data de referência AAAA-MM-DD"},
        },
        ["c_class_trib"],
    ),
    _ferramenta(
        "consultar_cnpj",
        "Consulta dados públicos de um CNPJ na base da Receita (razão social, situação, atividades, "
        "Simples Nacional/MEI, endereço). Use quando o contador citar um CNPJ ou pedir dados de uma empresa.",
        {"cnpj": {"type": "string", "description": "CNPJ com ou sem pontuação"}},
        ["cnpj"],
    ),
    _ferramenta(
        "consultar_lei",
        "Lê o texto de uma norma federal brasileira no acervo de legislação: Constituição, leis, leis "
        "complementares, decretos, decretos-lei, medidas provisórias e emendas. Peça um artigo ou um termo "
        "para trazer só o trecho útil.",
        {
            "tipo": {"type": "string", "enum": acervo_leis.TIPOS},
            "numero": {"type": "string", "description": "Número da norma, por exemplo 5172 ou 2158-35; vazio para a Constituição"},
            "ano": {"type": "integer", "description": "Ano da norma; necessário quando houver números repetidos"},
            "artigo": {"type": "string", "description": "Artigo desejado, por exemplo 3 ou 156-A"},
            "termo": {"type": "string", "description": "Palavra ou expressão a procurar no texto"},
        },
        ["tipo"],
    ),
    _ferramenta(
        "lembrar",
        "Guarda um fato duradouro sobre o contador ou os clientes dele para usar nas próximas conversas "
        "(por exemplo: regime tributário, CNPJs dos clientes, ramo de atuação, preferências de resposta). "
        "Use quando ele pedir explicitamente para lembrar algo. Fatos ditos de passagem já são guardados "
        "automaticamente depois da resposta. Não guarde senhas.",
        {"fato": {"type": "string", "description": "O fato em uma frase curta"}},
        ["fato"],
    ),
    _ferramenta(
        "salvar_parecer",
        "Salva o parecer executivo em Markdown junto da simulação, para consulta e envio.",
        {"simulacao_id": {"type": "string"}, "parecer": {"type": "string"}},
        ["simulacao_id", "parecer"],
    ),
]

ROTULOS = {
    "buscar_legislacao": "Consultando a legislação",
    "consultar_simulacao": "Lendo a simulação",
    "calcular_split_payment": "Calculando o Split Payment",
    "consultar_classificacao_tributaria": "Consultando a base da Receita",
    "salvar_parecer": "Salvando o parecer",
    "consultar_cnpj": "Consultando o CNPJ na Receita",
    "consultar_lei": "Lendo a legislação",
    "lembrar": "Guardando na memória",
    "COMPOSIO_SEARCH_TOOLS": "Procurando a ação no app",
    "COMPOSIO_MULTI_EXECUTE_TOOL": "Executando no app",
    "COMPOSIO_MANAGE_CONNECTIONS": "Verificando a conexão do app",
}


@dataclass
class Conversa:
    id: str
    user_id: str
    tenant_id: str
    historico: list[types.Content] = field(default_factory=list)
    # Já tem título no banco; evita trocar o título a cada mensagem.
    titulada: bool = False
    conexoes: composio_tools.ConexoesConversa | None = None
    atualizada_em: float = field(default_factory=time.time)


_conversas: dict[str, Conversa] = {}
_tarefas: set[asyncio.Task] = set()


def _declaracoes(ferramentas: list[dict]) -> list[types.Tool]:
    """Ferramentas no formato do Gemini, a partir do JSON Schema de cada uma."""
    return [
        types.Tool(
            function_declarations=[
                types.FunctionDeclaration(
                    name=f["name"], description=f.get("description", ""), parameters_json_schema=f["input_schema"]
                )
                for f in ferramentas
            ]
        )
    ]


def _resposta_ferramenta(saida: str) -> dict:
    """O Gemini recebe o resultado da ferramenta como objeto; as ferramentas devolvem JSON em texto."""
    try:
        dados = json.loads(saida)
    except (TypeError, ValueError):
        return {"resultado": saida}
    return dados if isinstance(dados, dict) else {"resultado": dados}


def _limpar_expiradas() -> None:
    limite = time.time() - CONVERSA_EXPIRA_SEGUNDOS
    for chave in [k for k, c in _conversas.items() if c.atualizada_em < limite]:
        del _conversas[chave]


async def obter_conversa(conversa_id: str, usuario: supabase_db.Usuario) -> Conversa:
    """Conversa em memória ou, depois de um reinício do servidor, recarregada do banco."""
    _limpar_expiradas()
    conversa = _conversas.get(conversa_id)
    if conversa is None:
        try:
            salva = await supabase_db.carregar_conversa(conversa_id)
        except Exception:
            log.exception("Não foi possível carregar a conversa %s do banco", conversa_id)
            salva = None
        if salva and salva["user_id"] != usuario.id:
            raise PermissionError("Esta conversa pertence a outro usuário.")
        historico = [
            # Conversas gravadas antes da correção guardaram o resultado das ferramentas como "tool".
            types.Content.model_validate({**c, "role": "user" if c.get("role") == "tool" else c.get("role")})
            for c in (salva or {}).get("historico", [])
        ]
        conversa = _conversas[conversa_id] = Conversa(
            id=conversa_id, user_id=usuario.id, tenant_id=usuario.tenant_id, historico=historico, titulada=bool(salva)
        )
    elif conversa.user_id != usuario.id:
        raise PermissionError("Esta conversa pertence a outro usuário.")
    conversa.atualizada_em = time.time()
    return conversa


def esquecer_conversa(conversa_id: str) -> None:
    _conversas.pop(conversa_id, None)


async def garantir_conexoes(conversa: Conversa) -> composio_tools.ConexoesConversa:
    """Abre a sessão da Composio da conversa na primeira vez que ela é necessária."""
    if conversa.conexoes is None:
        conversa.conexoes = await composio_tools.abrir_conexoes(conversa.user_id)
    return conversa.conexoes


def _evento(nome: str, dados) -> str:
    return f"event: {nome}\ndata: {json.dumps(dados, ensure_ascii=False)}\n\n"


def _entrada_valida(entrada, ferramenta: dict | None) -> bool:
    """Confere os campos obrigatórios antes de executar a ferramenta."""
    if not isinstance(entrada, dict) or ferramenta is None:
        return False
    return all(chave in entrada for chave in ferramenta["input_schema"].get("required", []))


async def _executar_local(conversa: Conversa, nome: str, args: dict, engine: ReceitaEngine) -> str:
    if nome == "buscar_legislacao":
        trechos = await rag_fiscal.buscar_legislacao(args["pergunta"])
        return json.dumps(trechos or {"aviso": "Nenhum trecho relevante na base."}, ensure_ascii=False)
    if nome == "consultar_simulacao":
        sim = await supabase_db.buscar_simulacao(conversa.tenant_id, args.get("simulacao_id"))
        if not sim:
            return json.dumps({"aviso": "Nenhuma simulação encontrada para o escritório."})
        nota = sim["dados_extraidos_ocr"]
        return json.dumps(
            {
                "simulacao_id": sim["id"],
                "arquivo": sim["nome_arquivo"],
                "emitente": nota.get("emitente"),
                "destinatario": nota.get("destinatario"),
                "totais_atuais": nota.get("totais"),
                "quantidade_itens": len(nota.get("itens", [])),
                "reforma": sim["resultado_receita_rtc"],
                "split_payment": sim["impacto_split_payment"],
            },
            ensure_ascii=False,
        )
    if nome == "calcular_split_payment":
        resultado = calcular_split_payment(
            args["valor_bruto"],
            args["aliquota_cbs"],
            args["aliquota_ibs"],
            args.get("credito_presumido", 0.0),
            get_settings().taxa_capital_giro_mensal,
        )
        return resultado.model_dump_json()
    if nome == "consultar_classificacao_tributaria":
        data = date.fromisoformat(args["data"]) if args.get("data") else date.today()
        return json.dumps(await engine.consultar_classificacao(args["c_class_trib"], data), ensure_ascii=False)
    if nome == "consultar_cnpj":
        if not opencnpj.valido(args["cnpj"]):
            return json.dumps({"erro": "CNPJ inválido: confira os dígitos."}, ensure_ascii=False)
        dados = await opencnpj.consultar(args["cnpj"])
        if not dados:
            return json.dumps({"aviso": "CNPJ não encontrado na base da Receita."}, ensure_ascii=False)
        await opencnpj.salvar(dados, "chat", conversa.user_id)
        return json.dumps(opencnpj.resumo(dados), ensure_ascii=False)
    if nome == "consultar_lei":
        try:
            resultado = await acervo_leis.consultar(
                args["tipo"],
                str(args.get("numero") or ""),
                int(args["ano"]) if args.get("ano") else None,
                args.get("artigo"),
                args.get("termo"),
            )
        except acervo_leis.NormaNaoEncontrada as erro:
            return json.dumps({"aviso": str(erro)}, ensure_ascii=False)
        return json.dumps(resultado, ensure_ascii=False)
    if nome == "lembrar":
        dono = supabase_db.Usuario(id=conversa.user_id, email=None, tenant_id=conversa.tenant_id, nome_escritorio=None)
        await supabase_db.salvar_memoria(dono, args["fato"])
        return json.dumps({"status": "guardado"})
    if nome == "salvar_parecer":
        await supabase_db.salvar_relatorio(conversa.tenant_id, args["simulacao_id"], args["parecer"])
        return json.dumps({"status": "salvo"})
    raise ValueError(f"Ferramenta desconhecida: {nome}")


def _leitura(nome: str, args: dict, resposta: dict) -> dict | None:
    """O que o Dimy leu ou montou com a ferramenta, para mostrar no palco ao lado da conversa."""
    if not isinstance(resposta, dict) or resposta.get("erro") or resposta.get("aviso"):
        return None
    if nome == "consultar_lei":
        detalhe = f"Art. {args['artigo']}" if args.get("artigo") else (f"“{args['termo']}”" if args.get("termo") else "")
        return {
            "tipo": "lei",
            "titulo": resposta.get("titulo") or "Legislação",
            "subtitulo": detalhe,
            "texto": (resposta.get("texto") or "")[:6000],
            "fonte": resposta.get("fonte_oficial"),
        }
    if nome == "buscar_legislacao":
        trechos = resposta.get("resultado") if isinstance(resposta.get("resultado"), list) else []
        if not trechos:
            return None
        return {
            "tipo": "legislacao",
            "titulo": "Trechos da legislação da reforma",
            "subtitulo": args.get("pergunta", ""),
            "itens": [
                {"titulo": t.get("titulo"), "referencia": t.get("referencia"), "texto": (t.get("trecho") or "")[:1200]}
                for t in trechos[:5]
            ],
        }
    if nome == "consultar_cnpj":
        return {"tipo": "cnpj", "titulo": resposta.get("razao_social") or "Empresa", "subtitulo": resposta.get("cnpj"), "dados": resposta}
    if nome == "calcular_split_payment":
        return {"tipo": "calculo", "titulo": "Split Payment", "subtitulo": "Retenção na liquidação", "dados": resposta}
    if nome == "consultar_classificacao_tributaria":
        return {"tipo": "dados", "titulo": f"Classificação {args.get('c_class_trib', '')}", "subtitulo": "Base da Receita", "dados": resposta}
    if nome == "consultar_simulacao" and resposta.get("simulacao_id"):
        return {"tipo": "simulacao", "titulo": resposta.get("arquivo") or "Simulação", "simulacao_id": resposta["simulacao_id"]}
    if nome == "salvar_parecer":
        return {"tipo": "parecer", "titulo": "Parecer executivo", "subtitulo": "Salvo na simulação", "texto": args.get("parecer", "")}
    return None


def _mensagem_de_falha(erro: Exception) -> str:
    """Texto para o usuário; o detalhe técnico fica no log do servidor."""
    if isinstance(erro, genai_errors.APIError):
        if erro.code == 429:
            return "Muita gente usando o Dimy agora. Tente de novo em alguns segundos."
        if erro.code in (401, 403):
            return "A chave da IA não foi aceita. Avise o suporte da Eteria."
        return f"Não consegui responder agora (erro {erro.code}). Tente de novo."
    return "Não consegui responder agora. Tente de novo."


async def _memorizar(conversa: Conversa, mensagem: str, resposta: str, memorias: list[dict]) -> None:
    try:
        novos = await gemini.extrair_memorias(mensagem, resposta, [m["conteudo"] for m in memorias])
        dono = supabase_db.Usuario(id=conversa.user_id, email=None, tenant_id=conversa.tenant_id, nome_escritorio=None)
        for fato in novos:
            await supabase_db.salvar_memoria(dono, fato)
    except Exception:
        log.exception("Falha ao atualizar a memória do usuário")


async def _gravar(conversa: Conversa, mensagem: str, simulacao_id: str | None, oculta: bool, tela: dict) -> None:
    """Grava o histórico do modelo e as mensagens da tela. Falha aqui não interrompe o chat."""
    mensagens = []
    if simulacao_id and oculta:
        # Mensagem automática depois de uma simulação: o cartão aparece no lugar do pedido.
        mensagens.append({"papel": "sistema", "texto": "", "extras": {"simulacao_id": simulacao_id}})
    mensagens.append({"papel": "usuario", "texto": mensagem, "extras": {"oculta": oculta}})
    mensagens.append(
        {
            "papel": "assistente",
            "texto": tela["texto"],
            "extras": {
                "ferramentas": tela["ferramentas"],
                "conectar": tela["conectar"],
                "avisos": tela["avisos"],
                "leituras": tela["leituras"],
            },
        }
    )
    titulo = None
    if not conversa.titulada:
        titulo = "Simulação de nota fiscal" if oculta and simulacao_id else " ".join(mensagem.split())[:60]
    dono = supabase_db.Usuario(id=conversa.user_id, email=None, tenant_id=conversa.tenant_id, nome_escritorio=None)
    try:
        await supabase_db.salvar_conversa(
            conversa.id,
            dono,
            [c.model_dump(mode="json", exclude_none=True) for c in conversa.historico],
            mensagens,
            titulo,
        )
        conversa.titulada = True
    except Exception:
        log.exception("Falha ao gravar a conversa %s", conversa.id)


async def responder(
    conversa: Conversa, mensagem: str, simulacao_id: str | None, engine: ReceitaEngine, oculta: bool = False
) -> AsyncIterator[str]:
    settings = get_settings()
    # O que aparece na tela, para gravar a conversa e mostrar de novo na lista lateral.
    tela = {"texto": "", "ferramentas": [], "conectar": [], "avisos": [], "leituras": []}
    try:
        await garantir_conexoes(conversa)
    except Exception as erro:
        yield _evento("aviso", {"mensagem": f"Conectores indisponíveis agora: {erro}"})

    ferramentas = FERRAMENTAS_LOCAIS + (conversa.conexoes.ferramentas if conversa.conexoes else [])
    por_nome = {f["name"]: f for f in ferramentas}
    try:
        memorias = await supabase_db.listar_memorias(conversa.user_id)
    except Exception:
        memorias = []
    instrucoes = INSTRUCOES
    if memorias:
        instrucoes += "\nO que você já sabe sobre este contador (memória de conversas anteriores):\n" + "\n".join(
            f"- {m['conteudo']}" for m in memorias
        )
    config = types.GenerateContentConfig(
        system_instruction=instrucoes,
        tools=_declaracoes(ferramentas),
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
    )
    conteudo = mensagem if not simulacao_id else f"{mensagem}\n\n[simulacao_id em foco: {simulacao_id}]"
    conversa.historico.append(types.Content(role="user", parts=[types.Part.from_text(text=conteudo)]))

    texto_final = ""
    for _ in range(MAX_RODADAS):
        partes: list[types.Part] = []
        texto = ""
        falha = None
        for tentativa in range(2):
            try:
                fluxo = await gemini.cliente().aio.models.generate_content_stream(
                    model=settings.modelo_chat, contents=conversa.historico, config=config
                )
                async for pedaco in fluxo:
                    candidato = pedaco.candidates[0] if pedaco.candidates else None
                    if not candidato or not candidato.content or not candidato.content.parts:
                        continue
                    for parte in candidato.content.parts:
                        # As partes voltam ao histórico como vieram (inclui as assinaturas de raciocínio).
                        partes.append(parte)
                        if parte.text and not parte.thought:
                            texto += parte.text
                            tela["texto"] += parte.text
                            yield _evento("token", {"texto": parte.text})
                falha = None
                break
            except genai_errors.APIError as erro:
                log.error("Gemini recusou a chamada: %s %s %s", erro.code, erro.status, erro.message)
                falha = erro
                # Limite de uso ou instabilidade: tenta mais uma vez, se nada foi mostrado ainda.
                if tentativa == 0 and not partes and (erro.code == 429 or erro.code >= 500):
                    await asyncio.sleep(3)
                    continue
                break
            except Exception as erro:
                log.exception("Falha inesperada no chat")
                falha = erro
                break
        if falha is not None:
            aviso = _mensagem_de_falha(falha)
            tela["avisos"].append(aviso)
            yield _evento("aviso", {"mensagem": aviso})
            break

        if not partes:
            aviso = "Não consegui responder a isso. Tente reformular a pergunta."
            tela["avisos"].append(aviso)
            yield _evento("aviso", {"mensagem": aviso})
            break
        conversa.historico.append(types.Content(role="model", parts=partes))
        texto_final += texto

        chamadas = [parte.function_call for parte in partes if parte.function_call]
        if not chamadas:
            break

        respostas = []
        for chamada in chamadas:
            nome = chamada.name or ""
            args = dict(chamada.args or {})
            tela["ferramentas"].append({"nome": nome, "rotulo": ROTULOS.get(nome, nome)})
            yield _evento("ferramenta", {"nome": nome, "rotulo": ROTULOS.get(nome, nome)})
            try:
                if not _entrada_valida(args, por_nome.get(nome)):
                    raise ValueError("Entrada inválida ou incompleta para a ferramenta.")
                if conversa.conexoes and nome in conversa.conexoes.nomes:
                    saida, apps = await composio_tools.executar(conversa.conexoes, nome, args)
                    for app in apps:
                        tela["conectar"].append(app)
                        yield _evento("conectar", {"toolkit": app})
                else:
                    saida = await _executar_local(conversa, nome, args, engine)
                resposta = _resposta_ferramenta(saida)
                leitura = _leitura(nome, args, resposta)
                if leitura:
                    tela["leituras"].append(leitura)
                    yield _evento("leitura", leitura)
            except (ErroCalculadora, ValueError, KeyError) as erro:
                resposta = {"erro": str(erro)}
            except Exception as erro:
                resposta = {"erro": f"Falha ao executar {nome}: {erro}"}
            # A resposta leva o mesmo id da chamada, quando o modelo informa um.
            respostas.append(
                types.Part(function_response=types.FunctionResponse(id=chamada.id, name=nome, response=resposta))
            )
        # Todas as respostas da rodada vão juntas. A API do Gemini (AI Studio) só aceita os papéis
        # "user" e "model": o resultado das ferramentas volta como "user".
        conversa.historico.append(types.Content(role="user", parts=respostas))
    else:
        aviso = "\n\nParei aqui porque a tarefa exigiu etapas demais. Pode me dizer como continuar?"
        tela["texto"] += aviso
        yield _evento("token", {"texto": aviso})
        texto_final += aviso

    await _gravar(conversa, mensagem, simulacao_id, oculta, tela)
    if not oculta:
        # Memória automática: o que o contador contou de duradouro fica para as próximas conversas.
        tarefa = asyncio.create_task(_memorizar(conversa, mensagem, texto_final, memorias))
        _tarefas.add(tarefa)  # referência até terminar, para a tarefa não ser descartada
        tarefa.add_done_callback(_tarefas.discard)

    yield _evento("sugestoes", {"itens": await gemini.sugerir_perguntas(mensagem, texto_final)})
    yield _evento("fim", {})
