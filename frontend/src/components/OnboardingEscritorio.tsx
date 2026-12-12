"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { Logo } from "./Logo";

export function OnboardingEscritorio({ aoConcluir }: { aoConcluir: () => void }) {
  const [nome, setNome] = useState("");
  const [cnpj, setCnpj] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      await api("/api/escritorio", { method: "POST", body: JSON.stringify({ nome_escritorio: nome, cnpj }) });
      aoConcluir();
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <form onSubmit={salvar} className="w-full max-w-md rounded-lg border border-border-dark bg-surface p-8">
        <Logo />
        <h1 className="mt-8 text-h2 font-semibold">Cadastre seu escritório</h1>
        <p className="mt-2 text-muted-grey">As simulações e conexões ficam separadas por escritório.</p>
        <label className="mt-6 block text-xs text-muted-grey">Nome do escritório</label>
        <input
          required
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          className="mt-2 h-11 w-full rounded-md border border-border-dark bg-obsidian px-4 outline-none focus:border-electric-purple"
        />
        <label className="mt-4 block text-xs text-muted-grey">CNPJ</label>
        <input
          required
          value={cnpj}
          onChange={(e) => setCnpj(e.target.value)}
          placeholder="00.000.000/0000-00"
          className="mt-2 h-11 w-full rounded-md border border-border-dark bg-obsidian px-4 font-mono outline-none focus:border-electric-purple"
        />
        {erro && <p className="mt-4 text-sm text-danger">{erro}</p>}
        <button
          disabled={enviando}
          className="mt-6 h-11 w-full rounded-md bg-core-blue font-semibold hover:brightness-110 disabled:opacity-50"
        >
          {enviando ? "Salvando..." : "Continuar"}
        </button>
      </form>
    </main>
  );
}
