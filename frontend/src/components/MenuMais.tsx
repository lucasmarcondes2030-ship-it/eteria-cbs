"use client";

import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2, Plus, Search } from "lucide-react";
import { logoApp, type Conector } from "@/lib/conectores";

function LogoApp({ slug, tamanho = 40 }: { slug: string; tamanho?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-xl border border-white/5 bg-white/[0.04]"
      style={{ width: tamanho, height: tamanho }}
    >
      <img src={logoApp(slug)} alt="" style={{ width: tamanho * 0.5, height: tamanho * 0.5 }} />
    </span>
  );
}

function Interruptor({ ligado, rotulo, onClick }: { ligado: boolean; rotulo: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ligado}
      aria-label={rotulo}
      onClick={onClick}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${ligado ? "bg-core-blue" : "bg-white/10"}`}
    >
      <span
        className={`absolute top-1 h-4 w-4 rounded-full bg-pure-white shadow transition-all ${ligado ? "left-6" : "left-1"}`}
      />
    </button>
  );
}

/** Painel do botão "+": anexar nota fiscal e ligar ou conectar apps, como os conectores do ChatGPT. */
export function MenuMais({
  conectores,
  carregando,
  aoFechar,
  aoAnexar,
  aoConectar,
  aoAlternar,
}: {
  conectores: Conector[];
  carregando: boolean;
  aoFechar: () => void;
  aoAnexar: () => void;
  aoConectar: (slug: string) => void;
  aoAlternar: (slug: string) => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const [busca, setBusca] = useState("");

  useEffect(() => {
    const fora = (e: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(e.target as Node)) aoFechar();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", esc);
    };
  }, [aoFechar]);

  const termo = busca.trim().toLowerCase();
  const filtrados = conectores.filter(
    (c) => !termo || c.nome.toLowerCase().includes(termo) || c.descricao.toLowerCase().includes(termo),
  );
  const conectados = filtrados.filter((c) => c.conectado);
  const disponiveis = filtrados.filter((c) => !c.conectado);

  return (
    <div
      ref={caixa}
      className="absolute bottom-full left-0 z-20 mb-3 flex max-h-[min(560px,70vh)] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-surface/95 shadow-2xl shadow-black/70 backdrop-blur-xl"
    >
      {/* Ações rápidas e busca */}
      <div className="flex flex-col gap-3 border-b border-white/5 p-4 sm:flex-row sm:items-center">
        <button
          type="button"
          onClick={aoAnexar}
          className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left transition hover:border-electric-purple/60 hover:bg-electric-purple/10"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-signal-orange/15 text-signal-orange">
            <FileUp size={16} />
          </span>
          <span>
            <span className="block text-sm font-medium">Nota fiscal</span>
            <span className="block text-xs text-muted-grey">PDF ou imagem</span>
          </span>
        </button>
        <label className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-obsidian/60 px-3 py-2.5 focus-within:border-electric-purple/60">
          <Search size={16} className="text-muted-grey" />
          <input
            autoFocus
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar apps"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-grey"
          />
          {carregando && <Loader2 size={14} className="animate-spin text-muted-grey" />}
        </label>
      </div>

      <div className="overflow-y-auto p-4">
        {conectados.length > 0 && (
          <section className="mb-5">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-grey">Nesta conversa</p>
            <div className="space-y-1">
              {conectados.map((c) => (
                <div key={c.slug} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/[0.03]">
                  <LogoApp slug={c.slug} tamanho={36} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {c.nome}
                      <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success">
                        <span className="h-1.5 w-1.5 rounded-full bg-success" /> Conectado
                      </span>
                    </p>
                    <p className="truncate text-xs text-muted-grey">{c.descricao}</p>
                  </div>
                  <Interruptor
                    ligado={c.ativo}
                    rotulo={`${c.ativo ? "Desativar" : "Ativar"} ${c.nome} nesta conversa`}
                    onClick={() => aoAlternar(c.slug)}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {disponiveis.length > 0 && (
          <section>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-grey">Conectar apps</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {disponiveis.map((c) => (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() => aoConectar(c.slug)}
                  className="group flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3 text-left transition hover:-translate-y-0.5 hover:border-electric-purple/50 hover:bg-electric-purple/[0.06]"
                >
                  <LogoApp slug={c.slug} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{c.nome}</span>
                    <span className="block truncate text-xs text-muted-grey">{c.descricao}</span>
                  </span>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 text-muted-grey transition group-hover:border-electric-purple group-hover:bg-electric-purple group-hover:text-pure-white">
                    <Plus size={14} />
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {filtrados.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-grey">Nenhum app encontrado para “{busca}”.</p>
        )}
      </div>

      <p className="border-t border-white/5 px-4 py-2.5 text-[11px] text-muted-grey">
        Você escolhe o que o Eteria CBS pode fazer em cada app antes de conectar.
      </p>
    </div>
  );
}
