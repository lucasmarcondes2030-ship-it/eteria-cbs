"""API do Eteria CBS: OCR de notas, simulação da reforma, chat agêntico e integrações."""
import re
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import logging
import os

from fastapi import BackgroundTasks, Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.config import get_settings
from backend.schemas.chat_schema import (
    AcessoRequest,
    AtivosRequest,
    CadastroRequest,
    ChatRequest,
    EscritorioRequest,
)
from backend.schemas.fiscal_schema import SimulacaoRequest, SimulacaoResponse
from backend.services import agente, composio_tools, gemini, opencnpj, supabase_db
from backend.services.receita_engine import ErroCalculadora, ReceitaEngine
from backend.services.split_payment import calcular_split_payment
from backend.services.supabase_db import Usuario, usuario_atual, usuario_com_escritorio

log = logging.getLogger(__name__)
PASTA_ESTATICA = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def ciclo_de_vida(app: FastAPI):
    async with httpx.AsyncClient(timeout=30) as cliente:
        app.state.engine = ReceitaEngine(cliente)
        yield


app = FastAPI(title="Eteria CBS", version="1.0.0", lifespan=ciclo_de_vida)


def engine(request: Request) -> ReceitaEngine:
    return request.app.state.engine


@app.exception_handler(ErroCalculadora)
async def erro_calculadora(_: Request, erro: ErroCalculadora):
    return JSONResponse(status_code=422, content={"detail": str(erro)})


@app.get("/health")
async def health(eng: ReceitaEngine = Depends(engine)):
    calculadora = await eng.saudavel()
    return {
        "status": "ok" if calculadora else "degradado",
        "api": "ok",
        "calculadora_receita": calculadora,
        # O Render informa o commit publicado; ajuda a confirmar qual versão está no ar.
        "versao": os.environ.get("RENDER_GIT_COMMIT", "local")[:7],
    }


@app.get("/api/config")
async def config_publica():
    """Valores públicos que o frontend estático precisa para o login."""
    s = get_settings()
    return {"supabase_url": s.supabase_url, "supabase_anon_key": s.supabase_anon_key}


@app.post("/api/cadastro", status_code=201)
async def cadastro(dados: CadastroRequest, tarefas: BackgroundTasks):
    """Formulário de captação: cria a conta com e-mail e senha e guarda o lead."""
    if dados.site:
        raise HTTPException(400, "Cadastro recusado.")
    if dados.cnpj:
        dados.cnpj = opencnpj.limpar(dados.cnpj)
        if not opencnpj.valido(dados.cnpj):
            raise HTTPException(422, "CNPJ inválido. Confira os números ou deixe em branco.")
    dados.whatsapp = re.sub(r"\D", "", dados.whatsapp)
    dados.origem = {k[:40]: str(v)[:300] for k, v in list(dados.origem.items())[:15]}
    try:
        user_id = await supabase_db.cadastrar_lead(dados)
    except supabase_db.EmailJaCadastrado as erro:
        raise HTTPException(409, "Já existe uma conta com este e-mail. Entre com sua senha.") from erro
    except Exception as erro:
        log.exception("Falha no cadastro")
        # O código ajuda a achar a causa no log sem expor detalhes internos.
        codigo = getattr(erro, "code", None) or erro.__class__.__name__
        raise HTTPException(500, f"Não foi possível criar a conta agora (código: {codigo}).") from erro
    if dados.cnpj:
        # Dados públicos do CNPJ ficam no banco, sem atrasar nem aparecer no cadastro.
        tarefas.add_task(opencnpj.enriquecer_em_segundo_plano, dados.cnpj, user_id)
    return {"status": "criado"}


@app.get("/api/me")
async def me(usuario: Usuario = Depends(usuario_atual)):
    return {"id": usuario.id, "email": usuario.email, "tenant_id": usuario.tenant_id, "escritorio": usuario.nome_escritorio}


@app.post("/api/escritorio")
async def cadastrar_escritorio(dados: EscritorioRequest, usuario: Usuario = Depends(usuario_atual)):
    if usuario.tenant_id:
        raise HTTPException(409, "Você já faz parte de um escritório.")
    cnpj = re.sub(r"\D", "", dados.cnpj)
    if len(cnpj) != 14:
        raise HTTPException(422, "CNPJ deve ter 14 dígitos.")
    tenant_id = await supabase_db.criar_escritorio(usuario, dados.nome_escritorio.strip(), cnpj)
    return {"tenant_id": tenant_id}


@app.post("/api/ocr-nota")
async def ocr_nota(arquivo: UploadFile = File(...), _: Usuario = Depends(usuario_com_escritorio)):
    conteudo = await arquivo.read()
    try:
        nota = await gemini.extrair_nota(conteudo, arquivo.content_type or "")
    except gemini.ErroLeitura as erro:
        raise HTTPException(422, str(erro)) from erro
    return {"nome_arquivo": arquivo.filename, "nota": nota.model_dump()}


@app.post("/api/simular-reforma", response_model=SimulacaoResponse)
async def simular_reforma(
    dados: SimulacaoRequest,
    usuario: Usuario = Depends(usuario_com_escritorio),
    eng: ReceitaEngine = Depends(engine),
):
    reforma = await eng.calcular(dados.nota, dados.ano_fato_gerador, dados.classificacoes)
    valor_bruto = dados.nota.totais.valor_total_nota or sum(i.valor_total for i in dados.nota.itens)
    split = calcular_split_payment(
        valor_bruto,
        reforma.aliquota_efetiva_cbs,
        reforma.aliquota_efetiva_ibs,
        dados.credito_presumido,
        get_settings().taxa_capital_giro_mensal,
    )
    t = dados.nota.totais
    atuais = {
        "icms": t.valor_icms,
        "icms_st": t.valor_icms_st,
        "ipi": t.valor_ipi,
        "pis": t.valor_pis,
        "cofins": t.valor_cofins,
        "iss": t.valor_iss,
        "total": round(t.valor_icms + t.valor_icms_st + t.valor_ipi + t.valor_pis + t.valor_cofins + t.valor_iss, 2),
    }
    simulacao_id = await supabase_db.salvar_simulacao(
        usuario.tenant_id,
        dados.nome_arquivo,
        dados.nota.model_dump(),
        {**reforma.model_dump(), "ano_fato_gerador": dados.ano_fato_gerador, "tributos_atuais": atuais},
        split.model_dump(),
    )
    return SimulacaoResponse(
        simulacao_id=simulacao_id, nota=dados.nota, tributos_atuais=atuais, tributos_reforma=reforma, split_payment=split
    )


@app.get("/api/simulacoes")
async def simulacoes(usuario: Usuario = Depends(usuario_com_escritorio)):
    return await supabase_db.listar_simulacoes(usuario.tenant_id)


@app.post("/api/chat")
async def chat(
    dados: ChatRequest,
    usuario: Usuario = Depends(usuario_com_escritorio),
    eng: ReceitaEngine = Depends(engine),
):
    try:
        conversa = agente.obter_conversa(dados.conversa_id, usuario)
    except PermissionError as erro:
        raise HTTPException(403, str(erro)) from erro
    return StreamingResponse(
        agente.responder(conversa, dados.mensagem, dados.simulacao_id, eng),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def _conexoes(conversa_id: str, usuario: Usuario) -> composio_tools.ConexoesConversa:
    try:
        conversa = agente.obter_conversa(conversa_id, usuario)
    except PermissionError as erro:
        raise HTTPException(403, str(erro)) from erro
    try:
        return await agente.garantir_conexoes(conversa)
    except Exception as erro:
        raise HTTPException(503, f"Conectores indisponíveis agora: {erro}") from erro


@app.get("/api/conectores")
async def conectores(conversa_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    return await composio_tools.estado_conectores(await _conexoes(conversa_id, usuario))


@app.post("/api/conectores/ativos")
async def conectores_ativos(dados: AtivosRequest, usuario: Usuario = Depends(usuario_com_escritorio)):
    conexoes = await _conexoes(dados.conversa_id, usuario)
    await composio_tools.definir_ativos(conexoes, dados.toolkits)
    return await composio_tools.estado_conectores(conexoes)


@app.post("/api/composio/acesso")
async def definir_acesso(dados: AcessoRequest, usuario: Usuario = Depends(usuario_com_escritorio)):
    conexoes = await _conexoes(dados.conversa_id, usuario)
    try:
        url = await composio_tools.definir_acesso(conexoes, dados.toolkit, dados.acesso)
    except ValueError as erro:
        raise HTTPException(400, str(erro)) from erro
    return {"url": url}


# O frontend Next.js é exportado como site estático e servido pela mesma origem.
if PASTA_ESTATICA.exists():
    app.mount("/", StaticFiles(directory=PASTA_ESTATICA, html=True), name="frontend")
