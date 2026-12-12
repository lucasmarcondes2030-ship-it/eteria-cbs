"use client";

import { useState } from "react";
import { Brain, MessageSquarePlus, PanelLeftClose, Trash2, X } from "lucide-react";

export type ConversaResumo = { id: string; titulo: string; atualizada_em: string };
export type Memoria = { id: string; conteudo: string };

function grupo(data: string): string {
  const dias = (Date.now() - new Date(data).getTime()) / 86_400_000;
  if (dias < 1 && new Date(data).toDateString() === new Date().toDateString()) return "Hoje";
  if (dias < 7) return "Últimos 7 dias";
  if (dias < 30) return "Últimos 30 dias";
  return "Anteriores";
}

/** Lista lateral de conversas salvas e o que o Dimy guarda na memória. */
export function BarraConversas({
  conversas,
  atual,
  memorias,
  aoNova,
  aoAbrir,
  aoApagar,
  aoEsquecer,
  aoFechar,
}: {
  conversas: ConversaResumo[];
  atual: string;
  memorias: Memoria[];
  aoNova: () => void;
  aoAbrir: (id: string) => void;
  aoApagar: (id: string) => void;
  aoEsquecer: (id: string) => void;
  aoFechar: () => void;
}) {
  const [verMemoria, setVerMemoria] = useState(false);
  const grupos = conversas.reduce<Record<string, ConversaResumo[]>>((acc, c) => {
    (acc[grupo(c.atualizada_em)] ??= []).push(c);
    return acc;
  }, {});

  return (
    <aside className="flex h-full w-[280px] shrink-0 flex-col border-r border-border-dark bg-surface">
      <div className="flex items-center justify-between gap-2 p-3">
        <button
          onClick={aoNova}
          className="flex flex-1 items-center gap-2 rounded-lg border border-border-dark px-3 py-2.5 text-sm font-medium transition hover:border-electric-purple hover:bg-electric-purple/10"
        >
          <MessageSquarePlus size={16} className="text-electric-purple" /> Nova conversa
        </button>
        <button onClick={aoFechar} aria-label="Fechar a lista" className="rounded-md p-2 text-muted-grey hover:bg-raised hover:text-pure-white">
          <PanelLeftClose size={18} />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-3">
        {conversas.length === 0 && (
          <p className="px-3 py-2 text-xs text-muted-grey">Suas conversas com o Dimy aparecem aqui.</p>
        )}
        {Object.entries(grupos).map(([titulo, itens]) => (
          <div key={titulo} className="mb-3">
            <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-muted-grey">{titulo}</p>
            {itens.map((c) => (
              <div
                key={c.id}
                className={`group flex items-center rounded-md transition ${c.id === atual ? "bg-raised" : "hover:bg-raised/60"}`}
              >
                <button onClick={() => aoAbrir(c.id)} className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm">
                  {c.titulo}
                </button>
                <button
                  onClick={() => aoApagar(c.id)}
                  aria-label={`Apagar a conversa ${c.titulo}`}
                  className="mr-1 rounded p-1.5 text-muted-grey opacity-0 transition hover:text-danger focus:opacity-100 group-hover:opacity-100"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        ))}
      </nav>

      <div className="border-t border-border-dark p-2">
        <button
          onClick={() => setVerMemoria((v) => !v)}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-[#d4d4d8] hover:bg-raised"
        >
          <Brain size={16} className="text-electric-purple" />
          O que o Dimy lembra
          <span className="ml-auto text-xs text-muted-grey">{memorias.length}</span>
        </button>
        {verMemoria && (
          <div className="max-h-56 overflow-y-auto px-1 pb-1">
            {memorias.length === 0 && (
              <p className="px-2 py-2 text-xs text-muted-grey">
                Peça &ldquo;lembre que...&rdquo; no chat e o Dimy guarda para as próximas conversas.
              </p>
            )}
            {memorias.map((m) => (
              <div key={m.id} className="group flex items-start gap-2 rounded-md px-2 py-1.5 text-xs text-[#d4d4d8] hover:bg-raised">
                <span className="flex-1">{m.conteudo}</span>
                <button
                  onClick={() => aoEsquecer(m.id)}
                  aria-label="Esquecer"
                  className="text-muted-grey opacity-0 hover:text-danger group-hover:opacity-100"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
