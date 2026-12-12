"use client";

import { useState } from "react";
import { Briefcase, Building2, Check, Loader2, UserRound } from "lucide-react";
import { api, getSupabase } from "@/lib/api";
import { cnpjValido, mascaraCnpj } from "@/lib/cnpj";
import { CampoSenha, senhaSegura } from "./CampoSenha";
import { Logo } from "./Logo";

type Aba = "cadastro" | "entrar" | "recuperar";
type Perfil = "contador" | "empresario" | "outro";

const PERFIS: { valor: Perfil; rotulo: string; icone: typeof UserRound }[] = [
  { valor: "contador", rotulo: "Contador ou escritório", icone: Briefcase },
  { valor: "empresario", rotulo: "Empresário", icone: Building2 },
  { valor: "outro", rotulo: "Outro", icone: UserRound },
];

const ETAPAS = ["Quem é você", "Contato", "Empresa", "Senha"] as const;

/** Parâmetros UTM e origem do acesso, guardados junto do lead. */
function origemDoAcesso(): Record<string, string> {
  const origem: Record<string, string> = {};
  new URLSearchParams(window.location.search).forEach((valor, chave) => {
    if (chave.startsWith("utm_") || ["ref", "gclid", "fbclid"].includes(chave)) origem[chave] = valor;
  });
  if (document.referrer) origem.referencia = document.referrer;
  origem.pagina = window.location.pathname;
  return origem;
}

const mascaraWhatsapp = (v: string) => {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

const emailValido = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

const estiloCampo =
  "h-11 w-full rounded-md border border-border-dark bg-surface px-4 outline-none transition placeholder:text-[#52525b] focus:border-electric-purple";

function Campo({ rotulo, opcional, children }: { rotulo: string; opcional?: boolean; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs text-muted-grey">
        {rotulo} {opcional && <span className="text-[#52525b]">(opcional)</span>}
      </span>
      {children}
    </label>
  );
}

export function LoginScreen({ mensagemInicial = null }: { mensagemInicial?: string | null }) {
  // Quem volta de um link de e-mail com problema cai direto em "Recuperar a senha".
  const [aba, setAba] = useState<Aba>(mensagemInicial ? "recuperar" : "cadastro");
  const [etapa, setEtapa] = useState(0);
  const [form, setForm] = useState({
    nome: "",
    email: "",
    whatsapp: "",
    perfil: "contador" as Perfil,
    empresa: "",
    cnpj: "",
    senha: "",
    aceite_contato: true,
    site: "",
  });
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(mensagemInicial);
  const [aviso, setAviso] = useState<string | null>(null);

  const definir = <K extends keyof typeof form>(campo: K, valor: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [campo]: valor }));

  function trocar(nova: Aba) {
    setAba(nova);
    setErro(null);
    setAviso(null);
  }

  /** Mensagem do que falta na etapa; null quando ela está completa. */
  function pendencia(i: number): string | null {
    if (i === 0) {
      if (form.nome.trim().length < 2) return "Informe seu nome.";
      if (!emailValido(form.email)) return "Informe um e-mail válido.";
    }
    if (i === 1 && form.whatsapp.replace(/\D/g, "").length < 10) return "Informe o WhatsApp com DDD.";
    if (i === 2) {
      if (form.empresa.trim().length < 2) return "Informe o nome da empresa ou do escritório.";
      if (form.cnpj && !cnpjValido(form.cnpj)) return "CNPJ inválido. Confira os números ou deixe em branco.";
    }
    if (i === 3 && !senhaSegura(form.senha)) return "A senha ainda não atende a todas as regras.";
    return null;
  }

  function avancar(e: React.FormEvent) {
    e.preventDefault();
    const falta = pendencia(etapa);
    if (falta) return setErro(falta);
    setErro(null);
    if (etapa < ETAPAS.length - 1) setEtapa(etapa + 1);
    else cadastrar();
  }

  async function entrarComSenha(email: string, senha: string) {
    const sb = await getSupabase();
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: senha });
    if (error) throw new Error("E-mail ou senha incorretos.");
  }

  async function cadastrar() {
    setCarregando(true);
    try {
      await api("/api/cadastro", {
        method: "POST",
        body: JSON.stringify({ ...form, email: form.email.trim(), cnpj: form.cnpj || null, origem: origemDoAcesso() }),
      });
      await entrarComSenha(form.email, form.senha);
    } catch (err) {
      const mensagem = (err as Error).message;
      setErro(mensagem);
      if (mensagem.startsWith("Já existe uma conta")) trocar("entrar");
    } finally {
      setCarregando(false);
    }
  }

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setCarregando(true);
    try {
      await entrarComSenha(form.email, form.senha);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function recuperar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setCarregando(true);
    const sb = await getSupabase();
    const { error } = await sb.auth.resetPasswordForEmail(form.email.trim(), { redirectTo: window.location.origin });
    setCarregando(false);
    if (error) return setErro(error.message);
    setAviso("Se houver uma conta com este e-mail, você vai receber um link para criar uma nova senha.");
  }

  const resumoEtapa = (i: number) =>
    [
      `${form.nome} · ${form.email}`,
      `${form.whatsapp} · ${PERFIS.find((p) => p.valor === form.perfil)?.rotulo}`,
      form.cnpj ? `${form.empresa} · ${form.cnpj}` : form.empresa,
      "",
    ][i];

  function camposDaEtapa(i: number) {
    if (i === 0)
      return (
        <>
          <Campo rotulo="Nome">
            <input autoFocus autoComplete="name" value={form.nome} onChange={(e) => definir("nome", e.target.value)} className={estiloCampo} />
          </Campo>
          <Campo rotulo="E-mail">
            <input type="email" autoComplete="email" value={form.email} onChange={(e) => definir("email", e.target.value)} className={estiloCampo} />
          </Campo>
        </>
      );
    if (i === 1)
      return (
        <>
          <Campo rotulo="WhatsApp">
            <input
              autoFocus
              inputMode="tel"
              autoComplete="tel"
              placeholder="(11) 99999-9999"
              value={form.whatsapp}
              onChange={(e) => definir("whatsapp", mascaraWhatsapp(e.target.value))}
              className={estiloCampo}
            />
          </Campo>
          <div>
            <span className="mb-1.5 block text-xs text-muted-grey">Você é</span>
            <div className="grid gap-2 sm:grid-cols-3">
              {PERFIS.map((p) => (
                <button
                  key={p.valor}
                  type="button"
                  onClick={() => definir("perfil", p.valor)}
                  className={`flex items-center gap-2 rounded-md border px-3 py-2.5 text-left text-sm transition ${
                    form.perfil === p.valor
                      ? "border-electric-purple bg-electric-purple/10"
                      : "border-border-dark bg-surface hover:border-muted-grey"
                  }`}
                >
                  <p.icone size={16} className="shrink-0 text-electric-purple" />
                  {p.rotulo}
                </button>
              ))}
            </div>
          </div>
        </>
      );
    if (i === 2)
      return (
        <>
          <Campo rotulo="Empresa ou escritório">
            <input autoFocus autoComplete="organization" value={form.empresa} onChange={(e) => definir("empresa", e.target.value)} className={estiloCampo} />
          </Campo>
          <Campo rotulo="CNPJ" opcional>
            <input
              inputMode="numeric"
              placeholder="00.000.000/0000-00"
              value={form.cnpj}
              onChange={(e) => definir("cnpj", mascaraCnpj(e.target.value))}
              className={estiloCampo}
            />
          </Campo>
        </>
      );
    return (
      <>
        <Campo rotulo="Crie uma senha">
          <CampoSenha valor={form.senha} aoAlterar={(v) => definir("senha", v)} novaSenha mostrarRegras autoFocus />
        </Campo>
        {/* Armadilha para robôs: escondida de pessoas e leitores de tela. */}
        <input
          tabIndex={-1}
          aria-hidden
          autoComplete="off"
          value={form.site}
          onChange={(e) => definir("site", e.target.value)}
          className="absolute -left-[9999px] h-0 w-0 opacity-0"
        />
        <label className="flex items-start gap-2 text-xs text-muted-grey">
          <input
            type="checkbox"
            checked={form.aceite_contato}
            onChange={(e) => definir("aceite_contato", e.target.checked)}
            className="mt-0.5 accent-[#0066ff]"
          />
          Aceito receber conteúdos e contato da Eteria por e-mail e WhatsApp. Você pode cancelar quando quiser.
        </label>
      </>
    );
  }

  const botao = (texto: string) => (
    <button
      disabled={carregando}
      className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-core-blue font-semibold transition hover:brightness-110 disabled:opacity-60"
    >
      {carregando && <Loader2 size={16} className="animate-spin" />}
      {texto}
    </button>
  );

  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(480px,5fr)_7fr]">
      <section className="flex flex-col gap-10 px-6 py-8 sm:px-14">
        <Logo tamanho={32} />

        <div className="w-full max-w-[480px] lg:my-auto">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight">
            {aba === "cadastro" ? "Teste o Eteria CBS grátis" : aba === "entrar" ? "Entrar no Eteria CBS" : "Recuperar a senha"}
            <span className="text-signal-orange">.</span>
          </h1>
          <p className="mt-2 text-muted-grey">
            {aba === "cadastro"
              ? "Quatro passos rápidos e você já simula o impacto da reforma nas suas notas."
              : aba === "entrar"
                ? "Use o e-mail e a senha do seu cadastro."
                : "Informe o e-mail do cadastro."}
          </p>

          {aba !== "recuperar" && (
            <div className="mt-6 grid grid-cols-2 rounded-lg border border-border-dark bg-surface p-1 text-sm">
              {(["cadastro", "entrar"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => trocar(a)}
                  className={`h-9 rounded-md font-medium transition ${
                    aba === a ? "bg-raised text-pure-white" : "text-muted-grey hover:text-pure-white"
                  }`}
                >
                  {a === "cadastro" ? "Criar conta" : "Já tenho conta"}
                </button>
              ))}
            </div>
          )}

          {aba === "cadastro" && (
            <ol className="mt-6">
              {ETAPAS.map((titulo, i) => {
                const feita = i < etapa;
                const atual = i === etapa;
                const ultima = i === ETAPAS.length - 1;
                return (
                  <li key={titulo} className="relative flex gap-4 pb-5 last:pb-0">
                    {/* Linha que liga as etapas */}
                    {!ultima && (
                      <span
                        aria-hidden
                        className={`absolute left-[15px] top-9 h-[calc(100%-36px)] w-px ${feita ? "bg-electric-purple" : "bg-border-dark"}`}
                      />
                    )}
                    <span
                      className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${
                        feita
                          ? "border-electric-purple bg-electric-purple text-pure-white"
                          : atual
                            ? "border-core-blue bg-core-blue/15 text-pure-white"
                            : "border-border-dark text-muted-grey"
                      }`}
                    >
                      {feita ? <Check size={16} /> : i + 1}
                    </span>
                    <div className="min-w-0 flex-1 pt-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className={`font-medium ${atual || feita ? "text-pure-white" : "text-muted-grey"}`}>{titulo}</p>
                        {feita && (
                          <button
                            type="button"
                            onClick={() => {
                              setErro(null);
                              setEtapa(i);
                            }}
                            className="text-xs text-electric-purple hover:underline"
                          >
                            Editar
                          </button>
                        )}
                      </div>
                      {feita && <p className="truncate text-sm text-muted-grey">{resumoEtapa(i)}</p>}
                      {atual && (
                        <form onSubmit={avancar} className="mt-3 space-y-4">
                          {camposDaEtapa(i)}
                          {erro && <p className="text-sm text-danger">{erro}</p>}
                          <div className="flex gap-2">
                            {i > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setErro(null);
                                  setEtapa(i - 1);
                                }}
                                className="h-11 rounded-md border border-border-dark px-4 hover:border-muted-grey"
                              >
                                Voltar
                              </button>
                            )}
                            {botao(ultima ? "Criar conta e começar" : "Continuar")}
                          </div>
                        </form>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          {aba === "entrar" && (
            <form onSubmit={entrar} className="mt-6 space-y-4">
              <Campo rotulo="E-mail">
                <input required type="email" autoComplete="email" value={form.email} onChange={(e) => definir("email", e.target.value)} className={estiloCampo} />
              </Campo>
              <Campo rotulo="Senha">
                <CampoSenha valor={form.senha} aoAlterar={(v) => definir("senha", v)} />
              </Campo>
              {erro && <p className="text-sm text-danger">{erro}</p>}
              {botao("Entrar")}
              <button type="button" onClick={() => trocar("recuperar")} className="text-xs text-muted-grey hover:text-pure-white">
                Esqueci a senha
              </button>
            </form>
          )}

          {aba === "recuperar" && (
            <form onSubmit={recuperar} className="mt-6 space-y-4">
              <Campo rotulo="E-mail">
                <input required type="email" autoComplete="email" value={form.email} onChange={(e) => definir("email", e.target.value)} className={estiloCampo} />
              </Campo>
              {erro && <p className="text-sm text-danger">{erro}</p>}
              {aviso && <p className="text-sm text-success">{aviso}</p>}
              {botao("Enviar link")}
              <button type="button" onClick={() => trocar("entrar")} className="text-xs text-muted-grey hover:text-pure-white">
                Voltar para entrar
              </button>
            </form>
          )}
        </div>

        <p className="text-xs text-muted-grey">EterIA · Business OS</p>
      </section>

      <section className="relative hidden overflow-hidden border-l border-border-dark bg-[#0c0c0f] lg:flex lg:flex-col lg:justify-end lg:p-16">
        <div
          aria-hidden
          className="absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "linear-gradient(#1f1f24 1px, transparent 1px), linear-gradient(90deg, #1f1f24 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage: "radial-gradient(ellipse at 60% 40%, black 20%, transparent 70%)",
          }}
        />
        <div
          aria-hidden
          className="absolute left-1/2 top-[38%] h-56 w-56 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background: "radial-gradient(circle at 35% 30%, #fff8 0%, #ff6b00 28%, #6b3fd6 60%, #0066ff 85%)",
            boxShadow: "0 0 120px 30px rgb(255 107 0 / 0.22), 0 0 160px 60px rgb(0 102 255 / 0.18)",
          }}
        />
        <div className="relative max-w-lg">
          <h2 className="text-[40px] font-bold leading-tight tracking-tight">
            A reforma chegou.
            <br />
            Seu caixa já sabe?
          </h2>
          <p className="mt-4 text-base text-muted-grey">
            Envie uma nota fiscal e veja, com a calculadora oficial da Receita, quanto de CBS e IBS será retido no
            Split Payment e quanto entra no caixa.
          </p>
        </div>
      </section>
    </main>
  );
}
