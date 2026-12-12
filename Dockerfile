# Eteria CBS: calculadora oficial da Receita (Java 25) + API FastAPI (Python 3.12) + frontend estático.

# Estágio 1: calculadora da Receita Federal (build e geração do banco SQLite obrigatório)
FROM eclipse-temurin:25-jdk AS calculadora
ARG CALCULADORA_COMMIT=0d4b073da96db8d015e50736d1552bbc7623224e
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /build
RUN git clone https://github.com/ReceitaFederal/calculadora-rtc-regime-regular.git . \
    && git checkout "$CALCULADORA_COMMIT"
RUN chmod +x mvnw \
    && mkdir -p calculadora/db \
    && ./mvnw -q flyway:migrate -Dflyway.configFiles=./flyway/flyway-pro.conf --batch-mode --errors \
    && ./mvnw -q clean package -DskipTests --batch-mode

# Estágio 2: frontend Next.js exportado como site estático
FROM node:22-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Estágio 3: runtime unificado
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    PORT=10000 \
    JAVA_HOME=/opt/java/openjdk \
    PATH="/opt/java/openjdk/bin:/app/venv/bin:$PATH"

RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY --from=eclipse-temurin:25-jre /opt/java/openjdk /opt/java/openjdk

WORKDIR /app
RUN python -m venv /app/venv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# A calculadora lê ./calculadora/db relativo à pasta de onde é executada.
COPY --from=calculadora /build/target/api-regime-geral.jar /app/calculadora-rtc/api-regime-geral.jar
COPY --from=calculadora /build/calculadora/db /app/calculadora-rtc/calculadora/db
COPY --from=frontend /frontend/out /app/static
COPY backend/ ./backend/
COPY scripts/ ./scripts/
COPY entrypoint.sh .
RUN chmod +x entrypoint.sh

EXPOSE 10000
ENTRYPOINT ["/app/entrypoint.sh"]
