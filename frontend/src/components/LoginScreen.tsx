"use client";

import { useState } from "react";
import { getSupabase } from "@/lib/api";
import { Logo } from "./Logo";

export function LoginScreen() {
  const [email, setEmail] = useState("");
  const [codigo, setCodigo] = useState("");
  const [etapa, setEtapa] = useState<"email" | "codigo">("email");
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function pedirCodigo(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setCarregando(true);
    const sb = await getSupabase();
    const { error } = await sb.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    setCarregando(false);
    if (error) return setErro(error.message);
    setEtapa("codigo");
  }

  async function confirmarCodigo(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setCarregando(true);
    const sb = await getSupabase();
    const { error } = await sb.auth.verifyOtp({ email, token: codigo.trim(), type: "email" });
    setCarregando(false);
    if (error) setErro("Código inválido ou expirado.");
  }

  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(420px,5fr)_7fr]">
      <section className="flex flex-col justify-between px-6 py-10 sm:px-14">
        <Logo tamanho={36} />
        <div className="w-full max-w-[420px]">
          <h1 className="mb-8 text-[40px] font-bold leading-tight tracking-tight">
            Entrar no Eteria CBS<span className="text-signal-orange">.</span>
          </h1>
          {etapa === "email" ? (
            <form onSubmit={pedirCodigo} className="space-y-4">
              <label className="block text-xs text-muted-grey" htmlFor="email">
                E-mail
              </label>
              <input
                id="email"
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-12 w-full rounded-md border border-border-dark bg-surface px-4 outline-none transition focus:border-electric-purple"
              />
              <button
                disabled={carregando}
                className="h-11 w-full rounded-md bg-core-blue font-semibold transition hover:brightness-110 disabled:opacity-50"
              >
                {carregando ? "Enviando..." : "Receber o código"}
              </button>
            </form>
          ) : (
            <form onSubmit={confirmarCodigo} className="space-y-4">
              <p className="text-sm text-muted-grey">
                Enviamos um código para <span className="text-pure-white">{email}</span>. Você também pode
                clicar no link do e-mail.
              </p>
              <input
                inputMode="numeric"
                autoFocus
                required
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                placeholder="Código de acesso"
                className="h-12 w-full rounded-md border border-border-dark bg-surface px-4 font-mono tracking-[0.3em] outline-none focus:border-electric-purple"
              />
              <button
                disabled={carregando}
                className="h-11 w-full rounded-md bg-core-blue font-semibold transition hover:brightness-110 disabled:opacity-50"
              >
                {carregando ? "Confirmando..." : "Entrar"}
              </button>
              <button type="button" onClick={() => setEtapa("email")} className="text-xs text-muted-grey hover:text-pure-white">
                Usar outro e-mail
              </button>
            </form>
          )}
          {erro && <p className="mt-4 text-sm text-danger">{erro}</p>}
        </div>
        <p className="text-xs text-muted-grey">EterIA · Business OS</p>
      </section>

      <section className="relative hidden overflow-hidden border-l border-border-dark bg-[#0c0c0f] lg:flex lg:flex-col lg:justify-end lg:p-16">
        <div
          aria-hidden
          className="absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "linear-gradient(#1f1f24 1px, transparent 1px), linear-gradient(90deg, #1f1f24 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage: "radial-gradient(ellipse at 60% 40%, black 20%, transparent 70%)",
          }}
        />
        <div
          aria-hidden
          className="absolute left-1/2 top-[38%] h-56 w-56 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background: "radial-gradient(circle at 35% 30%, #fff8 0%, #ff6b00 28%, #6b3fd6 60%, #0066ff 85%)",
            boxShadow: "0 0 120px 30px rgb(255 107 0 / 0.22), 0 0 160px 60px rgb(0 102 255 / 0.18)",
          }}
        />
        <div className="relative max-w-lg">
          <h2 className="text-[40px] font-bold leading-tight tracking-tight">
            A reforma chegou.
            <br />
            Seu caixa já sabe?
          </h2>
          <p className="mt-4 text-base text-muted-grey">
            Envie uma nota fiscal e veja, com a calculadora oficial da Receita, quanto de CBS e IBS será retido no
            Split Payment e quanto entra no caixa.
          </p>
        </div>
      </section>
    </main>
  );
}
