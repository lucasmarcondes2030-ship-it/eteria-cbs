"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Bell, Brain, FileText, LogOut, PanelLeftClose, PanelLeftOpen, Plug, Sparkles, StickyNote, Users, X, type LucideIcon } from "lucide-react";
import { brl } from "@/lib/api";
import { AGENTE } from "./AvatarAgente";
import { QuadroPostits, type Postit } from "./QuadroPostits";

export type Memoria = { id: string; conteudo: string };
export type SimulacaoResumo = {
  id: string;
  nome_arquivo: string;
  created_at: string;
  impacto_split_payment: { retencao_imediata: number; valor_faturado: number };
};
type Vista = "menu" | "notas" | "memoria" | "postits";

function Dica({ texto }: { texto: string }) {
  return (
    <span className="pointer-events-none absolute left-14 z-50 whitespace-nowrap rounded-md border border-border-dark bg-surface px-2 py-1 text-xs text-pure-white opacity-0 shadow-lg transition group-hover:opacity-100">
      {texto}
    </span>
  );
}

function IconeRail({ icone: Icone, rotulo, onClick, destaque }: { icone: LucideIcon; rotulo: string; onClick: () => void; destaque?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-label={rotulo}
      className={`group relative flex h-10 w-10 items-center justify-center rounded-full transition ${
        destaque ? "bg-electric-purple text-pure-white hover:brightness-110" : "text-muted-grey hover:bg-raised hover:text-pure-white"
      }`}
    >
      <Icone size={18} />
      <Dica texto={rotulo} />
    </button>
  );
}

function ItemPainel({
  icone: Icone,
  foto,
  titulo,
  descricao,
  ativo,
  destaque,
  onClick,
}: {
  icone?: LucideIcon;
  foto?: string;
  titulo: string;
  descricao: string;
  ativo?: boolean;
  destaque?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${ativo ? "bg-raised" : "hover:bg-raised/70"}`}
    >
      {ativo && <span aria-hidden className="absolute -left-1 top-1/2 h-8 w-1 -translate-y-1/2 rounded-full bg-core-blue" />}
      {foto ? (
        <img src={foto} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-electric-purple/40" />
      ) : (
        Icone && (
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
              destaque ? "bg-electric-purple text-pure-white" : "text-[#a78bfa]"
            }`}
          >
            <Icone size={19} />
          </span>
        )
      )}
      <span className="min-w-0">
        <span className="block text-[15px] font-medium">{titulo}</span>
        <span className="block truncate text-[13px] text-muted-grey">{descricao}</span>
      </span>
    </button>
  );
}

/** Faixa de ícones à esquerda e painel que abre por cima, no estilo do Super Estúdio da Eteria. */
export function BarraLateral({
  email,
  escritorio,
  simulacoes,
  memorias,
  postits,
  setPostits,
  aoSimular,
  aoConectores,
  aoCarteira,
  aoAvisos,
  aoAbrirSimulacao,
  aoEsquecer,
  aoSair,
  pedidoAbrir = 0,
}: {
  email: string | null;
  escritorio: string | null;
  simulacoes: SimulacaoResumo[];
  memorias: Memoria[];
  postits: Postit[];
  setPostits: (f: (l: Postit[]) => Postit[]) => void;
  aoSimular: () => void;
  aoConectores: () => void;
  aoCarteira: () => void;
  aoAvisos: () => void;
  aoAbrirSimulacao: (s: SimulacaoResumo) => void;
  aoEsquecer: (id: string) => void;
  aoSair: () => void;
  /** Contador: cada aumento abre o painel (usado pelos botões do topo no celular). */
  pedidoAbrir?: number;
}) {
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    if (pedidoAbrir) setAberto(true);
  }, [pedidoAbrir]);
  const [vista, setVista] = useState<Vista>("menu");
  const iniciais = (email ?? "?").slice(0, 2).toUpperCase();

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);

  const abrir = (v: Vista = "menu") => {
    setVista(v);
    setAberto(true);
  };
  const executar = (acao: () => void) => () => {
    setAberto(false);
    acao();
  };

  return (
    <>
      {/* Faixa de ícones */}
      <nav className="hidden w-[68px] shrink-0 flex-col items-center gap-2 py-3 lg:flex">
        <div className="flex h-full w-[56px] flex-col items-center gap-2 rounded-2xl border border-border-dark bg-surface py-3">
          <IconeRail icone={PanelLeftOpen} rotulo="Abrir o menu" onClick={() => abrir()} />
          <button onClick={() => abrir()} aria-label={AGENTE.nome} className="group relative mt-1 rounded-full ring-2 ring-core-blue/70 ring-offset-2 ring-offset-surface">
            <img src={AGENTE.foto} alt="" className="h-10 w-10 rounded-full object-cover" />
            <Dica texto={`${AGENTE.nome} · Reforma Tributária`} />
          </button>
          <IconeRail icone={Sparkles} rotulo="Simular nota fiscal" onClick={aoSimular} destaque />
          <span className="my-1 h-px w-8 bg-border-dark" />
          <IconeRail icone={Users} rotulo="Carteira de clientes" onClick={aoCarteira} />
          <IconeRail icone={Bell} rotulo="Avisos aos clientes" onClick={aoAvisos} />
          <IconeRail icone={StickyNote} rotulo="Post-its" onClick={() => abrir("postits")} />
          <IconeRail icone={FileText} rotulo="Notas simuladas" onClick={() => abrir("notas")} />
          <IconeRail icone={Brain} rotulo="O que o Dimy lembra" onClick={() => abrir("memoria")} />
          <IconeRail icone={Plug} rotulo="Conectores" onClick={aoConectores} />
          <div className="flex-1" />
          <span title={email ?? ""} className="flex h-9 w-9 items-center justify-center rounded-full border border-border-dark bg-obsidian font-mono text-[11px] font-semibold">
            {iniciais}
          </span>
          <IconeRail icone={LogOut} rotulo="Sair" onClick={aoSair} />
        </div>
      </nav>

      {aberto && (
        <>
          <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={() => setAberto(false)} aria-hidden />
          <aside className="fixed inset-y-2 left-2 z-50 flex w-[calc(100%-16px)] max-w-[340px] flex-col rounded-2xl border border-border-dark bg-surface shadow-2xl shadow-black/70">
            <button onClick={() => setAberto(false)} className="flex items-center gap-3 px-5 pb-2 pt-5 text-sm text-[#d4d4d8] hover:text-pure-white">
              <PanelLeftClose size={18} /> Fechar
            </button>

            {vista === "menu" ? (
              <div className="flex-1 overflow-y-auto px-3 pb-3">
                <p className="px-3 pb-2 pt-4 text-xs font-semibold uppercase tracking-wider text-muted-grey">Especialista</p>
                <ItemPainel foto={AGENTE.foto} titulo={AGENTE.nome} descricao="Reforma Tributária, CBS e IBS" ativo onClick={() => setAberto(false)} />
                <ItemPainel icone={Sparkles} destaque titulo="Simular nota fiscal" descricao="CBS, IBS e Split Payment de uma DANFE" onClick={executar(aoSimular)} />

                <span className="mx-3 my-4 block h-px bg-border-dark" />
                <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-grey">Com o {AGENTE.nome}</p>
                <ItemPainel icone={Users} titulo="Carteira de clientes" descricao="MEIs, CNPJ técnico e quem precisa agir" onClick={executar(aoCarteira)} />
                <ItemPainel icone={Bell} titulo="Avisos aos clientes" descricao="O Dimy prepara, você revisa e envia" onClick={executar(aoAvisos)} />
                <ItemPainel icone={StickyNote} titulo="Post-its" descricao={postits.length ? `${postits.length} no quadro` : "Lembretes, prazos e pendências"} onClick={() => setVista("postits")} />
                <ItemPainel icone={FileText} titulo="Notas simuladas" descricao={`${simulacoes.length} simulação(ões) guardada(s)`} onClick={() => setVista("notas")} />
                <ItemPainel icone={Brain} titulo="Memória" descricao="O que o Dimy sabe de você" onClick={() => setVista("memoria")} />
                <ItemPainel icone={Plug} titulo="Conectores" descricao="Gmail, Drive, Agenda e outros apps" onClick={executar(aoConectores)} />
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-3 pb-3">
                <button onClick={() => setVista("menu")} className="flex items-center gap-2 px-3 pb-2 pt-4 text-xs font-semibold uppercase tracking-wider text-muted-grey hover:text-pure-white">
                  <ArrowLeft size={14} /> {vista === "notas" ? "Notas simuladas" : vista === "postits" ? "Post-its" : "Memória"}
                </button>
                {vista === "notas" &&
                  (simulacoes.length === 0 ? (
                    <p className="px-3 py-2 text-sm text-muted-grey">As notas que você simular aparecem aqui.</p>
                  ) : (
                    simulacoes.map((s) => (
                      <button key={s.id} onClick={executar(() => aoAbrirSimulacao(s))} className="block w-full rounded-xl px-3 py-2.5 text-left hover:bg-raised">
                        <span className="block truncate text-sm">{s.nome_arquivo}</span>
                        <span className="block font-mono text-[11px] text-muted-grey">
                          retenção {brl(s.impacto_split_payment.retencao_imediata)} · {new Date(s.created_at).toLocaleDateString("pt-BR")}
                        </span>
                      </button>
                    ))
                  ))}
                {vista === "postits" && <QuadroPostits postits={postits} setPostits={setPostits} />}
                {vista === "memoria" &&
                  (memorias.length === 0 ? (
                    <p className="px-3 py-2 text-sm leading-6 text-muted-grey">
                      O Dimy guarda sozinho o que você contar sobre o seu escritório e os seus clientes, para usar nas próximas conversas.
                    </p>
                  ) : (
                    memorias.map((m) => (
                      <div key={m.id} className="group flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm text-[#d4d4d8] hover:bg-raised">
                        <span className="flex-1 leading-5">{m.conteudo}</span>
                        <button onClick={() => aoEsquecer(m.id)} aria-label="Esquecer" className="text-muted-grey opacity-0 hover:text-danger group-hover:opacity-100">
                          <X size={14} />
                        </button>
                      </div>
                    ))
                  ))}
              </div>
            )}

            <div className="space-y-1 border-t border-border-dark p-3">
              <div className="flex items-center gap-3 px-3 py-2">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-dark bg-obsidian font-mono text-[11px] font-semibold">
                  {iniciais}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm">{email}</p>
                  {escritorio && <p className="truncate text-xs text-muted-grey">{escritorio}</p>}
                </div>
              </div>
              <button onClick={aoSair} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[#d4d4d8] hover:bg-raised hover:text-danger">
                <LogOut size={17} /> Sair
              </button>
            </div>
          </aside>
        </>
      )}
    </>
  );
}
