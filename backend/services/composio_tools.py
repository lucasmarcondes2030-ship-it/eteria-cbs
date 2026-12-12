"""Integração com a Composio para o assistente agir no Gmail e no Google Drive do contador.

Segue o fluxo do exemplo oficial da Composio (connect-flow-governance): uma sessão por conversa,
ferramentas de sessão para o modelo e, quando um app não está conectado, um botão "Conectar"
no chat. Antes do login o contador escolhe o que o assistente pode fazer naquele app.
"""
import json
from dataclasses import dataclass, field

from composio import AsyncComposio

from backend.config import get_settings

# Escolhas de acesso -> regra por app, usando as etiquetas de comportamento das ferramentas.
REGRAS_ACESSO = {
    "leitura": {"tags": {"enable": ["readOnlyHint"], "disable": ["destructiveHint"]}},
    "seguro": {"tags": {"disable": ["destructiveHint"]}},
    "total": {"disable": []},
}
FERRAMENTA_CONEXAO = "COMPOSIO_MANAGE_CONNECTIONS"
LIMITE_RESULTADO = 12_000

_composio: AsyncComposio | None = None


def cliente() -> AsyncComposio:
    global _composio
    if _composio is None:
        _composio = AsyncComposio(api_key=get_settings().composio_api_key)
    return _composio


@dataclass
class ConexoesConversa:
    """Estado da Composio de uma conversa: sessão, links de conexão e regras de acesso."""

    sessao: object
    ferramentas: list[dict]
    links: dict[str, str] = field(default_factory=dict)
    acessos: dict[str, dict] = field(default_factory=dict)
    # None = todos os apps liberados estão ativos nesta conversa.
    ativos: set[str] | None = None

    @property
    def nomes(self) -> set[str]:
        return {f["name"] for f in self.ferramentas}


def _para_anthropic(ferramenta: dict) -> dict:
    """A sessão entrega o formato de function calling da OpenAI; o Claude usa input_schema."""
    funcao = ferramenta["function"]
    return {
        "name": funcao["name"],
        "description": funcao.get("description", ""),
        "input_schema": funcao.get("parameters") or {"type": "object", "properties": {}},
        "eager_input_streaming": True,
    }


async def abrir_conexoes(user_id: str) -> ConexoesConversa:
    settings = get_settings()
    sessao = await cliente().create(
        user_id=user_id,
        toolkits=settings.composio_toolkits,
        # Para onde a Composio manda a aba de login quando a conexão termina.
        manage_connections={"enable": True, "callback_url": f"{settings.app_base_url}/conectado/"},
    )
    ferramentas = await sessao.tools()
    return ConexoesConversa(sessao=sessao, ferramentas=[_para_anthropic(f) for f in ferramentas])


async def executar(conexoes: ConexoesConversa, nome: str, argumentos: dict) -> tuple[str, list[str]]:
    """Executa uma ferramenta da sessão. Retorna o texto para o modelo e os apps a conectar.

    O link de conexão fica no servidor e vira botão no chat; o modelo só fica sabendo
    que o botão foi exibido.
    """
    resultado = await conexoes.sessao.execute(nome, arguments=argumentos)
    dados = resultado.model_dump(mode="json")

    if nome == FERRAMENTA_CONEXAO:
        pendentes = []
        for toolkit, item in ((dados.get("data") or {}).get("results") or {}).items():
            if isinstance(item, dict) and item.get("redirect_url"):
                conexoes.links[toolkit] = item["redirect_url"]
                pendentes.append(toolkit)
        if pendentes:
            return json.dumps({"status": "botao_conectar_exibido", "apps": pendentes}), pendentes

    texto = json.dumps(
        {"resultado": resultado.result_type, "dados": dados.get("data"), "erro": dados.get("error")},
        ensure_ascii=False,
    )
    if len(texto) > LIMITE_RESULTADO:
        texto = texto[:LIMITE_RESULTADO] + '... [resultado truncado]"}'
    return texto, []


async def estado_conectores(conexoes: ConexoesConversa) -> list[dict]:
    """Apps liberados, com nome, logo, se o usuário já conectou e se estão ativos nesta conversa."""
    liberados = get_settings().composio_toolkits
    detalhes = await conexoes.sessao.toolkits(toolkits=liberados, limit=len(liberados))
    por_slug = {item.slug: item for item in detalhes.items}
    resultado = []
    for slug in liberados:
        item = por_slug.get(slug)
        resultado.append(
            {
                "slug": slug,
                "nome": item.name if item else slug,
                "logo": item.logo if item else None,
                "conectado": bool(item and item.connection and item.connection.is_active),
                "ativo": conexoes.ativos is None or slug in conexoes.ativos,
            }
        )
    return resultado


async def definir_ativos(conexoes: ConexoesConversa, toolkits: list[str]) -> None:
    """Restringe os apps que o assistente pode usar nesta conversa (como os conectores do ChatGPT)."""
    liberados = get_settings().composio_toolkits
    ativos = [t for t in toolkits if t in liberados]
    await conexoes.sessao.update(toolkits={"enable": ativos})
    conexoes.ativos = set(ativos)


async def definir_acesso(conexoes: ConexoesConversa, toolkit: str, acesso: str) -> str:
    """Grava a regra do app escolhida pelo contador e devolve o link de login.

    O link vem do botão que o assistente exibiu no chat ou, quando o contador conecta pelo
    menu "+", é pedido agora à sessão.
    """
    if acesso not in REGRAS_ACESSO:
        raise ValueError("Opção de acesso desconhecida.")
    if toolkit not in get_settings().composio_toolkits:
        raise ValueError("Este app não está liberado no Eteria CBS.")
    url = conexoes.links.get(toolkit)
    if not url:
        pedido = await conexoes.sessao.authorize(
            toolkit, callback_url=f"{get_settings().app_base_url}/conectado/"
        )
        url = conexoes.links[toolkit] = pedido.redirect_url
    conexoes.acessos[toolkit] = REGRAS_ACESSO[acesso]
    # O mapa de ferramentas substitui o anterior por inteiro, por isso enviamos todos os apps.
    await conexoes.sessao.update(tools=dict(conexoes.acessos))
    return url
