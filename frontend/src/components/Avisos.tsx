"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Check, Loader2, Mail, MessageCircle, Pencil, Sparkles, X } from "lucide-react";
import { api } from "@/lib/api";

type Aviso = {
  id: string;
  tipo: string;
  tipo_rotulo: string;
  titulo: string;
  mensagem: string;
  prazo: string | null;
  status: "pendente" | "enviado" | "descartado";
  canal: string | null;
  enviado_em: string | null;
  erro_envio: string | null;
  cliente: { nome?: string; documento?: string; email?: string | null; telefone?: string | null };
};
type Aba = "pendente" | "enviado" | "descartado";

function data(d: string | null) {
  return d ? new Date(d.length === 10 ? d + "T12:00" : d).toLocaleDateString("pt-BR") : "";
}

/** Link do WhatsApp com o texto pronto; o contador envia pelo próprio WhatsApp. */
function linkWhatsapp(telefone: string, texto: string) {
  let numero = telefone.replace(/\D/g, "");
  if (numero.length === 10 || numero.length === 11) numero = "55" + numero;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/** Avisos aos clientes: o Dimy prepara, o contador revisa e envia. Nada sai sem clique. */
export function Avisos({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const [aba, setAba] = useState<Aba>("pendente");
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [editando, setEditando] = useState<{ id: string; texto: string } | null>(null);
  const [aguardandoWhats, setAguardandoWhats] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; erro?: boolean } | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      setAvisos(await api<Aviso[]>(`/api/avisos?status=${aba}`));
      setSelecionados(new Set());
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    } finally {
      setCarregando(false);
    }
  }, [aba]);

  useEffect(() => {
    if (aberto) carregar();
  }, [aberto, carregar]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [aoFechar]);

  async function preparar() {
    setOcupado(true);
    try {
      const r = await api<{ criados: number; clientes: number }>("/api/avisos/gerar", { method: "POST" });
      setAviso({
        texto: r.criados
          ? `${r.criados} aviso(s) novo(s) preparado(s) para ${r.clientes} cliente(s). Revise antes de enviar.`
          : r.clientes
            ? "Nenhum aviso novo: a carteira já está com os avisos deste período."
            : "Cadastre clientes na carteira para o Dimy preparar avisos.",
      });
      setAba("pendente");
      carregar();
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    } finally {
      setOcupado(false);
    }
  }

  async function mudar(id: string, campos: Partial<Pick<Aviso, "mensagem" | "status" | "canal">>) {
    try {
      await api(`/api/avisos/${id}`, { method: "PATCH", body: JSON.stringify(campos) });
      if (campos.status && campos.status !== aba) setAvisos((l) => l.filter((a) => a.id !== id));
      else setAvisos((l) => l.map((a) => (a.id === id ? { ...a, ...campos } : a)));
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    }
  }

  async function enviarEmails() {
    const ids = [...selecionados].filter((id) => avisos.find((a) => a.id === id)?.cliente.email);
    const semEmail = selecionados.size - ids.length;
    if (!ids.length) {
      setAviso({ texto: "Nenhum dos avisos escolhidos tem cliente com e-mail cadastrado.", erro: true });
      return;
    }
    if (!window.confirm(`Enviar ${ids.length} aviso(s) pelo seu Gmail agora?`)) return;
    setOcupado(true);
    try {
      const r = await api<{ enviados: number; erros: { cliente: string; erro: string }[] }>("/api/avisos/enviar-email", {
        method: "POST",
        body: JSON.stringify({ ids }),
      });
      const falhas = r.erros.length ? ` ${r.erros.length} não saíram: ${r.erros.slice(0, 3).map((e) => `${e.cliente} (${e.erro})`).join("; ")}.` : "";
      const fora = semEmail ? ` ${semEmail} sem e-mail ficaram de fora.` : "";
      setAviso({ texto: `${r.enviados} aviso(s) enviado(s) pelo Gmail.${falhas}${fora}`, erro: r.erros.length > 0 || semEmail > 0 });
      carregar();
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    } finally {
      setOcupado(false);
    }
  }

  if (!aberto) return null;
  const pendentes = aba === "pendente";

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm" onClick={aoFechar} aria-hidden />
      <section className="fixed inset-2 z-50 mx-auto flex max-w-[980px] flex-col overflow-hidden rounded-2xl border border-border-dark bg-obsidian shadow-2xl shadow-black/70">
        <header className="flex flex-wrap items-center gap-3 border-b border-border-dark px-5 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-signal-orange/15 text-[#fdba74]">
            <Bell size={18} />
          </span>
          <div className="mr-auto">
            <h2 className="text-[17px] font-semibold">Avisos aos clientes</h2>
            <p className="text-xs text-muted-grey">O Dimy prepara, você revisa e envia. Nada sai sem o seu clique.</p>
          </div>
          <button
            onClick={preparar}
            disabled={ocupado}
            className="inline-flex items-center gap-1.5 rounded-lg bg-core-blue px-3 py-2 text-sm font-medium hover:brightness-110 disabled:opacity-50"
          >
            {ocupado ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} Preparar avisos
          </button>
          <button onClick={aoFechar} aria-label="Fechar" className="rounded-lg p-1.5 text-muted-grey hover:bg-raised hover:text-pure-white">
            <X size={18} />
          </button>
        </header>

        <div className="flex items-center gap-2 border-b border-border-dark px-5 py-2.5">
          {(["pendente", "enviado", "descartado"] as Aba[]).map((a) => (
            <button
              key={a}
              onClick={() => setAba(a)}
              className={`rounded-full px-3 py-1 text-sm ${aba === a ? "bg-raised text-pure-white" : "text-muted-grey hover:text-pure-white"}`}
            >
              {a === "pendente" ? "Para enviar" : a === "enviado" ? "Enviados" : "Descartados"}
            </button>
          ))}
          {pendentes && avisos.length > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <button
                onClick={() => setSelecionados(selecionados.size === avisos.length ? new Set() : new Set(avisos.map((a) => a.id)))}
                className="text-xs text-muted-grey hover:text-pure-white"
              >
                {selecionados.size === avisos.length ? "Limpar seleção" : "Selecionar todos"}
              </button>
              <button
                onClick={enviarEmails}
                disabled={!selecionados.size || ocupado}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border-dark px-3 py-1.5 text-sm hover:bg-raised disabled:opacity-40"
              >
                <Mail size={14} /> Enviar por e-mail ({selecionados.size})
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {aviso && (
            <p className={`mb-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${aviso.erro ? "bg-signal-orange/10 text-signal-orange" : "bg-success/10 text-[#86efac]"}`}>
              <span className="flex-1">{aviso.texto}</span>
              <button onClick={() => setAviso(null)} aria-label="Fechar aviso">
                <X size={14} />
              </button>
            </p>
          )}

          {carregando && avisos.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-grey">Carregando...</p>
          ) : avisos.length === 0 ? (
            <div className="py-12 text-center text-sm leading-6 text-muted-grey">
              {pendentes ? (
                <>
                  Nenhum aviso para enviar.
                  <br />
                  Clique em <b>Preparar avisos</b>: o Dimy olha a carteira e escreve os lembretes de CNPJ da pessoa física, DAS e
                  <br />
                  declaração do MEI, teto do MEI e o que mais estiver pendente.
                </>
              ) : (
                "Nada por aqui ainda."
              )}
            </div>
          ) : (
            <ul className="space-y-3">
              {avisos.map((a) => (
                <li key={a.id} className="rounded-xl border border-border-dark bg-surface/70 p-4">
                  <div className="flex flex-wrap items-start gap-3">
                    {pendentes && (
                      <input
                        type="checkbox"
                        checked={selecionados.has(a.id)}
                        onChange={(e) =>
                          setSelecionados((s) => {
                            const n = new Set(s);
                            if (e.target.checked) n.add(a.id);
                            else n.delete(a.id);
                            return n;
                          })
                        }
                        aria-label={`Selecionar o aviso de ${a.cliente.nome}`}
                        className="mt-1 h-4 w-4 accent-[#0066ff]"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium">{a.cliente.nome}</p>
                      <p className="text-[12px] text-muted-grey">
                        {a.cliente.email || "sem e-mail"} · {a.cliente.telefone || "sem telefone"}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="rounded-full border border-signal-orange/40 bg-signal-orange/10 px-2.5 py-0.5 text-[12px] text-[#fdba74]">{a.tipo_rotulo}</span>
                      {a.prazo && <span className="text-[12px] text-muted-grey">prazo {data(a.prazo)}</span>}
                      {a.status === "enviado" && (
                        <span className="text-[12px] text-[#86efac]">
                          enviado {a.canal === "email" ? "por e-mail" : a.canal === "whatsapp" ? "por WhatsApp" : ""} em {data(a.enviado_em)}
                        </span>
                      )}
                    </div>
                  </div>

                  {editando?.id === a.id ? (
                    <div className="mt-3">
                      <textarea
                        autoFocus
                        value={editando.texto}
                        onChange={(e) => setEditando({ id: a.id, texto: e.target.value })}
                        rows={7}
                        maxLength={4000}
                        className="w-full resize-y rounded-lg border border-core-blue/50 bg-obsidian p-3 text-[14px] leading-6 outline-none"
                      />
                      <div className="mt-2 flex justify-end gap-2">
                        <button onClick={() => setEditando(null)} className="rounded-lg px-3 py-1.5 text-sm text-muted-grey hover:text-pure-white">
                          Cancelar
                        </button>
                        <button
                          onClick={() => {
                            mudar(a.id, { mensagem: editando.texto });
                            setEditando(null);
                          }}
                          className="rounded-lg bg-core-blue px-3 py-1.5 text-sm font-medium"
                        >
                          Salvar texto
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 whitespace-pre-line rounded-lg bg-obsidian/60 p-3 text-[14px] leading-6 text-[#d4d4d8]">{a.mensagem}</p>
                  )}

                  {a.erro_envio && pendentes && <p className="mt-2 text-[12px] text-signal-orange">Último envio falhou: {a.erro_envio}</p>}

                  {pendentes && editando?.id !== a.id && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {a.cliente.telefone && (
                        <a
                          href={linkWhatsapp(a.cliente.telefone, a.mensagem)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setAguardandoWhats(a.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-success/40 px-3 py-1.5 text-sm text-[#86efac] hover:bg-success/10"
                        >
                          <MessageCircle size={14} /> Abrir no WhatsApp
                        </a>
                      )}
                      <button onClick={() => setEditando({ id: a.id, texto: a.mensagem })} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-muted-grey hover:bg-raised hover:text-pure-white">
                        <Pencil size={14} /> Editar texto
                      </button>
                      <button onClick={() => mudar(a.id, { status: "enviado", canal: "manual" })} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-muted-grey hover:bg-raised hover:text-pure-white">
                        <Check size={14} /> Já avisei
                      </button>
                      <button onClick={() => mudar(a.id, { status: "descartado" })} className="ml-auto rounded-lg px-3 py-1.5 text-sm text-muted-grey hover:text-danger">
                        Descartar
                      </button>
                      {aguardandoWhats === a.id && (
                        <span className="basis-full rounded-lg bg-success/10 px-3 py-2 text-[13px] text-[#86efac]">
                          Enviou pelo WhatsApp?{" "}
                          <button
                            onClick={() => {
                              mudar(a.id, { status: "enviado", canal: "whatsapp" });
                              setAguardandoWhats(null);
                            }}
                            className="font-semibold underline"
                          >
                            Sim, marcar como enviado
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                  {a.status === "descartado" && (
                    <button onClick={() => mudar(a.id, { status: "pendente" })} className="mt-2 text-[13px] text-muted-grey underline hover:text-pure-white">
                      Voltar para enviar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
