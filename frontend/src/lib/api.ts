import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let supabase: SupabaseClient | null = null;

/** O frontend é estático: as chaves públicas do Supabase vêm do backend em tempo de execução. */
export async function getSupabase(): Promise<SupabaseClient> {
  if (supabase) return supabase;
  const res = await fetch("/api/config").catch(() => null);
  if (!res?.ok) throw new Error("Não consegui falar com o servidor. Confira a conexão e tente de novo.");
  const cfg = await res.json();
  supabase = createClient(cfg.supabase_url, cfg.supabase_anon_key);
  return supabase;
}

async function authHeaders(): Promise<Record<string, string>> {
  const sb = await getSupabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function erroDe(res: Response): Promise<ApiError> {
  let mensagem = `Erro ${res.status}`;
  try {
    const corpo = await res.json();
    if (typeof corpo.detail === "string") mensagem = corpo.detail;
    // Erros de validação chegam como lista; o primeiro já diz o que corrigir.
    else if (Array.isArray(corpo.detail) && corpo.detail[0]?.msg)
      mensagem = String(corpo.detail[0].msg).replace(/^Value error, /, "");
  } catch {}
  return new ApiError(res.status, mensagem);
}

export async function api<T>(caminho: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(await authHeaders()) };
  if (init.body && !(init.body instanceof FormData)) headers["Content-Type"] = "application/json";
  const res = await fetch(caminho, { ...init, headers: { ...headers, ...(init.headers as object) } });
  if (!res.ok) throw await erroDe(res);
  return res.json() as Promise<T>;
}

export type EventoChat =
  | { tipo: "token"; texto: string }
  | { tipo: "ferramenta"; nome: string; rotulo: string }
  | { tipo: "conectar"; toolkit: string }
  | { tipo: "leitura"; item: import("@/components/Artefatos").Leitura }
  | { tipo: "sugestoes"; itens: string[] }
  | { tipo: "aviso"; mensagem: string }
  | { tipo: "fim" };

/** Envia uma mensagem ao chat e entrega os eventos do stream SSE conforme chegam. */
export async function enviarMensagem(
  corpo: { conversa_id: string; mensagem: string; simulacao_id?: string | null; oculta?: boolean },
  aoReceber: (evento: EventoChat) => void,
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify(corpo),
  });
  if (!res.ok || !res.body) throw await erroDe(res);

  const leitor = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    buffer += value;
    let fim: number;
    while ((fim = buffer.indexOf("\n\n")) >= 0) {
      const bloco = buffer.slice(0, fim);
      buffer = buffer.slice(fim + 2);
      const nome = bloco.match(/^event: (.+)$/m)?.[1];
      const dados = bloco.match(/^data: (.+)$/m)?.[1];
      if (nome && dados) {
        const conteudo = JSON.parse(dados);
        aoReceber((nome === "leitura" ? { tipo: nome, item: conteudo } : { tipo: nome, ...conteudo }) as EventoChat);
      }
    }
  }
}

// Tipos das respostas do backend ---------------------------------------------------

export type Participante = { cnpj_cpf?: string; razao_social?: string; uf?: string; municipio?: string };
export type ItemNota = { numero: number; descricao: string; ncm?: string; nbs?: string; valor_total: number };
export type Nota = {
  tipo_documento: string;
  numero?: string;
  data_emissao?: string;
  emitente: Participante;
  destinatario: Participante;
  itens: ItemNota[];
  totais: Record<string, number>;
};

export type Simulacao = {
  simulacao_id: string;
  nota: Nota;
  tributos_atuais: Record<string, number>;
  tributos_reforma: {
    base_calculo: number;
    cbs: number;
    ibs: number;
    ibs_estadual: number;
    ibs_municipal: number;
    imposto_seletivo: number;
    aliquota_efetiva_cbs: number;
    aliquota_efetiva_ibs: number;
    itens_calculados: number;
    itens_com_erro: { item: number; estado: string; erros: { title?: string; detail?: string }[] }[];
    avisos: string[];
    simulado: boolean;
  };
  split_payment: {
    valor_faturado: number;
    retencao_imediata: number;
    valor_depositado_fornecedor: number;
    percentual_impacto_caixa: number;
    custo_capital_giro_estimado: number;
    dias_float_modelo_atual: number;
  };
};

export const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
