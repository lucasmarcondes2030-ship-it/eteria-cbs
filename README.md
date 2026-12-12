# Eteria CBS

Assistente da plataforma Eteria para a Reforma Tributária do consumo (CBS, IBS e Imposto Seletivo, LC 214/2025).
O contador conversa com o assistente, envia DANFEs e NFS-es e recebe o impacto calculado pela calculadora
oficial da Receita Federal, o efeito do Split Payment no caixa e um parecer executivo que pode ser enviado
por Gmail ou salvo no Google Drive.

## Arquitetura

```
Navegador (Next.js estático, design system Eteria)
   │  HTTP + SSE, mesma origem
   ▼
FastAPI (Python 3.12)  ── porta $PORT
   ├── Gemini (gemini-3.8-flash) ── chat do Dimy com ferramentas, em streaming
   ├── Gemini (gemini-3.8-flash) ── leitura da DANFE/NFS-e com saída estruturada (NotaFiscalSchema)
   ├── Gemini (gemini-3.5-flash-lite) ── sugestões de próxima pergunta
   ├── RAG (gemini-embedding-2, 1536 dimensões + Supabase pgvector) ── LC 214/2025 e notas técnicas
   ├── Calculadora RTC da Receita (Java 25, mesmo contêiner) ── 127.0.0.1:8080/api/calculadora
   ├── Split Payment ── retenção, caixa líquido e custo de capital de giro
   └── Composio (sessões) ── Gmail e Google Drive do contador, com escolha de permissões
Supabase ── Auth (código por e-mail), escritórios, simulações, base vetorial
```

O chat segue o fluxo do exemplo oficial da Composio
([connect-flow-governance](https://github.com/ComposioHQ/connect-flow-governance), clonado em `referencias/`):
quando o assistente precisa de um app não conectado, aparece um botão **Conectar** no chat; o contador escolhe
o nível de acesso (somente leitura, sem ações destrutivas ou total) antes do login, e a conversa continua
sozinha depois que a aba de login volta para `/conectado/`.

## Diferenças em relação à especificação original

| Especificação | Implementado | Motivo |
| --- | --- | --- |
| Dockerfile com JDK 21 | Java 25 (`eclipse-temurin:25`) | A calculadora exige Java 25 (ADR011 do repositório). |
| Só `mvn package` | `flyway:migrate` antes do build | Sem o banco SQLite gerado a calculadora não inicia. |
| `composio-core` / `ComposioToolSet` | `composio` 0.36 com sessões | API atual da Composio; a antiga foi substituída. |
| RLS `auth.uid() = tenant.id` | Tabela `membros_escritorio` | Um escritório tem vários contadores; o usuário não é o tenant. |
| `order back by` e índice ivfflat | `order by` e índice HNSW | Erro de sintaxe; ivfflat criado em tabela vazia perde qualidade. |
| Next.js com servidor próprio | Exportação estática servida pelo FastAPI | Um único serviço no Render, sem CORS. |
| Mistral (OCR, chat e embeddings) | Só Gemini: chat, leitura de notas, embeddings e sugestões | Custo menor. |

## Configuração

### 1. Supabase

1. Aplique `supabase/migrations/20261211000000_eteria_cbs.sql` (SQL Editor ou `supabase db push`).
2. Em **Authentication → Email Templates → Magic Link**, inclua `{{ .Token }}` para o contador receber o código
   de acesso. O link do e-mail também funciona.
3. Em **Authentication → URL Configuration**, adicione a URL do app (local e do Render) em *Redirect URLs*.

### 2. Variáveis de ambiente

Preencha o `.env` (já criado a partir do `.env.example`): `GEMINI_API_KEY`, `COMPOSIO_API_KEY`, `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` e `APP_BASE_URL` (URL pública do app; a Composio volta
para `APP_BASE_URL/conectado/` depois do login).

### 3. Base legal (RAG)

Baixe a legislação da reforma (LC 214/2025 compilada do Planalto; EC 132/2023, LC 227/2026 e o
Título VI da Constituição do acervo [ctresb/leis](https://github.com/ctresb/leis)):

```bash
python -m scripts.baixar_base_legal
```

Outros textos podem ser colocados em `base_legal/` (`.txt`, `.md` ou `.pdf`; PDF é transcrito pelo Gemini) e rode:

```bash
python -m scripts.ingerir_base_legal base_legal/
```

Sem essa carga o chat funciona, mas responde sobre legislação sem citar trechos da base. Para textos longos como a
LC 214/2025, prefira o `.txt` copiado do Planalto: a transcrição de PDF pelo modelo pode ser cortada em documentos muito grandes.

## Rodar

Com Docker (igual à produção; a primeira build baixa e compila a calculadora):

```bash
docker build -t eteria-cbs .
docker run --env-file .env -p 10000:10000 eteria-cbs
```

Desenvolvimento sem Docker (a calculadora precisa estar rodando à parte com Java 25):

```bash
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt   # Windows
.venv/Scripts/python -m uvicorn backend.main:app --port 10000 --reload
cd frontend && npm install && npm run dev                                # http://localhost:3000
```

## Agente com Agno

O Dimy é um agente [Agno](https://docs.agno.com) sobre o Gemini (`backend/services/agente.py`):

- **Histórico:** o Agno guarda cada conversa (sessão) e relê as últimas `HISTORICO_TROCAS` trocas a cada pergunta.
- **Memória:** depois de cada resposta, um Gemini mais barato (`MODELO_RAPIDO`) atualiza o que o Dimy sabe do
  contador (regime, CNPJs, ramo, preferências). A lista "O que o Dimy lembra" lê e apaga essas memórias.
- **Ferramentas:** as próprias do Dimy e as da sessão da Composio, com o esquema JSON de cada uma.
- **Banco:** o Agno cria suas tabelas no schema `agno` do Postgres do Supabase, pela variável `SUPABASE_DB_URL`
  (Project Settings → Database → Connection string, modo **Session**, porta 5432). Sem ela, usa um SQLite local
  que se perde quando o servidor reinicia.

## Consulta de qualquer norma federal

Além da base vetorial da reforma, o Dimy tem a ferramenta `consultar_lei`: lê na hora qualquer norma
federal do acervo [ctresb/leis](https://github.com/ctresb/leis) (Constituição, leis, leis complementares,
decretos, decretos-lei, medidas provisórias e emendas) e devolve o artigo ou os trechos com um termo.
O índice fica em `backend/dados/indice_acervo.json.gz`; para atualizá-lo quando o acervo crescer:

```bash
GITHUB_TOKEN=$(gh auth token) python -m scripts.indexar_acervo
```

## Dois modos de deploy

| Arquivo | Calculadora | Memória | Plano do Render |
| --- | --- | --- | --- |
| `Dockerfile` (padrão) | Online da Receita (`CALCULADORA_LOCAL=false`) | 512 MB | Free |
| `Dockerfile.calculadora` | Local, em Java 25 (`CALCULADORA_LOCAL=true`) | 2 GB ou mais | Standard |

No modo online, `RECEITA_CALC_INTERNAL_URL` aponta para
`https://piloto-cbs.tributos.gov.br/servico/calculadora-consumo/api/calculadora`, o ambiente piloto oficial.

## Deploy no Render

`render.yaml` cria o serviço `eteria-cbs` (Docker, plano Standard). Preencha no painel as variáveis marcadas
com `sync: false`. O health check `/health` responde `degradado` enquanto a calculadora não estiver no ar.

## Endpoints

| Método | Caminho | Uso |
| --- | --- | --- |
| GET | `/health` | API e calculadora da Receita |
| GET | `/api/me` | Usuário e escritório |
| POST | `/api/escritorio` | Cadastro do escritório no primeiro acesso |
| POST | `/api/ocr-nota` | Upload da nota (multipart `arquivo`) e extração |
| POST | `/api/simular-reforma` | Cálculo oficial, Split Payment e gravação da simulação |
| GET | `/api/simulacoes` | Simulações do escritório |
| POST | `/api/chat` | Chat com stream SSE (`token`, `ferramenta`, `conectar`, `sugestoes`, `fim`) |
| POST | `/api/composio/acesso` | Grava o nível de acesso do app e devolve o link de login |

## Marca

Arquivos originais em `marca/`. O frontend usa `public/marca/eteria-logo.png` (logotipo com fundo transparente),
`public/marca/eia-simbolo.png` (avatar do assistente) e os ícones `src/app/icon.png`, `apple-icon.png` e `favicon.ico`.

## Limitações conhecidas

- O histórico das conversas fica em memória do processo (6 horas). Reiniciar o serviço apaga as conversas;
  as simulações e pareceres ficam no Supabase.
- Sem classificação informada, cada item é calculado com tributação integral (CST 000, cClassTrib 000001).
  Itens com redução ou regime específico precisam da classificação correta para o valor ser exato.
- A partir de 2027 a calculadora exige alíquotas nominais; usamos as de referência da própria base da Receita.
  Os resultados saem como "cálculo simulado" enquanto as alíquotas oficiais não forem definidas.
- O IBS usa o município do destinatário; se a nota não o trouxer, usa o do emitente.
