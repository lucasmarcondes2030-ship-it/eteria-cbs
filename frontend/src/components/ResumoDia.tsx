"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, CalendarClock, CheckCircle2, ChevronRight, Loader2, MessageSquare, RotateCw, Sun, Users } from "lucide-react";
import { api } from "@/lib/api";

type Tarefa = {
  id: string;
  urgencia: "alta" | "media" | "baixa";
  texto: string;
  detalhe: string;
  acao: "avisos" | "carteira";
  quantidade: number;
  pergunta: string | null;
};
type Prazo = { titulo: string; data: string; dias: number; quando: string; detalhe: string };
type Resumo = {
  data_extenso: string;
  tarefas: Tarefa[];
  prazos: Prazo[];
  numeros: { clientes: number; meis: number; avisos_pendentes: number; avisos_enviados_7d: number; notas_enviadas_7d: number; vendas_7d: number };
  em_dia: boolean;
};

const COR_URGENCIA = {
  alta: "bg-[#ef4444]",
  media: "bg-signal-orange",
  baixa: "bg-muted-grey",
};

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataCurta = (d: string) => new Date(d + "T12:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

/** Resumo do dia na tela inicial: o que fazer hoje e os prazos que chegam. Cada item leva à tela certa. */
export function ResumoDia({
  aoAvisos,
  aoCarteira,
  aoPerguntar,
}: {
  aoAvisos: () => void;
  aoCarteira: () => void;
  aoPerguntar: (pergunta: string) => void;
}) {
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      setResumo(await api<Resumo>("/api/resumo-dia"));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const n = resumo?.numeros;

  return (
    <div className="rounded-2xl border border-border-dark bg-surface/40 p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-signal-orange/15 text-[#fdba74]">
          <Sun size={18} />
        </span>
        <div className="mr-auto">
          <p className="text-[15px] font-semibold">Resumo do dia</p>
          <p className="text-xs text-muted-grey">{resumo?.data_extenso ?? "Hoje"}</p>
        </div>
        <button onClick={carregar} disabled={carregando} aria-label="Atualizar o resumo" className="rounded-lg p-2 text-muted-grey hover:bg-raised disabled:opacity-50">
          {carregando ? <Loader2 size={16} className="animate-spin" /> : <RotateCw size={16} />}
        </button>
      </div>

      {erro && <p className="mt-4 text-[13px] text-[#fca5a5]">Não deu para montar o resumo agora: {erro}</p>}

      {resumo && (
        <>
          {resumo.em_dia && (
            <p className="mt-4 flex items-center gap-2 rounded-xl bg-[#22c55e]/10 px-4 py-3 text-[14px] text-[#86efac]">
              <CheckCircle2 size={16} /> Tudo em dia na carteira. Nada urgente para hoje.
            </p>
          )}

          {resumo.tarefas.length > 0 && (
            <ul className="mt-4 space-y-2">
              {resumo.tarefas.map((t) => (
                <li key={t.id}>
                  <div className="flex items-center gap-3 rounded-xl bg-raised/70 px-4 py-3">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${COR_URGENCIA[t.urgencia]}`} aria-label={`Urgência ${t.urgencia}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px]">{t.texto}</p>
                      <p className="text-xs text-muted-grey">{t.detalhe}</p>
                    </div>
                    {t.pergunta && (
                      <button
                        onClick={() => aoPerguntar(t.pergunta!)}
                        title="Perguntar ao Dimy"
                        className="rounded-lg p-2 text-muted-grey hover:bg-surface hover:text-pure-white"
                      >
                        <MessageSquare size={15} />
                      </button>
                    )}
                    <button
                      onClick={t.acao === "avisos" ? aoAvisos : aoCarteira}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-muted-grey hover:bg-surface hover:text-pure-white"
                    >
                      {t.acao === "avisos" ? <Bell size={13} /> : <Users size={13} />}
                      {t.acao === "avisos" ? "Avisos" : "Carteira"}
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {resumo.prazos.length > 0 && (
            <>
              <p className="mt-5 text-[13px] font-medium text-muted-grey">Prazos que chegam</p>
              <ul className="mt-2 space-y-1.5">
                {resumo.prazos.map((p) => (
                  <li key={p.titulo} className="flex items-start gap-3 text-[14px]">
                    <CalendarClock size={15} className={`mt-0.5 shrink-0 ${p.dias <= 7 ? "text-signal-orange" : "text-muted-grey"}`} />
                    <span className="flex-1">
                      {p.titulo} <span className="text-muted-grey">· {dataCurta(p.data)} ({p.quando})</span>
                      <span className="block text-xs text-muted-grey">{p.detalhe}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {n && n.clientes > 0 && (
            <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ["Clientes", String(n.clientes)],
                ["Avisos a enviar", String(n.avisos_pendentes)],
                ["Enviados (7 dias)", String(n.avisos_enviados_7d)],
                ["Notas enviadas (7 dias)", n.vendas_7d ? `${n.notas_enviadas_7d} · ${brl(n.vendas_7d)} em vendas` : String(n.notas_enviadas_7d)],
              ].map(([rotulo, valor]) => (
                <div key={rotulo} className="rounded-xl bg-raised/50 px-3 py-2">
                  <p className="text-[11px] text-muted-grey">{rotulo}</p>
                  <p className="truncate text-[15px] font-semibold">{valor}</p>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
