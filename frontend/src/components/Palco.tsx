"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeft,
  BookOpen,
  Building2,
  Calculator,
  Check,
  Copy,
  ExternalLink,
  Eye,
  LayoutGrid,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Scale,
  Share2,
  type LucideIcon,
} from "lucide-react";
import { brl, type Simulacao } from "@/lib/api";
import { TaxComparisonCard } from "./TaxComparisonCard";

/** O que o Dimy leu ou montou (vem do evento "leitura" do chat ou de uma simulação). */
export type Leitura = {
  id: string;
  tipo: "lei" | "legislacao" | "cnpj" | "calculo" | "dados" | "simulacao" | "parecer";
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
  cnpj: Building2,
  calculo: Calculator,
  dados: LayoutGrid,
  simulacao: Calculator,
  parecer: MessageSquareText,
};

const ETAPAS: { rotulo: string; icone: LucideIcon; x: number; y: number }[] = [
  { rotulo: "Pergunta", icone: MessageSquareText, x: 8, y: 78 },
  { rotulo: "Lê", icone: BookOpen, x: 27, y: 32 },
  { rotulo: "Calcula", icone: Calculator, x: 50, y: 12 },
  { rotulo: "Monta", icone: LayoutGrid, x: 73, y: 32 },
  { rotulo: "Entrega", icone: Share2, x: 92, y: 78 },
];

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

function Orbita() {
  return (
    <div className="relative mx-auto h-[220px] w-full max-w-[560px]">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
        <path
          d="M8 78 Q 18 40 27 32 Q 38 16 50 12 Q 62 16 73 32 Q 82 40 92 78"
          fill="none"
          stroke="#8b5cf6"
          strokeOpacity="0.45"
          strokeWidth="0.4"
          strokeDasharray="1.2 1.4"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* Esfera central */}
      <span
        aria-hidden
        className="absolute left-1/2 top-[68%] h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          background:
            "radial-gradient(circle at 32% 28%, rgb(255 255 255 / 0.45) 0%, transparent 40%), linear-gradient(150deg, #ffa24a 0%, #ff6b00 35%, #6f7cff 65%, #0066ff 100%)",
          boxShadow: "0 0 60px 14px rgb(255 107 0 / 0.18), 0 0 90px 30px rgb(0 102 255 / 0.12)",
        }}
      />
      {ETAPAS.map(({ rotulo, icone: Icone, x, y }) => (
        <div key={rotulo} className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1.5" style={{ left: `${x}%`, top: `${y}%` }}>
          <span className="flex h-11 w-11 items-center justify-center rounded-full border border-electric-purple/40 bg-surface text-[#c4b5fd] shadow-[0_0_20px_rgb(139_92_246/0.15)]">
            <Icone size={18} />
          </span>
          <span className="rounded-md bg-obsidian/70 px-1.5 text-xs text-[#d4d4d8]">{rotulo}</span>
        </div>
      ))}
    </div>
  );
}

function CartaoLeitura({ item }: { item: Leitura }) {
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

      <div className="max-h-[420px] overflow-y-auto px-5 py-4">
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

/** Palco à direita: tudo o que o Dimy leu e montou na conversa, para o contador conferir. */
export function Palco({
  itens,
  ampliado,
  aoAmpliar,
  aoUsarSugestao,
}: {
  itens: Leitura[];
  ampliado: boolean;
  aoAmpliar: () => void;
  aoUsarSugestao?: () => void;
}) {
  return (
    <section className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      {/* Fundo pontilhado e brilho, como um palco */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage: "radial-gradient(#27272a 1px, transparent 1px)",
          backgroundSize: "22px 22px",
          maskImage: "radial-gradient(ellipse at 50% 40%, black 30%, transparent 85%)",
        }}
      />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-[radial-gradient(ellipse_at_bottom,rgb(255_107_0/0.06),transparent_70%)]" />

      <div className="relative flex items-center justify-between px-6 py-4">
        <span className="inline-flex items-center gap-2 rounded-full border border-border-dark bg-surface/80 px-3 py-1.5 text-[13px] font-medium">
          <Eye size={15} className="text-muted-grey" /> O que o Dimy leu e montou
        </span>
        <button
          onClick={aoAmpliar}
          className="inline-flex items-center gap-2 rounded-lg border border-border-dark bg-surface/80 px-3 py-1.5 text-[13px] font-medium hover:border-muted-grey"
        >
          {ampliado ? <Minimize2 size={15} /> : <Maximize2 size={15} />} {ampliado ? "Reduzir" : "Ampliar"}
        </button>
      </div>

      <div className="relative flex-1 overflow-y-auto px-6 pb-8">
        {itens.length === 0 ? (
          <div className="flex min-h-full flex-col items-center justify-center py-8 text-center">
            <Orbita />
            <h2 className="mt-6 text-[26px] font-semibold tracking-tight">Pergunte e veja o Dimy montar aqui</h2>
            <p className="mt-3 max-w-xl text-[15px] leading-7 text-muted-grey">
              Tudo o que ele ler para responder aparece neste palco, inteiro, para você conferir: artigos de lei, dados de
              CNPJ, cálculos da Receita e a simulação das suas notas. Depois dá para copiar, enviar por e-mail ou salvar no Drive.
            </p>
            <button
              onClick={aoUsarSugestao}
              className="mt-6 inline-flex items-center gap-2 rounded-full border border-border-dark bg-surface/80 px-4 py-2 text-[13px] text-[#d4d4d8] hover:border-muted-grey"
            >
              <ArrowLeft size={14} /> Comece pela conversa à esquerda ou por um dos pedidos comuns
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-[880px] space-y-4">
            {[...itens].reverse().map((item) => (
              <CartaoLeitura key={item.id} item={item} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
