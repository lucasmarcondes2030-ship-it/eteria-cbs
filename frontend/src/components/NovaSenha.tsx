"use client";

import { useState } from "react";
import { getSupabase } from "@/lib/api";
import { CampoSenha, senhaSegura } from "./CampoSenha";
import { Logo } from "./Logo";

/** Definição da nova senha, aberta pelo link de recuperação enviado por e-mail. */
export function NovaSenha({ aoConcluir }: { aoConcluir: () => void }) {
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!senhaSegura(senha)) return setErro("A senha ainda não atende a todas as regras.");
    setSalvando(true);
    const sb = await getSupabase();
    const { error } = await sb.auth.updateUser({ password: senha });
    setSalvando(false);
    if (error) return setErro(error.message);
    aoConcluir();
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <form onSubmit={salvar} className="w-full max-w-md rounded-lg border border-border-dark bg-surface p-8">
        <Logo tamanho={24} />
        <h1 className="mt-8 text-h2 font-semibold">Crie uma nova senha</h1>
        <div className="mt-6">
          <CampoSenha valor={senha} aoAlterar={setSenha} novaSenha mostrarRegras autoFocus />
        </div>
        {erro && <p className="mt-4 text-sm text-danger">{erro}</p>}
        <button
          disabled={salvando}
          className="mt-6 h-11 w-full rounded-md bg-core-blue font-semibold hover:brightness-110 disabled:opacity-50"
        >
          {salvando ? "Salvando..." : "Salvar e entrar"}
        </button>
      </form>
    </main>
  );
}
