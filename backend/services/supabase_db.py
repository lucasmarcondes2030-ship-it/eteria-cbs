"""Acesso ao Supabase: sessão do contador, escritório (tenant) e simulações.

O backend usa a chave de serviço e filtra sempre pelo tenant do usuário autenticado.
As políticas de RLS do banco continuam protegendo qualquer acesso direto do navegador.
"""
import logging
import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from fastapi import Depends, Header, HTTPException
from supabase import AsyncClient, acreate_client
from supabase_auth.errors import AuthApiError

from backend.config import get_settings

log = logging.getLogger(__name__)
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


async def salvar_simulacao(
    tenant_id: str, nome_arquivo: str, ocr: dict, receita: dict, split: dict, arquivo_path: str | None = None
) -> str:
    db = await cliente_servico()
    dados = {
        "tenant_id": tenant_id,
        "nome_arquivo": nome_arquivo,
        "dados_extraidos_ocr": ocr,
        "resultado_receita_rtc": receita,
        "impacto_split_payment": split,
        # Só aceita arquivo da pasta do próprio escritório no bucket.
        "arquivo_path": arquivo_path if arquivo_path and arquivo_path.startswith(f"{tenant_id}/") else None,
    }
    try:
        linha = await db.table("simulacoes_fiscais").insert(dados).execute()
    except Exception as erro:
        # Banco criado antes da coluna arquivo_path: grava sem o arquivo em vez de perder a simulação.
        if "arquivo_path" not in str(erro):
            raise
        log.warning("Coluna arquivo_path ausente: rode supabase/instalacao_completa.sql de novo.")
        dados.pop("arquivo_path")
        linha = await db.table("simulacoes_fiscais").insert(dados).execute()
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


# Arquivos das notas (Storage) ------------------------------------------------------------

BUCKET_NOTAS = "notas-fiscais"


async def guardar_nota(tenant_id: str, nome_arquivo: str, conteudo: bytes, content_type: str) -> str:
    """Guarda o arquivo original da nota na pasta do escritório e devolve o caminho."""
    db = await cliente_servico()
    nome = re.sub(r"[^A-Za-z0-9._-]", "_", nome_arquivo or "nota")[-80:]
    caminho = f"{tenant_id}/{uuid.uuid4().hex}-{nome}"
    await db.storage.from_(BUCKET_NOTAS).upload(caminho, conteudo, {"content-type": content_type})
    return caminho


async def link_da_nota(tenant_id: str, simulacao_id: str) -> str | None:
    """Link temporário (10 minutos) para baixar o arquivo original de uma simulação."""
    sim = await buscar_simulacao(tenant_id, simulacao_id)
    if not sim or not sim.get("arquivo_path"):
        return None
    db = await cliente_servico()
    resposta = await db.storage.from_(BUCKET_NOTAS).create_signed_url(sim["arquivo_path"], 600)
    return resposta.get("signedURL") or resposta.get("signedUrl")


# Conversas -------------------------------------------------------------------------------


async def carregar_conversa(conversa_id: str) -> dict | None:
    db = await cliente_servico()
    resposta = await db.table("conversas").select("*").eq("id", conversa_id).limit(1).execute()
    return resposta.data[0] if resposta.data else None


async def salvar_conversa(
    conversa_id: str, usuario: Usuario, historico: list[dict], mensagens: list[dict], titulo: str | None
) -> None:
    """Grava o histórico do modelo e acrescenta as mensagens novas da tela."""
    db = await cliente_servico()
    dados = {
        "id": conversa_id,
        "tenant_id": usuario.tenant_id,
        "user_id": usuario.id,
        "historico": historico,
        "atualizada_em": datetime.now(timezone.utc).isoformat(),
    }
    if titulo:
        dados["titulo"] = titulo
    await db.table("conversas").upsert(dados, on_conflict="id").execute()
    if mensagens:
        await db.table("mensagens_conversa").insert(
            [{"conversa_id": conversa_id, **m} for m in mensagens]
        ).execute()


async def listar_conversas(user_id: str, limite: int = 50) -> list[dict]:
    db = await cliente_servico()
    resposta = await (
        db.table("conversas")
        .select("id, titulo, atualizada_em")
        .eq("user_id", user_id)
        .order("atualizada_em", desc=True)
        .limit(limite)
        .execute()
    )
    return resposta.data or []


async def mensagens_da_conversa(user_id: str, conversa_id: str) -> list[dict] | None:
    conversa = await carregar_conversa(conversa_id)
    if not conversa or conversa["user_id"] != user_id:
        return None
    db = await cliente_servico()
    resposta = await (
        db.table("mensagens_conversa")
        .select("papel, texto, extras, created_at")
        .eq("conversa_id", conversa_id)
        .order("id")
        .execute()
    )
    return resposta.data or []


async def apagar_conversa(user_id: str, conversa_id: str) -> None:
    db = await cliente_servico()
    await db.table("conversas").delete().eq("id", conversa_id).eq("user_id", user_id).execute()


CORES_POSTIT = ("amarelo", "rosa", "azul", "verde", "laranja", "roxo")


async def listar_postits(user_id: str, limite: int = 60) -> list[dict]:
    db = await cliente_servico()
    resposta = await (
        db.table("postits")
        .select("id, texto, cor, autor, created_at, atualizado_em")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(limite)
        .execute()
    )
    return resposta.data or []


async def criar_postit(user_id: str, tenant_id: str, texto: str, cor: str = "amarelo", autor: str = "usuario") -> dict:
    db = await cliente_servico()
    linha = {
        "user_id": user_id,
        "tenant_id": tenant_id,
        "texto": texto.strip()[:500],
        "cor": cor if cor in CORES_POSTIT else "amarelo",
        "autor": autor,
    }
    resposta = await db.table("postits").insert(linha).execute()
    return resposta.data[0]


async def atualizar_postit(user_id: str, postit_id: str, texto: str | None = None, cor: str | None = None) -> dict | None:
    mudancas: dict = {}
    if texto and texto.strip():
        mudancas["texto"] = texto.strip()[:500]
    if cor in CORES_POSTIT:
        mudancas["cor"] = cor
    if not mudancas:
        return None
    mudancas["atualizado_em"] = datetime.now(timezone.utc).isoformat()
    db = await cliente_servico()
    resposta = await db.table("postits").update(mudancas).eq("id", postit_id).eq("user_id", user_id).execute()
    return (resposta.data or [None])[0]


async def apagar_postit(user_id: str, postit_id: str) -> bool:
    db = await cliente_servico()
    resposta = await db.table("postits").delete().eq("id", postit_id).eq("user_id", user_id).execute()
    return bool(resposta.data)
