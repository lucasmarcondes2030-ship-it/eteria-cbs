"""Modelos de entrada do chat e das integrações da Composio."""
import re
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator


class ChatRequest(BaseModel):
    conversa_id: str = Field(min_length=8, max_length=64)
    mensagem: str = Field(min_length=1, max_length=4000)
    simulacao_id: Optional[str] = None
    # Mensagem automática (por exemplo, depois de uma simulação): não aparece como fala do usuário.
    oculta: bool = False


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

    @field_validator("senha")
    @classmethod
    def senha_segura(cls, senha: str) -> str:
        # As mesmas regras mostradas no formulário.
        regras = [
            (r"[a-z]", "uma letra minúscula"),
            (r"[A-Z]", "uma letra maiúscula"),
            (r"[0-9]", "um número"),
            (r"[^A-Za-z0-9]", "um símbolo"),
        ]
        faltando = [texto for padrao, texto in regras if not re.search(padrao, senha)]
        if faltando:
            raise ValueError("A senha precisa ter " + ", ".join(faltando) + ".")
        return senha


class EscritorioRequest(BaseModel):
    nome_escritorio: str = Field(min_length=2, max_length=200)
    cnpj: str = Field(min_length=14, max_length=18)
