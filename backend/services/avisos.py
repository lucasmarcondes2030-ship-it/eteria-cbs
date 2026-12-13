"""Avisos aos clientes da carteira: regras fixas decidem quem recebe o quê, o texto sai em linguagem
simples e assinado pelo escritório, e o contador revisa antes de enviar.

Nada é enviado sozinho: o envio por e-mail (Gmail do contador, pela Composio) ou WhatsApp (link
com o texto pronto) parte sempre de um clique do contador.
"""
import logging
from datetime import date, datetime, timezone

from backend.config import get_settings
from backend.services import composio_tools
from backend.services.supabase_db import cliente_servico

log = logging.getLogger(__name__)

PRAZO_CNPJ_PF = date(2027, 1, 1)
TIPOS = {
    "cnpj_pf": "CNPJ da pessoa física",
    "pedir_faturamento": "Pedir o faturamento",
    "teto_mei": "Teto do MEI",
    "teto_mei_estourado": "Passou do teto do MEI",
    "regularizar": "Regularizar o CNPJ",
    "das_mei": "DAS do MEI",
    "dasn_simei": "Declaração anual do MEI",
}


def _brl(valor: float) -> str:
    return f"R$ {valor:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _primeiro_nome(nome: str) -> str:
    nome = (nome or "").strip()
    if nome.isupper():
        nome = nome.title()  # "PADARIA SOL LTDA" vira "Padaria Sol Ltda"
    partes = nome.split()
    # Empresa (LTDA, ME, EIRELI) fica com o nome inteiro; pessoa, com o primeiro nome.
    if not partes or any(p.upper().strip(".") in {"LTDA", "ME", "EPP", "EIRELI", "SA", "S/A", "MEI"} for p in partes):
        return nome
    return partes[0].capitalize()


def _proximo_das(hoje: date) -> date:
    """O DAS do MEI vence no dia 20; depois do dia 20, o próximo é o do mês seguinte."""
    if hoje.day <= 20:
        return hoje.replace(day=20)
    ano, mes = (hoje.year + 1, 1) if hoje.month == 12 else (hoje.year, hoje.month + 1)
    return date(ano, mes, 20)


def avisos_do_cliente(cliente: dict, escritorio: str, hoje: date | None = None) -> list[dict]:
    """Avisos que cabem a este cliente agora, conforme a triagem e o calendário do MEI."""
    hoje = hoje or date.today()
    nome = _primeiro_nome(cliente.get("nome") or "")
    assinatura = f"\n\nQualquer dúvida, é só responder.\n{escritorio}"
    categoria = (cliente.get("triagem") or {}).get("categoria")
    teto = get_settings().teto_mei
    valores = [float(v) for v in (cliente.get("faturamento_anual"), cliente.get("faturamento_notas_12m")) if v is not None]
    faturamento = max(valores) if valores else None
    avisos: list[dict] = []

    def aviso(tipo: str, referencia: str, titulo: str, mensagem: str, prazo: date | None = None):
        avisos.append(
            {"tipo": tipo, "referencia": referencia, "titulo": titulo, "mensagem": mensagem + assinatura, "prazo": prazo.isoformat() if prazo else None}
        )

    if categoria == "cnpj_pf" and hoje < PRAZO_CNPJ_PF:
        aviso(
            "cnpj_pf",
            "2027",
            "Cadastro do CNPJ da pessoa física",
            f"Olá, {nome}! Com a Reforma Tributária, a partir de 01/01/2027 quem trabalha como pessoa física "
            "e fatura acima do limite do nanoempreendedor precisa ter o CNPJ da pessoa física (o chamado "
            "\"CNPJ técnico\").\n\nÉ um cadastro gratuito na Receita Federal e não abre empresa: você continua "
            "pessoa física. Podemos fazer isso por você. Pode nos confirmar para seguirmos?",
            PRAZO_CNPJ_PF,
        )
    if categoria == "verificar_faturamento":
        aviso(
            "pedir_faturamento",
            str(hoje.year),
            "Pedido do faturamento dos últimos 12 meses",
            f"Olá, {nome}! Para sabermos se você vai precisar do CNPJ da pessoa física em 2027, precisamos do "
            "seu faturamento dos últimos 12 meses (o total que recebeu pelo seu trabalho). Pode nos enviar?",
        )
    if categoria == "regularizar":
        situacao = cliente.get("situacao_cadastral") or "irregular"
        aviso(
            "regularizar",
            str(hoje.year),
            "Situação do CNPJ",
            f"Olá, {nome}! Vimos que o seu CNPJ está com a situação \"{situacao}\" na Receita Federal. Isso pode "
            "impedir a emissão de notas. Vamos conversar para regularizar?",
        )
    if categoria == "mei_perto_teto" and faturamento:
        aviso(
            "teto_mei",
            f"{hoje.year}-{hoje.month:02d}",
            "Faturamento perto do teto do MEI",
            f"Olá, {nome}! Seu faturamento dos últimos 12 meses está em {_brl(faturamento)}, perto do limite "
            f"do MEI ({_brl(teto)} por ano). Antes de passar desse valor, vale conversarmos para planejar e evitar "
            "cobranças a mais. Podemos marcar uma conversa rápida?",
        )
    if categoria == "mei_teto_estourado" and faturamento:
        aviso(
            "teto_mei_estourado",
            f"{hoje.year}-{hoje.month:02d}",
            "Faturamento acima do teto do MEI",
            f"Olá, {nome}! Seu faturamento dos últimos 12 meses chegou a {_brl(faturamento)}, acima do limite "
            f"do MEI ({_brl(teto)} por ano). Precisamos conversar logo para ver o enquadramento correto da sua "
            "empresa. Quando podemos falar?",
        )
    if cliente.get("opcao_mei") and categoria not in ("regularizar", "sem_dados"):
        vencimento = _proximo_das(hoje)
        aviso(
            "das_mei",
            vencimento.strftime("%Y-%m"),
            f"DAS do MEI vence em {vencimento.strftime('%d/%m')}",
            f"Olá, {nome}! Lembrete: o próximo DAS do MEI vence em {vencimento.strftime('%d/%m')}. "
            "Se precisar da guia, é só pedir que enviamos.",
            vencimento,
        )
        if hoje.month <= 5:
            prazo = date(hoje.year, 5, 31)
            aviso(
                "dasn_simei",
                str(hoje.year),
                "Declaração anual do MEI (DASN-SIMEI)",
                f"Olá, {nome}! A declaração anual do MEI (DASN-SIMEI) referente a {hoje.year - 1} precisa ser "
                f"entregue até {prazo.strftime('%d/%m/%Y')}. Para fazermos, precisamos do total que você faturou "
                f"em {hoje.year - 1}. Pode nos enviar?",
                prazo,
            )
    return avisos


async def nome_escritorio(tenant_id: str) -> str:
    db = await cliente_servico()
    r = await db.table("tenants_contabeis").select("nome_escritorio").eq("id", tenant_id).limit(1).execute()
    return (r.data[0].get("nome_escritorio") if r.data else None) or "Seu escritório contábil"


async def gerar(tenant_id: str, escritorio: str | None = None) -> dict:
    """Cria os avisos que faltam para a carteira inteira. Aviso já criado (mesmo tipo e período) fica como está."""
    from backend.services import carteira  # evita import circular na carga do módulo

    escritorio = escritorio or await nome_escritorio(tenant_id)
    clientes = await carteira.listar(tenant_id)
    linhas = []
    for c in clientes:
        for a in avisos_do_cliente(c, escritorio):
            linhas.append({"tenant_id": tenant_id, "cliente_id": c["id"], **a})
    if not linhas:
        return {"criados": 0, "clientes": len(clientes)}
    db = await cliente_servico()
    resposta = await db.table("avisos_clientes").upsert(
        linhas, on_conflict="cliente_id,tipo,referencia", ignore_duplicates=True
    ).execute()
    return {"criados": len(resposta.data or []), "clientes": len(clientes)}


async def listar(tenant_id: str, status: str | None = "pendente") -> list[dict]:
    db = await cliente_servico()
    consulta = db.table("avisos_clientes").select(
        "id, cliente_id, tipo, referencia, titulo, mensagem, prazo, status, canal, enviado_em, erro_envio, "
        "clientes_escritorio(nome, documento, email, telefone)"
    ).eq("tenant_id", tenant_id)
    if status:
        consulta = consulta.eq("status", status)
    resposta = await consulta.order("prazo", desc=False, nullsfirst=False).limit(500).execute()
    avisos = resposta.data or []
    for a in avisos:
        a["cliente"] = a.pop("clientes_escritorio", None) or {}
        a["tipo_rotulo"] = TIPOS.get(a["tipo"], a["tipo"])
    return avisos


async def atualizar(tenant_id: str, aviso_id: str, mudancas: dict) -> dict | None:
    campos = {k: v for k, v in mudancas.items() if k in ("mensagem", "status", "canal") and v is not None}
    if not campos:
        return None
    if campos.get("status") == "enviado":
        campos["enviado_em"] = datetime.now(timezone.utc).isoformat()
        campos.setdefault("canal", "manual")
        campos["erro_envio"] = None
    campos["atualizado_em"] = datetime.now(timezone.utc).isoformat()
    db = await cliente_servico()
    resposta = await db.table("avisos_clientes").update(campos).eq("id", aviso_id).eq("tenant_id", tenant_id).execute()
    return (resposta.data or [None])[0]


class GmailDesconectado(Exception):
    pass


async def enviar_por_email(tenant_id: str, user_id: str, ids: list[str]) -> dict:
    """Envia pelo Gmail do contador (Composio) os avisos escolhidos. Só roda por clique do contador."""
    avisos = {a["id"]: a for a in await listar(tenant_id, status="pendente") if a["id"] in set(ids)}
    if not avisos:
        return {"enviados": 0, "erros": []}
    conexoes = await composio_tools.abrir_conexoes(user_id)
    estado = {c["slug"]: c for c in await composio_tools.estado_conectores(conexoes)}
    if not estado.get("gmail", {}).get("conectado"):
        raise GmailDesconectado("Conecte o Gmail no botão + da conversa para enviar os avisos pelo seu e-mail.")

    enviados, erros = 0, []
    db = await cliente_servico()
    agora = datetime.now(timezone.utc).isoformat()
    for aviso in avisos.values():
        email = (aviso["cliente"].get("email") or "").strip()
        nome = aviso["cliente"].get("nome") or "cliente"
        if not email:
            erros.append({"id": aviso["id"], "cliente": nome, "erro": "Cliente sem e-mail cadastrado."})
            continue
        try:
            resultado = await conexoes.sessao.execute(
                "GMAIL_SEND_EMAIL",
                arguments={"recipient_email": email, "subject": aviso["titulo"], "body": aviso["mensagem"]},
            )
            falhou = getattr(resultado, "result_type", "") == "failed"
            motivo = getattr(resultado, "error", None)
        except Exception as erro:  # o SDK levanta tipos diferentes conforme a falha
            log.warning("Falha ao enviar o aviso %s", aviso["id"], exc_info=True)
            falhou, motivo = True, str(erro)
        if falhou:
            erros.append({"id": aviso["id"], "cliente": nome, "erro": (motivo or "O Gmail recusou o envio.")[:200]})
            await db.table("avisos_clientes").update({"erro_envio": (motivo or "falha")[:500], "atualizado_em": agora}).eq("id", aviso["id"]).execute()
            continue
        await db.table("avisos_clientes").update(
            {"status": "enviado", "canal": "email", "enviado_em": agora, "erro_envio": None, "atualizado_em": agora}
        ).eq("id", aviso["id"]).execute()
        enviados += 1
    return {"enviados": enviados, "erros": erros}
