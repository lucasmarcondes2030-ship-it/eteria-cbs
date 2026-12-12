#!/bin/bash
set -euo pipefail

# CALCULADORA_LOCAL=false usa a calculadora online da Receita (RECEITA_CALC_INTERNAL_URL)
# e não sobe o Java: é o modo do plano gratuito do Render, com 512 MB de memória.
if [ "${CALCULADORA_LOCAL:-true}" = "true" ]; then
  echo "[STARTUP] Iniciando a calculadora RTC da Receita Federal (Java, perfil offline)..."
  cd /app/calculadora-rtc
  java -Xms256m -Xmx640m -Dspring.profiles.active=offline -jar api-regime-geral.jar &
  CALC_PID=$!
  cd /app

  echo "[STARTUP] Aguardando a calculadora responder na porta de gestão 9101..."
  for tentativa in $(seq 1 90); do
    if curl -fs http://127.0.0.1:9101/health | grep -q '"UP"'; then
      echo "[STARTUP] Calculadora operacional."
      break
    fi
    if ! kill -0 "$CALC_PID" 2>/dev/null; then
      echo "[STARTUP] A calculadora encerrou durante a inicialização." >&2
      exit 1
    fi
    sleep 2
  done
else
  echo "[STARTUP] Usando a calculadora online da Receita: ${RECEITA_CALC_INTERNAL_URL:-não definida}"
fi

echo "[STARTUP] Iniciando a API FastAPI na porta $PORT..."
exec uvicorn backend.main:app --host 0.0.0.0 --port "$PORT" --proxy-headers --forwarded-allow-ips='*'
