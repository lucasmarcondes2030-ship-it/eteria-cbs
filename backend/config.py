"""Configuração central do Eteria CBS, lida das variáveis de ambiente."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", ".env.local"), extra="ignore")

    anthropic_api_key: str = ""
    gemini_api_key: str = ""
    composio_api_key: str = ""
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""

    # A calculadora da Receita responde em /api/calculadora; a saúde fica na porta de gestão.
    receita_calc_internal_url: str = "http://127.0.0.1:8080/api/calculadora"
    receita_calc_health_url: str = "http://127.0.0.1:9101/health"

    app_base_url: str = "http://localhost:10000"
    environment: str = "development"

    # Claude conversa e usa as ferramentas; Gemini lê notas, gera embeddings e sugestões.
    modelo_chat: str = "claude-opus-5-5"
    esforco_chat: str = "medium"
    modelo_extracao: str = "gemini-3.8-flash"
    modelo_rapido: str = "gemini-3.5-flash-lite"
    modelo_embed: str = "gemini-embedding-2"
    # Precisa ser igual à dimensão da coluna embedding em documentos_fiscais_rag.
    dimensao_embed: int = 1536

    # Apps liberados pela Composio: só ferramentas conhecidas de produtividade.
    composio_toolkits: list[str] = [
        "gmail",
        "googlecalendar",
        "googledrive",
        "googledocs",
        "googlesheets",
        "googlemeet",
        "outlook",
        "microsoft_teams",
        "one_drive",
        "slack",
        "notion",
        "hubspot",
    ]

    # Taxa mensal usada para estimar o custo de capital de giro do Split Payment (CDI aproximado).
    taxa_capital_giro_mensal: float = 1.0


@lru_cache
def get_settings() -> Settings:
    return Settings()
