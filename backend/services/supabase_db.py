"""Acesso ao Supabase: sessão do contador, escritório (tenant) e simulações.

O backend usa a chave de serviço e filtra sempre pelo tenant do usuário autenticado.
As políticas de RLS do banco continuam protegendo qualquer acesso direto do navegador.
"""
from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException
from supabase import AsyncClient, acreate_client
from supabase_auth.errors import AuthApiError

from backend.config import get_settings

_cliente: AsyncClient | None = None


async def cliente_servico() -> AsyncClient:
    global _cliente
    if _cliente is None:
        s = get_settings()
        _cliente = await acreate_client(s.supabase_url, s.supabase_service_role_key)
    return _cliente


@dataclass
class Usuario:
    id: str
    email: str | None
    tenant_id: str | None
    nome_escritorio: str | None


async def usuario_atual(authorization: str = Header(default="")) -> Usuario:
    if not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Sessão ausente. Entre novamente.")
    token = authorization.split(" ", 1)[1]
    db = await cliente_servico()
    try:
        resposta = await db.auth.get_user(token)
    except Exception as erro:  # o SDK levanta tipos diferentes conforme a falha
        raise HTTPException(401, "Sessão inválida ou expirada.") from erro
    if not resposta or not resposta.user:
        raise HTTPException(401, "Sessão inválida ou expirada.")

    user = resposta.user
    membro = (
        await db.table("membros_escritorio")
        .select("tenant_id, tenants_contabeis(nome_escritorio)")
        .eq("user_id", user.id)
        .limit(1)
        .execute()
    )
    tenant_id = nome = None
    if membro.data:
        tenant_id = membro.data[0]["tenant_id"]
        nome = (membro.data[0].get("tenants_contabeis") or {}).get("nome_escritorio")
    return Usuario(id=user.id, email=user.email, tenant_id=tenant_id, nome_escritorio=nome)


async def usuario_com_escritorio(usuario: Usuario = Depends(usuario_atual)) -> Usuario:
    if not usuario.tenant_id:
        raise HTTPException(409, "Cadastre o escritório antes de continuar.")
    return usuario


async def criar_escritorio(usuario: Usuario, nome: str, cnpj: str) -> str:
    db = await cliente_servico()
    tenant = await db.table("tenants_contabeis").insert({"nome_escritorio": nome, "cnpj": cnpj}).execute()
    tenant_id = tenant.data[0]["id"]
    await db.table("membros_escritorio").insert(
        {"tenant_id": tenant_id, "user_id": usuario.id, "papel": "administrador"}
    ).execute()
    return tenant_id


class EmailJaCadastrado(Exception):
    pass


async def cadastrar_lead(dados) -> str:
    """Cria o usuário já confirmado (e-mail e senha), o escritório e o lead na tabela auxiliar."""
    db = await cliente_servico()
    try:
        criado = await db.auth.admin.create_user(
            {
                "email": dados.email,
                "password": dados.senha,
                "email_confirm": True,
                "user_metadata": {"nome": dados.nome, "whatsapp": dados.whatsapp, "perfil": dados.perfil},
            }
        )
    except AuthApiError as erro:
        if erro.code in ("email_exists", "user_already_exists"):
            raise EmailJaCadastrado() from erro
        raise
    user_id = criado.user.id

    try:
        tenant = await db.table("tenants_contabeis").insert(
            {"nome_escritorio": dados.empresa, "cnpj": dados.cnpj or None}
        ).execute()
        tenant_id = tenant.data[0]["id"]
        await db.table("membros_escritorio").insert(
            {"tenant_id": tenant_id, "user_id": user_id, "papel": "administrador"}
        ).execute()
    except Exception:
        # Sem escritório a conta não serve; remove para a pessoa poder tentar de novo.
        await db.auth.admin.delete_user(user_id)
        raise
    await db.table("leads_eteria_cbs").insert(
        {
            "nome": dados.nome,
            "email": dados.email,
            "whatsapp": dados.whatsapp,
            "empresa": dados.empresa,
            "cnpj": dados.cnpj or None,
            "perfil": dados.perfil,
            "aceite_contato": dados.aceite_contato,
            "origem": dados.origem,
            "user_id": user_id,
            "tenant_id": tenant_id,
        }
    ).execute()
    return user_id


async def salvar_simulacao(tenant_id: str, nome_arquivo: str, ocr: dict, receita: dict, split: dict) -> str:
    db = await cliente_servico()
    linha = await db.table("simulacoes_fiscais").insert(
        {
            "tenant_id": tenant_id,
            "nome_arquivo": nome_arquivo,
            "dados_extraidos_ocr": ocr,
            "resultado_receita_rtc": receita,
            "impacto_split_payment": split,
        }
    ).execute()
    return linha.data[0]["id"]


async def salvar_relatorio(tenant_id: str, simulacao_id: str, relatorio: str) -> None:
    db = await cliente_servico()
    await (
        db.table("simulacoes_fiscais")
        .update({"relatorio_gerado": relatorio})
        .eq("id", simulacao_id)
        .eq("tenant_id", tenant_id)
        .execute()
    )


async def buscar_simulacao(tenant_id: str, simulacao_id: str | None = None) -> dict | None:
    """Uma simulação do escritório; sem id, a mais recente."""
    db = await cliente_servico()
    consulta = db.table("simulacoes_fiscais").select("*").eq("tenant_id", tenant_id)
    if simulacao_id:
        consulta = consulta.eq("id", simulacao_id)
    resposta = await consulta.order("created_at", desc=True).limit(1).execute()
    return resposta.data[0] if resposta.data else None


async def listar_simulacoes(tenant_id: str, limite: int = 20) -> list[dict]:
    db = await cliente_servico()
    resposta = await (
        db.table("simulacoes_fiscais")
        .select("id, nome_arquivo, created_at, impacto_split_payment, resultado_receita_rtc")
        .eq("tenant_id", tenant_id)
        .order("created_at", desc=True)
        .limit(limite)
        .execute()
    )
    return resposta.data or []
