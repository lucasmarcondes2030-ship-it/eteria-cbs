"""Modelos de entrada do chat e das integrações da Composio."""
from typing import Literal, Optional

from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    conversa_id: str = Field(min_length=8, max_length=64)
    mensagem: str = Field(min_length=1, max_length=4000)
    simulacao_id: Optional[str] = None


class AcessoRequest(BaseModel):
    conversa_id: str
    toolkit: str
    acesso: Literal["leitura", "seguro", "total"]


class AtivosRequest(BaseModel):
    conversa_id: str
    toolkits: list[str] = Field(max_length=30)


class EscritorioRequest(BaseModel):
    nome_escritorio: str = Field(min_length=2, max_length=200)
    cnpj: str = Field(min_length=14, max_length=18)
