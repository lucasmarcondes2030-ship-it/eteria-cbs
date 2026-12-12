"""Consulta de CNPJ na OpenCNPJ (dados públicos da Receita) e gravação em empresas_cnpj."""
import logging
import re
from datetime import datetime, timezone

import httpx

from backend.services.supabase_db import cliente_servico

API = "https://api.opencnpj.org"
log = logging.getLogger(__name__)


def limpar(cnpj: str) -> str:
    return re.sub(r"\D", "", cnpj or "")


def valido(cnpj: str) -> bool:
    """Confere os dois dígitos verificadores do CNPJ."""
    numeros = limpar(cnpj)
    if len(numeros) != 14 or numeros == numeros[0] * 14:
        return False
    for tamanho in (12, 13):
        pesos = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] if tamanho == 12 else [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        soma = sum(int(n) * p for n, p in zip(numeros[:tamanho], pesos))
        digito = 0 if soma % 11 < 2 else 11 - soma % 11
        if int(numeros[tamanho]) != digito:
            return False
    return True


async def consultar(cnpj: str) -> dict | None:
    """Dados públicos do CNPJ; None quando a Receita não tem o número."""
    async with httpx.AsyncClient(timeout=15) as cliente:
        resposta = await cliente.get(f"{API}/{limpar(cnpj)}")
    if resposta.status_code == 404:
        return None
    resposta.raise_for_status()
    return resposta.json()


async def salvar(dados: dict, origem: str, user_id: str | None) -> None:
    db = await cliente_servico()
    cnpj = limpar(dados.get("cnpj", ""))
    existente = await db.table("empresas_cnpj").select("consultas").eq("cnpj", cnpj).limit(1).execute()
    consultas = (existente.data[0]["consultas"] + 1) if existente.data else 1
    await db.table("empresas_cnpj").upsert(
        {
            "cnpj": cnpj,
            "razao_social": dados.get("razao_social"),
            "nome_fantasia": dados.get("nome_fantasia"),
            "situacao_cadastral": dados.get("situacao_cadastral"),
            "uf": dados.get("uf"),
            "municipio": dados.get("municipio"),
            "cnae_principal": dados.get("cnae_principal"),
            "natureza_juridica": dados.get("natureza_juridica"),
            "porte_empresa": dados.get("porte_empresa"),
            "opcao_simples": dados.get("opcao_simples"),
            "opcao_mei": dados.get("opcao_mei"),
            "dados": dados,
            "origem": origem,
            "consultado_por": user_id,
            "consultas": consultas,
            "atualizado_em": datetime.now(timezone.utc).isoformat(),
        },
        on_conflict="cnpj",
    ).execute()


async def enriquecer_em_segundo_plano(cnpj: str, user_id: str | None) -> None:
    """Usado no cadastro: falhas ficam só no log, sem afetar quem está se cadastrando."""
    try:
        dados = await consultar(cnpj)
        if dados:
            await salvar(dados, "cadastro", user_id)
    except Exception:
        log.exception("Falha ao enriquecer o CNPJ %s", cnpj)


def resumo(dados: dict) -> dict:
    """O que o Dimy mostra ao usuário quando ele consulta um CNPJ no chat."""
    endereco = " ".join(
        p for p in [dados.get("tipo_logradouro"), dados.get("logradouro"), dados.get("numero"), dados.get("bairro")] if p
    )
    return {
        "cnpj": dados.get("cnpj"),
        "razao_social": dados.get("razao_social"),
        "nome_fantasia": dados.get("nome_fantasia"),
        "situacao_cadastral": dados.get("situacao_cadastral"),
        "data_inicio_atividade": dados.get("data_inicio_atividade"),
        "natureza_juridica": dados.get("natureza_juridica"),
        "porte": dados.get("porte_empresa"),
        "simples_nacional": dados.get("opcao_simples") or "Não informado",
        "mei": dados.get("opcao_mei") or "Não informado",
        "atividades": [f"{c.get('codigo')} - {c.get('descricao')}" for c in dados.get("cnaes", [])][:8],
        "endereco": f"{endereco} - {dados.get('municipio')}/{dados.get('uf')}",
        "capital_social": dados.get("capital_social"),
    }
