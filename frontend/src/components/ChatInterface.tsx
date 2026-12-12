"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertCircle, ArrowUp, CheckCircle2, FileUp, LogOut, MessageSquarePlus, Plug, Plus } from "lucide-react";
import { api, brl, enviarMensagem, getSupabase, type Simulacao } from "@/lib/api";
import {
  carregarConectores,
  catalogoPadrao,
  logoApp,
  nomeApp,
  salvarAtivos,
  type Conector,
} from "@/lib/conectores";
import { AGENTE, AvatarAgente } from "./AvatarAgente";
import { ComposioAuthModal, type Acesso } from "./ComposioAuthModal";
import { FileUploader } from "./FileUploader";
import { Logo } from "./Logo";
import { MenuMais } from "./MenuMais";
import { TaxComparisonCard } from "./TaxComparisonCard";

type Ferramenta = { nome: string; rotulo: string };
type Mensagem = {
  id: string;
  papel: "usuario" | "assistente" | "sistema";
  texto: string;
  ferramentas: Ferramenta[];
  conectar: string[];
  simulacao?: Simulacao;
  pendente?: boolean;
  erro?: boolean;
};
type SimulacaoResumo = {
  id: string;
  nome_arquivo: string;
  created_at: string;
  impacto_split_payment: { retencao_imediata: number; valor_faturado: number };
};

const SIMULAR = "Simular uma nota fiscal";
const SUGESTOES_INICIAIS = [SIMULAR, "Como o Split Payment afeta meu caixa?", "O que muda em 2027 com a CBS?"];

const novoId = () => crypto.randomUUID();

export function ChatInterface({ email, escritorio }: { email: string | null; escritorio: string | null }) {
  const [conversaId, setConversaId] = useState(novoId);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [sugestoes, setSugestoes] = useState<string[]>(SUGESTOES_INICIAIS);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [mostrarUpload, setMostrarUpload] = useState(false);
  const [menuMais, setMenuMais] = useState(false);
  const [menuConta, setMenuConta] = useState(false);
  const [conectores, setConectores] = useState<Conector[]>(catalogoPadrao);
  const [carregandoConectores, setCarregandoConectores] = useState(false);
  const [simulacaoFoco, setSimulacaoFoco] = useState<string | null>(null);
  const [historico, setHistorico] = useState<SimulacaoResumo[]>([]);
  const [appModal, setAppModal] = useState<string | null>(null);
  const aguardandoApp = useRef<string | null>(null);
  const ocupadoRef = useRef(false);
  const rolagem = useRef<HTMLElement>(null);
  // Enquanto o usuário estiver no fim da conversa, a tela acompanha cada trecho da resposta.
  const grudadoNoFim = useRef(true);
  const campo = useRef<HTMLTextAreaElement>(null);
  const mensagensRef = useRef(mensagens);
  mensagensRef.current = mensagens;

  const carregarHistorico = useCallback(() => {
    api<SimulacaoResumo[]>("/api/simulacoes").then(setHistorico).catch(() => {});
  }, []);
  useEffect(carregarHistorico, [carregarHistorico]);

  const atualizarConectores = useCallback(async () => {
    setCarregandoConectores(true);
    try {
      setConectores(await carregarConectores(conversaId));
    } catch {
      // Sem backend ou sem Composio: o menu mostra o catálogo como não conectado.
    } finally {
      setCarregandoConectores(false);
    }
  }, [conversaId]);

  useEffect(() => {
    const el = rolagem.current;
    // Na abertura, sem mensagens, a tela fica no topo para mostrar o Dimy.
    if (!el || (mensagens.length === 0 && !mostrarUpload)) return;
    if (grudadoNoFim.current) el.scrollTop = el.scrollHeight;
  }, [mensagens, mostrarUpload]);

  // Altura do campo acompanha o texto, até o limite do max-h.
  useEffect(() => {
    const el = campo.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [texto]);

  const atualizarUltima = (alterar: (m: Mensagem) => Mensagem) =>
    setMensagens((lista) => [...lista.slice(0, -1), alterar(lista[lista.length - 1])]);

  const enviar = useCallback(
    async (conteudo: string, opcoes: { mostrar?: boolean; simulacaoId?: string | null } = {}) => {
      const { mostrar = true, simulacaoId = simulacaoFoco } = opcoes;
      if (ocupadoRef.current || !conteudo.trim()) return;
      ocupadoRef.current = true;
      grudadoNoFim.current = true;
      setOcupado(true);
      setTexto("");
      setSugestoes([]);
      setMensagens((lista) => [
        ...lista,
        ...(mostrar ? [{ id: novoId(), papel: "usuario" as const, texto: conteudo, ferramentas: [], conectar: [] }] : []),
        { id: novoId(), papel: "assistente", texto: "", ferramentas: [], conectar: [], pendente: true },
      ]);
      try {
        await enviarMensagem({ conversa_id: conversaId, mensagem: conteudo, simulacao_id: simulacaoId }, (ev) => {
          if (ev.tipo === "token") atualizarUltima((m) => ({ ...m, texto: m.texto + ev.texto }));
          if (ev.tipo === "ferramenta")
            atualizarUltima((m) => ({ ...m, ferramentas: [...m.ferramentas, { nome: ev.nome, rotulo: ev.rotulo }] }));
          if (ev.tipo === "conectar")
            atualizarUltima((m) => ({ ...m, conectar: [...new Set([...m.conectar, ev.toolkit])] }));
          if (ev.tipo === "sugestoes") setSugestoes(ev.itens);
          if (ev.tipo === "aviso") atualizarUltima((m) => ({ ...m, texto: `${m.texto}\n\n> ${ev.mensagem}\n\n` }));
        });
      } catch (e) {
        atualizarUltima((m) => ({ ...m, texto: `${m.texto}\n\n> ${(e as Error).message}` }));
      } finally {
        atualizarUltima((m) => ({ ...m, pendente: false }));
        ocupadoRef.current = false;
        setOcupado(false);
      }
    },
    [conversaId, simulacaoFoco],
  );

  // Depois do login, a Composio manda a outra aba para /conectado, que avisa esta aba.
  useEffect(() => {
    const canal = new BroadcastChannel("eteria-composio");
    canal.onmessage = async ({ data }) => {
      const app = aguardandoApp.current;
      if (!app) return;
      aguardandoApp.current = null;
      if (data?.status && data.status !== "success") {
        setMensagens((l) => [...l, sistema(`O login no ${nomeApp(app)} não foi concluído (${data.status}).`, true)]);
        return;
      }
      setMensagens((l) => [...l, sistema(`${nomeApp(app)} conectado.`)]);
      atualizarConectores();
      // Só retoma a conversa se ela já tiver começado; conectar pelo menu não dispara resposta.
      if (!ocupadoRef.current && mensagensRef.current.some((m) => m.papel === "usuario")) {
        enviar(`${nomeApp(app)} está conectado. Continue o pedido anterior; se não houver, apenas confirme.`, {
          mostrar: false,
        });
      }
    };
    return () => canal.close();
  }, [enviar, atualizarConectores]);

  async function confirmarAcesso(toolkit: string, acesso: Acesso) {
    const aba = window.open("", "_blank"); // abre já para o navegador não bloquear a janela
    try {
      const { url } = await api<{ url: string }>("/api/composio/acesso", {
        method: "POST",
        body: JSON.stringify({ conversa_id: conversaId, toolkit, acesso }),
      });
      if (aba) aba.location.href = url;
      aguardandoApp.current = toolkit;
      setAppModal(null);
      setMensagens((l) => [...l, sistema(`Conclua o login do ${nomeApp(toolkit)} na nova aba.`)]);
    } catch (e) {
      aba?.close();
      setAppModal(null);
      setMensagens((l) => [...l, sistema((e as Error).message, true)]);
    }
  }

  async function alternarConector(slug: string) {
    const ativos = conectores.filter((c) => c.conectado && (c.slug === slug ? !c.ativo : c.ativo)).map((c) => c.slug);
    // Mostra a mudança na hora e confirma com o servidor.
    setConectores((lista) => lista.map((c) => (c.slug === slug ? { ...c, ativo: !c.ativo } : c)));
    try {
      setConectores(await salvarAtivos(conversaId, ativos));
    } catch {
      atualizarConectores();
    }
  }

  function aoSimular(simulacao: Simulacao) {
    setMostrarUpload(false);
    setSimulacaoFoco(simulacao.simulacao_id);
    carregarHistorico();
    setMensagens((l) => [...l, { id: novoId(), papel: "sistema", texto: "", ferramentas: [], conectar: [], simulacao }]);
    enviar("Analise esta simulação e me dê o parecer executivo para o cliente, com foco no caixa.", {
      mostrar: false,
      simulacaoId: simulacao.simulacao_id,
    });
  }

  function usarSugestao(s: string) {
    if (s === SIMULAR) setMostrarUpload(true);
    else enviar(s);
  }

  function novaConversa() {
    setConversaId(novoId());
    setMensagens([]);
    setSugestoes(SUGESTOES_INICIAIS);
    setSimulacaoFoco(null);
    setMostrarUpload(false);
    setMenuConta(false);
  }

  async function sair() {
    (await getSupabase()).auth.signOut();
  }

  const vazio = mensagens.length === 0;
  const ativosConectados = conectores.filter((c) => c.conectado && c.ativo);
  const iniciais = (email ?? "?").slice(0, 2).toUpperCase();

  return (
    <div className="flex h-dvh flex-col">
      {/* Topo */}
      <header className="flex items-center justify-between border-b border-border-dark px-4 py-3 sm:px-6">
        <Logo tamanho={24} />
        <div className="relative">
          <button
            onClick={() => setMenuConta((v) => !v)}
            className="flex items-center gap-3 rounded-full py-1 pl-1 pr-3 transition hover:bg-surface"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-border-dark bg-surface font-mono text-xs font-semibold">
              {iniciais}
            </span>
            <span className="hidden max-w-[240px] truncate text-sm text-[#d4d4d8] sm:block">{email}</span>
          </button>
          {menuConta && (
            <div className="absolute right-0 top-full z-30 mt-2 w-72 rounded-lg border border-border-dark bg-surface p-2 shadow-2xl shadow-black/60">
              {escritorio && <p className="truncate px-3 pb-2 pt-1 text-xs text-muted-grey">{escritorio}</p>}
              <ItemMenu icone={MessageSquarePlus} rotulo="Nova conversa" onClick={novaConversa} />
              <ItemMenu
                icone={FileUp}
                rotulo="Simular nota fiscal"
                onClick={() => {
                  setMostrarUpload(true);
                  setMenuConta(false);
                }}
              />
              <p className="px-3 pb-1 pt-3 text-xs text-muted-grey">Simulações recentes</p>
              <div className="max-h-56 overflow-y-auto">
                {historico.length === 0 && <p className="px-3 py-2 text-xs text-muted-grey">Nenhuma nota simulada ainda.</p>}
                {historico.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => {
                      setMenuConta(false);
                      setSimulacaoFoco(s.id);
                      enviar(`Retome a simulação do arquivo ${s.nome_arquivo} e resuma o impacto.`, { simulacaoId: s.id });
                    }}
                    className="block w-full rounded-md px-3 py-2 text-left hover:bg-raised"
                  >
                    <span className="block truncate text-sm">{s.nome_arquivo}</span>
                    <span className="block font-mono text-[11px] text-muted-grey">
                      retenção {brl(s.impacto_split_payment.retencao_imediata)}
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-2 border-t border-border-dark pt-2">
                <ItemMenu icone={LogOut} rotulo="Sair" onClick={sair} />
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Conversa */}
      <main
        ref={rolagem}
        onScroll={(e) => {
          const el = e.currentTarget;
          grudadoNoFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="flex-1 overflow-y-auto"
      >
        <div className="mx-auto w-full max-w-[820px] px-4 pb-6">
          {vazio && (
            <section className="flex flex-col items-center pb-10 pt-[6vh] text-center">
              <AvatarAgente tamanho={112} destaque />
              <h1 className="mt-8 text-[40px] font-bold leading-tight tracking-tight">
                Oi! Sou o {AGENTE.nome}<span className="text-signal-orange">.</span>
              </h1>
              <p className="mt-2 text-muted-grey">Especialista em Reforma Tributária do Eteria CBS</p>
            </section>
          )}

          <div className="space-y-6">
            {vazio && (
              <div className="flex gap-4">
                <AvatarAgente tamanho={40} />
                <div className="space-y-3 pt-2 text-[17px] leading-relaxed">
                  <p>Oi, tudo bem! Eu ajudo você a entender a Reforma Tributária na prática.</p>
                  <p>
                    Envie uma nota fiscal e eu calculo CBS, IBS e o efeito do Split Payment no caixa, com a calculadora
                    oficial da Receita. Pelo <span className="text-pure-white">+</span>, você conecta Gmail, Drive,
                    Agenda e outros apps para eu levar o resultado até lá.
                  </p>
                  <p>Por onde começamos?</p>
                </div>
              </div>
            )}
            {mensagens.map((m) => (
              <MensagemView key={m.id} m={m} aoConectar={setAppModal} />
            ))}
          </div>

          {mostrarUpload && (
            <div className="mt-6">
              <FileUploader aoFechar={() => setMostrarUpload(false)} aoSimular={aoSimular} />
            </div>
          )}
        </div>
      </main>

      {/* Sugestões e campo de mensagem */}
      <div className="px-4 pb-4">
        <div className="mx-auto w-full max-w-[820px]">
          {sugestoes.length > 0 && !ocupado && (
            <div className="mb-3 flex flex-wrap gap-2">
              {sugestoes.map((s) => (
                <button
                  key={s}
                  onClick={() => usarSugestao(s)}
                  className="rounded-full border border-border-dark bg-surface px-4 py-2 text-sm font-medium transition hover:border-electric-purple"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              enviar(texto);
            }}
            className="relative flex items-end gap-2 rounded-xl border border-core-blue/70 bg-surface p-2 transition focus-within:border-core-blue"
          >
            {menuMais && (
              <MenuMais
                conectores={conectores}
                carregando={carregandoConectores}
                aoFechar={() => setMenuMais(false)}
                aoAnexar={() => {
                  setMenuMais(false);
                  setMostrarUpload(true);
                }}
                aoConectar={(slug) => {
                  setMenuMais(false);
                  setAppModal(slug);
                }}
                aoAlternar={alternarConector}
              />
            )}
            <button
              type="button"
              onClick={() => {
                if (!menuMais) atualizarConectores();
                setMenuMais((v) => !v);
              }}
              aria-label="Adicionar arquivo ou conector"
              aria-expanded={menuMais}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition ${
                menuMais ? "bg-raised text-pure-white" : "text-muted-grey hover:bg-raised hover:text-pure-white"
              }`}
            >
              <Plus size={20} className={`transition ${menuMais ? "rotate-45" : ""}`} />
            </button>
            {ativosConectados.length > 0 && (
              <div className="mb-3 flex shrink-0 -space-x-1.5" title={ativosConectados.map((c) => c.nome).join(", ")}>
                {ativosConectados.slice(0, 4).map((c) => (
                  <span key={c.slug} className="flex h-6 w-6 items-center justify-center rounded-full border border-border-dark bg-obsidian">
                    <img src={logoApp(c.slug)} alt={c.nome} className="h-3.5 w-3.5" />
                  </span>
                ))}
              </div>
            )}
            <textarea
              ref={campo}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  enviar(texto);
                }
              }}
              rows={1}
              maxLength={4000}
              placeholder="Pergunte sobre CBS, IBS e Split Payment, ou peça para enviar o parecer"
              className="max-h-48 min-h-11 flex-1 resize-none bg-transparent px-2 py-3 text-[16px] outline-none placeholder:text-muted-grey"
            />
            <button
              disabled={ocupado || !texto.trim()}
              aria-label="Enviar"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-core-blue transition hover:brightness-110 disabled:opacity-40"
            >
              <ArrowUp size={18} />
            </button>
          </form>
          <p className="mt-2 text-center text-xs text-muted-grey">
            O {AGENTE.nome} pode errar. Confira os valores antes de usar em obrigações.
          </p>
        </div>
      </div>

      <ComposioAuthModal toolkit={appModal} aoFechar={() => setAppModal(null)} aoConfirmar={confirmarAcesso} />
    </div>
  );
}

function sistema(texto: string, erro = false): Mensagem {
  return { id: novoId(), papel: "sistema", texto, ferramentas: [], conectar: [], erro };
}

function ItemMenu({ icone: Icone, rotulo, onClick }: { icone: typeof Plug; rotulo: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-raised">
      <Icone size={16} className="text-muted-grey" />
      {rotulo}
    </button>
  );
}

function MensagemView({ m, aoConectar }: { m: Mensagem; aoConectar: (toolkit: string) => void }) {
  if (m.papel === "usuario")
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-raised px-4 py-3 text-[16px]">{m.texto}</p>
      </div>
    );

  if (m.papel === "sistema")
    return m.simulacao ? (
      <TaxComparisonCard simulacao={m.simulacao} />
    ) : (
      <p className={`flex items-center justify-center gap-1.5 text-xs ${m.erro ? "text-signal-orange" : "text-muted-grey"}`}>
        {m.erro ? <AlertCircle size={12} /> : <CheckCircle2 size={12} />} {m.texto}
      </p>
    );

  return (
    <div className="flex gap-4">
      <AvatarAgente tamanho={40} />
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="mb-1 text-sm font-semibold">{AGENTE.nome}</p>
        {m.ferramentas.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {m.ferramentas.map((f, i) => {
              const ativa = m.pendente && i === m.ferramentas.length - 1 && !m.texto;
              return (
                <span
                  key={i}
                  className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs ${
                    ativa ? "border-core-blue/40 bg-core-blue/10 text-core-blue" : "border-border-dark text-muted-grey"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${ativa ? "animate-pulse bg-core-blue" : "bg-success"}`} />
                  {f.rotulo}
                </span>
              );
            })}
          </div>
        )}
        {m.texto ? (
          <div className="markdown text-[16px]">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.texto}</ReactMarkdown>
          </div>
        ) : (
          m.pendente && (
            <p className="digitando text-xl leading-none text-muted-grey">
              <span>.</span>
              <span>.</span>
              <span>.</span>
            </p>
          )
        )}
        {m.conectar.map((app) => (
          <button
            key={app}
            onClick={() => aoConectar(app)}
            className="mt-3 inline-flex items-center gap-2 rounded-md border border-electric-purple bg-electric-purple/10 px-4 py-2 text-sm font-medium transition hover:bg-electric-purple/20"
          >
            <img src={logoApp(app)} alt="" className="h-4 w-4" /> Conectar {nomeApp(app)}
          </button>
        ))}
      </div>
    </div>
  );
}
