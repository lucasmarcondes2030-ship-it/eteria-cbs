"""Modelos dos documentos fiscais extraídos pelo OCR e dos resultados de simulação."""
from typing import Literal, Optional

from pydantic import BaseModel, Field


class Participante(BaseModel):
    cnpj_cpf: Optional[str] = Field(None, description="CNPJ ou CPF apenas com dígitos")
    razao_social: Optional[str] = None
    uf: Optional[str] = Field(None, description="Sigla da UF com duas letras, por exemplo SP")
    municipio: Optional[str] = Field(None, description="Nome do município, sem a UF")


class ItemNota(BaseModel):
    numero: int = Field(description="Número sequencial do item na nota, começando em 1")
    descricao: str
    ncm: Optional[str] = Field(None, description="NCM com 8 dígitos, apenas números, para mercadorias")
    nbs: Optional[str] = Field(None, description="NBS com 9 dígitos, apenas números, para serviços")
    cfop: Optional[str] = None
    cst_icms: Optional[str] = Field(None, description="CST ou CSOSN do ICMS impresso no item")
    unidade: Optional[str] = None
    quantidade: Optional[float] = None
    valor_unitario: Optional[float] = None
    valor_total: float = Field(description="Valor total do item em reais")
    aliquota_icms: Optional[float] = Field(None, description="Alíquota de ICMS do item em porcentagem")
    valor_icms: Optional[float] = None
    aliquota_ipi: Optional[float] = None
    valor_ipi: Optional[float] = None


class TotaisNota(BaseModel):
    valor_produtos: float = 0.0
    valor_servicos: float = 0.0
    valor_frete: float = 0.0
    valor_seguro: float = 0.0
    valor_desconto: float = 0.0
    valor_outros: float = 0.0
    valor_icms: float = 0.0
    valor_icms_st: float = 0.0
    valor_ipi: float = 0.0
    valor_pis: float = 0.0
    valor_cofins: float = 0.0
    valor_iss: float = 0.0
    valor_total_nota: float = 0.0


class NotaFiscalSchema(BaseModel):
    """Estrutura que o Gemini preenche a partir de uma DANFE ou NFS-e."""

    tipo_documento: Literal["NF-e", "NFC-e", "NFS-e", "outro"] = "NF-e"
    numero: Optional[str] = None
    serie: Optional[str] = None
    chave_acesso: Optional[str] = Field(None, description="Chave de acesso com 44 dígitos")
    data_emissao: Optional[str] = Field(None, description="Data de emissão no formato AAAA-MM-DD")
    natureza_operacao: Optional[str] = None
    emitente: Participante = Participante()
    destinatario: Participante = Participante()
    itens: list[ItemNota] = []
    totais: TotaisNota = TotaisNota()


class ClassificacaoItem(BaseModel):
    """Classificação tributária da reforma para um item. Sem ela, usa tributação integral."""

    numero: int
    cst: str = "000"
    c_class_trib: str = "000001"


class SimulacaoRequest(BaseModel):
    nota: NotaFiscalSchema
    nome_arquivo: str = "nota.pdf"
    ano_fato_gerador: int = Field(2027, ge=2026, le=2033)
    credito_presumido: float = Field(0.0, ge=0)
    classificacoes: list[ClassificacaoItem] = []
    # Caminho do arquivo original no bucket, devolvido por /api/ocr-nota.
    arquivo_path: Optional[str] = None


class TributosCalculados(BaseModel):
    base_calculo: float = 0.0
    cbs: float = 0.0
    ibs_estadual: float = 0.0
    ibs_municipal: float = 0.0
    ibs: float = 0.0
    imposto_seletivo: float = 0.0
    aliquota_efetiva_cbs: float = 0.0
    aliquota_efetiva_ibs: float = 0.0
    itens_calculados: int = 0
    itens_com_erro: list[dict] = []
    avisos: list[str] = []
    simulado: bool = False


class SplitPaymentResultado(BaseModel):
    valor_faturado: float
    retencao_bruta: float
    credito_presumido: float
    retencao_imediata: float
    valor_depositado_fornecedor: float
    percentual_impacto_caixa: float
    dias_float_modelo_atual: int
    custo_capital_giro_estimado: float


class SimulacaoResponse(BaseModel):
    simulacao_id: Optional[str] = None
    nota: NotaFiscalSchema
    tributos_atuais: dict
    tributos_reforma: TributosCalculados
    split_payment: SplitPaymentResultado
