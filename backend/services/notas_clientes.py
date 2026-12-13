"""Notas dos clientes enviadas em massa: leitura do XML (sem IA), ligação
com a carteira, simulação de CBS e IBS e faturamento dos últimos 12 meses de cada cliente.

Quem é o cliente da nota:
- emitente na carteira: venda desse cliente;
- senão, destinatário na carteira: compra desse cliente;
- senão, o emitente entra na carteira (o contador costuma enviar as notas de venda dos clientes).
"""
import asyncio
import logging
from datetime import date, datetime, timedelta, timezone

import httpx

from backend.config import get_settings
from backend.schemas.fiscal_schema import NotaFiscalSchema
from backend.services import carteira, gemini, notas_xml, supabase_db
from backend.services.receita_engine import ErroCalculadora, ReceitaEngine
from backend.services.split_payment import calcular_split_payment
from backend.services.supabase_db import cliente_servico

log = logging.getLogger(__name__)

TIPOS_XML = {"application/xml", "text/xml"}
LIMITE_POR_ENVIO = 10
ANO_SIMULACAO = 2027


def _origem(nome: str, content_type: str) -> str:
    if content_type in TIPOS_XML or nome.lower().endswith(".xml"):
        return "xml"
    return "pdf" if content_type == "application/pdf" else "imagem"


def _chave(nota: NotaFiscalSchema) -> str | None:
    if nota.chave_acesso:
        return nota.chave_acesso
    if nota.numero and nota.emitente.cnpj_cpf:
        return f"{nota.tipo_documento}-{nota.emitente.cnpj_cpf}-{nota.serie or ''}-{nota.numero}"
    return None


def _tributos_atuais(nota: NotaFiscalSchema) -> dict:
    t = nota.totais
    total = t.valor_icms + t.valor_icms_st + t.valor_ipi + t.valor_pis + t.valor_cofins + t.valor_iss
    return {
        "icms": t.valor_icms,
        "icms_st": t.valor_icms_st,
        "ipi": t.valor_ipi,
        "pis": t.valor_pis,
        "cofins": t.valor_cofins,
        "iss": t.valor_iss,
        "total": round(total, 2),
    }


class Lote:
    """Estado de um envio: carteira em memória e trava para não cadastrar o mesmo cliente duas vezes."""

    def __init__(self, tenant_id: str, user_id: str, engine: ReceitaEngine, clientes: list[dict]):
        self.tenant_id = tenant_id
        self.user_id = user_id
        self.engine = engine
        self.por_documento = {c["documento"]: c for c in clientes}
        self.trava = asyncio.Lock()
        self.tocados: set[str] = set()

    async def _cliente_da_nota(self, nota: NotaFiscalSchema) -> tuple[dict | None, str]:
        emit = carteira.documento_limpo(nota.emitente.cnpj_cpf or "")
        dest = carteira.documento_limpo(nota.destinatario.cnpj_cpf or "")
        async with self.trava:
            if emit in self.por_documento:
                return self.por_documento[emit], "venda"
            if dest in self.por_documento:
                return self.por_documento[dest], "compra"
            if len(emit) in (11, 14):
                try:
                    novo = await carteira.cadastrar(
                        {"documento": emit, "nome": nota.emitente.razao_social}, self.tenant_id, self.user_id
                    )
                    self.por_documento[emit] = novo
                    return novo, "venda"
                except ValueError:
                    log.info("Emitente %s não entrou na carteira (documento inválido)", emit)
        return None, "venda"

    async def processar(self, conteudo: bytes, content_type: str, nome_arquivo: str) -> dict:
        resultado = {"arquivo": nome_arquivo}
        origem = _origem(nome_arquivo, content_type)
        if origem != "xml":
            return {**resultado, "status": "erro", "erro": "Envie o XML da nota. PDF e foto podem ser simulados um por vez em Simular nota."}
        try:
            nota = notas_xml.ler(conteudo) if origem == "xml" else await gemini.extrair_nota(conteudo, content_type)
        except (notas_xml.ErroXml, gemini.ErroLeitura) as erro:
            return {**resultado, "status": "erro", "erro": str(erro)}

        db = await cliente_servico()
        chave = _chave(nota)
        if chave:
            repetida = await db.table("notas_clientes").select("id").eq("tenant_id", self.tenant_id).eq("chave", chave).limit(1).execute()
            if repetida.data:
                return {**resultado, "status": "repetida", "numero": nota.numero}

        cliente, papel = await self._cliente_da_nota(nota)
        valor = nota.totais.valor_total_nota or sum(i.valor_total for i in nota.itens)

        reforma: dict = {}
        split: dict = {}
        aviso = None
        try:
            calculo = await self.engine.calcular(nota, ANO_SIMULACAO)
            reforma = calculo.model_dump()
            split = calcular_split_payment(
                valor, calculo.aliquota_efetiva_cbs, calculo.aliquota_efetiva_ibs, 0.0, get_settings().taxa_capital_giro_mensal
            ).model_dump()
        except ErroCalculadora as erro:
            aviso = f"Sem simulação: {erro}"
        except httpx.HTTPError:
            log.warning("Calculadora indisponível para %s", nome_arquivo, exc_info=True)
            aviso = "Sem simulação: a calculadora da Receita não respondeu."
        except Exception as erro:
            # Resposta inesperada da calculadora não impede guardar a nota.
            log.warning("Falha no cálculo de %s", nome_arquivo, exc_info=True)
            aviso = f"Sem simulação: {erro.__class__.__name__}"

        try:
            tipo = "application/xml" if origem == "xml" else content_type
            arquivo_path = await supabase_db.guardar_nota(self.tenant_id, nome_arquivo, conteudo, tipo)
        except Exception:
            log.warning("Falha ao guardar o arquivo %s", nome_arquivo, exc_info=True)
            arquivo_path = None

        linha = {
            "tenant_id": self.tenant_id,
            "cliente_id": cliente["id"] if cliente else None,
            "enviado_por": self.user_id,
            "papel": papel,
            "origem": origem,
            "tipo_documento": nota.tipo_documento,
            "numero": nota.numero,
            "chave": chave,
            "data_emissao": nota.data_emissao,
            "emitente_documento": nota.emitente.cnpj_cpf,
            "emitente_nome": nota.emitente.razao_social,
            "destinatario_documento": nota.destinatario.cnpj_cpf,
            "destinatario_nome": nota.destinatario.razao_social,
            "valor_total": round(valor, 2),
            "tributos_atuais": _tributos_atuais(nota),
            "reforma": {**reforma, "ano_fato_gerador": ANO_SIMULACAO} if reforma else {},
            "split_payment": split,
            "nota": nota.model_dump(),
            "nome_arquivo": nome_arquivo,
            "arquivo_path": arquivo_path,
        }
        try:
            await db.table("notas_clientes").insert(linha).execute()
        except Exception as erro:
            # Duas cópias da mesma nota no mesmo envio: a segunda bate no índice único.
            if "duplicate" in str(erro).lower() or "23505" in str(erro):
                return {**resultado, "status": "repetida", "numero": nota.numero}
            raise
        if cliente:
            self.tocados.add(cliente["id"])
        return {
            **resultado,
            "status": "ok",
            "numero": nota.numero,
            "papel": papel,
            "cliente": cliente["nome"] if cliente else None,
            "valor": round(valor, 2),
            "cbs": reforma.get("cbs"),
            "ibs": reforma.get("ibs"),
            "aviso": aviso,
        }


async def atualizar_faturamento(tenant_id: str, cliente_ids: set[str]) -> None:
    """Soma as vendas dos últimos 12 meses de cada cliente e refaz a triagem."""
    if not cliente_ids:
        return
    db = await cliente_servico()
    desde = (date.today() - timedelta(days=365)).isoformat()
    for cliente_id in cliente_ids:
        vendas = await (
            db.table("notas_clientes")
            .select("valor_total, data_emissao")
            .eq("tenant_id", tenant_id)
            .eq("cliente_id", cliente_id)
            .eq("papel", "venda")
            .execute()
        )
        recentes = [v for v in vendas.data or [] if not v["data_emissao"] or v["data_emissao"] >= desde]
        total = round(sum(float(v["valor_total"] or 0) for v in recentes), 2)
        atual = await db.table("clientes_escritorio").select("*").eq("id", cliente_id).limit(1).execute()
        if not atual.data:
            continue
        cliente = {**atual.data[0], "faturamento_notas_12m": total, "notas_12m": len(recentes)}
        await db.table("clientes_escritorio").update(
            {
                "faturamento_notas_12m": total,
                "notas_12m": len(recentes),
                "triagem": carteira.triar(cliente),
                "atualizado_em": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("id", cliente_id).execute()


async def listar(tenant_id: str, cliente_id: str | None = None, limite: int = 100) -> list[dict]:
    db = await cliente_servico()
    consulta = (
        db.table("notas_clientes")
        .select(
            "id, cliente_id, papel, origem, tipo_documento, numero, data_emissao, emitente_nome, "
            "destinatario_nome, valor_total, reforma->cbs, reforma->ibs, reforma->avisos, nome_arquivo"
        )
        .eq("tenant_id", tenant_id)
    )
    if cliente_id:
        consulta = consulta.eq("cliente_id", cliente_id)
    resposta = await consulta.order("data_emissao", desc=True).limit(limite).execute()
    return resposta.data or []


def resumo(notas: list[dict]) -> dict:
    """Totais para o Dimy: vendas, compras e CBS/IBS simulados (2027)."""
    vendas = [n for n in notas if n["papel"] == "venda"]
    compras = [n for n in notas if n["papel"] == "compra"]

    def soma(lista: list[dict], campo: str) -> float:
        return round(sum(float(n.get(campo) or 0) for n in lista), 2)

    return {
        "notas": len(notas),
        "vendas": {"quantidade": len(vendas), "valor": soma(vendas, "valor_total"), "cbs": soma(vendas, "cbs"), "ibs": soma(vendas, "ibs")},
        "compras": {
            "quantidade": len(compras),
            "valor": soma(compras, "valor_total"),
            "credito_cbs": soma(compras, "cbs"),
            "credito_ibs": soma(compras, "ibs"),
        },
        "observacao": "CBS e IBS simulados pela calculadora da Receita para 2027; créditos das compras valem fora do MEI e do Simples.",
    }
