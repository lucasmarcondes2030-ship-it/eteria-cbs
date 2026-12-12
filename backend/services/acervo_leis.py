"""Consulta pontual de qualquer norma federal no acervo ctresb/leis, sem passar pela base vetorial.

O índice (backend/dados/indice_acervo.json.gz, gerado por scripts/indexar_acervo.py) liga
tipo e número ao arquivo; o texto é lido na hora do raw.githubusercontent.com.
"""
import gzip
import json
import re
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path

import httpx

RAW = "https://raw.githubusercontent.com/ctresb/leis/main"
DADOS = Path(__file__).resolve().parent.parent / "dados"
INDICE = DADOS / "indice_acervo.json.gz"
# No acervo a LC 214/2025 só tem a promulgação das partes vetadas; usamos o texto compilado
# do Planalto, gerado por scripts/baixar_base_legal.py.
LOCAIS = {("lei_complementar", "214"): DADOS / "lc-214-2025-compilada.md.gz"}
PASTAS = {
    "lei": "leis-ordinarias",
    "lei_complementar": "leis-complementares",
    "emenda_constitucional": "emendas-constitucionais",
    "decreto_lei": "decretos-lei",
    "medida_provisoria": "medidas-provisorias",
    "decreto": "decretos",
    "lei_delegada": "leis-delegadas",
}
TIPOS = ["constituicao", *PASTAS]
LIMITE_TEXTO = 8000
_cache: OrderedDict[str, str] = OrderedDict()


class NormaNaoEncontrada(Exception):
    pass


@lru_cache
def _indice() -> dict[str, dict[str, list[str]]]:
    return json.loads(gzip.decompress(INDICE.read_bytes()))["tipos"]


def _caminho(tipo: str, numero: str, ano: int | None) -> str:
    if tipo == "constituicao":
        return "constituicao.md"
    if tipo not in PASTAS:
        raise NormaNaoEncontrada(f"Tipo de norma desconhecido: {tipo}.")
    chave = re.sub(r"[^\d\-]", "", numero or "")
    local = LOCAIS.get((tipo, chave))
    if local and (not ano or ano == 2025):
        return f"local:{local}"
    candidatos = _indice()[tipo].get(chave, [])
    if ano:
        candidatos = [c for c in candidatos if c.startswith(f"{ano}/")]
    if not candidatos:
        raise NormaNaoEncontrada(f"Não encontrei {tipo.replace('_', ' ')} nº {numero}{f' de {ano}' if ano else ''} no acervo.")
    if len(candidatos) > 1:
        anos = ", ".join(c.split("/", 1)[0] for c in candidatos)
        raise NormaNaoEncontrada(f"Há mais de uma norma com esse número (anos: {anos}). Informe o ano.")
    return f"federal/{PASTAS[tipo]}/{candidatos[0]}"


async def _baixar(caminho: str) -> str:
    if caminho.startswith("local:"):
        return gzip.decompress(Path(caminho.removeprefix("local:")).read_bytes()).decode("utf-8")
    if caminho in _cache:
        _cache.move_to_end(caminho)
        return _cache[caminho]
    async with httpx.AsyncClient(timeout=30) as cliente:
        resposta = await cliente.get(f"{RAW}/{caminho}")
    if resposta.status_code == 404:
        raise NormaNaoEncontrada("O arquivo da norma não está disponível no acervo agora.")
    resposta.raise_for_status()
    _cache[caminho] = resposta.text
    if len(_cache) > 40:
        _cache.popitem(last=False)
    return resposta.text


def _cabecalho(texto: str) -> tuple[dict[str, str], str]:
    campos: dict[str, str] = {}
    if texto.startswith("---"):
        fim = texto.index("\n---", 3)
        for linha in texto[3:fim].splitlines():
            if ":" in linha:
                chave, valor = linha.split(":", 1)
                campos[chave.strip()] = valor.strip().strip('"')
        texto = texto[fim + 4 :]
    return campos, texto.strip()


def _artigo(corpo: str, artigo: str) -> str | None:
    """Texto de um artigo (com parágrafos e incisos) até o início do próximo artigo."""
    numero = re.sub(r"(?i)^art(igo)?\.?\s*", "", artigo.strip()).rstrip("º°o.").upper()
    padrao = re.compile(rf"(?m)^\s*\**\s*Art\.\s*{re.escape(numero)}(?:[º°o])?\.?(?![\d\-A-Z])")
    inicio = padrao.search(corpo)
    if not inicio:
        return None
    proximo = re.compile(r"(?m)^\s*\**\s*Art\.\s*\d").search(corpo, inicio.end())
    return corpo[inicio.start() : proximo.start() if proximo else None].strip()


def _trechos_com(corpo: str, termo: str) -> str:
    paragrafos = [p for p in corpo.split("\n\n") if termo.lower() in p.lower()]
    return "\n\n".join(paragrafos[:10])


async def consultar(
    tipo: str, numero: str = "", ano: int | None = None, artigo: str | None = None, termo: str | None = None
) -> dict:
    caminho = _caminho(tipo, numero, ano)
    campos, corpo = _cabecalho(await _baixar(caminho))
    if artigo:
        texto = _artigo(corpo, artigo) or f"Não encontrei o artigo {artigo} nesta norma."
    elif termo:
        texto = _trechos_com(corpo, termo) or f'O termo "{termo}" não aparece nesta norma.'
    else:
        texto = corpo
    cortado = len(texto) > LIMITE_TEXTO
    return {
        "titulo": campos.get("titulo") or ("Constituição Federal de 1988" if tipo == "constituicao" else caminho),
        "ementa": campos.get("ementa"),
        "revogada": campos.get("revogada"),
        "fonte_oficial": campos.get("fonte"),
        "texto": texto[:LIMITE_TEXTO] + ("\n[texto cortado: peça um artigo ou um termo específico]" if cortado else ""),
        "aviso": "Texto do acervo ctresb/leis, convertido de fonte oficial; confira a fonte antes de citar.",
    }
