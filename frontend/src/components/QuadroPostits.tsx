"use client";

import { useState } from "react";
import { Check, Plus, Sparkles, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";

export type Postit = {
  id: string;
  texto: string;
  cor: Cor;
  autor: "usuario" | "dimy";
  created_at: string;
};
type Cor = "amarelo" | "rosa" | "azul" | "verde" | "laranja" | "roxo";

const CORES: Record<Cor, string> = {
  amarelo: "#fde68a",
  rosa: "#fbcfe8",
  azul: "#bfdbfe",
  verde: "#bbf7d0",
  laranja: "#fed7aa",
  roxo: "#ddd6fe",
};

function Paleta({ atual, aoEscolher }: { atual: Cor; aoEscolher: (c: Cor) => void }) {
  return (
    <div className="flex gap-1.5">
      {(Object.keys(CORES) as Cor[]).map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => aoEscolher(c)}
          aria-label={`Cor ${c}`}
          className={`h-4 w-4 rounded-full ring-offset-1 transition ${atual === c ? "ring-2 ring-black/60" : "hover:scale-110"}`}
          style={{ background: CORES[c] }}
        />
      ))}
    </div>
  );
}

/** Quadro de post-its: o Dimy cola pela conversa e o contador cola, edita e tira à mão. */
export function QuadroPostits({ postits, setPostits }: { postits: Postit[]; setPostits: (f: (l: Postit[]) => Postit[]) => void }) {
  const [novo, setNovo] = useState<{ texto: string; cor: Cor } | null>(null);
  const [editando, setEditando] = useState<{ id: string; texto: string; cor: Cor } | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function colar() {
    if (!novo?.texto.trim()) return;
    try {
      const criado = await api<Postit>("/api/postits", { method: "POST", body: JSON.stringify(novo) });
      setPostits((l) => [criado, ...l]);
      setNovo(null);
      setErro(null);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function salvar() {
    if (!editando?.texto.trim()) return;
    const { id, texto, cor } = editando;
    setPostits((l) => l.map((p) => (p.id === id ? { ...p, texto, cor } : p)));
    setEditando(null);
    await api(`/api/postits/${id}`, { method: "PATCH", body: JSON.stringify({ texto, cor }) }).catch((e) => setErro((e as Error).message));
  }

  async function tirar(id: string) {
    setPostits((l) => l.filter((p) => p.id !== id));
    await api(`/api/postits/${id}`, { method: "DELETE" }).catch((e) => setErro((e as Error).message));
  }

  return (
    <div className="px-3 pt-2">
      {novo ? (
        <div className="mb-3 rounded-lg p-3 text-[#1f1f23] shadow-lg" style={{ background: CORES[novo.cor] }}>
          <textarea
            autoFocus
            value={novo.texto}
            maxLength={500}
            onChange={(e) => setNovo({ ...novo, texto: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                colar();
              }
            }}
            rows={3}
            placeholder="Escreva o lembrete..."
            className="w-full resize-none bg-transparent text-[13px] leading-5 outline-none placeholder:text-black/40"
          />
          <div className="mt-2 flex items-center justify-between">
            <Paleta atual={novo.cor} aoEscolher={(cor) => setNovo({ ...novo, cor })} />
            <div className="flex gap-1">
              <button onClick={() => setNovo(null)} aria-label="Cancelar" className="rounded p-1 hover:bg-black/10">
                <X size={14} />
              </button>
              <button onClick={colar} aria-label="Colar" className="rounded p-1 hover:bg-black/10">
                <Check size={14} />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setNovo({ texto: "", cor: "amarelo" })}
          className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-dark py-2.5 text-sm text-muted-grey transition hover:border-[#fde68a]/60 hover:text-pure-white"
        >
          <Plus size={15} /> Colar um post-it
        </button>
      )}

      {erro && <p className="mb-2 text-xs text-signal-orange">{erro}</p>}

      {postits.length === 0 && !novo ? (
        <p className="py-2 text-sm leading-6 text-muted-grey">
          Peça ao Dimy &quot;anota que...&quot; ou cole você mesmo. Prazos, pendências e dados de clientes ficam aqui, à vista.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 pb-2">
          {postits.map((p, i) =>
            editando?.id === p.id ? (
              <div key={p.id} className="col-span-2 rounded-lg p-3 text-[#1f1f23] shadow-lg" style={{ background: CORES[editando.cor] }}>
                <textarea
                  autoFocus
                  value={editando.texto}
                  maxLength={500}
                  onChange={(e) => setEditando({ ...editando, texto: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      salvar();
                    }
                    if (e.key === "Escape") setEditando(null);
                  }}
                  rows={3}
                  className="w-full resize-none bg-transparent text-[13px] leading-5 outline-none"
                />
                <div className="mt-2 flex items-center justify-between">
                  <Paleta atual={editando.cor} aoEscolher={(cor) => setEditando({ ...editando, cor })} />
                  <div className="flex gap-1">
                    <button onClick={() => setEditando(null)} aria-label="Cancelar" className="rounded p-1 hover:bg-black/10">
                      <X size={14} />
                    </button>
                    <button onClick={salvar} aria-label="Salvar" className="rounded p-1 hover:bg-black/10">
                      <Check size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                key={p.id}
                onClick={() => setEditando({ id: p.id, texto: p.texto, cor: p.cor })}
                title="Clique para editar"
                className="group relative min-h-[92px] cursor-text rounded-md p-2.5 pb-6 text-[#1f1f23] shadow-md shadow-black/40 transition hover:z-10 hover:rotate-0 hover:scale-[1.03]"
                style={{ background: CORES[p.cor] ?? CORES.amarelo, transform: `rotate(${i % 3 === 0 ? -1.2 : i % 3 === 1 ? 0.8 : -0.4}deg)` }}
              >
                <p className="line-clamp-6 whitespace-pre-line break-words text-[12.5px] leading-[1.35rem]">{p.texto}</p>
                <div className="absolute inset-x-2 bottom-1.5 flex items-center justify-between text-[10px] text-black/50">
                  <span className="inline-flex items-center gap-1">
                    {p.autor === "dimy" && <Sparkles size={10} />}
                    {p.autor === "dimy" ? "Dimy" : "Você"} · {new Date(p.created_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      tirar(p.id);
                    }}
                    aria-label="Tirar o post-it"
                    className="rounded p-0.5 opacity-60 transition lg:opacity-0 hover:bg-black/10 group-hover:opacity-100"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
