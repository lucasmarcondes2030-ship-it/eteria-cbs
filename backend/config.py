"""Configuração central do Eteria CBS, lida das variáveis de ambiente."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

# Ambiente piloto oficial da calculadora da Receita, o mesmo que o repositório da Receita consulta.
CALCULADORA_ONLINE = "https://piloto-cbs.tributos.gov.br/servico/calculadora-consumo/api/calculadora"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", ".env.local"), extra="ignore")

    gemini_api_key: str = ""
    composio_api_key: str = ""
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    # Conexão direta ao Postgres do Supabase, usada pelo Agno para histórico e memória do Dimy
    # (Project Settings → Database → Connection string, modo Session, porta 5432).
    # Vazia, o Agno usa um SQLite local, que se perde quando o servidor reinicia.
    supabase_db_url: str = ""

    # true: calculadora em Java no mesmo contêiner; false: versão online oficial da Receita.
    calculadora_local: bool = True
    # Vazias, as URLs seguem o modo acima (ver model_post_init).
    receita_calc_internal_url: str = ""
    receita_calc_health_url: str = ""

    app_base_url: str = "http://localhost:10000"
    environment: str = "development"

    # Só Gemini: conversa com ferramentas, leitura de notas, embeddings e sugestões.
    modelo_chat: str = "gemini-3.8-flash"
    modelo_extracao: str = "gemini-3.8-flash"
    modelo_rapido: str = "gemini-3.5-flash-lite"
    # Quantas trocas anteriores da conversa o Dimy relê a cada pergunta.
    historico_trocas: int = 10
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

    # Carteira de clientes: teto anual do MEI e limite do nanoempreendedor (50% do teto), dispensado
    # do CNPJ da pessoa física. Valores em conferência: mude aqui se a lei mudar.
    teto_mei: float = 81000.0
    limite_nanoempreendedor: float = 40500.0

    # Taxa mensal usada para estimar o custo de capital de giro do Split Payment (CDI aproximado).
    taxa_capital_giro_mensal: float = 1.0

    def model_post_init(self, _contexto) -> None:
        if self.calculadora_local:
            base, saude = "http://127.0.0.1:8080/api/calculadora", "http://127.0.0.1:9101/health"
        else:
            base = CALCULADORA_ONLINE
            saude = f"{CALCULADORA_ONLINE}/dados-abertos/versao"
        self.receita_calc_internal_url = self.receita_calc_internal_url or base
        self.receita_calc_health_url = self.receita_calc_health_url or saude


@lru_cache
def get_settings() -> Settings:
    return Settings()
