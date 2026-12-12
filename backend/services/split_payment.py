"""Cálculo do Split Payment: retenção de CBS e IBS na liquidação e impacto no caixa."""
from backend.schemas.fiscal_schema import SplitPaymentResultado

# No modelo atual, o imposto destacado fica no caixa até o recolhimento (DARF/DARE),
# em média por volta do dia 20 a 30 do mês seguinte. Usamos 25 dias como referência.
DIAS_FLOAT_MODELO_ATUAL = 25


def calcular_split_payment(
    valor_bruto: float,
    aliquota_cbs: float,
    aliquota_ibs: float,
    credito_presumido: float = 0.0,
    taxa_mensal_capital_giro: float = 1.0,
    dias_float: int = DIAS_FLOAT_MODELO_ATUAL,
) -> SplitPaymentResultado:
    """Alíquotas e taxa em porcentagem. Retorna valores em reais, arredondados a centavos."""
    aliquota_total_rtc = aliquota_cbs + aliquota_ibs
    retencao_bruta = valor_bruto * (aliquota_total_rtc / 100)
    retencao_liquida = max(0.0, retencao_bruta - credito_presumido)
    recebimento_imediato_caixa = valor_bruto - retencao_liquida
    impacto = (retencao_liquida / valor_bruto) * 100 if valor_bruto else 0.0
    # Custo de deixar de ter o imposto no caixa durante os dias de float, à taxa informada.
    custo_capital = retencao_liquida * (taxa_mensal_capital_giro / 100) * (dias_float / 30)

    return SplitPaymentResultado(
        valor_faturado=round(valor_bruto, 2),
        retencao_bruta=round(retencao_bruta, 2),
        credito_presumido=round(credito_presumido, 2),
        retencao_imediata=round(retencao_liquida, 2),
        valor_depositado_fornecedor=round(recebimento_imediato_caixa, 2),
        percentual_impacto_caixa=round(impacto, 4),
        dias_float_modelo_atual=dias_float,
        custo_capital_giro_estimado=round(custo_capital, 2),
    )
