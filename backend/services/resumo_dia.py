"""Resumo do dia do contador: o que fazer hoje, os prazos que chegam e os números da carteira.

Montado por regras fixas a partir da carteira, dos avisos e das notas (sem o modelo), para ser rápido
e conferível. O Dimy usa o mesmo resumo quando o contador pergunta "o que eu faço hoje?".
"""
from datetime import date, datetime, timedelta, timezone

from backend.services import avisos, carteira
from backend.services.supabase_db import cliente_servico

# Brasília não tem horário de verão desde 2019; o servidor roda em UTC.
BRASILIA = timezone(timedelta(hours=-3))
DIAS_SEMANA = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"]
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


def hoje_brasilia() -> date:
    return datetime.now(BRASILIA).date()


def _data_extenso(d: date) -> str:
    texto = f"{DIAS_SEMANA[d.weekday()]}, {d.day} de {MESES[d.month - 1]}"
    return texto[0].upper() + texto[1:]


def _plural(n: int, um: str, varios: str) -> str:
    return f"{n} {um if n == 1 else varios}"


def _prazo(titulo: str, quando: date, hoje: date, detalhe: str) -> dict:
    dias = (quando - hoje).days
    return {
        "titulo": titulo,
        "data": quando.isoformat(),
        "dias": dias,
        "quando": "hoje" if dias == 0 else "amanhã" if dias == 1 else f"em {dias} dias",
        "detalhe": detalhe,
    }


def montar_resumo(clientes: list[dict], lista_avisos: list[dict], notas_semana: list[dict], hoje: date) -> dict:
    """Junta tudo num resumo. Separado da leitura do banco para poder ser testado com dados soltos."""
    categorias: dict[str, list[dict]] = {}
    for c in clientes:
        categorias.setdefault((c.get("triagem") or {}).get("categoria", "sem_dados"), []).append(c)

    def qtd(*nomes: str) -> int:
        return sum(len(categorias.get(n, [])) for n in nomes)

    pendentes = [a for a in lista_avisos if a.get("status") == "pendente"]
    semana = hoje + timedelta(days=7)
    vencendo = [a for a in pendentes if a.get("prazo") and date.fromisoformat(a["prazo"][:10]) <= semana]
    enviados_semana = [
        a for a in lista_avisos
        if a.get("status") == "enviado" and a.get("enviado_em") and a["enviado_em"][:10] >= (hoje - timedelta(days=7)).isoformat()
    ]

    # Avisos que a carteira pede e ainda não foram preparados (qualquer status conta como já preparado).
    existentes = {(a["cliente_id"], a["tipo"], a["referencia"]) for a in lista_avisos}
    a_preparar = sum(
        1 for c in clientes for a in avisos.avisos_do_cliente(c, "", hoje) if (c["id"], a["tipo"], a["referencia"]) not in existentes
    )
    ids_pendentes = {a["cliente_id"] for a in pendentes}
    sem_contato = [
        c for c in clientes if c["id"] in ids_pendentes and not (c.get("email") or "").strip() and not (c.get("telefone") or "").strip()
    ]

    tarefas: list[dict] = []

    def tarefa(chave: str, urgencia: str, texto: str, detalhe: str, acao: str, quantidade: int, pergunta: str | None = None):
        tarefas.append(
            {"id": chave, "urgencia": urgencia, "texto": texto, "detalhe": detalhe, "acao": acao, "quantidade": quantidade, "pergunta": pergunta}
        )

    if vencendo:
        tarefa(
            "avisos_vencendo", "alta",
            f"{_plural(len(vencendo), 'aviso vence', 'avisos vencem')} em até 7 dias",
            "Revise e envie pelo e-mail ou WhatsApp.", "avisos", len(vencendo),
        )
    urgentes = qtd("regularizar", "mei_teto_estourado")
    if urgentes:
        tarefa(
            "clientes_urgentes", "alta",
            f"{_plural(urgentes, 'cliente pede', 'clientes pedem')} ação já",
            "CNPJ irregular ou MEI acima do teto.", "carteira", urgentes,
            "Quais clientes da carteira precisam de ação urgente e o que eu faço com cada um?",
        )
    if a_preparar:
        tarefa(
            "avisos_a_preparar", "media",
            f"{_plural(a_preparar, 'aviso novo', 'avisos novos')} para preparar",
            "A carteira pede avisos que ainda não existem. Clique em Preparar avisos.", "avisos", a_preparar,
        )
    outros_pendentes = len(pendentes) - len(vencendo)
    if outros_pendentes > 0:
        tarefa(
            "avisos_pendentes", "media",
            f"{_plural(outros_pendentes, 'aviso esperando', 'avisos esperando')} envio",
            "Já preparados, falta só revisar e enviar.", "avisos", outros_pendentes,
        )
    if qtd("mei_perto_teto"):
        n = qtd("mei_perto_teto")
        tarefa(
            "mei_perto_teto", "media",
            f"{_plural(n, 'MEI perto', 'MEIs perto')} do teto",
            "Vale planejar antes de passar do limite anual.", "carteira", n,
            "Quais MEIs da carteira estão perto do teto e o que eu recomendo para cada um?",
        )
    if sem_contato:
        tarefa(
            "sem_contato", "media",
            f"{_plural(len(sem_contato), 'cliente', 'clientes')} com aviso e sem e-mail nem telefone",
            "Cadastre um contato na carteira para conseguir enviar.", "carteira", len(sem_contato),
        )
    if qtd("verificar_faturamento"):
        n = qtd("verificar_faturamento")
        tarefa(
            "falta_faturamento", "baixa",
            f"{_plural(n, 'cliente', 'clientes')} sem faturamento informado",
            "Sem ele não dá para saber quem precisa do CNPJ da pessoa física.", "carteira", n,
        )
    if not clientes:
        tarefa(
            "carteira_vazia", "media",
            "Cadastre a sua carteira de clientes",
            "Com os clientes cadastrados, o resumo mostra prazos, avisos e quem precisa de atenção.", "carteira", 0,
        )

    meis = [c for c in clientes if c.get("opcao_mei")]
    prazos: list[dict] = []
    if hoje < avisos.PRAZO_CNPJ_PF and (qtd("cnpj_pf", "verificar_faturamento") or not clientes):
        n = qtd("cnpj_pf")
        prazos.append(
            _prazo(
                "CNPJ da pessoa física obrigatório", avisos.PRAZO_CNPJ_PF, hoje,
                f"{_plural(n, 'cliente precisa', 'clientes precisam')} do cadastro." if n else "Confira quem da carteira precisa.",
            )
        )
    if meis:
        prazos.append(_prazo("DAS do MEI", avisos._proximo_das(hoje), hoje, f"{_plural(len(meis), 'MEI', 'MEIs')} na carteira."))
        if hoje.month <= 5:
            prazos.append(_prazo("Declaração anual do MEI (DASN-SIMEI)", date(hoje.year, 5, 31), hoje, f"Referente a {hoje.year - 1}."))
    prazos.sort(key=lambda p: p["dias"])

    vendas = [n for n in notas_semana if n.get("papel") == "venda"]
    ordem = {"alta": 0, "media": 1, "baixa": 2}
    tarefas.sort(key=lambda t: ordem[t["urgencia"]])
    return {
        "data": hoje.isoformat(),
        "data_extenso": _data_extenso(hoje),
        "tarefas": tarefas,
        "prazos": prazos,
        "numeros": {
            "clientes": len(clientes),
            "meis": len(meis),
            "avisos_pendentes": len(pendentes),
            "avisos_enviados_7d": len(enviados_semana),
            "notas_enviadas_7d": len(notas_semana),
            "vendas_7d": round(sum(float(n.get("valor_total") or 0) for n in vendas), 2),
        },
        "em_dia": not any(t["urgencia"] in ("alta", "media") for t in tarefas),
    }


async def resumo(tenant_id: str, hoje: date | None = None) -> dict:
    hoje = hoje or hoje_brasilia()
    db = await cliente_servico()
    clientes = await carteira.listar(tenant_id)
    lista_avisos = (
        await db.table("avisos_clientes")
        .select("cliente_id, tipo, referencia, status, prazo, enviado_em")
        .eq("tenant_id", tenant_id)
        .limit(5000)
        .execute()
    ).data or []
    desde = datetime.combine(hoje - timedelta(days=7), datetime.min.time(), BRASILIA).isoformat()
    notas_semana = (
        await db.table("notas_clientes")
        .select("papel, valor_total")
        .eq("tenant_id", tenant_id)
        .gte("created_at", desde)
        .limit(5000)
        .execute()
    ).data or []
    return montar_resumo(clientes, lista_avisos, notas_semana, hoje)
