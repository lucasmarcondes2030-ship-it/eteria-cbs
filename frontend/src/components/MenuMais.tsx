"use client";

import { useEffect, useRef } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { logoApp, type Conector } from "@/lib/conectores";

/** Menu do botão "+": anexar nota fiscal e ligar ou conectar apps, como os conectores do ChatGPT. */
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

  const conectados = conectores.filter((c) => c.conectado);
  const disponiveis = conectores.filter((c) => !c.conectado);

  return (
    <div
      ref={caixa}
      className="absolute bottom-full left-0 z-20 mb-2 max-h-[min(460px,60vh)] w-full overflow-y-auto rounded-lg border border-border-dark bg-surface p-2 shadow-2xl shadow-black/60"
    >
      <p className="px-3 pb-1 pt-2 text-xs text-muted-grey">Adicionar</p>
      <button
        type="button"
        onClick={aoAnexar}
        className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-raised"
      >
        <FileUp size={18} className="text-muted-grey" />
        <span>Nota fiscal</span>
        <span className="text-muted-grey">DANFE ou NFS-e em PDF ou imagem</span>
      </button>

      <p className="flex items-center gap-2 px-3 pb-1 pt-4 text-xs text-muted-grey">
        Conectores {carregando && <Loader2 size={12} className="animate-spin" />}
      </p>
      {conectados.map((c) => (
        <div key={c.slug} className="flex items-center gap-3 rounded-md px-3 py-2 hover:bg-raised">
          <img src={logoApp(c.slug)} alt="" className="h-[18px] w-[18px]" />
          <span className="flex-1">{c.nome}</span>
          <button
            type="button"
            role="switch"
            aria-checked={c.ativo}
            aria-label={`${c.ativo ? "Desativar" : "Ativar"} ${c.nome} nesta conversa`}
            onClick={() => aoAlternar(c.slug)}
            className={`relative h-5 w-9 rounded-full transition ${c.ativo ? "bg-core-blue" : "bg-raised ring-1 ring-border-dark"}`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-pure-white transition-all ${c.ativo ? "left-[18px]" : "left-0.5"}`}
            />
          </button>
        </div>
      ))}
      {disponiveis.map((c) => (
        <button
          key={c.slug}
          type="button"
          onClick={() => aoConectar(c.slug)}
          className="group flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-raised"
        >
          <img src={logoApp(c.slug)} alt="" className="h-[18px] w-[18px] opacity-80 group-hover:opacity-100" />
          <span className="flex-1 text-[#d4d4d8] group-hover:text-pure-white">{c.nome}</span>
          <span className="text-xs text-muted-grey group-hover:text-electric-purple">Conectar</span>
        </button>
      ))}
    </div>
  );
}
