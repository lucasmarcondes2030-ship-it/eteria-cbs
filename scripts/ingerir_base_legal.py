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
# Aceita o artigo em negrito do acervo ctresb/leis ("**Art. 1º**") e o texto puro do Planalto.
INICIO_ARTIGO = re.compile(r"(?m)^\s*\**\s*(Art\.\s*\d+[ºo°]?(?:-[A-Z])?)")


async def ler_arquivo(caminho: Path) -> str:
    if caminho.suffix.lower() != ".pdf":
        return caminho.read_text(encoding="utf-8")
    return await transcrever_pdf(caminho.read_bytes())


def dividir(texto: str) -> list[tuple[str, str | None]]:
    """Trechos de até ~1.800 caracteres, cada um com o artigo de onde começa.

    Artigos curtos são agrupados; artigos longos são quebrados por parágrafo, e o pedaço que
    começa no meio de um artigo recebe "(continuação do Art. N)" para não perder o contexto.
    """
    pontos = [m.start() for m in INICIO_ARTIGO.finditer(texto)] or [0]
    if pontos[0] != 0:
        pontos.insert(0, 0)
    blocos = [texto[a:b].strip() for a, b in zip(pontos, pontos[1:] + [len(texto)])]

    trechos: list[tuple[str, str | None]] = []
    atual, artigo_atual = "", None
    for bloco in filter(None, blocos):
        achado = INICIO_ARTIGO.match(bloco)
        artigo = achado.group(1) if achado else None
        partes = [bloco] if len(bloco) <= TAMANHO_TRECHO else bloco.split("\n\n")
        for indice, parte in enumerate(partes):
            if atual and len(atual) + len(parte) > TAMANHO_TRECHO:
                trechos.append((atual, artigo_atual))
                atual = ""
            if not atual:
                artigo_atual = artigo
                if indice > 0 and artigo:
                    parte = f"(continuação do {artigo}) {parte}"
            atual = f"{atual}\n\n{parte}".strip()
    if atual:
        trechos.append((atual, artigo_atual))
    return trechos


async def ingerir(pasta: Path) -> None:
    db = await cliente_servico()
    arquivos = sorted(p for p in pasta.iterdir() if p.suffix.lower() in {".txt", ".md", ".pdf"})
    if not arquivos:
        print(f"Nenhum arquivo .txt, .md ou .pdf em {pasta}")
        return
    for arquivo in arquivos:
        texto = await ler_arquivo(arquivo)
        trechos = dividir(texto)
        primeira = texto.lstrip().splitlines()[0] if texto.strip() else ""
        titulo = primeira.lstrip("# ").strip() if primeira.startswith("#") else arquivo.stem.replace("_", " ")
        # Recarregar um documento substitui a versão anterior em vez de duplicar.
        await db.table("documentos_fiscais_rag").delete().eq("metadados->>arquivo", arquivo.name).execute()
        nome = arquivo.stem.lower()
        tipo = "constituicao" if nome.startswith(("cf", "ec")) else "lei" if nome.startswith(("lc", "lei")) else "nota_tecnica"
        for inicio in range(0, len(trechos), LOTE_EMBEDDINGS):
            lote = trechos[inicio : inicio + LOTE_EMBEDDINGS]
            # O título vai junto no texto do vetor para a busca saber de qual lei é o trecho.
            vetores = await gerar_embeddings([f"{titulo}\n\n{trecho}" for trecho, _ in lote])
            linhas = []
            for (trecho, artigo), vetor in zip(lote, vetores):
                linhas.append(
                    {
                        "titulo": titulo,
                        "tipo_documento": tipo,
                        "conteudo": trecho,
                        "metadados": {"arquivo": arquivo.name, "referencia": artigo},
                        "embedding": vetor,
                    }
                )
            await db.table("documentos_fiscais_rag").insert(linhas).execute()
        print(f"{arquivo.name}: {len(trechos)} trechos")


if __name__ == "__main__":
    asyncio.run(ingerir(Path(sys.argv[1] if len(sys.argv) > 1 else "base_legal")))
