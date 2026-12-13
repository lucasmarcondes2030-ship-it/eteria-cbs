"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertCircle, ArrowRight, ArrowUp, CheckCircle2, ChevronDown, History, Menu, Plug, Plus, Sparkles } from "lucide-react";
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
import { BarraLateral, type Memoria, type SimulacaoResumo } from "./BarraLateral";
import type { Postit } from "./QuadroPostits";
import { ComposioAuthModal, type Acesso } from "./ComposioAuthModal";
import { FileUploader } from "./FileUploader";
import { Historico, type ConversaResumo } from "./Historico";
import { MenuMais } from "./MenuMais";
import { Avisos } from "./Avisos";
import { Carteira } from "./Carteira";
import { ResumoDia } from "./ResumoDia";
import { ArtefatoCompacto, CartaoLeitura, PainelArtefato, type Leitura } from "./Artefatos";

type Ferramenta = { nome: string; rotulo: string };
type Mensagem = {
  id: string;
  /** "artefato" mostra um cartão inteiro na conversa (a simulação de uma nota, por exemplo). */
  papel: "usuario" | "assistente" | "sistema" | "artefato";
  texto: string;
  ferramentas: Ferramenta[];
  conectar: string[];
  avisos?: string[];
  artefatos?: Leitura[];
  pendente?: boolean;
  erro?: boolean;
};

const SIMULAR = "Simular uma nota fiscal";
const PEDIDOS_COMUNS = [
  SIMULAR,
  "Qual é o meu resumo do dia?",
  "Como o Split Payment afeta o caixa do meu cliente?",
  "O que muda em 2027 com a CBS?",
  "Consulte o CNPJ de um cliente e diga o regime dele",
];

const novoId = () => crypto.randomUUID();

export function ChatInterface({ email, escritorio }: { email: string | null; escritorio: string | null }) {
  const [conversaId, setConversaId] = useState(novoId);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [sugestoes, setSugestoes] = useState<string[]>([]);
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
  const [postits, setPostits] = useState<Postit[]>([]);
  const [artefatoAberto, setArtefatoAberto] = useState<Leitura | null>(null);
  const [carteiraAberta, setCarteiraAberta] = useState(false);
  const [avisosAbertos, setAvisosAbertos] = useState(false);
  // Muda ao fechar a Carteira ou os Avisos, para o resumo do dia refletir o que o contador fez.
  const [versaoResumo, setVersaoResumo] = useState(0);
  const [pedidoMenu, setPedidoMenu] = useState(0);
  const [pedidoHistorico, setPedidoHistorico] = useState(0);
  const [appModal, setAppModal] = useState<string | null>(null);
  const aguardandoApp = useRef<string | null>(null);
  const ocupadoRef = useRef(false);
  const rolagem = useRef<HTMLDivElement>(null);
  // Enquanto o usuário estiver no fim da conversa, a tela acompanha cada trecho da resposta.
  const grudadoNoFim = useRef(true);
  const campo = useRef<HTMLTextAreaElement>(null);
  const mensagensRef = useRef(mensagens);
  mensagensRef.current = mensagens;

  const carregarListas = useCallback(() => {
    api<ConversaResumo[]>("/api/conversas").then(setConversas).catch(() => {});
    api<Memoria[]>("/api/memorias").then(setMemorias).catch(() => {});
    api<SimulacaoResumo[]>("/api/simulacoes").then(setSimulacoes).catch(() => {});
    api<Postit[]>("/api/postits").then(setPostits).catch(() => {});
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
    // Sem mensagens, a coluna fica no topo para mostrar o cartão de boas-vindas inteiro.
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

  // Altera a mensagem pelo id. Mensagens de sistema podem entrar durante a resposta
  // (o aviso de login de um app, por exemplo) e não podem receber o texto do Dimy.
  const atualizar = useCallback(
    (id: string, alterar: (m: Mensagem) => Mensagem) =>
      setMensagens((lista) => lista.map((m) => (m.id === id ? alterar(m) : m))),
    [],
  );

  /** Simulações chegam só com o id e são buscadas inteiras. */
  const completar = useCallback(async (bruta: Omit<Leitura, "id">): Promise<Leitura | null> => {
    const item: Leitura = { ...bruta, id: novoId() };
    if (item.tipo !== "simulacao" || !item.simulacao_id || item.simulacao) return item;
    try {
      return { ...item, simulacao: await api<Simulacao>(`/api/simulacoes/${item.simulacao_id}`) };
    } catch {
      return null;
    }
  }, []);

  /** O que o Dimy leu ou montou vira um artefato da própria resposta. */
  const anexarArtefato = useCallback(
    async (idMensagem: string, bruta: Omit<Leitura, "id">) => {
      const item = await completar(bruta);
      if (item) atualizar(idMensagem, (m) => ({ ...m, artefatos: [...(m.artefatos ?? []), item] }));
    },
    [completar, atualizar],
  );

  const enviar = useCallback(
    async (conteudo: string, opcoes: { mostrar?: boolean; simulacaoId?: string | null } = {}) => {
      const { mostrar = true, simulacaoId = simulacaoFoco } = opcoes;
      if (ocupadoRef.current || !conteudo.trim()) return;
      ocupadoRef.current = true;
      grudadoNoFim.current = true;
      setOcupado(true);
      setTexto("");
      setSugestoes([]);
      const id = novoId();
      const mudar = (alterar: (m: Mensagem) => Mensagem) => atualizar(id, alterar);
      setMensagens((lista) => [
        ...lista,
        ...(mostrar ? [{ id: novoId(), papel: "usuario" as const, texto: conteudo, ferramentas: [], conectar: [] }] : []),
        { id, papel: "assistente", texto: "", ferramentas: [], conectar: [], avisos: [], artefatos: [], pendente: true },
      ]);
      try {
        await enviarMensagem(
          { conversa_id: conversaId, mensagem: conteudo, simulacao_id: simulacaoId, oculta: !mostrar },
          (ev) => {
            if (ev.tipo === "token") mudar((m) => ({ ...m, texto: m.texto + ev.texto }));
            if (ev.tipo === "ferramenta")
              mudar((m) => ({ ...m, ferramentas: [...m.ferramentas, { nome: ev.nome, rotulo: ev.rotulo }] }));
            if (ev.tipo === "leitura") anexarArtefato(id, ev.item);
            if (ev.tipo === "conectar")
              mudar((m) => ({ ...m, conectar: [...new Set([...m.conectar, ev.toolkit])] }));
            if (ev.tipo === "sugestoes") setSugestoes(ev.itens);
            if (ev.tipo === "aviso") mudar((m) => ({ ...m, avisos: [...(m.avisos ?? []), ev.mensagem] }));
          },
        );
      } catch (e) {
        mudar((m) => ({ ...m, avisos: [...(m.avisos ?? []), (e as Error).message] }));
      } finally {
        mudar((m) => ({ ...m, pendente: false }));
        ocupadoRef.current = false;
        setOcupado(false);
        carregarListas();
      }
    },
    [conversaId, simulacaoFoco, carregarListas, atualizar, anexarArtefato],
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
    setMensagens((l) => [
      ...l,
      artefato({ tipo: "simulacao", titulo: simulacao.nota.emitente.razao_social ?? "Simulação", simulacao }),
    ]);
    enviar("Analise esta simulação e me dê o parecer executivo para o cliente, com foco no caixa.", {
      mostrar: false,
      simulacaoId: simulacao.simulacao_id,
    });
  }

  function usarPedido(s: string) {
    if (s === SIMULAR) setMostrarUpload(true);
    else enviar(s);
  }

  function novaConversa() {
    setConversaId(novoId());
    setMensagens([]);
    setSugestoes([]);
    setSimulacaoFoco(null);
    setMostrarUpload(false);
    setArtefatoAberto(null);
  }

  async function abrirConversa(id: string) {
    if (ocupadoRef.current || id === conversaId) return;
    try {
      const salvas = await api<{ papel: Mensagem["papel"]; texto: string; extras: Record<string, unknown> }[]>(
        `/api/conversas/${id}`,
      );
      const lista: Mensagem[] = [];
      for (const m of salvas) {
        if (m.papel === "usuario" && m.extras?.oculta) continue;
        if (m.papel === "sistema" && m.extras?.simulacao_id) {
          const item = await completar({ tipo: "simulacao", titulo: "Simulação", simulacao_id: String(m.extras.simulacao_id) });
          if (item) lista.push({ ...artefato(item), artefatos: [item] });
          continue;
        }
        const artefatos: Leitura[] = [];
        for (const bruta of ((m.extras?.leituras as Omit<Leitura, "id">[]) ?? [])) {
          const item = await completar(bruta);
          if (item) artefatos.push(item);
        }
        lista.push({
          id: novoId(),
          papel: m.papel,
          texto: m.texto,
          ferramentas: (m.extras?.ferramentas as Ferramenta[]) ?? [],
          conectar: (m.extras?.conectar as string[]) ?? [],
          avisos: (m.extras?.avisos as string[]) ?? [],
          artefatos,
        });
      }
      grudadoNoFim.current = true;
      setConversaId(id);
      setMensagens(lista);
      setSugestoes([]);
      setSimulacaoFoco(null);
      setMostrarUpload(false);
      setArtefatoAberto(null);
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
    completar({ tipo: "simulacao", titulo: s.nome_arquivo, simulacao_id: s.id }).then(
      (item) => item && setMensagens((l) => [artefato(item), ...l]),
    );
    enviar(`Retome a simulação do arquivo ${s.nome_arquivo} e resuma o impacto.`, { simulacaoId: s.id });
  }

  function abrirConectores() {
    atualizarConectores();
    setMenuMais(true);
  }

  async function sair() {
    (await getSupabase()).auth.signOut();
  }

  const vazio = mensagens.length === 0 && !mostrarUpload;
  const ativosConectados = conectores.filter((c) => c.conectado && c.ativo);

  return (
    <div className="flex h-dvh bg-obsidian">
      <BarraLateral
        email={email}
        escritorio={escritorio}
        simulacoes={simulacoes}
        memorias={memorias}
        postits={postits}
        setPostits={setPostits}
        aoSimular={() => setMostrarUpload(true)}
        aoConectores={abrirConectores}
        aoCarteira={() => setCarteiraAberta(true)}
        aoAvisos={() => setAvisosAbertos(true)}
        aoAbrirSimulacao={abrirSimulacao}
        aoEsquecer={esquecer}
        aoSair={sair}
        pedidoAbrir={pedidoMenu}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topo */}
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border-dark px-4 lg:px-5">
          <button onClick={() => setPedidoMenu((n) => n + 1)} aria-label="Abrir o menu" className="rounded-lg p-2 text-muted-grey hover:bg-surface lg:hidden">
            <Menu size={20} />
          </button>
          <span
            aria-hidden
            className="h-8 w-8 shrink-0 rounded-full"
            style={{
              background:
                "radial-gradient(circle at 32% 28%, rgb(255 255 255 / 0.45) 0%, transparent 40%), linear-gradient(150deg, #ffa24a 0%, #ff6b00 35%, #6f7cff 65%, #0066ff 100%)",
            }}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-muted-grey">Eteria CBS · a Reforma Tributária por conversa</p>
            <p className="truncate text-[15px] font-semibold">{AGENTE.nome} · Especialista em CBS e IBS</p>
          </div>
          <button onClick={() => setPedidoHistorico((n) => n + 1)} aria-label="Conversas anteriores" className="rounded-lg p-2 text-muted-grey hover:bg-surface lg:hidden">
            <History size={20} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* A conversa é o centro do app */}
          <section className="flex w-full min-w-0 flex-col">
            <div
              ref={rolagem}
              onScroll={(e) => {
                const el = e.currentTarget;
                grudadoNoFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
              }}
              className="flex-1 overflow-y-auto px-4 py-5 lg:px-5"
            >
              <div className="mx-auto w-full max-w-[760px] space-y-6">
                {vazio && (
                  <ResumoDia
                    key={versaoResumo}
                    aoAvisos={() => setAvisosAbertos(true)}
                    aoCarteira={() => setCarteiraAberta(true)}
                    aoPerguntar={(t) => {
                      setTexto(t);
                      setTimeout(() => campo.current?.focus(), 0);
                    }}
                  />
                )}
                {vazio && (
                  <div className="rounded-2xl border border-border-dark bg-gradient-to-b from-electric-purple/10 to-surface/40 p-5">
                    <div className="flex items-center gap-4">
                      <AvatarAgente tamanho={56} />
                      <div>
                        <p className="text-[13px] text-muted-grey">Especialista</p>
                        <p className="text-[20px] font-semibold tracking-tight">
                          Oi! Sou o {AGENTE.nome}
                          <span className="text-signal-orange">.</span>
                        </p>
                      </div>
                    </div>
                    <p className="mt-4 text-[15px] leading-7 text-[#e4e4e7]">
                      Eu explico a Reforma Tributária na prática: CBS, IBS, Imposto Seletivo e Split Payment, com a calculadora
                      oficial da Receita.
                    </p>
                    <p className="mt-2 text-[14px] leading-6 text-muted-grey">
                      O que eu consultar (leis, CNPJ, cálculos) vira um cartão na própria resposta. Peço o seu sim antes de enviar qualquer coisa.
                    </p>
                    <p className="mt-5 text-[13px] font-medium text-muted-grey">Pedidos comuns</p>
                    <div className="mt-2 space-y-2">
                      {PEDIDOS_COMUNS.map((p) => (
                        <button
                          key={p}
                          onClick={() => usarPedido(p)}
                          className="group flex w-full items-center gap-3 rounded-xl bg-raised/70 px-4 py-3 text-left text-[14px] transition hover:bg-raised"
                        >
                          <Sparkles size={16} className="shrink-0 text-[#a78bfa]" />
                          <span className="flex-1">{p}</span>
                          <ArrowRight size={16} className="text-muted-grey transition group-hover:translate-x-0.5 group-hover:text-pure-white" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {mensagens.map((m) => (
                  <MensagemView key={m.id} m={m} aoConectar={setAppModal} aoAbrir={setArtefatoAberto} />
                ))}
                {mostrarUpload && <FileUploader aoFechar={() => setMostrarUpload(false)} aoSimular={aoSimular} />}
                {sugestoes.length > 0 && !ocupado && (
                  <div className="flex flex-wrap gap-2">
                    {sugestoes.map((s) => (
                      <button
                        key={s}
                        // Leva a sugestão ao campo; o envio fica com o Enter do contador, para um clique
                        // acidental (o botão surge embaixo do mouse quando a resposta termina) não enviar nada.
                        onClick={() => {
                          setTexto(s);
                          campo.current?.focus();
                        }}
                        className="rounded-full border border-border-dark px-3 py-1.5 text-[13px] text-[#d4d4d8] transition hover:border-electric-purple hover:text-pure-white"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Campo de mensagem */}
            <div className="mx-auto w-full max-w-[800px] px-4 pb-3 lg:px-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  enviar(texto);
                }}
                className="relative rounded-2xl border border-[#2a2a33] bg-surface p-2 shadow-[0_0_0_4px_rgb(0_102_255/0.06)] transition focus-within:border-core-blue/50"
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
                  rows={2}
                  maxLength={4000}
                  placeholder="Pergunte sobre a reforma ou peça uma simulação..."
                  className="max-h-48 min-h-14 w-full resize-none bg-transparent px-3 py-2 text-[15px] leading-6 outline-none placeholder:text-muted-grey"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!menuMais) atualizarConectores();
                      setMenuMais((v) => !v);
                    }}
                    aria-label="Adicionar arquivo ou conector"
                    aria-expanded={menuMais}
                    className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                      menuMais ? "bg-raised text-pure-white" : "text-muted-grey hover:bg-raised hover:text-pure-white"
                    }`}
                  >
                    <Plus size={19} className={`transition ${menuMais ? "rotate-45" : ""}`} />
                  </button>
                  {ativosConectados.length > 0 && (
                    <div className="flex items-center gap-1 rounded-full border border-border-dark bg-obsidian/60 px-1.5 py-1" title={ativosConectados.map((c) => c.nome).join(", ")}>
                      {ativosConectados.slice(0, 4).map((c) => (
                        <span key={c.slug} className="flex h-6 w-6 items-center justify-center rounded-full bg-surface">
                          <img src={logoApp(c.slug)} alt={c.nome} className="h-3.5 w-3.5" />
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex-1" />
                  <span className="hidden items-center gap-1.5 rounded-full border border-border-dark px-3 py-1.5 text-[12px] text-muted-grey sm:inline-flex">
                    <img src="/marca/eia-simbolo.png" alt="" className="h-3 w-auto" /> Eteria IA
                  </span>
                  <button
                    disabled={ocupado || !texto.trim()}
                    aria-label="Enviar"
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-core-blue transition hover:brightness-110 disabled:bg-raised disabled:text-muted-grey"
                  >
                    <ArrowUp size={18} />
                  </button>
                </div>
              </form>
              <div className="mt-2 flex items-center gap-4 px-1 text-[13px] text-muted-grey">
                <button onClick={() => setMostrarUpload(true)} className="inline-flex items-center gap-1.5 hover:text-pure-white">
                  <Sparkles size={14} /> Simular nota
                </button>
                <button onClick={abrirConectores} className="inline-flex items-center gap-1.5 hover:text-pure-white">
                  <Plug size={14} /> Ferramentas <ChevronDown size={13} />
                </button>
                <span className="ml-auto hidden text-[11px] sm:inline">O {AGENTE.nome} pode errar. Confira antes de usar.</span>
              </div>
            </div>
          </section>

        </div>
      </div>

      <Historico
        conversas={conversas}
        atual={conversaId}
        aoNova={novaConversa}
        aoAbrir={abrirConversa}
        aoApagar={apagarConversa}
        pedidoAbrir={pedidoHistorico}
      />

      <Carteira
        aberto={carteiraAberta}
        aoFechar={() => {
          if (carteiraAberta) setVersaoResumo((v) => v + 1);
          setCarteiraAberta(false);
        }}
        aoPerguntar={(t) => {
          setTexto(t);
          setTimeout(() => campo.current?.focus(), 0);
        }}
      />
      <Avisos
        aberto={avisosAbertos}
        aoFechar={() => {
          if (avisosAbertos) setVersaoResumo((v) => v + 1);
          setAvisosAbertos(false);
        }}
      />
      <PainelArtefato item={artefatoAberto} aoFechar={() => setArtefatoAberto(null)} />
      <ComposioAuthModal toolkit={appModal} aoFechar={() => setAppModal(null)} aoConfirmar={confirmarAcesso} />
    </div>
  );
}

function sistema(texto: string, erro = false): Mensagem {
  return { id: novoId(), papel: "sistema", texto, ferramentas: [], conectar: [], erro };
}

function artefato(bruta: Omit<Leitura, "id"> | Leitura): Mensagem {
  const item = { id: novoId(), ...bruta } as Leitura;
  return { id: novoId(), papel: "artefato", texto: "", ferramentas: [], conectar: [], artefatos: [item] };
}

function MensagemView({
  m,
  aoConectar,
  aoAbrir,
}: {
  m: Mensagem;
  aoConectar: (toolkit: string) => void;
  aoAbrir: (item: Leitura) => void;
}) {
  if (m.papel === "usuario")
    return (
      <div className="flex justify-end">
        {/* pre-line mantém as quebras de linha e junta espaços repetidos */}
        <p className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-br-md bg-raised px-4 py-2.5 text-[15px] leading-6">{m.texto}</p>
      </div>
    );

  if (m.papel === "sistema")
    return (
      <p className={`flex items-center justify-center gap-1.5 text-xs ${m.erro ? "text-signal-orange" : "text-muted-grey"}`}>
        {m.erro ? <AlertCircle size={12} /> : <CheckCircle2 size={12} />} {m.texto}
      </p>
    );

  if (m.papel === "artefato")
    return (
      <div className="space-y-3">
        {(m.artefatos ?? []).map((item) => (
          <CartaoLeitura key={item.id} item={item} />
        ))}
      </div>
    );

  // Durante a resposta, só a etapa atual; ao terminar, uma linha discreta com o que foi consultado.
  const rotulos = [...new Set(m.ferramentas.map((f) => f.rotulo))];
  const etapa = m.pendente && !m.texto ? m.ferramentas[m.ferramentas.length - 1] : undefined;

  return (
    <div className="flex gap-3">
      <div className="pt-0.5">
        <AvatarAgente tamanho={30} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-[13px] font-semibold text-[#d4d4d8]">{AGENTE.nome}</p>
        {etapa && (
          <span className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-core-blue/10 px-2.5 py-0.5 text-[12px] text-core-blue">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-core-blue" />
            {etapa.rotulo}
          </span>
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
        {(m.artefatos ?? []).length > 0 && (
          <div className="mt-3 flex flex-col gap-2">
            {m.artefatos!.map((item) => (
              <ArtefatoCompacto key={item.id} item={item} aoAbrir={() => aoAbrir(item)} />
            ))}
          </div>
        )}
        {!m.pendente && rotulos.length > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted-grey">
            <CheckCircle2 size={12} className="shrink-0 text-success" /> {rotulos.join(" · ")}
          </p>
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
