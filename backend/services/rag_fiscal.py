"""Busca semântica na base legal (LC 214/2025, decretos e notas técnicas) via Supabase pgvector."""
from backend.services.gemini import gerar_embeddings
from backend.services.supabase_db import cliente_servico


async def buscar_legislacao(pergunta: str, limite: int = 5, similaridade_minima: float = 0.60) -> list[dict]:
    [vetor] = await gerar_embeddings([pergunta])
    db = await cliente_servico()
    resposta = await db.rpc(
        "match_documentos_fiscais",
        {"query_embedding": vetor, "match_threshold": similaridade_minima, "match_count": limite},
    ).execute()
    return [
        {
            "titulo": linha["titulo"],
            "trecho": linha["conteudo"],
            "referencia": (linha.get("metadados") or {}).get("referencia"),
            "similaridade": round(linha["similarity"], 3),
        }
        for linha in resposta.data or []
    ]
