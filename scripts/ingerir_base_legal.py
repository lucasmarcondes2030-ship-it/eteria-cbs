"""Carrega a base legal na tabela documentos_fiscais_rag.

Uso (na raiz do projeto, com o .env preenchido):
    python -m scripts.ingerir_base_legal base_legal/

Aceita .txt, .md e .pdf (PDF é transcrito pelo Gemini). Cada arquivo vira trechos de até
~1.800 caracteres, cortados preferencialmente no início de um artigo.
"""
import asyncio
import re
import sys
from pathlib import Path

from backend.services.gemini import gerar_embeddings, transcrever_pdf
from backend.services.supabase_db import cliente_servico

TAMANHO_TRECHO = 1800
LOTE_EMBEDDINGS = 32
INICIO_ARTIGO = re.compile(r"(?m)^\s*(Art\.\s*\d+[ºo°]?[-A-Z]*)")


async def ler_arquivo(caminho: Path) -> str:
    if caminho.suffix.lower() != ".pdf":
        return caminho.read_text(encoding="utf-8")
    return await transcrever_pdf(caminho.read_bytes())


def dividir(texto: str) -> list[str]:
    """Agrupa artigos inteiros até o tamanho do trecho; artigos longos são quebrados por parágrafo."""
    pontos = [m.start() for m in INICIO_ARTIGO.finditer(texto)] or [0]
    if pontos[0] != 0:
        pontos.insert(0, 0)
    blocos = [texto[a:b].strip() for a, b in zip(pontos, pontos[1:] + [len(texto)])]

    trechos, atual = [], ""
    for bloco in filter(None, blocos):
        partes = [bloco] if len(bloco) <= TAMANHO_TRECHO else bloco.split("\n\n")
        for parte in partes:
            if atual and len(atual) + len(parte) > TAMANHO_TRECHO:
                trechos.append(atual)
                atual = ""
            atual = f"{atual}\n\n{parte}".strip()
    if atual:
        trechos.append(atual)
    return trechos


async def ingerir(pasta: Path) -> None:
    db = await cliente_servico()
    arquivos = sorted(p for p in pasta.iterdir() if p.suffix.lower() in {".txt", ".md", ".pdf"})
    if not arquivos:
        print(f"Nenhum arquivo .txt, .md ou .pdf em {pasta}")
        return
    for arquivo in arquivos:
        trechos = dividir(await ler_arquivo(arquivo))
        titulo = arquivo.stem.replace("_", " ")
        tipo = "lei" if "lc" in arquivo.stem.lower() or "lei" in arquivo.stem.lower() else "nota_tecnica"
        for inicio in range(0, len(trechos), LOTE_EMBEDDINGS):
            lote = trechos[inicio : inicio + LOTE_EMBEDDINGS]
            vetores = await gerar_embeddings(lote)
            linhas = []
            for trecho, vetor in zip(lote, vetores):
                artigo = INICIO_ARTIGO.search(trecho)
                linhas.append(
                    {
                        "titulo": titulo,
                        "tipo_documento": tipo,
                        "conteudo": trecho,
                        "metadados": {"arquivo": arquivo.name, "referencia": artigo.group(1) if artigo else None},
                        "embedding": vetor,
                    }
                )
            await db.table("documentos_fiscais_rag").insert(linhas).execute()
        print(f"{arquivo.name}: {len(trechos)} trechos")


if __name__ == "__main__":
    asyncio.run(ingerir(Path(sys.argv[1] if len(sys.argv) > 1 else "base_legal")))
