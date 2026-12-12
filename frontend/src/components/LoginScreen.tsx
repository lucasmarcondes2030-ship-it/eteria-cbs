"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { api, getSupabase } from "@/lib/api";
import { Logo } from "./Logo";

type Aba = "cadastro" | "entrar" | "recuperar";

const PERFIS = [
  { valor: "contador", rotulo: "Contador ou escritório" },
  { valor: "empresario", rotulo: "Empresário" },
  { valor: "outro", rotulo: "Outro" },
] as const;

/** Parâmetros UTM e origem do acesso, guardados junto do lead. */
function origemDoAcesso(): Record<string, string> {
  const origem: Record<string, string> = {};
  const params = new URLSearchParams(window.location.search);
  params.forEach((valor, chave) => {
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

function Campo({
  rotulo,
  opcional,
  children,
}: {
  rotulo: string;
  opcional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs text-muted-grey">
        {rotulo} {opcional && <span className="text-[#52525b]">(opcional)</span>}
      </span>
      {children}
    </label>
  );
}

const estiloCampo =
  "h-11 w-full rounded-md border border-border-dark bg-surface px-4 outline-none transition placeholder:text-[#52525b] focus:border-electric-purple";

export function LoginScreen() {
  const [aba, setAba] = useState<Aba>("cadastro");
  const [form, setForm] = useState({
    nome: "",
    email: "",
    whatsapp: "",
    empresa: "",
    cnpj: "",
    perfil: "contador",
    senha: "",
    aceite_contato: true,
    site: "",
  });
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const alterar = (campo: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({
      ...f,
      [campo]: campo === "whatsapp" ? mascaraWhatsapp(e.target.value) : e.target.value,
    }));

  function trocar(nova: Aba) {
    setAba(nova);
    setErro(null);
    setAviso(null);
  }

  async function entrarComSenha(email: string, senha: string) {
    const sb = await getSupabase();
    const { error } = await sb.auth.signInWithPassword({ email, password: senha });
    if (error) throw new Error("E-mail ou senha incorretos.");
  }

  async function cadastrar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setCarregando(true);
    try {
      await api("/api/cadastro", {
        method: "POST",
        body: JSON.stringify({ ...form, cnpj: form.cnpj || null, origem: origemDoAcesso() }),
      });
      await entrarComSenha(form.email, form.senha);
    } catch (err) {
      setErro((err as Error).message);
      if ((err as Error).message.startsWith("Já existe uma conta")) setAba("entrar");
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
    const { error } = await sb.auth.resetPasswordForEmail(form.email, { redirectTo: window.location.origin });
    setCarregando(false);
    if (error) return setErro(error.message);
    setAviso("Se houver uma conta com este e-mail, você vai receber um link para criar uma nova senha.");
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
    <main className="grid min-h-dvh lg:grid-cols-[minmax(460px,5fr)_7fr]">
      <section className="flex flex-col gap-10 px-6 py-8 sm:px-14">
        <Logo tamanho={32} />

        <div className="w-full max-w-[460px] lg:my-auto">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight">
            {aba === "cadastro" ? "Teste o Eteria CBS grátis" : aba === "entrar" ? "Entrar no Eteria CBS" : "Recuperar a senha"}
            <span className="text-signal-orange">.</span>
          </h1>
          <p className="mt-2 text-muted-grey">
            {aba === "cadastro"
              ? "Crie sua conta em um minuto e simule o impacto da reforma nas suas notas."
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
            <form onSubmit={cadastrar} className="mt-6 space-y-4">
              <Campo rotulo="Nome">
                <input required autoComplete="name" value={form.nome} onChange={alterar("nome")} className={estiloCampo} />
              </Campo>
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo rotulo="E-mail">
                  <input required type="email" autoComplete="email" value={form.email} onChange={alterar("email")} className={estiloCampo} />
                </Campo>
                <Campo rotulo="WhatsApp">
                  <input
                    required
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="(11) 99999-9999"
                    value={form.whatsapp}
                    onChange={alterar("whatsapp")}
                    className={estiloCampo}
                  />
                </Campo>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo rotulo="Empresa ou escritório">
                  <input required autoComplete="organization" value={form.empresa} onChange={alterar("empresa")} className={estiloCampo} />
                </Campo>
                <Campo rotulo="CNPJ" opcional>
                  <input inputMode="numeric" placeholder="00.000.000/0000-00" value={form.cnpj} onChange={alterar("cnpj")} className={estiloCampo} />
                </Campo>
              </div>
              <Campo rotulo="Você é">
                <select value={form.perfil} onChange={alterar("perfil")} className={estiloCampo}>
                  {PERFIS.map((p) => (
                    <option key={p.valor} value={p.valor}>
                      {p.rotulo}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo rotulo="Crie uma senha">
                <input
                  required
                  type="password"
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Mínimo de 8 caracteres"
                  value={form.senha}
                  onChange={alterar("senha")}
                  className={estiloCampo}
                />
              </Campo>
              {/* Armadilha para robôs: escondida de pessoas e leitores de tela. */}
              <input
                tabIndex={-1}
                aria-hidden
                autoComplete="off"
                value={form.site}
                onChange={alterar("site")}
                className="absolute -left-[9999px] h-0 w-0 opacity-0"
              />
              <label className="flex items-start gap-2 text-xs text-muted-grey">
                <input
                  type="checkbox"
                  checked={form.aceite_contato}
                  onChange={(e) => setForm((f) => ({ ...f, aceite_contato: e.target.checked }))}
                  className="mt-0.5 accent-[#0066ff]"
                />
                Aceito receber conteúdos e contato da Eteria por e-mail e WhatsApp. Você pode cancelar quando quiser.
              </label>
              {botao("Criar conta e começar")}
            </form>
          )}

          {aba === "entrar" && (
            <form onSubmit={entrar} className="mt-6 space-y-4">
              <Campo rotulo="E-mail">
                <input required type="email" autoComplete="email" value={form.email} onChange={alterar("email")} className={estiloCampo} />
              </Campo>
              <Campo rotulo="Senha">
                <input required type="password" autoComplete="current-password" value={form.senha} onChange={alterar("senha")} className={estiloCampo} />
              </Campo>
              {botao("Entrar")}
              <button type="button" onClick={() => trocar("recuperar")} className="text-xs text-muted-grey hover:text-pure-white">
                Esqueci a senha
              </button>
            </form>
          )}

          {aba === "recuperar" && (
            <form onSubmit={recuperar} className="mt-6 space-y-4">
              <Campo rotulo="E-mail">
                <input required type="email" autoComplete="email" value={form.email} onChange={alterar("email")} className={estiloCampo} />
              </Campo>
              {botao("Enviar link")}
              <button type="button" onClick={() => trocar("entrar")} className="text-xs text-muted-grey hover:text-pure-white">
                Voltar para entrar
              </button>
            </form>
          )}

          {erro && <p className="mt-4 text-sm text-danger">{erro}</p>}
          {aviso && <p className="mt-4 text-sm text-success">{aviso}</p>}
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
