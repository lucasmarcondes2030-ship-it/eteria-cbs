"use client";

import { useEffect } from "react";
import { Brain, FileText, FileUp, LogOut, MessageSquarePlus, MessagesSquare, PanelLeftClose, PanelLeftOpen, Trash2, X } from "lucide-react";
import { brl } from "@/lib/api";
import { Logo, Simbolo } from "./Logo";

export type ConversaResumo = { id: string; titulo: string; atualizada_em: string };
export type Memoria = { id: string; conteudo: string };
export type SimulacaoResumo = {
  id: string;
  nome_arquivo: string;
  created_at: string;
  impacto_split_payment: { retencao_imediata: number; valor_faturado: number };
};
export type Aba = "conversas" | "notas" | "memoria";

function grupo(data: string): string {
  const quando = new Date(data);
  const dias = (Date.now() - quando.getTime()) / 86_400_000;
  if (quando.toDateString() === new Date().toDateString()) return "Hoje";
  if (dias < 7) return "Últimos 7 dias";
  if (dias < 30) return "Últimos 30 dias";
  return "Anteriores";
}

function BotaoRail({
  icone: Icone,
  rotulo,
  ativo,
  onClick,
}: {
  icone: typeof Brain;
  rotulo: string;
  ativo?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={rotulo}
      aria-label={rotulo}
      className={`group relative flex h-10 w-10 items-center justify-center rounded-xl transition ${
        ativo ? "bg-raised text-pure-white" : "text-muted-grey hover:bg-raised hover:text-pure-white"
      }`}
    >
      <Icone size={19} />
      {/* Dica com o nome, para a faixa só com ícones */}
      <span className="pointer-events-none absolute left-12 z-50 whitespace-nowrap rounded-md border border-border-dark bg-surface px-2 py-1 text-xs text-pure-white opacity-0 shadow-lg transition group-hover:opacity-100">
        {rotulo}
      </span>
    </button>
  );
}

/** Faixa de ícones sempre visível e painel flutuante que abre e fecha por cima da conversa. */
export function BarraLateral({
  aberta,
  aba,
  email,
  escritorio,
  conversas,
  atual,
  simulacoes,
  memorias,
  aoAbrirPainel,
  aoFechar,
  aoNova,
  aoAbrirConversa,
  aoApagarConversa,
  aoSimular,
  aoAbrirSimulacao,
  aoEsquecer,
  aoSair,
}: {
  aberta: boolean;
  aba: Aba;
  email: string | null;
  escritorio: string | null;
  conversas: ConversaResumo[];
  atual: string;
  simulacoes: SimulacaoResumo[];
  memorias: Memoria[];
  aoAbrirPainel: (aba: Aba) => void;
  aoFechar: () => void;
  aoNova: () => void;
  aoAbrirConversa: (id: string) => void;
  aoApagarConversa: (id: string) => void;
  aoSimular: () => void;
  aoAbrirSimulacao: (s: SimulacaoResumo) => void;
  aoEsquecer: (id: string) => void;
  aoSair: () => void;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [aoFechar]);

  const iniciais = (email ?? "?").slice(0, 2).toUpperCase();
  const grupos = conversas.reduce<Record<string, ConversaResumo[]>>((acc, c) => {
    (acc[grupo(c.atualizada_em)] ??= []).push(c);
    return acc;
  }, {});

  return (
    <>
      {/* Faixa de ícones (computador) */}
      <nav className="fixed inset-y-0 left-0 z-30 hidden w-16 flex-col items-center gap-1 border-r border-border-dark bg-surface py-3 lg:flex">
        <button onClick={() => (aberta ? aoFechar() : aoAbrirPainel("conversas"))} title="Abrir o painel" className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl hover:bg-raised">
          <Simbolo altura={12} />
        </button>
        <BotaoRail icone={MessageSquarePlus} rotulo="Nova conversa" onClick={aoNova} />
        <BotaoRail icone={MessagesSquare} rotulo="Conversas" ativo={aberta && aba === "conversas"} onClick={() => aoAbrirPainel("conversas")} />
        <BotaoRail icone={FileText} rotulo="Notas simuladas" ativo={aberta && aba === "notas"} onClick={() => aoAbrirPainel("notas")} />
        <BotaoRail icone={Brain} rotulo="O que o Dimy lembra" ativo={aberta && aba === "memoria"} onClick={() => aoAbrirPainel("memoria")} />
        <BotaoRail icone={FileUp} rotulo="Simular nota fiscal" onClick={aoSimular} />
        <div className="flex-1" />
        <BotaoRail icone={aberta ? PanelLeftClose : PanelLeftOpen} rotulo={aberta ? "Fechar o painel" : "Abrir o painel"} onClick={() => (aberta ? aoFechar() : aoAbrirPainel(aba))} />
        <span title={email ?? ""} className="my-2 flex h-9 w-9 items-center justify-center rounded-full border border-border-dark bg-obsidian font-mono text-[11px] font-semibold">
          {iniciais}
        </span>
        <BotaoRail icone={LogOut} rotulo="Sair" onClick={aoSair} />
      </nav>

      {/* Painel flutuante */}
      {aberta && (
        <>
          <div className="fixed inset-0 z-40 bg-black/40 lg:bg-transparent" onClick={aoFechar} aria-hidden />
          <aside className="fixed inset-y-2 left-2 z-50 flex w-[calc(100%-16px)] max-w-[320px] flex-col overflow-hidden rounded-2xl border border-border-dark bg-surface/95 shadow-2xl shadow-black/70 backdrop-blur-xl lg:left-[72px]">
            <div className="flex items-center justify-between px-4 pb-2 pt-4">
              <Logo tamanho={20} />
              <button onClick={aoFechar} aria-label="Fechar o painel" className="rounded-lg p-1.5 text-muted-grey hover:bg-raised hover:text-pure-white">
                <X size={18} />
              </button>
            </div>

            <div className="px-3 pt-2">
              <button
                onClick={aoNova}
                className="flex w-full items-center gap-2 rounded-xl border border-border-dark px-3 py-2.5 text-sm font-medium transition hover:border-electric-purple hover:bg-electric-purple/10"
              >
                <MessageSquarePlus size={16} className="text-electric-purple" /> Nova conversa
              </button>
            </div>

            <div className="mx-3 mt-3 grid grid-cols-3 rounded-xl bg-obsidian/60 p-1 text-xs">
              {(
                [
                  ["conversas", "Conversas"],
                  ["notas", "Notas"],
                  ["memoria", "Memória"],
                ] as const
              ).map(([valor, rotulo]) => (
                <button
                  key={valor}
                  onClick={() => aoAbrirPainel(valor)}
                  className={`rounded-lg py-1.5 font-medium transition ${aba === valor ? "bg-raised text-pure-white" : "text-muted-grey hover:text-pure-white"}`}
                >
                  {rotulo}
                </button>
              ))}
            </div>

            <div className="mt-2 flex-1 overflow-y-auto px-2 pb-3">
              {aba === "conversas" && (
                <>
                  {conversas.length === 0 && <p className="px-3 py-3 text-xs text-muted-grey">Suas conversas com o Dimy aparecem aqui.</p>}
                  {Object.entries(grupos).map(([titulo, itens]) => (
                    <div key={titulo} className="mb-2">
                      <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-muted-grey">{titulo}</p>
                      {itens.map((c) => (
                        <div key={c.id} className={`group flex items-center rounded-lg ${c.id === atual ? "bg-raised" : "hover:bg-raised/60"}`}>
                          <button onClick={() => aoAbrirConversa(c.id)} className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm">
                            {c.titulo}
                          </button>
                          <button
                            onClick={() => aoApagarConversa(c.id)}
                            aria-label={`Apagar a conversa ${c.titulo}`}
                            className="mr-1 rounded p-1.5 text-muted-grey opacity-0 transition hover:text-danger focus:opacity-100 group-hover:opacity-100"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ))}
                </>
              )}

              {aba === "notas" && (
                <>
                  {simulacoes.length === 0 && <p className="px-3 py-3 text-xs text-muted-grey">As notas que você simular aparecem aqui.</p>}
                  {simulacoes.map((s) => (
                    <button key={s.id} onClick={() => aoAbrirSimulacao(s)} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-raised">
                      <span className="block truncate text-sm">{s.nome_arquivo}</span>
                      <span className="block font-mono text-[11px] text-muted-grey">
                        retenção {brl(s.impacto_split_payment.retencao_imediata)} · {new Date(s.created_at).toLocaleDateString("pt-BR")}
                      </span>
                    </button>
                  ))}
                </>
              )}

              {aba === "memoria" && (
                <>
                  {memorias.length === 0 && (
                    <p className="px-3 py-3 text-xs leading-5 text-muted-grey">
                      O Dimy guarda sozinho o que você contar sobre seu escritório e seus clientes, para usar nas próximas conversas.
                    </p>
                  )}
                  {memorias.map((m) => (
                    <div key={m.id} className="group flex items-start gap-2 rounded-lg px-3 py-2 text-sm text-[#d4d4d8] hover:bg-raised">
                      <span className="flex-1 leading-5">{m.conteudo}</span>
                      <button onClick={() => aoEsquecer(m.id)} aria-label="Esquecer" className="text-muted-grey opacity-0 hover:text-danger group-hover:opacity-100">
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </>
              )}
            </div>

            <div className="flex items-center gap-3 border-t border-border-dark px-4 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-dark bg-obsidian font-mono text-[11px] font-semibold">
                {iniciais}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{email}</p>
                {escritorio && <p className="truncate text-xs text-muted-grey">{escritorio}</p>}
              </div>
              <button onClick={aoSair} title="Sair" aria-label="Sair" className="rounded-lg p-2 text-muted-grey hover:bg-raised hover:text-danger">
                <LogOut size={17} />
              </button>
            </div>
          </aside>
        </>
      )}
    </>
  );
}
