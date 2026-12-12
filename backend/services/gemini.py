"""Gemini: leitura de notas fiscais, embeddings da base legal e sugestões de próxima pergunta."""
import json

from google import genai
from google.genai import types

from backend.config import get_settings
from backend.schemas.fiscal_schema import NotaFiscalSchema

TIPOS_ACEITOS = {"application/pdf", "image/png", "image/jpeg", "image/jpg", "image/webp"}
TAMANHO_MAXIMO = 20 * 1024 * 1024

PROMPT_NOTA = (
    "Extraia os dados deste documento fiscal brasileiro (DANFE de NF-e, NFC-e ou NFS-e). "
    "Copie apenas o que está impresso: não invente valores. Campos ausentes ficam nulos. "
    "Valores monetários em reais como número decimal com ponto. CNPJ, CPF, NCM e NBS só com dígitos. "
    "Liste todos os itens na ordem da nota."
)

_cliente: genai.Client | None = None


def cliente() -> genai.Client:
    global _cliente
    if _cliente is None:
        _cliente = genai.Client(api_key=get_settings().gemini_api_key)
    return _cliente


class ErroLeitura(Exception):
    pass


async def extrair_nota(conteudo: bytes, content_type: str) -> NotaFiscalSchema:
    if content_type not in TIPOS_ACEITOS:
        raise ErroLeitura(f"Formato não suportado: {content_type}. Envie PDF, PNG, JPEG ou WEBP.")
    if len(conteudo) > TAMANHO_MAXIMO:
        raise ErroLeitura("Arquivo maior que 20 MB.")

    resposta = await cliente().aio.models.generate_content(
        model=get_settings().modelo_extracao,
        contents=[types.Part.from_bytes(data=conteudo, mime_type=content_type), PROMPT_NOTA],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_json_schema=NotaFiscalSchema.model_json_schema(),
        ),
    )
    if not resposta.text:
        raise ErroLeitura("A leitura não retornou dados para este documento.")
    try:
        return NotaFiscalSchema.model_validate_json(resposta.text)
    except ValueError as erro:
        raise ErroLeitura(f"Dados extraídos fora do formato esperado: {erro}") from erro


async def transcrever_pdf(conteudo: bytes) -> str:
    """Texto integral de um PDF da base legal, preservando a numeração dos artigos."""
    resposta = await cliente().aio.models.generate_content(
        model=get_settings().modelo_extracao,
        contents=[
            types.Part.from_bytes(data=conteudo, mime_type="application/pdf"),
            "Transcreva o texto integral deste documento, sem resumir nem comentar. "
            "Mantenha cada artigo começando em linha própria (por exemplo, 'Art. 12.').",
        ],
    )
    return resposta.text or ""


async def gerar_embeddings(textos: list[str]) -> list[list[float]]:
    settings = get_settings()
    resposta = await cliente().aio.models.embed_content(
        model=settings.modelo_embed,
        contents=textos,
        config=types.EmbedContentConfig(output_dimensionality=settings.dimensao_embed),
    )
    return [e.values for e in resposta.embeddings]


async def sugerir_perguntas(pergunta: str, resposta: str) -> list[str]:
    """Três próximas perguntas curtas, para manter o contador engajado na conversa."""
    try:
        r = await cliente().aio.models.generate_content(
            model=get_settings().modelo_rapido,
            contents=f"Pergunta do contador: {pergunta}\n\nResposta do assistente: {resposta[:3000]}",
            config=types.GenerateContentConfig(
                system_instruction=(
                    "Sugira 3 próximas perguntas curtas (até 60 caracteres), em português, que o contador "
                    "faria ao assistente de reforma tributária depois desta troca."
                ),
                response_mime_type="application/json",
                response_json_schema={"type": "array", "items": {"type": "string"}, "maxItems": 3},
            ),
        )
        itens = json.loads(r.text or "[]")
        return [s for s in itens if isinstance(s, str)][:3]
    except Exception:
        return []
