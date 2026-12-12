"use client";

import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";

/** A Composio redireciona a aba de login para cá; avisamos a aba do chat e fechamos. */
export default function Conectado() {
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const valor = new URLSearchParams(window.location.search).get("status") ?? "success";
    setStatus(valor);
    const canal = new BroadcastChannel("eteria-composio");
    canal.postMessage({ status: valor });
    canal.close();
    if (valor === "success") setTimeout(() => window.close(), 800);
  }, []);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 text-center">
      <Logo />
      <p className="text-muted-grey">
        {status === null
          ? "Finalizando..."
          : status === "success"
            ? "App conectado. Você pode voltar para o chat."
            : `A conexão não foi concluída (${status}). Volte ao chat e tente de novo.`}
      </p>
    </main>
  );
}
