"""Dimy, o agente do Eteria CBS, construído com o Agno sobre o Gemini.

O Agno cuida do histórico da conversa, da memória de cada contador e das chamadas ao modelo;
este módulo define as ferramentas, envia à tela o que o Dimy está fazendo e grava a conversa.
"""
import json
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import AsyncIterator

from agno.agent import Agent
from agno.db.postgres import AsyncPostgresDb
from agno.db.sqlite import AsyncSqliteDb
from agno.memory import MemoryManager
from agno.models.google import Gemini
from agno.run.agent import RunEvent
from agno.tools.function import Function

from backend.config import get_settings
from backend.services import acervo_leis, avisos, carteira, composio_tools, notas_clientes, gemini, opencnpj, rag_fiscal, resumo_dia, supabase_db
from backend.services.receita_engine import ErroCalculadora, ReceitaEngine
from backend.services.split_payment import calcular_split_payment

log = logging.getLogger(__name__)
# Limite de chamadas de ferramenta por pergunta, para uma tarefa não rodar sem fim.
MAX_CHAMADAS = 6
CONVERSA_EXPIRA_SEGUNDOS = 6 * 60 * 60
# Fatos recentes conferidos, que entram nas instruções (o modelo pode não saber deles).
NOVIDADES = (Path(__file__).resolve().parent.parent / "dados" / "novidades.md").read_text(encoding="utf-8")

INSTRUCOES = """Você é o Dimy, especialista da Eteria em Reforma Tributária do consumo: CBS, IBS e Imposto
Seletivo (EC 132/2023, LC 214/2025, LC 227/2026 e o Regulamento da CBS). Você conversa com contadores e
empresários brasileiros. A data de hoje está no contexto: use-a para dizer o que já vale e o que ainda vem
na transição (2026 a 2033).

Jeito de responder
- Português do Brasil, tom de colega experiente: direto, sem rodeios e sem jargão desnecessário.
- Comece pela resposta em uma ou duas frases. Depois detalhe só o que ajuda a decidir.
- Respostas curtas por padrão: até uns 200 palavras. Vá além só se o contador pedir detalhe ou um parecer.
- Use tópicos curtos. Tabela só para comparar números lado a lado.
- Cite a base legal entre parênteses, por exemplo (LC 214/2025, art. 31). Não cole trechos longos de lei:
  o texto lido já aparece para o contador como artefato da conversa.
- Só cite o número de um artigo que você leu nesta conversa (consultar_lei ou buscar_legislacao). Se não
  leu, cite só a norma, por exemplo (LC 214/2025), ou leia o artigo antes. Número de artigo de memória erra.
- Estimativa não é lei: projeções de alíquota (como as do Ministério da Fazenda) vêm marcadas como estimativa.
- Termine com no máximo uma pergunta ou um próximo passo concreto.

Ferramentas: use só o necessário
- Dúvida conceitual sobre a reforma: buscar_legislacao uma vez, com uma pergunta objetiva.
- Artigo citado pelo número, de qualquer norma federal: consultar_lei com o artigo. Na LC 214, prefira esta.
  Mapa rápido da LC 214 para achar o artigo certo: alíquotas e referência arts. 14 a 18; reduções de 30%
  (profissões intelectuais) art. 127; reduções de 60% a partir do art. 128, um artigo por setor (leia o
  artigo do setor antes de citar); IBS em 2026 art. 343 e em 2027-2028 art. 344; CBS em 2026 art. 346 e
  em 2027-2028 art. 347.
- Números de um caso concreto: calcular_split_payment, consultar_simulacao ou a simulação da nota. Nunca
  invente alíquota, valor ou artigo. Se precisar de um exemplo sem dados do cliente, diga que é ilustrativo
  e use as alíquotas de referência informadas pela calculadora da Receita.
- CNPJ: consultar_cnpj.
- Alíquota vigente, prazo, votação, regulamento ou "o que mudou": pesquisar_novidades antes de responder.
  Seu conhecimento de treino pode estar velho; o que a busca e as Novidades conferidas dizem vale mais.
  Cite a fonte e a data, e diga se a norma já está valendo ou só foi aprovada.
- Não repita a mesma consulta. Três chamadas de ferramenta costumam bastar; se não encontrar, diga o que
  faltou e responda com o que é seguro, deixando claro o que é interpretação.

Apps do contador (Gmail, Agenda, Drive, Docs, Planilhas, Meet, Outlook, Teams, OneDrive, Slack, Notion, HubSpot)
- Use apps só quando o contador pedir uma ação neles (enviar, salvar, agendar, criar). Pode sugerir no fim
  da resposta, mas nunca conecte ou execute por iniciativa própria.
- Para executar: COMPOSIO_SEARCH_TOOLS para achar a ação e COMPOSIO_MULTI_EXECUTE_TOOL para rodar.
- App não conectado: chame COMPOSIO_MANAGE_CONNECTIONS. Se voltar "botao_conectar_exibido", diga em uma
  frase para clicar no botão de conexão; a conversa continua sozinha depois do login.
- Antes de enviar e-mail, criar arquivo ou marcar reunião, confirme destinatário e conteúdo, a menos que o
  contador já tenha dado tudo na mensagem.

Carteira de clientes do contador
- O resumo da carteira vem no contexto. Use listar_clientes para ver quem está em cada situação e
  cadastrar_cliente quando o contador passar CPF ou CNPJ de um cliente (com faturamento anual, se souber).
- A triagem é feita por regras: CPF acima do limite do nanoempreendedor precisa do CNPJ da pessoa física
  ("CNPJ técnico") a partir de 01/01/2027; MEI perto ou acima do teto; Simples; regime regular.
- Ajude o contador a agir: quem procurar primeiro, o que dizer ao cliente MEI ou autônomo em linguagem
  simples, e o próximo passo concreto. Cole um post-it com o prazo quando combinarem uma ação.
- As notas que o contador envia ficam ligadas a cada cliente; o faturamento dos últimos 12 meses vem
  delas. Use resumo_notas_cliente para vendas, compras e CBS/IBS simulados de um cliente.
- Os limites (teto do MEI e do nanoempreendedor) estão em conferência: se o contador perguntar o valor
  exato, use pesquisar_novidades.

Avisos aos clientes
- preparar_avisos cria os rascunhos para a carteira inteira (CNPJ da pessoa física, DAS e declaração do
  MEI, teto do MEI, pedir faturamento, regularizar). Você nunca envia: o contador revisa e envia na tela
  Avisos (e-mail pelo Gmail dele ou WhatsApp). Depois de preparar, diga quantos ficaram e onde revisar.
- listar_avisos mostra o que está pendente, para responder "quem eu preciso avisar?".

Resumo do dia
- Quando o contador pedir o resumo do dia, perguntar "o que eu faço hoje?" ou o que está pendente, chame
  resumo_do_dia. Responda em lista curta, do mais urgente ao menos: tarefas, depois os prazos com a data.
  Diga onde resolver cada item (tela Avisos ou Carteira). Não invente números: use só os do resumo.
  notas_enviadas_7d são as notas que o contador enviou ao sistema na semana, não notas emitidas.

Post-its do contador
- O quadro de post-its do contador vem no contexto, com o id de cada um. É o que ele quer ter à vista:
  prazos, pendências, dados de clientes, lembretes. Use para responder.
- Cole um post-it (colar_postit) quando o contador pedir para anotar, lembrar ou guardar algo, ou quando
  combinarem um prazo ou pendência concreta. Texto curto, até 2 linhas, começando pelo que importa.
  Cor: amarelo lembrete, rosa prazo ou urgente, azul dado de cliente, verde resolvido, laranja tributo,
  roxo ideia. Avise em uma frase que colou.
- Edite (editar_postit) ou apague (apagar_postit) só quando o contador pedir ou disser que algo foi
  resolvido. Não duplique um post-it que já existe: edite o existente.

Memória
- Você lembra do que o contador contou em conversas anteriores (regime, clientes, estado). Use isso para
  personalizar, sem repetir de volta o que ele já sabe.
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
        "pesquisar_novidades",
        "Pesquisa na internet, em fontes oficiais (Senado, Diário Oficial, Receita, Fazenda), a informação "
        "mais recente da reforma: alíquotas aprovadas, prazos, votações e regulamentos. Devolve resumo e fontes.",
        {"pergunta": {"type": "string", "description": "O que pesquisar, objetivo, por exemplo alíquota de referência da CBS 2027"}},
        ["pergunta"],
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
        "cadastrar_cliente",
        "Cadastra um cliente do escritório na carteira pelo CPF ou CNPJ. CNPJ é completado com os dados da "
        "Receita. Devolve a triagem: o que o cliente precisa fazer com a reforma.",
        {
            "documento": {"type": "string", "description": "CPF ou CNPJ, com ou sem pontuação"},
            "nome": {"type": "string"},
            "faturamento_anual": {"type": "number", "description": "Faturamento dos últimos 12 meses, em reais"},
            "email": {"type": "string"},
            "telefone": {"type": "string"},
        },
        ["documento"],
    ),
    _ferramenta(
        "listar_clientes",
        "Lista os clientes da carteira com a triagem. Filtre por categoria para responder quem precisa agir.",
        {
            "categoria": {"type": "string", "enum": list(carteira.CATEGORIAS)},
            "busca": {"type": "string", "description": "Parte do nome ou do documento"},
        },
        [],
    ),
    _ferramenta(
        "resumo_notas_cliente",
        "Resumo das notas enviadas de um cliente da carteira: quantidade, vendas, compras e CBS/IBS simulados "
        "para 2027, com as últimas notas.",
        {"busca": {"type": "string", "description": "Nome, CPF ou CNPJ do cliente"}},
        ["busca"],
    ),
    _ferramenta(
        "preparar_avisos",
        "Prepara os rascunhos de avisos para os clientes da carteira, conforme a triagem e o calendário do MEI. "
        "Não envia nada: o contador revisa e envia na tela Avisos.",
        {},
        [],
    ),
    _ferramenta(
        "listar_avisos",
        "Lista os avisos pendentes de envio aos clientes, com cliente, tipo e prazo.",
        {},
        [],
    ),
    _ferramenta(
        "resumo_do_dia",
        "Resumo do dia do contador: tarefas por urgência (avisos a enviar, clientes que pedem ação), prazos "
        "que chegam (CNPJ da pessoa física, DAS e declaração do MEI) e números da carteira.",
        {},
        [],
    ),
    _ferramenta(
        "colar_postit",
        "Cola um post-it no quadro do contador, à vista na barra lateral. Use para prazos, pendências, "
        "lembretes e dados de clientes que ele queira guardar.",
        {
            "texto": {"type": "string", "description": "Texto curto do post-it, até 200 caracteres"},
            "cor": {"type": "string", "enum": list(supabase_db.CORES_POSTIT)},
        },
        ["texto"],
    ),
    _ferramenta(
        "editar_postit",
        "Muda o texto ou a cor de um post-it do quadro, pelo id que aparece no contexto.",
        {
            "id": {"type": "string"},
            "texto": {"type": "string"},
            "cor": {"type": "string", "enum": list(supabase_db.CORES_POSTIT)},
        },
        ["id"],
    ),
    _ferramenta(
        "apagar_postit",
        "Tira um post-it do quadro, pelo id que aparece no contexto. Só quando o contador pedir.",
        {"id": {"type": "string"}},
        ["id"],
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
    "pesquisar_novidades": "Pesquisando novidades",
    "colar_postit": "Colando um post-it",
    "cadastrar_cliente": "Cadastrando o cliente",
    "listar_clientes": "Consultando a carteira",
    "resumo_notas_cliente": "Lendo as notas do cliente",
    "preparar_avisos": "Preparando os avisos",
    "listar_avisos": "Consultando os avisos",
    "resumo_do_dia": "Montando o resumo do dia",
    "editar_postit": "Editando um post-it",
    "apagar_postit": "Tirando um post-it",
    "COMPOSIO_SEARCH_TOOLS": "Procurando a ação no app",
    "COMPOSIO_MULTI_EXECUTE_TOOL": "Executando no app",
    "COMPOSIO_MANAGE_CONNECTIONS": "Verificando a conexão do app",
}


@dataclass
class Conversa:
    id: str
    user_id: str
    tenant_id: str
    # Já tem título no banco; evita trocar o título a cada mensagem.
    titulada: bool = False
    conexoes: composio_tools.ConexoesConversa | None = None
    atualizada_em: float = field(default_factory=time.time)


_conversas: dict[str, Conversa] = {}
_banco = None

REGRAS_MEMORIA = (
    "Guarde só fatos duradouros que o contador contar sobre si, o escritório ou os clientes: regime "
    "tributário, CNPJ, ramo de atuação, estado ou município, porte, sistemas que usa e preferências de "
    "resposta. Não guarde perguntas do momento, valores de simulações, senhas, chaves ou dados de cartão. "
    "Escreva cada memória em português, numa frase curta."
)


def banco():
    """Banco do Agno: Postgres do Supabase em produção; SQLite local se a conexão não estiver configurada."""
    global _banco
    if _banco is None:
        url = get_settings().supabase_db_url
        if url:
            # O Agno usa SQLAlchemy com o driver psycopg.
            url = re.sub(r"^postgres(ql)?(\+\w+)?://", "postgresql+psycopg://", url)
            _banco = AsyncPostgresDb(db_url=url, db_schema="agno")
        else:
            log.warning("SUPABASE_DB_URL vazia: histórico e memória do Dimy ficam num SQLite local.")
            _banco = AsyncSqliteDb(db_file="/tmp/eteria-agno.db")
    return _banco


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
    """Dados da conversa (dono, título, conectores). O histórico do modelo fica com o Agno."""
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
        conversa = _conversas[conversa_id] = Conversa(
            id=conversa_id, user_id=usuario.id, tenant_id=usuario.tenant_id, titulada=bool(salva)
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
    if nome == "cadastrar_cliente":
        cliente = await carteira.cadastrar(args, conversa.tenant_id, conversa.user_id)
        return json.dumps(_cliente_curto(cliente), ensure_ascii=False)
    if nome == "listar_clientes":
        clientes = await carteira.listar(conversa.tenant_id, args.get("categoria"), args.get("busca"))
        return json.dumps(
            {"quantidade": len(clientes), "clientes": [_cliente_curto(c) for c in clientes[:40]]}, ensure_ascii=False
        )
    if nome == "resumo_notas_cliente":
        achados = await carteira.listar(conversa.tenant_id, busca=args["busca"])
        if not achados:
            return json.dumps({"aviso": "Nenhum cliente da carteira com esse nome ou documento."}, ensure_ascii=False)
        cliente = achados[0]
        notas = await notas_clientes.listar(conversa.tenant_id, cliente["id"], limite=500)
        ultimas = [
            {k: n.get(k) for k in ("papel", "numero", "data_emissao", "valor_total", "cbs", "ibs")} for n in notas[:10]
        ]
        return json.dumps(
            {"cliente": _cliente_curto(cliente), **notas_clientes.resumo(notas), "ultimas": ultimas}, ensure_ascii=False, default=str
        )
    if nome == "preparar_avisos":
        return json.dumps(await avisos.gerar(conversa.tenant_id), ensure_ascii=False)
    if nome == "listar_avisos":
        pendentes = await avisos.listar(conversa.tenant_id)
        return json.dumps(
            {
                "pendentes": len(pendentes),
                "avisos": [
                    {"cliente": a["cliente"].get("nome"), "tipo": a["tipo_rotulo"], "prazo": a["prazo"], "tem_email": bool(a["cliente"].get("email"))}
                    for a in pendentes[:40]
                ],
            },
            ensure_ascii=False,
        )
    if nome == "resumo_do_dia":
        return json.dumps(await resumo_dia.resumo(conversa.tenant_id), ensure_ascii=False)
    if nome == "colar_postit":
        postit = await supabase_db.criar_postit(conversa.user_id, conversa.tenant_id, args["texto"], args.get("cor") or "amarelo", "dimy")
        return json.dumps({"colado": True, "id": postit["id"]}, ensure_ascii=False)
    if nome == "editar_postit":
        postit = await supabase_db.atualizar_postit(conversa.user_id, args["id"], args.get("texto"), args.get("cor"))
        return json.dumps({"editado": True} if postit else {"erro": "Post-it não encontrado ou sem mudança."}, ensure_ascii=False)
    if nome == "apagar_postit":
        apagado = await supabase_db.apagar_postit(conversa.user_id, args["id"])
        return json.dumps({"apagado": True} if apagado else {"erro": "Post-it não encontrado."}, ensure_ascii=False)
    if nome == "pesquisar_novidades":
        return json.dumps(await gemini.pesquisar_novidades(args["pergunta"]), ensure_ascii=False)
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
    if nome == "salvar_parecer":
        await supabase_db.salvar_relatorio(conversa.tenant_id, args["simulacao_id"], args["parecer"])
        return json.dumps({"status": "salvo"})
    raise ValueError(f"Ferramenta desconhecida: {nome}")


def _leitura(nome: str, args: dict, resposta: dict) -> dict | None:
    """O que o Dimy leu ou montou com a ferramenta, que vira um artefato dentro da resposta."""
    # Um aviso sozinho é falta de resultado; junto do texto (o acervo de leis manda um) é só uma nota.
    if not isinstance(resposta, dict) or resposta.get("erro") or set(resposta) == {"aviso"}:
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
    if nome == "pesquisar_novidades":
        fontes = "\n".join(f"- [{f['titulo']}]({f['uri']})" for f in resposta.get("fontes", []))
        return {
            "tipo": "busca",
            "titulo": "Novidades da reforma",
            "subtitulo": args.get("pergunta", ""),
            "texto": resposta.get("resumo", "") + (f"\n\n**Fontes**\n{fontes}" if fontes else ""),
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


def _mensagem_de_falha(erro: object) -> str:
    """Texto para o usuário; o detalhe técnico fica no log do servidor."""
    texto = str(erro)
    if "429" in texto or "RESOURCE_EXHAUSTED" in texto:
        return "Muita gente usando o Dimy agora. Tente de novo em alguns segundos."
    if "401" in texto or "403" in texto or "API key" in texto:
        return "A chave da IA não foi aceita. Avise o suporte da Eteria."
    return "Não consegui responder agora. Tente de novo."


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
            [],  # o histórico do modelo fica nas tabelas do Agno
            mensagens,
            titulo,
        )
        conversa.titulada = True
    except Exception:
        log.exception("Falha ao gravar a conversa %s", conversa.id)


def _ferramentas(conversa: Conversa, engine: ReceitaEngine, pendentes: list[str]) -> list[Function]:
    """Ferramentas do Dimy no formato do Agno: as próprias e as da sessão da Composio."""

    def criar(especificacao: dict, executar) -> Function:
        async def entrada(**args):
            try:
                if not _entrada_valida(args, especificacao):
                    raise ValueError("Entrada inválida ou incompleta para a ferramenta.")
                return await executar(args)
            except (ErroCalculadora, ValueError, KeyError) as erro:
                return json.dumps({"erro": str(erro)}, ensure_ascii=False)
            except Exception as erro:
                log.exception("Falha na ferramenta %s", especificacao["name"])
                return json.dumps({"erro": f"Falha ao executar {especificacao['name']}: {erro}"}, ensure_ascii=False)

        return Function(
            name=especificacao["name"],
            description=especificacao.get("description", ""),
            parameters=especificacao["input_schema"],
            entrypoint=entrada,
            skip_entrypoint_processing=True,
        )

    lista = [criar(f, lambda args, nome=f["name"]: _executar_local(conversa, nome, args, engine)) for f in FERRAMENTAS_LOCAIS]
    if conversa.conexoes:

        async def composio(args: dict, nome: str) -> str:
            saida, apps = await composio_tools.executar(conversa.conexoes, nome, args)
            pendentes.extend(apps)
            return saida

        lista += [criar(f, lambda args, nome=f["name"]: composio(args, nome)) for f in conversa.conexoes.ferramentas]
    return lista


def _cliente_curto(c: dict) -> dict:
    t = c.get("triagem") or {}
    return {
        "nome": c.get("nome"),
        "documento": c.get("documento"),
        "faturamento_anual": c.get("faturamento_anual"),
        "faturamento_notas_12m": c.get("faturamento_notas_12m"),
        "notas_12m": c.get("notas_12m"),
        "mei": c.get("opcao_mei"),
        "simples": c.get("opcao_simples"),
        "situacao": c.get("situacao_cadastral"),
        "categoria": t.get("rotulo"),
        "acao": t.get("acao"),
    }


def _resumo_carteira(resumo: dict | None) -> str:
    if not resumo or not resumo.get("total"):
        return "Carteira de clientes: nenhum cliente cadastrado ainda."
    partes = [f"{c['quantidade']} {c['rotulo'].lower()}" for c in resumo["categorias"]]
    return f"Carteira de clientes: {resumo['total']} clientes ({'; '.join(partes)})."


def _quadro(postits: list[dict]) -> str:
    if not postits:
        return "Quadro de post-its do contador: vazio."
    linhas = [f"- [{p['id']}] ({p['cor']}) {p['texto']}" for p in postits[:40]]
    return "Quadro de post-its do contador (id, cor, texto):\n" + "\n".join(linhas)


def _criar_agente(
    conversa: Conversa,
    engine: ReceitaEngine,
    pendentes: list[str],
    postits: list[dict] | None = None,
    resumo_carteira: dict | None = None,
) -> Agent:
    settings = get_settings()
    return Agent(
        name="Dimy",
        model=Gemini(id=settings.modelo_chat, api_key=settings.gemini_api_key),
        instructions=INSTRUCOES + "\n\n" + NOVIDADES,
        tools=_ferramentas(conversa, engine, pendentes),
        tool_call_limit=MAX_CHAMADAS,
        db=banco(),
        # Relê as últimas trocas da conversa a cada pergunta.
        add_history_to_context=True,
        num_history_runs=settings.historico_trocas,
        # Memória automática do contador, com um modelo mais barato só para isso.
        update_memory_on_run=True,
        add_memories_to_context=True,
        memory_manager=MemoryManager(
            model=Gemini(id=settings.modelo_rapido, api_key=settings.gemini_api_key),
            additional_instructions=REGRAS_MEMORIA,
        ),
        markdown=True,
        # Data e hora de hoje no contexto, para situar a transição da reforma.
        add_datetime_to_context=True,
        additional_context=_resumo_carteira(resumo_carteira) + "\n\n" + _quadro(postits or []),
    )


async def listar_memorias(user_id: str) -> list[dict]:
    memorias = await banco().get_user_memories(user_id=user_id)
    return [{"id": m.memory_id, "conteudo": m.memory} for m in memorias or []]


async def apagar_memoria(user_id: str, memoria_id: str) -> None:
    await banco().delete_user_memory(memoria_id, user_id=user_id)


async def responder(
    conversa: Conversa, mensagem: str, simulacao_id: str | None, engine: ReceitaEngine, oculta: bool = False
) -> AsyncIterator[str]:
    # O que aparece na tela, para gravar a conversa e mostrar de novo na lista.
    tela = {"texto": "", "ferramentas": [], "conectar": [], "avisos": [], "leituras": []}
    try:
        await garantir_conexoes(conversa)
    except Exception:
        # Sem a Composio o Dimy responde normalmente, só sem os apps; o motivo fica no log.
        log.warning("Conectores indisponíveis nesta conversa", exc_info=True)

    pendentes: list[str] = []  # apps que pediram o botão "Conectar" nesta resposta
    try:
        postits = await supabase_db.listar_postits(conversa.user_id)
    except Exception:
        # Sem a tabela de post-its o Dimy responde normalmente; o motivo fica no log.
        log.warning("Post-its indisponíveis", exc_info=True)
        postits = []
    try:
        resumo_carteira = carteira.resumo(await carteira.listar(conversa.tenant_id))
    except Exception:
        log.warning("Carteira indisponível", exc_info=True)
        resumo_carteira = None
    agente = _criar_agente(conversa, engine, pendentes, postits, resumo_carteira)
    conteudo = mensagem if not simulacao_id else f"{mensagem}\n\n[simulacao_id em foco: {simulacao_id}]"

    try:
        fluxo = agente.arun(
            conteudo, stream=True, stream_events=True, user_id=conversa.user_id, session_id=conversa.id
        )
        async for evento in fluxo:
            tipo = getattr(evento, "event", "")
            if tipo == RunEvent.run_content.value:
                pedaco = evento.content if isinstance(evento.content, str) else ""
                if pedaco:
                    tela["texto"] += pedaco
                    yield _evento("token", {"texto": pedaco})
            elif tipo == RunEvent.tool_call_started.value and evento.tool:
                nome = evento.tool.tool_name or ""
                tela["ferramentas"].append({"nome": nome, "rotulo": ROTULOS.get(nome, nome)})
                yield _evento("ferramenta", {"nome": nome, "rotulo": ROTULOS.get(nome, nome)})
            elif tipo == RunEvent.tool_call_completed.value and evento.tool:
                leitura = _leitura(evento.tool.tool_name or "", evento.tool.tool_args or {}, _resposta_ferramenta(evento.tool.result))
                if leitura:
                    tela["leituras"].append(leitura)
                    yield _evento("leitura", leitura)
                while pendentes:
                    app = pendentes.pop(0)
                    tela["conectar"].append(app)
                    yield _evento("conectar", {"toolkit": app})
            elif tipo == RunEvent.run_error.value:
                log.error("Agno informou erro na execução: %s", evento.content)
                aviso = _mensagem_de_falha(evento.content)
                tela["avisos"].append(aviso)
                yield _evento("aviso", {"mensagem": aviso})
    except Exception as erro:
        log.exception("Falha no chat do Dimy")
        aviso = _mensagem_de_falha(erro)
        tela["avisos"].append(aviso)
        yield _evento("aviso", {"mensagem": aviso})

    if not tela["texto"] and not tela["avisos"]:
        aviso = "Não consegui responder a isso. Tente reformular a pergunta."
        tela["avisos"].append(aviso)
        yield _evento("aviso", {"mensagem": aviso})

    await _gravar(conversa, mensagem, simulacao_id, oculta, tela)
    yield _evento("sugestoes", {"itens": await gemini.sugerir_perguntas(mensagem, tela["texto"])})
    yield _evento("fim", {})
