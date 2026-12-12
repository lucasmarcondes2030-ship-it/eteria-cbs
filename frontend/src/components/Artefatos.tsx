"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  BookOpen,
  Building2,
  Calculator,
  Check,
  Copy,
  ExternalLink,
  Globe,
  LayoutGrid,
  MessageSquareText,
  Scale,
  X,
  type LucideIcon,
} from "lucide-react";
import { brl, type Simulacao } from "@/lib/api";
import { TaxComparisonCard } from "./TaxComparisonCard";

/** O que o Dimy leu ou montou (vem do evento "leitura" do chat ou de uma simulação). */
export type Leitura = {
  id: string;
  tipo: "lei" | "legislacao" | "busca" | "cnpj" | "calculo" | "dados" | "simulacao" | "parecer";
  titulo: string;
  subtitulo?: string;
  texto?: string;
  fonte?: string | null;
  itens?: { titulo?: string; referencia?: string | null; texto?: string }[];
  dados?: Record<string, unknown>;
  simulacao_id?: string;
  simulacao?: Simulacao;
};

const ICONES: Record<Leitura["tipo"], LucideIcon> = {
  lei: Scale,
  legislacao: BookOpen,
  busca: Globe,
  cnpj: Building2,
  calculo: Calculator,
  dados: LayoutGrid,
  simulacao: Calculator,
  parecer: MessageSquareText,
};

const ROTULOS_DADOS: Record<string, string> = {
  razao_social: "Razão social",
  nome_fantasia: "Nome fantasia",
  situacao_cadastral: "Situação",
  data_inicio_atividade: "Início das atividades",
  natureza_juridica: "Natureza jurídica",
  porte: "Porte",
  simples_nacional: "Simples Nacional",
  mei: "MEI",
  endereco: "Endereço",
  capital_social: "Capital social",
  valor_faturado: "Valor faturado",
  retencao_bruta: "Retenção bruta",
  credito_presumido: "Crédito",
  retencao_imediata: "Retido na liquidação",
  valor_depositado_fornecedor: "Entra no caixa",
  percentual_impacto_caixa: "Impacto no caixa (%)",
  custo_capital_giro_estimado: "Custo de capital de giro",
};
const MONETARIOS = new Set([
  "valor_faturado",
  "retencao_bruta",
  "credito_presumido",
  "retencao_imediata",
  "valor_depositado_fornecedor",
  "custo_capital_giro_estimado",
]);

function valor(chave: string, v: unknown): string {
  if (typeof v === "number" && MONETARIOS.has(chave)) return brl(v);
  if (Array.isArray(v)) return v.join("\n");
  if (v && typeof v === "object") return JSON.stringify(v);
  return String(v ?? "—");
}

export function CartaoLeitura({ item }: { item: Leitura }) {
  const Icone = ICONES[item.tipo];
  const [copiado, setCopiado] = useState(false);

  if (item.tipo === "simulacao" && item.simulacao) return <TaxComparisonCard simulacao={item.simulacao} />;

  async function copiar() {
    await navigator.clipboard.writeText(item.texto ?? "");
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  }

  return (
    <article className="overflow-hidden rounded-2xl border border-border-dark bg-surface/80">
      <header className="flex items-center gap-3 border-b border-border-dark px-5 py-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-electric-purple/15 text-[#c4b5fd]">
          <Icone size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{item.titulo}</p>
          {item.subtitulo && <p className="truncate text-xs text-muted-grey">{item.subtitulo}</p>}
        </div>
        {item.texto && (
          <button onClick={copiar} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-grey hover:bg-raised hover:text-pure-white">
            {copiado ? <Check size={13} /> : <Copy size={13} />} {copiado ? "Copiado" : "Copiar"}
          </button>
        )}
        {item.fonte && (
          <a href={item.fonte} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-grey hover:bg-raised hover:text-pure-white">
            <ExternalLink size={13} /> Fonte
          </a>
        )}
      </header>

      <div className="px-5 py-4">
        {item.texto && (
          <div className="markdown text-[14px] leading-6 text-[#d4d4d8]">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.texto}</ReactMarkdown>
          </div>
        )}
        {item.itens?.map((t, i) => (
          <div key={i} className="border-b border-border-dark py-3 first:pt-0 last:border-0 last:pb-0">
            <p className="text-xs font-medium text-[#c4b5fd]">
              {t.titulo}
              {t.referencia ? ` · ${t.referencia}` : ""}
            </p>
            <p className="mt-1 whitespace-pre-line text-[13px] leading-6 text-[#d4d4d8]">{t.texto}</p>
          </div>
        ))}
        {item.dados && (
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {Object.entries(item.dados)
              .filter(([, v]) => v !== null && v !== "" && v !== undefined)
              .map(([chave, v]) => (
                <div key={chave} className={chave === "atividades" || chave === "endereco" ? "sm:col-span-2" : ""}>
                  <dt className="text-[11px] uppercase tracking-wider text-muted-grey">{ROTULOS_DADOS[chave] ?? chave.replace(/_/g, " ")}</dt>
                  <dd className="mt-0.5 whitespace-pre-line text-[13px] text-[#e4e4e7]">{valor(chave, v)}</dd>
                </div>
              ))}
          </dl>
        )}
      </div>
    </article>
  );
}

/** Cartão compacto do artefato dentro da resposta; o botão abre o conteúdo inteiro ao lado. */
export function ArtefatoCompacto({ item, aoAbrir }: { item: Leitura; aoAbrir: () => void }) {
  const Icone = ICONES[item.tipo];
  return (
    <button
      onClick={aoAbrir}
      className="group flex w-full max-w-[420px] items-center gap-3 rounded-xl border border-border-dark bg-surface/70 px-3 py-2.5 text-left transition hover:border-electric-purple/60 hover:bg-electric-purple/[0.06]"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-electric-purple/15 text-[#c4b5fd]">
        <Icone size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{item.titulo}</span>
        {item.subtitulo && <span className="block truncate text-xs text-muted-grey">{item.subtitulo}</span>}
      </span>
      <span className="text-xs text-muted-grey group-hover:text-pure-white">Abrir</span>
    </button>
  );
}

/** Painel lateral com o artefato inteiro: abre só quando o contador clica em Abrir. */
export function PainelArtefato({ item, aoFechar }: { item: Leitura | null; aoFechar: () => void }) {
  if (!item) return null;
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm" onClick={aoFechar} aria-hidden />
      <aside className="fixed inset-y-2 right-2 z-50 flex w-[calc(100%-16px)] max-w-[720px] flex-col overflow-hidden rounded-2xl border border-border-dark bg-obsidian shadow-2xl shadow-black/70">
        <div className="flex items-center justify-between border-b border-border-dark px-5 py-3">
          <span className="text-sm text-muted-grey">Artefato da conversa</span>
          <button onClick={aoFechar} aria-label="Fechar" className="rounded-lg p-1.5 text-muted-grey hover:bg-raised hover:text-pure-white">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <CartaoLeitura item={item} />
        </div>
      </aside>
    </>
  );
}
