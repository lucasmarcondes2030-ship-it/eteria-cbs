"""Gera o índice das normas federais do acervo ctresb/leis usado pela ferramenta consultar_lei.

Uso (na raiz do projeto; o token evita o limite de 60 chamadas por hora da API do GitHub):
    GITHUB_TOKEN=$(gh auth token) python -m scripts.indexar_acervo

Saída: backend/dados/indice_acervo.json.gz, no formato
    {"tipo": {"numero": ["AAAA/arquivo.md", ...]}}
"""
import gzip
import json
import os
import re
from datetime import date
from pathlib import Path

import httpx

REPO = "ctresb/leis"
API = f"https://api.github.com/repos/{REPO}"
SAIDA = Path("backend/dados/indice_acervo.json.gz")

# tipo usado pela ferramenta -> pasta em federal/
PASTAS = {
    "lei": "leis-ordinarias",
    "lei_complementar": "leis-complementares",
    "emenda_constitucional": "emendas-constitucionais",
    "decreto_lei": "decretos-lei",
    "medida_provisoria": "medidas-provisorias",
    "decreto": "decretos",
    "lei_delegada": "leis-delegadas",
}
ARQUIVO = re.compile(r"^[a-z]+-(?P<numero>[0-9][0-9.\-]*?)-(?P<ano>\d{4})-\d{2}-\d{2}(?:-[^/]*)?\.md$")


def _arvore(cliente: httpx.Client, sha: str, recursiva: bool) -> dict:
    resposta = cliente.get(f"{API}/git/trees/{sha}", params={"recursive": "1"} if recursiva else None)
    resposta.raise_for_status()
    return resposta.json()


def _arquivos(cliente: httpx.Client, sha: str) -> list[str]:
    """Caminhos .md da pasta; se a árvore vier cortada, lista ano a ano."""
    arvore = _arvore(cliente, sha, recursiva=True)
    if not arvore.get("truncated"):
        return [i["path"] for i in arvore["tree"] if i["type"] == "blob" and i["path"].endswith(".md")]
    caminhos = []
    for ano in (i for i in _arvore(cliente, sha, recursiva=False)["tree"] if i["type"] == "tree"):
        sub = _arvore(cliente, ano["sha"], recursiva=True)
        caminhos += [f"{ano['path']}/{i['path']}" for i in sub["tree"] if i["type"] == "blob" and i["path"].endswith(".md")]
    return caminhos


def indexar() -> None:
    cabecalhos = {"Accept": "application/vnd.github+json"}
    if os.environ.get("GITHUB_TOKEN"):
        cabecalhos["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
    indice: dict[str, dict[str, list[str]]] = {}
    with httpx.Client(timeout=120, headers=cabecalhos) as cliente:
        federal = {i["name"]: i["sha"] for i in cliente.get(f"{API}/contents/federal").raise_for_status().json()}
        for tipo, pasta in PASTAS.items():
            por_numero: dict[str, list[str]] = {}
            for caminho in _arquivos(cliente, federal[pasta]):
                achado = ARQUIVO.match(caminho.rsplit("/", 1)[-1])
                if achado:
                    numero = achado["numero"].replace(".", "")
                    por_numero.setdefault(numero, []).append(caminho)
            indice[tipo] = por_numero
            print(f"{tipo}: {sum(map(len, por_numero.values())):,} normas")
    SAIDA.parent.mkdir(parents=True, exist_ok=True)
    dados = {"gerado_em": date.today().isoformat(), "repositorio": REPO, "tipos": indice}
    SAIDA.write_bytes(gzip.compress(json.dumps(dados, separators=(",", ":")).encode()))
    print(f"{SAIDA}: {SAIDA.stat().st_size / 1024:,.0f} KB")


if __name__ == "__main__":
    indexar()
