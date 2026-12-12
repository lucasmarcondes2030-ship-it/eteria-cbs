"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertCircle, ArrowUp, CheckCircle2, Menu, Plus } from "lucide-react";
import { api, enviarMensagem, getSupabase, type Simulacao } from "@/lib/api";
import {
  carregarConectores,
  catalogoPadrao,
  logoApp,
  nomeApp,
  salvarAtivos,
  type Conector,
} from "@/lib/conectores";
import { AGENTE, AvatarAgente } from "./AvatarAgente";
import { BarraLateral, type Aba, type ConversaResumo, type Memoria, type SimulacaoResumo } from "./BarraLateral";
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
  avisos?: string[];
  simulacao?: Simulacao;
  pendente?: boolean;
  erro?: boolean;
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
  const [conectores, setConectores] = useState<Conector[]>(catalogoPadrao);
  const [carregandoConectores, setCarregandoConectores] = useState(false);
  const [simulacaoFoco, setSimulacaoFoco] = useState<string | null>(null);
  const [simulacoes, setSimulacoes] = useState<SimulacaoResumo[]>([]);
  const [conversas, setConversas] = useState<ConversaResumo[]>([]);
  const [memorias, setMemorias] = useState<Memoria[]>([]);
  const [painel, setPainel] = useState<{ aberto: boolean; aba: Aba }>({ aberto: false, aba: "conversas" });
  const [appModal, setAppModal] = useState<string | null>(null);
  const aguardandoApp = useRef<string | null>(null);
  const ocupadoRef = useRef(false);
  const rolagem = useRef<HTMLElement>(null);
  // Enquanto o usuário estiver no fim da conversa, a tela acompanha cada trecho da resposta.
  const grudadoNoFim = useRef(true);
  const campo = useRef<HTMLTextAreaElement>(null);
  const mensagensRef = useRef(mensagens);
  mensagensRef.current = mensagens;

  const carregarListas = useCallback(() => {
    api<ConversaResumo[]>("/api/conversas").then(setConversas).catch(() => {});
    api<Memoria[]>("/api/memorias").then(setMemorias).catch(() => {});
    api<SimulacaoResumo[]>("/api/simulacoes").then(setSimulacoes).catch(() => {});
  }, []);
  useEffect(carregarListas, [carregarListas]);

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
        { id: novoId(), papel: "assistente", texto: "", ferramentas: [], conectar: [], avisos: [], pendente: true },
      ]);
      try {
        await enviarMensagem(
          { conversa_id: conversaId, mensagem: conteudo, simulacao_id: simulacaoId, oculta: !mostrar },
          (ev) => {
            if (ev.tipo === "token") atualizarUltima((m) => ({ ...m, texto: m.texto + ev.texto }));
            if (ev.tipo === "ferramenta")
              atualizarUltima((m) => ({ ...m, ferramentas: [...m.ferramentas, { nome: ev.nome, rotulo: ev.rotulo }] }));
            if (ev.tipo === "conectar")
              atualizarUltima((m) => ({ ...m, conectar: [...new Set([...m.conectar, ev.toolkit])] }));
            if (ev.tipo === "sugestoes") setSugestoes(ev.itens);
            if (ev.tipo === "aviso") atualizarUltima((m) => ({ ...m, avisos: [...(m.avisos ?? []), ev.mensagem] }));
          },
        );
      } catch (e) {
        atualizarUltima((m) => ({ ...m, avisos: [...(m.avisos ?? []), (e as Error).message] }));
      } finally {
        atualizarUltima((m) => ({ ...m, pendente: false }));
        ocupadoRef.current = false;
        setOcupado(false);
        // Título novo na lista e fatos que o Dimy tenha guardado na memória.
        carregarListas();
      }
    },
    [conversaId, simulacaoFoco, carregarListas],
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

  const fecharPainel = useCallback(() => setPainel((p) => ({ ...p, aberto: false })), []);

  function novaConversa() {
    fecharPainel();
    setConversaId(novoId());
    setMensagens([]);
    setSugestoes(SUGESTOES_INICIAIS);
    setSimulacaoFoco(null);
    setMostrarUpload(false);
  }

  async function abrirConversa(id: string) {
    if (ocupadoRef.current) return;
    fecharPainel();
    if (id === conversaId) return;
    try {
      const salvas = await api<{ papel: Mensagem["papel"]; texto: string; extras: Record<string, unknown> }[]>(
        `/api/conversas/${id}`,
      );
      const lista: Mensagem[] = [];
      for (const m of salvas) {
        if (m.papel === "usuario" && m.extras?.oculta) continue;
        if (m.papel === "sistema" && m.extras?.simulacao_id) {
          try {
            const simulacao = await api<Simulacao>(`/api/simulacoes/${m.extras.simulacao_id}`);
            lista.push({ id: novoId(), papel: "sistema", texto: "", ferramentas: [], conectar: [], simulacao });
          } catch {}
          continue;
        }
        lista.push({
          id: novoId(),
          papel: m.papel,
          texto: m.texto,
          ferramentas: (m.extras?.ferramentas as Ferramenta[]) ?? [],
          conectar: (m.extras?.conectar as string[]) ?? [],
          avisos: (m.extras?.avisos as string[]) ?? [],
        });
      }
      grudadoNoFim.current = true;
      setConversaId(id);
      setMensagens(lista);
      setSugestoes([]);
      setSimulacaoFoco(null);
      setMostrarUpload(false);
    } catch (e) {
      setMensagens((l) => [...l, sistema((e as Error).message, true)]);
    }
  }

  async function apagarConversa(id: string) {
    setConversas((l) => l.filter((c) => c.id !== id));
    await api(`/api/conversas/${id}`, { method: "DELETE" }).catch(() => {});
    if (id === conversaId) novaConversa();
  }

  async function esquecer(id: string) {
    setMemorias((l) => l.filter((m) => m.id !== id));
    await api(`/api/memorias/${id}`, { method: "DELETE" }).catch(() => {});
  }

  function abrirSimulacao(s: SimulacaoResumo) {
    novaConversa();
    setSimulacaoFoco(s.id);
    enviar(`Retome a simulação do arquivo ${s.nome_arquivo} e resuma o impacto.`, { simulacaoId: s.id });
  }

  async function sair() {
    (await getSupabase()).auth.signOut();
  }

  const vazio = mensagens.length === 0;
  const ativosConectados = conectores.filter((c) => c.conectado && c.ativo);

  const campoMensagem = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        enviar(texto);
      }}
      className="relative flex items-end gap-1 rounded-[26px] border border-border-dark bg-surface p-2 shadow-lg shadow-black/30 transition focus-within:border-[#3f3f46]"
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
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition ${
          menuMais ? "bg-raised text-pure-white" : "text-muted-grey hover:bg-raised hover:text-pure-white"
        }`}
      >
        <Plus size={20} className={`transition ${menuMais ? "rotate-45" : ""}`} />
      </button>
      {ativosConectados.length > 0 && (
        <div className="mb-2.5 flex shrink-0 -space-x-1.5" title={ativosConectados.map((c) => c.nome).join(", ")}>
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
        placeholder={`Pergunte ao ${AGENTE.nome}`}
        className="max-h-48 min-h-10 flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-6 outline-none placeholder:text-muted-grey"
      />
      <button
        disabled={ocupado || !texto.trim()}
        aria-label="Enviar"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-core-blue transition hover:brightness-110 disabled:bg-raised disabled:text-muted-grey"
      >
        <ArrowUp size={18} />
      </button>
    </form>
  );

  const chips = sugestoes.length > 0 && !ocupado && (
    <div className={`flex flex-wrap gap-2 ${vazio ? "justify-center" : ""}`}>
      {sugestoes.map((s) => (
        <button
          key={s}
          onClick={() => usarSugestao(s)}
          className="rounded-full border border-border-dark px-3.5 py-1.5 text-[13px] text-[#d4d4d8] transition hover:border-electric-purple hover:text-pure-white"
        >
          {s}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex h-dvh">
      <BarraLateral
        aberta={painel.aberto}
        aba={painel.aba}
        email={email}
        escritorio={escritorio}
        conversas={conversas}
        atual={conversaId}
        simulacoes={simulacoes}
        memorias={memorias}
        aoAbrirPainel={(aba) => setPainel({ aberto: true, aba })}
        aoFechar={fecharPainel}
        aoNova={novaConversa}
        aoAbrirConversa={abrirConversa}
        aoApagarConversa={apagarConversa}
        aoSimular={() => {
          fecharPainel();
          setMostrarUpload(true);
        }}
        aoAbrirSimulacao={abrirSimulacao}
        aoEsquecer={esquecer}
        aoSair={sair}
      />

      <div className="flex min-w-0 flex-1 flex-col lg:pl-16">
        {/* Topo só no celular, onde a faixa de ícones não aparece */}
        <header className="flex items-center gap-3 px-3 py-2.5 lg:hidden">
          <button
            onClick={() => setPainel((p) => ({ ...p, aberto: true }))}
            aria-label="Abrir o menu"
            className="rounded-lg p-2 text-muted-grey hover:bg-surface hover:text-pure-white"
          >
            <Menu size={20} />
          </button>
          <Logo tamanho={18} />
        </header>

        <main
          ref={rolagem}
          onScroll={(e) => {
            const el = e.currentTarget;
            grudadoNoFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          }}
          className={`flex-1 overflow-y-auto ${vazio && !mostrarUpload ? "flex items-center" : ""}`}
        >
          {vazio && !mostrarUpload ? (
            <section className="mx-auto w-full max-w-[720px] px-4 pb-[10vh]">
              <div className="flex flex-col items-center text-center">
                <AvatarAgente tamanho={64} destaque />
                <h1 className="mt-6 text-[28px] font-semibold tracking-tight sm:text-[32px]">
                  Como posso ajudar hoje<span className="text-signal-orange">?</span>
                </h1>
                <p className="mt-2 max-w-md text-[15px] text-muted-grey">
                  Sou o {AGENTE.nome}. Tiro dúvidas sobre CBS, IBS e Split Payment e simulo o impacto das suas notas fiscais.
                </p>
              </div>
              <div className="mt-8">{campoMensagem}</div>
              <div className="mt-4">{chips}</div>
            </section>
          ) : (
            <div className="mx-auto w-full max-w-[720px] space-y-7 px-4 py-6">
              {mensagens.map((m) => (
                <MensagemView key={m.id} m={m} aoConectar={setAppModal} />
              ))}
              {mostrarUpload && <FileUploader aoFechar={() => setMostrarUpload(false)} aoSimular={aoSimular} />}
            </div>
          )}
        </main>

        {!(vazio && !mostrarUpload) && (
          <div className="px-4 pb-3">
            <div className="mx-auto w-full max-w-[720px] space-y-3">
              {chips}
              {campoMensagem}
              <p className="text-center text-[11px] text-muted-grey">
                O {AGENTE.nome} pode errar. Confira os valores antes de usar em obrigações.
              </p>
            </div>
          </div>
        )}
      </div>

      <ComposioAuthModal toolkit={appModal} aoFechar={() => setAppModal(null)} aoConfirmar={confirmarAcesso} />
    </div>
  );
}

function sistema(texto: string, erro = false): Mensagem {
  return { id: novoId(), papel: "sistema", texto, ferramentas: [], conectar: [], erro };
}

function MensagemView({ m, aoConectar }: { m: Mensagem; aoConectar: (toolkit: string) => void }) {
  if (m.papel === "usuario")
    return (
      <div className="flex justify-end">
        {/* pre-line mantém as quebras de linha e junta espaços repetidos */}
        <p className="max-w-[80%] whitespace-pre-line rounded-3xl bg-raised px-4 py-2.5 text-[15px] leading-6">{m.texto}</p>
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
    <div className="flex gap-3">
      <div className="pt-0.5">
        <AvatarAgente tamanho={28} />
      </div>
      <div className="min-w-0 flex-1">
        {m.ferramentas.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {m.ferramentas.map((f, i) => {
              const ativa = m.pendente && i === m.ferramentas.length - 1 && !m.texto;
              return (
                <span
                  key={i}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] ${
                    ativa ? "bg-core-blue/10 text-core-blue" : "bg-raised text-muted-grey"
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
          <div className="markdown text-[15px] leading-7 text-[#e4e4e7]">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.texto}</ReactMarkdown>
          </div>
        ) : (
          m.pendente && (
            <p className="digitando pt-1 text-xl leading-none text-muted-grey">
              <span>.</span>
              <span>.</span>
              <span>.</span>
            </p>
          )
        )}
        {(m.avisos ?? []).map((aviso, i) => (
          <p key={i} className="mt-2 flex items-start gap-1.5 text-[13px] text-signal-orange">
            <AlertCircle size={14} className="mt-0.5 shrink-0" /> {aviso}
          </p>
        ))}
        {m.conectar.map((app) => (
          <button
            key={app}
            onClick={() => aoConectar(app)}
            className="mt-3 inline-flex items-center gap-2 rounded-full border border-electric-purple bg-electric-purple/10 px-4 py-2 text-sm font-medium transition hover:bg-electric-purple/20"
          >
            <img src={logoApp(app)} alt="" className="h-4 w-4" /> Conectar {nomeApp(app)}
          </button>
        ))}
      </div>
    </div>
  );
}
