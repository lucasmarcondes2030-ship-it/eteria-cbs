"""API do Eteria CBS: OCR de notas, simulação da reforma, chat agêntico e integrações."""
import asyncio
import re
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from pydantic import BaseModel, Field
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
from backend.services import agente, avisos, carteira, composio_tools, notas_clientes, gemini, opencnpj, resumo_dia, supabase_db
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
async def ocr_nota(arquivo: UploadFile = File(...), usuario: Usuario = Depends(usuario_com_escritorio)):
    conteudo = await arquivo.read()
    try:
        nota = await gemini.extrair_nota(conteudo, arquivo.content_type or "")
    except gemini.ErroLeitura as erro:
        raise HTTPException(422, str(erro)) from erro
    # O original fica no bucket do escritório; falha no Storage não impede a simulação.
    try:
        arquivo_path = await supabase_db.guardar_nota(
            usuario.tenant_id, arquivo.filename or "nota", conteudo, arquivo.content_type or "application/pdf"
        )
    except Exception:
        log.exception("Falha ao guardar o arquivo da nota")
        arquivo_path = None
    return {"nome_arquivo": arquivo.filename, "nota": nota.model_dump(), "arquivo_path": arquivo_path}


@app.post("/api/simular-reforma", response_model=SimulacaoResponse)
async def simular_reforma(
    dados: SimulacaoRequest,
    usuario: Usuario = Depends(usuario_com_escritorio),
    eng: ReceitaEngine = Depends(engine),
):
    try:
        reforma = await eng.calcular(dados.nota, dados.ano_fato_gerador, dados.classificacoes)
    except httpx.HTTPError as erro:
        log.exception("Calculadora da Receita indisponível")
        raise HTTPException(502, "A calculadora da Receita não respondeu agora. Tente de novo em instantes.") from erro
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
    try:
        simulacao_id = await supabase_db.salvar_simulacao(
            usuario.tenant_id,
            dados.nome_arquivo,
            dados.nota.model_dump(),
            {**reforma.model_dump(), "ano_fato_gerador": dados.ano_fato_gerador, "tributos_atuais": atuais},
            split.model_dump(),
            dados.arquivo_path,
        )
    except Exception as erro:
        log.exception("Falha ao gravar a simulação")
        codigo = getattr(erro, "code", None) or erro.__class__.__name__
        raise HTTPException(500, f"O cálculo funcionou, mas não consegui guardar a simulação (código: {codigo}).") from erro
    return SimulacaoResponse(
        simulacao_id=simulacao_id, nota=dados.nota, tributos_atuais=atuais, tributos_reforma=reforma, split_payment=split
    )


@app.get("/api/simulacoes")
async def simulacoes(usuario: Usuario = Depends(usuario_com_escritorio)):
    return await supabase_db.listar_simulacoes(usuario.tenant_id)


@app.get("/api/simulacoes/{simulacao_id}")
async def simulacao(simulacao_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    """Simulação no formato do cartão comparativo, para remontar conversas salvas."""
    sim = await supabase_db.buscar_simulacao(usuario.tenant_id, simulacao_id)
    if not sim:
        raise HTTPException(404, "Simulação não encontrada.")
    reforma = dict(sim["resultado_receita_rtc"])
    atuais = reforma.pop("tributos_atuais", {})
    reforma.pop("ano_fato_gerador", None)
    return {
        "simulacao_id": sim["id"],
        "nota": sim["dados_extraidos_ocr"],
        "tributos_atuais": atuais,
        "tributos_reforma": reforma,
        "split_payment": sim["impacto_split_payment"],
        "tem_arquivo": bool(sim.get("arquivo_path")),
    }


@app.get("/api/simulacoes/{simulacao_id}/arquivo")
async def arquivo_simulacao(simulacao_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    url = await supabase_db.link_da_nota(usuario.tenant_id, simulacao_id)
    if not url:
        raise HTTPException(404, "O arquivo original desta nota não foi guardado.")
    return {"url": url}


@app.get("/api/conversas")
async def conversas(usuario: Usuario = Depends(usuario_com_escritorio)):
    return await supabase_db.listar_conversas(usuario.id)


@app.get("/api/conversas/{conversa_id}")
async def conversa(conversa_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    mensagens = await supabase_db.mensagens_da_conversa(usuario.id, conversa_id)
    if mensagens is None:
        raise HTTPException(404, "Conversa não encontrada.")
    return mensagens


@app.delete("/api/conversas/{conversa_id}", status_code=204)
async def apagar_conversa(conversa_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    await supabase_db.apagar_conversa(usuario.id, conversa_id)
    agente.esquecer_conversa(conversa_id)


@app.get("/api/memorias")
async def memorias(usuario: Usuario = Depends(usuario_com_escritorio)):
    return await agente.listar_memorias(usuario.id)


@app.delete("/api/memorias/{memoria_id}", status_code=204)
async def apagar_memoria(memoria_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    await agente.apagar_memoria(usuario.id, memoria_id)


class PostitEntrada(BaseModel):
    texto: str | None = Field(default=None, max_length=500)
    cor: str | None = None


@app.get("/api/postits")
async def postits(usuario: Usuario = Depends(usuario_com_escritorio)):
    return await supabase_db.listar_postits(usuario.id)


@app.post("/api/postits", status_code=201)
async def colar_postit(dados: PostitEntrada, usuario: Usuario = Depends(usuario_com_escritorio)):
    if not (dados.texto or "").strip():
        raise HTTPException(422, "Escreva algo no post-it.")
    return await supabase_db.criar_postit(usuario.id, usuario.tenant_id, dados.texto, dados.cor or "amarelo")


@app.patch("/api/postits/{postit_id}")
async def editar_postit(postit_id: str, dados: PostitEntrada, usuario: Usuario = Depends(usuario_com_escritorio)):
    postit = await supabase_db.atualizar_postit(usuario.id, postit_id, dados.texto, dados.cor)
    if not postit:
        raise HTTPException(404, "Post-it não encontrado.")
    return postit


@app.delete("/api/postits/{postit_id}", status_code=204)
async def apagar_postit(postit_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    await supabase_db.apagar_postit(usuario.id, postit_id)


class ClienteEntrada(BaseModel):
    documento: str | None = Field(default=None, max_length=20)
    nome: str | None = Field(default=None, max_length=200)
    email: str | None = Field(default=None, max_length=200)
    telefone: str | None = Field(default=None, max_length=40)
    faturamento_anual: float | None = Field(default=None, ge=0)
    observacoes: str | None = Field(default=None, max_length=1000)


class ImportacaoClientes(BaseModel):
    clientes: list[ClienteEntrada] = Field(max_length=carteira.LIMITE_IMPORTACAO)


@app.get("/api/clientes")
async def clientes(categoria: str | None = None, busca: str | None = None, usuario: Usuario = Depends(usuario_com_escritorio)):
    lista = await carteira.listar(usuario.tenant_id, categoria, busca)
    todos = lista if not (categoria or busca) else await carteira.listar(usuario.tenant_id)
    return {"clientes": lista, "resumo": carteira.resumo(todos)}


@app.post("/api/clientes", status_code=201)
async def cadastrar_cliente(dados: ClienteEntrada, usuario: Usuario = Depends(usuario_com_escritorio)):
    try:
        return await carteira.cadastrar(dados.model_dump(), usuario.tenant_id, usuario.id)
    except ValueError as erro:
        raise HTTPException(422, str(erro)) from erro


@app.post("/api/clientes/importar")
async def importar_clientes(dados: ImportacaoClientes, usuario: Usuario = Depends(usuario_com_escritorio)):
    return await carteira.importar([c.model_dump() for c in dados.clientes], usuario.tenant_id, usuario.id)


@app.patch("/api/clientes/{cliente_id}")
async def editar_cliente(cliente_id: str, dados: ClienteEntrada, usuario: Usuario = Depends(usuario_com_escritorio)):
    cliente = await carteira.atualizar(usuario.tenant_id, cliente_id, dados.model_dump(exclude_unset=True))
    if not cliente:
        raise HTTPException(404, "Cliente não encontrado.")
    return cliente


@app.delete("/api/clientes/{cliente_id}", status_code=204)
async def apagar_cliente(cliente_id: str, usuario: Usuario = Depends(usuario_com_escritorio)):
    await carteira.apagar(usuario.tenant_id, cliente_id)


@app.post("/api/notas/lote")
async def enviar_notas(
    arquivos: list[UploadFile] = File(...),
    usuario: Usuario = Depends(usuario_com_escritorio),
    eng: ReceitaEngine = Depends(engine),
):
    """Até 10 notas por envio (XML, PDF ou imagem); a tela manda o resto em envios seguidos."""
    if len(arquivos) > notas_clientes.LIMITE_POR_ENVIO:
        raise HTTPException(422, f"Envie até {notas_clientes.LIMITE_POR_ENVIO} notas por vez.")
    lote = notas_clientes.Lote(usuario.tenant_id, usuario.id, eng, await carteira.listar(usuario.tenant_id))
    limite = asyncio.Semaphore(3)

    async def uma(arquivo: UploadFile) -> dict:
        async with limite:
            nome = arquivo.filename or "nota"
            try:
                return await lote.processar(await arquivo.read(), arquivo.content_type or "", nome)
            except Exception as erro:
                log.exception("Falha ao processar a nota %s", nome)
                # O motivo vai na resposta (sem dados sensíveis) para o contador e o suporte entenderem.
                motivo = getattr(erro, "message", None) or str(erro) or erro.__class__.__name__
                return {"arquivo": nome, "status": "erro", "erro": f"Falha ao processar: {motivo[:200]}"}

    resultados = await asyncio.gather(*(uma(a) for a in arquivos))
    await notas_clientes.atualizar_faturamento(usuario.tenant_id, lote.tocados)
    return {"resultados": resultados}


@app.get("/api/notas")
async def notas(cliente_id: str | None = None, usuario: Usuario = Depends(usuario_com_escritorio)):
    return await notas_clientes.listar(usuario.tenant_id, cliente_id)


class AvisoEdicao(BaseModel):
    mensagem: str | None = Field(default=None, max_length=4000)
    status: str | None = Field(default=None, pattern="^(pendente|enviado|descartado)$")
    canal: str | None = Field(default=None, pattern="^(email|whatsapp|manual)$")


class EnvioAvisos(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=100)


@app.get("/api/resumo-dia")
async def resumo_do_dia(usuario: Usuario = Depends(usuario_com_escritorio)):
    return await resumo_dia.resumo(usuario.tenant_id)


@app.get("/api/avisos")
async def listar_avisos(status: str | None = "pendente", usuario: Usuario = Depends(usuario_com_escritorio)):
    return await avisos.listar(usuario.tenant_id, status or None)


@app.post("/api/avisos/gerar")
async def gerar_avisos(usuario: Usuario = Depends(usuario_com_escritorio)):
    return await avisos.gerar(usuario.tenant_id, usuario.nome_escritorio)


@app.patch("/api/avisos/{aviso_id}")
async def editar_aviso(aviso_id: str, dados: AvisoEdicao, usuario: Usuario = Depends(usuario_com_escritorio)):
    aviso = await avisos.atualizar(usuario.tenant_id, aviso_id, dados.model_dump())
    if not aviso:
        raise HTTPException(404, "Aviso não encontrado.")
    return aviso


@app.post("/api/avisos/enviar-email")
async def enviar_avisos_email(dados: EnvioAvisos, usuario: Usuario = Depends(usuario_com_escritorio)):
    try:
        return await avisos.enviar_por_email(usuario.tenant_id, usuario.id, dados.ids)
    except avisos.GmailDesconectado as erro:
        raise HTTPException(409, str(erro)) from erro


@app.post("/api/chat")
async def chat(
    dados: ChatRequest,
    usuario: Usuario = Depends(usuario_com_escritorio),
    eng: ReceitaEngine = Depends(engine),
):
    try:
        conversa = await agente.obter_conversa(dados.conversa_id, usuario)
    except PermissionError as erro:
        raise HTTPException(403, str(erro)) from erro
    return StreamingResponse(
        agente.responder(conversa, dados.mensagem, dados.simulacao_id, eng, dados.oculta),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def _conexoes(conversa_id: str, usuario: Usuario) -> composio_tools.ConexoesConversa:
    try:
        conversa = await agente.obter_conversa(conversa_id, usuario)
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
