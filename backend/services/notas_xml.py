"""Leitura de XML de notas fiscais, sem IA: campos exatos, mais rápido e sem custo de modelo.

Formatos aceitos:
- NF-e e NFC-e (nfeProc / NFe, modelos 55 e 65).
- NFS-e do padrão nacional (NFSe / infNFSe com a DPS).
- NFS-e municipal no padrão ABRASF (CompNfse / Nfse / InfNfse), em melhor esforço.
"""
import re
import xml.etree.ElementTree as ET
from typing import Iterable

from backend.schemas.fiscal_schema import ItemNota, NotaFiscalSchema, Participante, TotaisNota

# Código IBGE da UF (dois primeiros dígitos do código do município).
UF_POR_CODIGO = {
    "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
    "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA",
    "31": "MG", "32": "ES", "33": "RJ", "35": "SP",
    "41": "PR", "42": "SC", "43": "RS",
    "50": "MS", "51": "MT", "52": "GO", "53": "DF",
}  # fmt: skip


class ErroXml(Exception):
    pass


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _achar(el: ET.Element | None, *caminho: str) -> ET.Element | None:
    """Primeiro descendente que segue o caminho de nomes locais, ignorando namespaces."""
    atual = el
    for nome in caminho:
        if atual is None:
            return None
        atual = next((e for e in atual.iter() if e is not atual and _local(e.tag) == nome), None)
    return atual


def _todos(el: ET.Element | None, nome: str) -> Iterable[ET.Element]:
    return [] if el is None else [e for e in el.iter() if _local(e.tag) == nome]


def _txt(el: ET.Element | None, *caminho: str) -> str | None:
    alvo = _achar(el, *caminho) if caminho else el
    if alvo is None or alvo.text is None:
        return None
    return alvo.text.strip() or None


def _num(el: ET.Element | None, *caminho: str) -> float:
    try:
        return float(_txt(el, *caminho) or 0)
    except ValueError:
        return 0.0


def _primeiro(*elementos: ET.Element | None) -> ET.Element | None:
    """Elemento XML sem filhos é falso em Python: compara com None, não com or."""
    return next((e for e in elementos if e is not None), None)


def _documento(el: ET.Element | None) -> str | None:
    return _txt(el, "CNPJ") or _txt(el, "CPF") or _txt(el, "Cnpj") or _txt(el, "Cpf")


def _data(texto: str | None) -> str | None:
    return texto[:10] if texto and re.match(r"\d{4}-\d{2}-\d{2}", texto) else None


def _local_por_ibge(codigo: str | None) -> tuple[str | None, str | None]:
    """UF e código IBGE (o cálculo aceita o código no lugar do nome do município)."""
    if not codigo or not re.fullmatch(r"\d{7}", codigo):
        return None, None
    return UF_POR_CODIGO.get(codigo[:2]), codigo


def ler(conteudo: bytes) -> NotaFiscalSchema:
    try:
        raiz = ET.fromstring(conteudo)
    except ET.ParseError as erro:
        raise ErroXml(f"XML inválido: {erro}") from erro

    if _achar(raiz, "infNFe") is not None or _local(raiz.tag) == "infNFe":
        return _nfe(raiz)
    if _achar(raiz, "infNFSe") is not None or _local(raiz.tag) == "infNFSe":
        return _nfse_nacional(raiz)
    if _achar(raiz, "InfNfse") is not None or _local(raiz.tag) == "InfNfse":
        return _nfse_abrasf(raiz)
    raise ErroXml("Formato de XML não reconhecido. Envie o XML de NF-e, NFC-e ou NFS-e.")


def _nfe(raiz: ET.Element) -> NotaFiscalSchema:
    inf = raiz if _local(raiz.tag) == "infNFe" else _achar(raiz, "infNFe")
    ide = _achar(inf, "ide")
    emit, dest = _achar(inf, "emit"), _achar(inf, "dest")
    chave = _txt(raiz, "chNFe") or (inf.get("Id") or "").removeprefix("NFe") or None

    itens = []
    for det in _todos(inf, "det"):
        prod = _achar(det, "prod")
        icms = _achar(det, "ICMS")
        grupo_icms = next(iter(icms), None) if icms is not None else None  # ICMS00, ICMSSN102...
        itens.append(
            ItemNota(
                numero=int(det.get("nItem") or len(itens) + 1),
                descricao=_txt(prod, "xProd") or "Item",
                ncm=_txt(prod, "NCM"),
                cfop=_txt(prod, "CFOP"),
                cst_icms=_txt(grupo_icms, "CST") or _txt(grupo_icms, "CSOSN"),
                unidade=_txt(prod, "uCom"),
                quantidade=_num(prod, "qCom") or None,
                valor_unitario=_num(prod, "vUnCom") or None,
                valor_total=_num(prod, "vProd"),
                aliquota_icms=_num(grupo_icms, "pICMS") or None,
                valor_icms=_num(grupo_icms, "vICMS") or None,
                aliquota_ipi=_num(det, "pIPI") or None,
                valor_ipi=_num(det, "vIPI") or None,
            )
        )
    tot = _achar(inf, "ICMSTot")
    modelo = _txt(ide, "mod")
    return NotaFiscalSchema(
        tipo_documento="NFC-e" if modelo == "65" else "NF-e",
        numero=_txt(ide, "nNF"),
        serie=_txt(ide, "serie"),
        chave_acesso=chave,
        data_emissao=_data(_txt(ide, "dhEmi") or _txt(ide, "dEmi")),
        natureza_operacao=_txt(ide, "natOp"),
        emitente=Participante(
            cnpj_cpf=_documento(emit), razao_social=_txt(emit, "xNome"), uf=_txt(emit, "UF"), municipio=_txt(emit, "xMun")
        ),
        destinatario=Participante(
            cnpj_cpf=_documento(dest), razao_social=_txt(dest, "xNome"), uf=_txt(dest, "UF"), municipio=_txt(dest, "xMun")
        ),
        itens=itens,
        totais=TotaisNota(
            valor_produtos=_num(tot, "vProd"),
            valor_frete=_num(tot, "vFrete"),
            valor_seguro=_num(tot, "vSeg"),
            valor_desconto=_num(tot, "vDesc"),
            valor_outros=_num(tot, "vOutro"),
            valor_icms=_num(tot, "vICMS"),
            valor_icms_st=_num(tot, "vST"),
            valor_ipi=_num(tot, "vIPI"),
            valor_pis=_num(tot, "vPIS"),
            valor_cofins=_num(tot, "vCOFINS"),
            valor_total_nota=_num(tot, "vNF"),
        ),
    )


def _nfse_nacional(raiz: ET.Element) -> NotaFiscalSchema:
    inf = raiz if _local(raiz.tag) == "infNFSe" else _achar(raiz, "infNFSe")
    dps = _achar(inf, "infDPS")
    prest, toma = _achar(dps, "prest"), _achar(dps, "toma")
    emit = _achar(inf, "emit")
    uf_emit, mun_emit = _local_por_ibge(_txt(emit, "cMun") or _txt(inf, "cLocIncid") or _txt(dps, "cLocEmi"))
    uf_toma, mun_toma = _local_por_ibge(_txt(toma, "cMun"))
    valor = _num(dps, "vServ") or _num(inf, "vLiq")
    serv = _achar(dps, "serv")
    return NotaFiscalSchema(
        tipo_documento="NFS-e",
        numero=_txt(inf, "nNFSe"),
        chave_acesso=(inf.get("Id") or "").removeprefix("NFS") or None,
        data_emissao=_data(_txt(dps, "dhEmi") or _txt(dps, "dCompet")),
        natureza_operacao=_txt(serv, "xDescServ"),
        emitente=Participante(
            cnpj_cpf=_documento(prest) or _documento(emit), razao_social=_txt(emit, "xNome"), uf=uf_emit, municipio=mun_emit
        ),
        destinatario=Participante(cnpj_cpf=_documento(toma), razao_social=_txt(toma, "xNome"), uf=uf_toma, municipio=mun_toma),
        itens=[
            ItemNota(
                numero=1,
                descricao=_txt(serv, "xDescServ") or "Serviço",
                nbs=_txt(serv, "cNBS"),
                valor_total=valor,
            )
        ],
        totais=TotaisNota(valor_servicos=valor, valor_iss=_num(inf, "vISSQN"), valor_total_nota=valor),
    )


def _nfse_abrasf(raiz: ET.Element) -> NotaFiscalSchema:
    inf = raiz if _local(raiz.tag) == "InfNfse" else _achar(raiz, "InfNfse")
    servico = _achar(inf, "Servico")
    valores = _achar(servico, "Valores")
    prestador = _primeiro(_achar(inf, "PrestadorServico"), _achar(inf, "Prestador"))
    tomador = _primeiro(_achar(inf, "TomadorServico"), _achar(inf, "Tomador"))
    uf_p, mun_p = _local_por_ibge(_txt(prestador, "CodigoMunicipio") or _txt(servico, "CodigoMunicipio"))
    uf_t, mun_t = _local_por_ibge(_txt(tomador, "CodigoMunicipio"))
    valor = _num(valores, "ValorServicos")
    return NotaFiscalSchema(
        tipo_documento="NFS-e",
        numero=_txt(inf, "Numero"),
        chave_acesso=_txt(inf, "CodigoVerificacao"),
        data_emissao=_data(_txt(inf, "DataEmissao")),
        natureza_operacao=_txt(servico, "Discriminacao"),
        emitente=Participante(
            cnpj_cpf=_documento(prestador), razao_social=_txt(prestador, "RazaoSocial"), uf=_txt(prestador, "Uf") or uf_p, municipio=mun_p
        ),
        destinatario=Participante(
            cnpj_cpf=_documento(tomador), razao_social=_txt(tomador, "RazaoSocial"), uf=_txt(tomador, "Uf") or uf_t, municipio=mun_t
        ),
        itens=[ItemNota(numero=1, descricao=(_txt(servico, "Discriminacao") or "Serviço")[:300], valor_total=valor)],
        totais=TotaisNota(valor_servicos=valor, valor_iss=_num(valores, "ValorIss"), valor_total_nota=valor),
    )
