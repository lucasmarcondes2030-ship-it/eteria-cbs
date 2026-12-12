"use client";

import { useState } from "react";
import { Check, Eye, EyeOff, X } from "lucide-react";

/** Mesmas regras que o servidor exige no cadastro. */
export const REGRAS_SENHA: { texto: string; ok: (s: string) => boolean }[] = [
  { texto: "Pelo menos 8 caracteres", ok: (s) => s.length >= 8 },
  { texto: "Uma letra maiúscula", ok: (s) => /[A-Z]/.test(s) },
  { texto: "Uma letra minúscula", ok: (s) => /[a-z]/.test(s) },
  { texto: "Um número", ok: (s) => /[0-9]/.test(s) },
  { texto: "Um símbolo (por exemplo ! @ # $)", ok: (s) => /[^A-Za-z0-9]/.test(s) },
];

export const senhaSegura = (s: string) => REGRAS_SENHA.every((r) => r.ok(s));

export function CampoSenha({
  valor,
  aoAlterar,
  novaSenha = false,
  mostrarRegras = false,
  autoFocus = false,
}: {
  valor: string;
  aoAlterar: (v: string) => void;
  novaSenha?: boolean;
  mostrarRegras?: boolean;
  autoFocus?: boolean;
}) {
  const [visivel, setVisivel] = useState(false);
  return (
    <div>
      <div className="relative">
        <input
          required
          autoFocus={autoFocus}
          type={visivel ? "text" : "password"}
          autoComplete={novaSenha ? "new-password" : "current-password"}
          value={valor}
          onChange={(e) => aoAlterar(e.target.value)}
          className="h-11 w-full rounded-md border border-border-dark bg-surface pl-4 pr-12 outline-none transition focus:border-electric-purple"
        />
        <button
          type="button"
          onClick={() => setVisivel((v) => !v)}
          aria-label={visivel ? "Esconder a senha" : "Mostrar a senha"}
          className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-grey hover:text-pure-white"
        >
          {visivel ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {mostrarRegras && (
        <ul className="mt-3 grid gap-1.5 text-xs sm:grid-cols-2" aria-label="Regras da senha">
          {REGRAS_SENHA.map((regra) => {
            const ok = regra.ok(valor);
            return (
              <li key={regra.texto} className={`flex items-center gap-1.5 ${ok ? "text-success" : "text-muted-grey"}`}>
                {ok ? <Check size={14} /> : <X size={14} className="opacity-60" />}
                {regra.texto}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
