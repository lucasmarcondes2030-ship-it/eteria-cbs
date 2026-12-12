"use client";

import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { logoApp, nomeApp } from "@/lib/conectores";

export type Acesso = "leitura" | "seguro" | "total";

const OPCOES: { valor: Acesso; titulo: string; descricao: string }[] = [
  { valor: "leitura", titulo: "Somente leitura", descricao: "Ver e buscar. Nada é criado ou enviado." },
  { valor: "seguro", titulo: "Sem ações destrutivas", descricao: "Tudo, exceto apagar ou sobrescrever." },
  { valor: "total", titulo: "Acesso total", descricao: "Todas as ações disponíveis no app." },
];

/** Escolha do que o assistente pode fazer no app, feita antes do login (fluxo da Composio). */
export function ComposioAuthModal({
  toolkit,
  aoFechar,
  aoConfirmar,
}: {
  toolkit: string | null;
  aoFechar: () => void;
  aoConfirmar: (toolkit: string, acesso: Acesso) => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [acesso, setAcesso] = useState<Acesso>("seguro");

  useEffect(() => {
    if (toolkit) dialogo.current?.showModal();
    else dialogo.current?.close();
  }, [toolkit]);

  return (
    <dialog
      ref={dialogo}
      onClose={aoFechar}
      className="m-auto w-[440px] max-w-[calc(100%-32px)] rounded-lg border border-border-dark bg-surface p-6 text-pure-white backdrop:bg-black/70"
    >
      {toolkit && (
        <>
          <div className="flex items-center gap-2 text-electric-purple">
            <ShieldCheck size={18} />
            <span className="text-xs font-medium uppercase tracking-wider">Permissões</span>
          </div>
          <h2 className="mt-3 flex items-center gap-2 text-sub font-medium">
            <img src={logoApp(toolkit)} alt="" className="h-5 w-5" />O que o Eteria CBS pode fazer no {nomeApp(toolkit)}?
          </h2>
          <div className="mt-5 space-y-2">
            {OPCOES.map((op) => (
              <button
                key={op.valor}
                type="button"
                onClick={() => setAcesso(op.valor)}
                className={`block w-full rounded-md border px-4 py-3 text-left transition ${
                  acesso === op.valor
                    ? "border-electric-purple bg-electric-purple/10"
                    : "border-border-dark hover:border-muted-grey"
                }`}
              >
                <span className="block font-medium">{op.titulo}</span>
                <span className="block text-xs text-muted-grey">{op.descricao}</span>
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs text-muted-grey">
            Você fará login numa nova aba. Quando terminar, a conversa continua sozinha.
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialogo.current?.close()}
              className="h-10 rounded-md border border-border-dark px-4 hover:border-muted-grey"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => aoConfirmar(toolkit, acesso)}
              className="h-10 rounded-md bg-core-blue px-4 font-semibold hover:brightness-110"
            >
              Continuar no {nomeApp(toolkit)}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
