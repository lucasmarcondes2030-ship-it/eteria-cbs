# Eteria CBS (versão leve): API FastAPI + frontend estático.
# Usa a calculadora online da Receita, cabendo nos 512 MB do plano gratuito do Render.
# Para a calculadora local em Java, use Dockerfile.calculadora.

# Estágio 1: frontend Next.js exportado como site estático
FROM node:22-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Estágio 2: runtime Python
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    PORT=10000 \
    CALCULADORA_LOCAL=false \
    PATH="/app/venv/bin:$PATH"

WORKDIR /app
RUN python -m venv /app/venv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --from=frontend /frontend/out /app/static
COPY backend/ ./backend/
COPY scripts/ ./scripts/
COPY entrypoint.sh .
RUN chmod +x entrypoint.sh

EXPOSE 10000
ENTRYPOINT ["/app/entrypoint.sh"]
