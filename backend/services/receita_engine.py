"""Cliente da calculadora oficial da Receita Federal (calculadora-rtc-regime-regular).

A calculadora roda no mesmo contêiner, na porta 8080. Este módulo traduz a nota extraída
pelo OCR para o formato de operação da calculadora e resume o resultado.
"""
import asyncio
import re
import unicodedata
import uuid
from datetime import date

import httpx

from backend.config import get_settings
from backend.schemas.fiscal_schema import ClassificacaoItem, NotaFiscalSchema, TributosCalculados

ESTADOS_CALCULADOS = {"CALCULADO", "CALCULO_SIMULADO"}


def _parece_json(resposta: httpx.Response) -> bool:
    try:
        resposta.json()
        return True
    except ValueError:
        return False


def _json(resposta: httpx.Response, onde: str):
    try:
        return resposta.json()
    except ValueError as erro:
        trecho = " ".join(resposta.text.split())[:160]
        raise ErroCalculadora(
            f"A calculadora da Receita respondeu fora do formato em {onde} ({resposta.status_code}): {trecho or 'resposta vazia'}"
        ) from erro


class ErroCalculadora(Exception):
    pass


def _normalizar(texto: str) -> str:
    sem_acento = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    return " ".join(sem_acento.upper().replace("-", " ").split())


def _num(valor) -> float:
    try:
        return float(valor)
    except (TypeError, ValueError):
        return 0.0


class ReceitaEngine:
    def __init__(self, cliente: httpx.AsyncClient | None = None):
        self.base = get_settings().receita_calc_internal_url.rstrip("/")
        self.cliente = cliente or httpx.AsyncClient(timeout=30)
        self._ufs: dict[str, int] | None = None
        self._municipios: dict[str, dict[str, int]] = {}

    async def _pedir(self, metodo: str, caminho: str, **kwargs) -> httpx.Response:
        """Chama a calculadora e tenta mais uma vez quando a Receita devolve erro passageiro (429, 5xx)
        ou uma página que não é JSON (bloqueio ou manutenção do servidor piloto)."""
        resposta = None
        for tentativa in range(2):
            resposta = await self.cliente.request(metodo, f"{self.base}{caminho}", **kwargs)
            passageiro = resposta.status_code == 429 or resposta.status_code >= 500 or not _parece_json(resposta)
            if not passageiro or tentativa == 1:
                return resposta
            await asyncio.sleep(1.5)
        return resposta

    async def _get(self, caminho: str, **params):
        resposta = await self._pedir("GET", caminho, params=params)
        if resposta.status_code >= 400:
            raise ErroCalculadora(f"GET {caminho} falhou ({resposta.status_code}): {resposta.text[:300]}")
        return _json(resposta, caminho)

    async def saudavel(self) -> bool:
        try:
            url = get_settings().receita_calc_health_url
            resposta = await self.cliente.get(url, timeout=5)
            # A calculadora local responde {"status":"UP"}; a online é checada pela rota de versão.
            return resposta.status_code == 200 and ("/health" not in url or "UP" in resposta.text)
        except httpx.HTTPError:
            return False

    # Dados abertos ---------------------------------------------------------------

    async def codigo_uf(self, sigla: str) -> int:
        if self._ufs is None:
            self._ufs = {uf["sigla"]: uf["codigo"] for uf in await self._get("/dados-abertos/ufs")}
        codigo = self._ufs.get(sigla.upper())
        if codigo is None:
            raise ErroCalculadora(f"UF desconhecida: {sigla}")
        return codigo

    async def codigo_municipio(self, uf: str, nome: str) -> int:
        if re.fullmatch(r"\d{7}", nome or ""):
            return int(nome)  # XML de NFS-e já traz o código IBGE
        uf = uf.upper()
        if uf not in self._municipios:
            lista = await self._get("/dados-abertos/ufs/municipios", siglaUf=uf)
            self._municipios[uf] = {_normalizar(m["nome"]): m["codigo"] for m in lista}
        codigo = self._municipios[uf].get(_normalizar(nome))
        if codigo is None:
            raise ErroCalculadora(f"Município não encontrado na base da Receita: {nome}/{uf}")
        return codigo

    async def aliquotas_referencia(self, uf: str, codigo_municipio: int, data: date) -> dict[str, float]:
        """Alíquotas nominais de CBS, IBS estadual e IBS municipal para a data informada."""

        def escolher(resultado: dict) -> float:
            propria = resultado.get("aliquotaPropria")
            return _num(propria if propria is not None else resultado.get("aliquotaReferencia"))

        dia = data.isoformat()
        uniao = await self._get("/dados-abertos/aliquota-uniao", data=dia)
        estadual = await self._get("/dados-abertos/aliquota-uf", codigoUf=await self.codigo_uf(uf), data=dia)
        municipal = await self._get("/dados-abertos/aliquota-municipio", codigoMunicipio=codigo_municipio, data=dia)
        return {"cbs": escolher(uniao), "ibsEstadual": escolher(estadual), "ibsMunicipal": escolher(municipal)}

    async def consultar_classificacao(self, c_class_trib: str, data: date) -> dict:
        return await self._get(
            f"/dados-abertos/classificacoes-tributarias/cbs-ibs/class-trib/{c_class_trib}", data=data.isoformat()
        )

    async def fator_base_unificada(self, nota: NotaFiscalSchema, ano: int) -> tuple[float, list[str]]:
        """Proporção entre a base unificada oficial e o valor dos produtos.

        A calculadora calcula a base da nota inteira; a proporção é aplicada a cada item.
        """
        t = nota.totais
        if nota.tipo_documento not in ("NF-e", "NFC-e") or t.valor_produtos <= 0:
            return 1.0, []
        payload = {
            "anoFatoGerador": ano,
            "tipoDocumento": 65 if nota.tipo_documento == "NFC-e" else 55,
            "natureza": "bem",
            "vProd": t.valor_produtos,
            "vFrete": t.valor_frete,
            "vSeg": t.valor_seguro,
            "vOutro": t.valor_outros,
            "vDesc": t.valor_desconto,
            "vPIS": t.valor_pis,
            "vCOFINS": t.valor_cofins,
            "vICMS": t.valor_icms,
        }
        resposta = await self._pedir("POST", "/base-calculo/base-calculo-unificada", json=payload)
        if resposta.status_code >= 400 or not _parece_json(resposta):
            return 1.0, [f"Base unificada indisponível ({resposta.status_code}); usado o valor do item."]
        dados = resposta.json()
        return _num(dados.get("baseRG")) / t.valor_produtos, list(dados.get("avisos", []))

    # Cálculo -----------------------------------------------------------------------

    async def calcular(
        self,
        nota: NotaFiscalSchema,
        ano: int,
        classificacoes: list[ClassificacaoItem] | None = None,
    ) -> TributosCalculados:
        # O IBS segue o destino: usa o local do destinatário e, na falta dele, o do emitente.
        local = nota.destinatario if nota.destinatario.uf and nota.destinatario.municipio else nota.emitente
        if not (local.uf and local.municipio):
            raise ErroCalculadora("A nota não informa UF e município do destinatário nem do emitente.")
        if not nota.itens:
            raise ErroCalculadora("A nota não tem itens para calcular.")

        data_fato = date(ano, 1, 15)
        municipio = await self.codigo_municipio(local.uf, local.municipio)
        fator, avisos = await self.fator_base_unificada(nota, ano)
        # Até 2026 a calculadora proíbe alíquotas informadas; a partir de 2027 elas são obrigatórias.
        aliquotas = await self.aliquotas_referencia(local.uf, municipio, data_fato) if ano >= 2027 else None

        por_numero = {c.numero: c for c in classificacoes or []}
        itens = []
        for item in nota.itens:
            classe = por_numero.get(item.numero, ClassificacaoItem(numero=item.numero))
            entrada = {
                "numero": item.numero,
                "cst": classe.cst,
                "cClassTrib": classe.c_class_trib,
                "baseCalculo": round(item.valor_total * fator, 2),
            }
            if item.ncm:
                entrada["ncm"] = item.ncm
            elif item.nbs:
                entrada["nbs"] = item.nbs
            if item.quantidade and item.unidade:
                entrada["quantidade"] = item.quantidade
                entrada["unidade"] = item.unidade.upper()
            if aliquotas:
                entrada["aliquotasNominais"] = aliquotas
            itens.append(entrada)

        operacao = {
            "id": uuid.uuid4().hex,
            "versao": "1.0.0",
            "dhFatoGerador": f"{data_fato.isoformat()}T10:00:00-03:00",
            "municipio": municipio,
            "uf": local.uf.upper(),
            "itens": itens,
        }
        resposta = await self._pedir("POST", "/observabilidade/regime-geral", json=operacao)
        if resposta.status_code >= 400:
            raise ErroCalculadora(f"Calculadora recusou a operação ({resposta.status_code}): {resposta.text[:500]}")
        aviso_simulado = resposta.headers.get("x-warning-dados-simulados")
        if aviso_simulado:
            # A calculadora manda só um código; o texto explica ao contador o que ele significa.
            avisos.append(
                f"Cálculo simulado pela Receita com alíquotas de referência, ainda não definitivas (aviso {aviso_simulado})."
            )
        return self._resumir(_json(resposta, "regime-geral"), avisos, bool(aviso_simulado))

    @staticmethod
    def _resumir(dados: dict, avisos: list[str], simulado: bool) -> TributosCalculados:
        ibs_uf = ibs_mun = 0.0
        calculados = 0
        erros = []
        for objeto in dados.get("objetos", []):
            if objeto.get("estadoItem") not in ESTADOS_CALCULADOS:
                erros.append({"item": objeto.get("nObj"), "estado": objeto.get("estadoItem"), "erros": objeto.get("erros", [])})
                continue
            calculados += 1
            grupo = objeto.get("tribCalc", {}).get("IBSCBS", {}).get("gIBSCBS", {})
            ibs_uf += _num(grupo.get("gIBSUF", {}).get("vIBSUF"))
            ibs_mun += _num(grupo.get("gIBSMun", {}).get("vIBSMun"))

        total = dados.get("total", {}).get("tribCalc", {})
        ibscbs = total.get("IBSCBSTot", {})
        base = _num(ibscbs.get("vBCIBSCBS"))
        cbs = _num(ibscbs.get("gCBS", {}).get("vCBS"))
        ibs = _num(ibscbs.get("gIBS", {}).get("vIBS"))
        return TributosCalculados(
            base_calculo=base,
            cbs=cbs,
            ibs_estadual=round(ibs_uf, 2),
            ibs_municipal=round(ibs_mun, 2),
            ibs=ibs,
            imposto_seletivo=_num(total.get("ISTot", {}).get("vIS")),
            aliquota_efetiva_cbs=round(cbs / base * 100, 4) if base else 0.0,
            aliquota_efetiva_ibs=round(ibs / base * 100, 4) if base else 0.0,
            itens_calculados=calculados,
            itens_com_erro=erros,
            avisos=avisos,
            simulado=simulado,
        )
