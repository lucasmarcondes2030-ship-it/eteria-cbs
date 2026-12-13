"""Carteira de clientes do escritório: cadastro, dados públicos do CNPJ e triagem para a reforma.

A triagem é feita por regras fixas (não pelo modelo), para o contador poder confiar e conferir:
- CPF: precisa do CNPJ da pessoa física a partir de 01/01/2027, salvo o nanoempreendedor.
- MEI: distância do teto anual.
- Simples e regime regular: o que muda com CBS e IBS.
"""
import asyncio
import logging
import re
from datetime import datetime, timezone

from backend.config import get_settings
from backend.services import opencnpj
from backend.services.supabase_db import cliente_servico

log = logging.getLogger(__name__)

LIMITE_IMPORTACAO = 200
# Ordem de exibição: o que exige ação primeiro.
CATEGORIAS = {
    "regularizar": {"rotulo": "Regularizar o CNPJ", "prioridade": 1},
    "mei_teto_estourado": {"rotulo": "Passou do teto do MEI", "prioridade": 1},
    "cnpj_pf": {"rotulo": "Precisa do CNPJ da pessoa física", "prioridade": 2},
    "mei_perto_teto": {"rotulo": "Perto do teto do MEI", "prioridade": 2},
    "verificar_faturamento": {"rotulo": "Falta o faturamento", "prioridade": 3},
    "sem_dados": {"rotulo": "CNPJ não encontrado", "prioridade": 3},
    "simples": {"rotulo": "Simples Nacional", "prioridade": 4},
    "regular": {"rotulo": "Regime regular", "prioridade": 4},
    "mei": {"rotulo": "MEI em dia", "prioridade": 5},
    "nano": {"rotulo": "Nanoempreendedor", "prioridade": 5},
}


def _brl(valor: float) -> str:
    return f"R$ {valor:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def documento_limpo(documento: str) -> str:
    return re.sub(r"\D", "", documento or "")


def cpf_valido(cpf: str) -> bool:
    numeros = documento_limpo(cpf)
    if len(numeros) != 11 or numeros == numeros[0] * 11:
        return False
    for tamanho in (9, 10):
        soma = sum(int(n) * p for n, p in zip(numeros[:tamanho], range(tamanho + 1, 1, -1)))
        digito = (soma * 10) % 11 % 10
        if int(numeros[tamanho]) != digito:
            return False
    return True


def triar(cliente: dict) -> dict:
    """Categoria, rótulo, ação recomendada e prioridade (1 é mais urgente)."""
    config = get_settings()
    # Vale o maior entre o informado e o das notas de venda dos últimos 12 meses (o teto não espera).
    valores = [float(v) for v in (cliente.get("faturamento_anual"), cliente.get("faturamento_notas_12m")) if v is not None]
    faturamento = max(valores) if valores else None

    def resultado(categoria: str, acao: str) -> dict:
        return {"categoria": categoria, "acao": acao, **CATEGORIAS[categoria]}

    if len(cliente["documento"]) == 11:
        if faturamento is None:
            return resultado(
                "verificar_faturamento",
                "Informe o faturamento anual: acima do limite do nanoempreendedor "
                f"({_brl(config.limite_nanoempreendedor)}) a pessoa precisa do CNPJ da pessoa física a partir de 01/01/2027.",
            )
        if faturamento < config.limite_nanoempreendedor:
            return resultado(
                "nano",
                "Abaixo do limite do nanoempreendedor: dispensado do CNPJ da pessoa física. Acompanhe o faturamento.",
            )
        return resultado(
            "cnpj_pf",
            "Cadastrar o CNPJ da pessoa física (\"CNPJ técnico\") na Receita até 01/01/2027. É gratuito e não abre empresa.",
        )

    situacao = (cliente.get("situacao_cadastral") or "").strip()
    if not situacao and cliente.get("opcao_mei") is None and cliente.get("opcao_simples") is None:
        return resultado("sem_dados", "A Receita não retornou dados deste CNPJ. Confira o número.")
    if situacao and situacao.lower() != "ativa":
        return resultado("regularizar", f"Situação cadastral {situacao}: regularize antes de emitir notas.")

    if cliente.get("opcao_mei"):
        if faturamento is None:
            return resultado("mei", "MEI ativo. Informe o faturamento para acompanhar o teto. DAS no dia 20 e DASN-SIMEI até 31/05.")
        uso = faturamento / config.teto_mei
        if uso > 1:
            return resultado(
                "mei_teto_estourado",
                f"Faturamento de {_brl(faturamento)} passou do teto de {_brl(config.teto_mei)} "
                f"({uso:.0%}). Avalie o desenquadramento do MEI.",
            )
        if uso >= 0.8:
            return resultado(
                "mei_perto_teto",
                f"Já usou {uso:.0%} do teto do MEI ({_brl(faturamento)} de {_brl(config.teto_mei)}). Planeje antes de estourar.",
            )
        return resultado("mei", f"MEI em dia ({uso:.0%} do teto). DAS no dia 20 e DASN-SIMEI até 31/05.")

    if cliente.get("opcao_simples"):
        return resultado(
            "simples",
            "No Simples, CBS e IBS seguem dentro do DAS. Avalie se vale optar por recolhê-los por fora "
            "para gerar crédito integral aos clientes empresas.",
        )
    return resultado("regular", "Regime regular: CBS a partir de 2027 com crédito amplo. Revise preços e o caixa com o Split Payment.")


async def _dados_publicos(cnpj: str) -> dict:
    try:
        dados = await opencnpj.consultar(cnpj)
    except Exception:
        log.warning("OpenCNPJ indisponível para %s", cnpj, exc_info=True)
        return {}
    if not dados:
        return {}
    return {
        "situacao_cadastral": dados.get("situacao_cadastral"),
        "opcao_mei": dados.get("opcao_mei") == "S",
        "opcao_simples": dados.get("opcao_simples") == "S",
        "natureza_juridica": dados.get("natureza_juridica"),
        "cnae_principal": dados.get("cnae_principal"),
        "municipio": dados.get("municipio"),
        "uf": dados.get("uf"),
        "_razao_social": dados.get("razao_social"),
    }


async def preparar(entrada: dict, tenant_id: str, user_id: str | None) -> dict:
    """Valida o documento, completa com a Receita (CNPJ) e faz a triagem."""
    documento = documento_limpo(entrada.get("documento", ""))
    if len(documento) == 14:
        if not opencnpj.valido(documento):
            raise ValueError(f"CNPJ inválido: {entrada.get('documento')}")
    elif len(documento) == 11:
        if not cpf_valido(documento):
            raise ValueError(f"CPF inválido: {entrada.get('documento')}")
    else:
        raise ValueError(f"Documento deve ser CPF ou CNPJ: {entrada.get('documento')}")

    linha = {
        "tenant_id": tenant_id,
        "cadastrado_por": user_id,
        "documento": documento,
        "nome": (entrada.get("nome") or "").strip()[:200],
        "email": (entrada.get("email") or "").strip() or None,
        "telefone": (entrada.get("telefone") or "").strip() or None,
        "faturamento_anual": entrada.get("faturamento_anual"),
        "observacoes": (entrada.get("observacoes") or "").strip() or None,
    }
    if len(documento) == 14:
        publicos = await _dados_publicos(documento)
        razao = publicos.pop("_razao_social", None)
        linha.update(publicos)
        linha["nome"] = linha["nome"] or razao or documento
    linha["nome"] = linha["nome"] or documento
    linha["triagem"] = triar(linha)
    linha["atualizado_em"] = datetime.now(timezone.utc).isoformat()
    return linha


async def cadastrar(entrada: dict, tenant_id: str, user_id: str | None) -> dict:
    linha = await preparar(entrada, tenant_id, user_id)
    db = await cliente_servico()
    resposta = await db.table("clientes_escritorio").upsert(linha, on_conflict="tenant_id,documento").execute()
    return resposta.data[0]


async def importar(entradas: list[dict], tenant_id: str, user_id: str | None) -> dict:
    """Cadastra vários clientes de uma vez (planilha). Devolve quantos entraram e os erros por linha."""
    entradas = entradas[:LIMITE_IMPORTACAO]
    limite = asyncio.Semaphore(5)  # sem sobrecarregar a OpenCNPJ
    erros: list[dict] = []

    async def uma(i: int, entrada: dict) -> dict | None:
        async with limite:
            try:
                return await preparar(entrada, tenant_id, user_id)
            except ValueError as erro:
                erros.append({"linha": i + 1, "erro": str(erro)})
                return None

    linhas = [l for l in await asyncio.gather(*(uma(i, e) for i, e in enumerate(entradas))) if l]
    # Documento repetido na mesma planilha: fica a última linha.
    unicas = list({l["documento"]: l for l in linhas}.values())
    if unicas:
        db = await cliente_servico()
        await db.table("clientes_escritorio").upsert(unicas, on_conflict="tenant_id,documento").execute()
    return {"importados": len(unicas), "erros": sorted(erros, key=lambda e: e["linha"])}


async def listar(tenant_id: str, categoria: str | None = None, busca: str | None = None) -> list[dict]:
    db = await cliente_servico()
    consulta = db.table("clientes_escritorio").select("*").eq("tenant_id", tenant_id)
    if categoria:
        consulta = consulta.eq("triagem->>categoria", categoria)
    if busca:
        termo = re.sub(r"[%,()]", " ", busca).strip()
        if termo:
            consulta = consulta.or_(f"nome.ilike.%{termo}%,documento.ilike.%{documento_limpo(termo) or termo}%")
    resposta = await consulta.order("nome").limit(1000).execute()
    clientes = resposta.data or []
    return sorted(clientes, key=lambda c: (c.get("triagem", {}).get("prioridade", 9), c["nome"].lower()))


async def atualizar(tenant_id: str, cliente_id: str, mudancas: dict) -> dict | None:
    db = await cliente_servico()
    atual = await db.table("clientes_escritorio").select("*").eq("id", cliente_id).eq("tenant_id", tenant_id).limit(1).execute()
    if not atual.data:
        return None
    linha = {**atual.data[0], **{k: v for k, v in mudancas.items() if k in ("nome", "email", "telefone", "faturamento_anual", "observacoes")}}
    linha["triagem"] = triar(linha)
    linha["atualizado_em"] = datetime.now(timezone.utc).isoformat()
    campos = {k: linha[k] for k in ("nome", "email", "telefone", "faturamento_anual", "observacoes", "triagem", "atualizado_em")}
    resposta = await db.table("clientes_escritorio").update(campos).eq("id", cliente_id).eq("tenant_id", tenant_id).execute()
    return (resposta.data or [None])[0]


async def apagar(tenant_id: str, cliente_id: str) -> None:
    db = await cliente_servico()
    await db.table("clientes_escritorio").delete().eq("id", cliente_id).eq("tenant_id", tenant_id).execute()


def resumo(clientes: list[dict]) -> dict:
    """Quantos clientes em cada categoria, na ordem de prioridade."""
    contagem: dict[str, int] = {}
    for c in clientes:
        categoria = c.get("triagem", {}).get("categoria", "sem_dados")
        contagem[categoria] = contagem.get(categoria, 0) + 1
    return {
        "total": len(clientes),
        "categorias": [
            {"categoria": k, "rotulo": v["rotulo"], "prioridade": v["prioridade"], "quantidade": contagem[k]}
            for k, v in sorted(CATEGORIAS.items(), key=lambda kv: kv[1]["prioridade"])
            if contagem.get(k)
        ],
    }
