"""Orquestrador do chat Eteria CBS: Claude com ferramentas locais e da Composio."""
import json
import time
from dataclasses import dataclass, field
from datetime import date
from typing import AsyncIterator

import anthropic

from backend.config import get_settings
from backend.services import composio_tools, gemini, opencnpj, rag_fiscal, supabase_db
from backend.services.receita_engine import ErroCalculadora, ReceitaEngine
from backend.services.split_payment import calcular_split_payment

MAX_RODADAS = 10
MAX_TENTATIVAS_JSON = 2
CONVERSA_EXPIRA_SEGUNDOS = 6 * 60 * 60
# Recusas de segurança são repetidas automaticamente noutro modelo pelo servidor.
BETAS = ["server-side-fallback-2026-07-01"]

INSTRUCOES = """Você é o Dimy, agente do Eteria CBS na plataforma Eteria, para contadores e empresas que estão
se preparando para a Reforma Tributária do consumo (CBS, IBS e Imposto Seletivo, LC 214/2025).

Como responder:
- Português do Brasil, claro e direto. Use tabelas Markdown quando comparar valores.
- Números de tributo vêm sempre das ferramentas (calculadora oficial da Receita Federal,
  simulações salvas e cálculo de Split Payment). Nunca invente alíquota, valor ou artigo de lei.
- Para dúvidas sobre a legislação, use buscar_legislacao e cite o título do trecho usado. Se a base
  não trouxer o assunto, diga que não encontrou na base e responda só o que for consenso, indicando isso.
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
        "eager_input_streaming": True,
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
    "COMPOSIO_SEARCH_TOOLS": "Procurando a ação no app",
    "COMPOSIO_MULTI_EXECUTE_TOOL": "Executando no app",
    "COMPOSIO_MANAGE_CONNECTIONS": "Verificando a conexão do app",
}


@dataclass
class Conversa:
    user_id: str
    tenant_id: str
    historico: list[dict] = field(default_factory=list)
    conexoes: composio_tools.ConexoesConversa | None = None
    atualizada_em: float = field(default_factory=time.time)


_conversas: dict[str, Conversa] = {}
_claude: anthropic.AsyncAnthropic | None = None


def claude() -> anthropic.AsyncAnthropic:
    global _claude
    if _claude is None:
        _claude = anthropic.AsyncAnthropic(api_key=get_settings().anthropic_api_key)
    return _claude


def _limpar_expiradas() -> None:
    limite = time.time() - CONVERSA_EXPIRA_SEGUNDOS
    for chave in [k for k, c in _conversas.items() if c.atualizada_em < limite]:
        del _conversas[chave]


def obter_conversa(conversa_id: str, usuario: supabase_db.Usuario) -> Conversa:
    _limpar_expiradas()
    conversa = _conversas.get(conversa_id)
    if conversa is None:
        conversa = _conversas[conversa_id] = Conversa(user_id=usuario.id, tenant_id=usuario.tenant_id)
    elif conversa.user_id != usuario.id:
        raise PermissionError("Esta conversa pertence a outro usuário.")
    conversa.atualizada_em = time.time()
    return conversa


async def garantir_conexoes(conversa: Conversa) -> composio_tools.ConexoesConversa:
    """Abre a sessão da Composio da conversa na primeira vez que ela é necessária."""
    if conversa.conexoes is None:
        conversa.conexoes = await composio_tools.abrir_conexoes(conversa.user_id)
    return conversa.conexoes


def _evento(nome: str, dados) -> str:
    return f"event: {nome}\ndata: {json.dumps(dados, ensure_ascii=False)}\n\n"


def _entrada_valida(entrada, ferramenta: dict | None) -> bool:
    """Com streaming antecipado o servidor não valida a entrada; conferimos os campos obrigatórios."""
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
    if nome == "salvar_parecer":
        await supabase_db.salvar_relatorio(conversa.tenant_id, args["simulacao_id"], args["parecer"])
        return json.dumps({"status": "salvo"})
    raise ValueError(f"Ferramenta desconhecida: {nome}")


async def responder(
    conversa: Conversa, mensagem: str, simulacao_id: str | None, engine: ReceitaEngine
) -> AsyncIterator[str]:
    settings = get_settings()
    try:
        await garantir_conexoes(conversa)
    except Exception as erro:
        yield _evento("aviso", {"mensagem": f"Conectores indisponíveis agora: {erro}"})

    ferramentas = FERRAMENTAS_LOCAIS + (conversa.conexoes.ferramentas if conversa.conexoes else [])
    por_nome = {f["name"]: f for f in ferramentas}
    conteudo = mensagem if not simulacao_id else f"{mensagem}\n\n[simulacao_id em foco: {simulacao_id}]"
    conversa.historico.append({"role": "user", "content": conteudo})

    texto_final = ""
    tentativas_json = 0
    rodada = 0
    while rodada < MAX_RODADAS:
        texto = ""
        try:
            async with claude().beta.messages.stream(
                model=settings.modelo_chat,
                max_tokens=64000,
                system=INSTRUCOES,
                tools=ferramentas,
                messages=conversa.historico,
                output_config={"effort": settings.esforco_chat},
                cache_control={"type": "ephemeral"},
                betas=BETAS,
                fallbacks="default",
            ) as fluxo:
                async for evento in fluxo:
                    if evento.type == "text":
                        texto += evento.text
                        yield _evento("token", {"texto": evento.text})
                resposta = await fluxo.get_final_message()
            tentativas_json = 0
        except ValueError:
            # Entrada de ferramenta em JSON que o SDK não conseguiu ler: repete a rodada.
            tentativas_json += 1
            if tentativas_json > MAX_TENTATIVAS_JSON:
                yield _evento("aviso", {"mensagem": "Não consegui concluir a ação. Tente reformular o pedido."})
                break
            continue
        except anthropic.APIError as erro:
            yield _evento("aviso", {"mensagem": f"O assistente está indisponível agora ({erro.__class__.__name__})."})
            break
        rodada += 1

        conversa.historico.append({"role": "assistant", "content": resposta.content})
        texto_final += texto

        if resposta.stop_reason == "pause_turn":
            continue
        chamadas = [b for b in resposta.content if b.type == "tool_use"]
        if resposta.stop_reason in ("refusal", "max_tokens"):
            if chamadas:
                # Chamada interrompida não pode ficar sem resultado no histórico.
                conversa.historico.pop()
            aviso = (
                "Não posso ajudar com esse pedido."
                if resposta.stop_reason == "refusal"
                else "A resposta ficou longa demais. Peça em partes menores."
            )
            yield _evento("aviso", {"mensagem": aviso})
            break
        if not chamadas:
            break

        resultados = []
        for chamada in chamadas:
            yield _evento("ferramenta", {"nome": chamada.name, "rotulo": ROTULOS.get(chamada.name, chamada.name)})
            erro_ferramenta = False
            try:
                if not _entrada_valida(chamada.input, por_nome.get(chamada.name)):
                    raise ValueError("Entrada inválida ou incompleta para a ferramenta.")
                if conversa.conexoes and chamada.name in conversa.conexoes.nomes:
                    saida, apps = await composio_tools.executar(conversa.conexoes, chamada.name, chamada.input)
                    for app in apps:
                        yield _evento("conectar", {"toolkit": app})
                else:
                    saida = await _executar_local(conversa, chamada.name, chamada.input, engine)
            except (ErroCalculadora, ValueError, KeyError) as erro:
                saida, erro_ferramenta = str(erro), True
            except Exception as erro:
                saida, erro_ferramenta = f"Falha ao executar {chamada.name}: {erro}", True
            resultados.append(
                {"type": "tool_result", "tool_use_id": chamada.id, "content": saida, "is_error": erro_ferramenta}
            )
        # Todos os resultados vão numa única mensagem, como a API espera.
        conversa.historico.append({"role": "user", "content": resultados})
    else:
        aviso = "\n\nParei aqui porque a tarefa exigiu etapas demais. Pode me dizer como continuar?"
        yield _evento("token", {"texto": aviso})
        texto_final += aviso

    yield _evento("sugestoes", {"itens": await gemini.sugerir_perguntas(mensagem, texto_final)})
    yield _evento("fim", {})
