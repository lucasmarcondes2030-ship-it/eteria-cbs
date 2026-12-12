"""Modelos de entrada do chat e das integrações da Composio."""
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field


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


class CadastroRequest(BaseModel):
    """Formulário de captação: vira usuário, escritório e lead na tabela auxiliar."""

    nome: str = Field(min_length=2, max_length=120)
    email: EmailStr
    whatsapp: str = Field(min_length=10, max_length=20)
    empresa: str = Field(min_length=2, max_length=200)
    cnpj: Optional[str] = Field(None, max_length=18)
    perfil: Literal["contador", "empresario", "outro"]
    senha: str = Field(min_length=8, max_length=72)
    aceite_contato: bool = False
    origem: dict[str, str] = Field(default_factory=dict)
    # Campo escondido no formulário: pessoas não preenchem, robôs costumam preencher.
    site: str = ""


class EscritorioRequest(BaseModel):
    nome_escritorio: str = Field(min_length=2, max_length=200)
    cnpj: str = Field(min_length=14, max_length=18)
