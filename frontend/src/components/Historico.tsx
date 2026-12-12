"use client";

import { useEffect, useState } from "react";
import { History, PanelRightClose, PanelRightOpen, SquarePen, Trash2, X } from "lucide-react";

export type ConversaResumo = { id: string; titulo: string; atualizada_em: string };

function grupo(data: string): string {
  const quando = new Date(data);
  const dias = (Date.now() - quando.getTime()) / 86_400_000;
  if (quando.toDateString() === new Date().toDateString()) return "Hoje";
  if (dias < 7) return "Últimos 7 dias";
  if (dias < 30) return "Últimos 30 dias";
  return "Anteriores";
}

function Botao({ rotulo, onClick, children }: { rotulo: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-label={rotulo} title={rotulo} className="relative flex h-10 w-10 items-center justify-center rounded-xl text-muted-grey transition hover:bg-raised hover:text-pure-white">
      {children}
    </button>
  );
}

/** Coluna fina à direita: mostrar ou esconder o palco, nova conversa e o histórico de conversas. */
export function Historico({
  conversas,
  atual,
  palcoVisivel,
  aoAlternarPalco,
  aoNova,
  aoAbrir,
  aoApagar,
  pedidoAbrir = 0,
}: {
  conversas: ConversaResumo[];
  atual: string;
  palcoVisivel: boolean;
  aoAlternarPalco: () => void;
  aoNova: () => void;
  aoAbrir: (id: string) => void;
  aoApagar: (id: string) => void;
  /** Contador: cada aumento abre o painel (usado pelos botões do topo no celular). */
  pedidoAbrir?: number;
}) {
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    if (pedidoAbrir) setAberto(true);
  }, [pedidoAbrir]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);

  const grupos = conversas.reduce<Record<string, ConversaResumo[]>>((acc, c) => {
    (acc[grupo(c.atualizada_em)] ??= []).push(c);
    return acc;
  }, {});

  return (
    <>
      <nav className="hidden w-[60px] shrink-0 flex-col items-center gap-2 border-l border-border-dark py-4 lg:flex">
        <Botao rotulo={palcoVisivel ? "Esconder o palco" : "Mostrar o palco"} onClick={aoAlternarPalco}>
          {palcoVisivel ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </Botao>
        <Botao rotulo="Nova conversa" onClick={aoNova}>
          <SquarePen size={18} />
        </Botao>
        <Botao rotulo="Conversas anteriores" onClick={() => setAberto(true)}>
          <History size={18} />
          {conversas.length > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-core-blue px-1 text-[10px] font-semibold text-pure-white">
              {conversas.length > 99 ? "99+" : conversas.length}
            </span>
          )}
        </Botao>
      </nav>

      {aberto && (
        <>
          <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={() => setAberto(false)} aria-hidden />
          <aside className="fixed inset-y-2 right-2 z-50 flex w-[calc(100%-16px)] max-w-[340px] flex-col rounded-2xl border border-border-dark bg-surface shadow-2xl shadow-black/70">
            <div className="flex items-center justify-between px-5 pb-2 pt-5">
              <p className="font-semibold">Conversas</p>
              <button onClick={() => setAberto(false)} aria-label="Fechar" className="rounded-lg p-1.5 text-muted-grey hover:bg-raised hover:text-pure-white">
                <X size={18} />
              </button>
            </div>
            <div className="px-3">
              <button
                onClick={() => {
                  setAberto(false);
                  aoNova();
                }}
                className="flex w-full items-center gap-2 rounded-xl border border-border-dark px-3 py-2.5 text-sm font-medium hover:border-electric-purple hover:bg-electric-purple/10"
              >
                <SquarePen size={16} className="text-electric-purple" /> Nova conversa
              </button>
            </div>
            <div className="mt-2 flex-1 overflow-y-auto px-2 pb-3">
              {conversas.length === 0 && <p className="px-3 py-3 text-sm text-muted-grey">Suas conversas com o Dimy aparecem aqui.</p>}
              {Object.entries(grupos).map(([titulo, itens]) => (
                <div key={titulo} className="mb-2">
                  <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-grey">{titulo}</p>
                  {itens.map((c) => (
                    <div key={c.id} className={`group flex items-center rounded-xl ${c.id === atual ? "bg-raised" : "hover:bg-raised/60"}`}>
                      <button
                        onClick={() => {
                          setAberto(false);
                          aoAbrir(c.id);
                        }}
                        className="min-w-0 flex-1 truncate px-3 py-2.5 text-left text-sm"
                      >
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
            </div>
          </aside>
        </>
      )}
    </>
  );
}
