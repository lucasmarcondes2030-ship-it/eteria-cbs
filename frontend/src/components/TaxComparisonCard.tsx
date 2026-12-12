"use client";

import { useState } from "react";
import { AlertTriangle, ArrowRight, Download } from "lucide-react";
import { api, brl, type Simulacao } from "@/lib/api";

function Linha({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className="text-muted-grey">{rotulo}</span>
      <span className={`font-mono text-code tabular-nums ${destaque ?? ""}`}>{valor}</span>
    </div>
  );
}

/** Comparativo da nota: tributos atuais x CBS/IBS calculados pela Receita, e efeito do Split Payment. */
export function TaxComparisonCard({ simulacao }: { simulacao: Simulacao }) {
  const { nota, tributos_atuais: atual, tributos_reforma: rtc, split_payment: split } = simulacao;
  const totalReforma = rtc.cbs + rtc.ibs + rtc.imposto_seletivo;
  const pctCaixa = Math.min(100, Math.max(0, 100 - split.percentual_impacto_caixa));
  const [avisoArquivo, setAvisoArquivo] = useState<string | null>(null);

  async function baixarOriginal() {
    setAvisoArquivo(null);
    try {
      const { url } = await api<{ url: string }>(`/api/simulacoes/${simulacao.simulacao_id}/arquivo`);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      setAvisoArquivo((e as Error).message);
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border-dark bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-dark px-5 py-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-muted-grey">
            {nota.tipo_documento} {nota.numero ? `nº ${nota.numero}` : ""}
          </p>
          <p className="font-medium">{nota.emitente.razao_social ?? "Emitente não identificado"}</p>
        </div>
        <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={baixarOriginal}
          className="inline-flex items-center gap-1 rounded-sm border border-border-dark px-2 py-0.5 text-xs text-muted-grey hover:border-muted-grey hover:text-pure-white"
        >
          <Download size={12} /> Nota original
        </button>
        <span
          className={`rounded-sm px-2 py-0.5 text-xs font-medium ${
            rtc.simulado ? "bg-electric-purple/15 text-electric-purple" : "bg-success/15 text-success"
          }`}
        >
          {rtc.simulado ? "Cálculo simulado" : "Calculado"} · calculadora Receita Federal
        </span>
        </div>
      </div>

      {avisoArquivo && <p className="border-b border-border-dark px-5 py-2 text-xs text-signal-orange">{avisoArquivo}</p>}
      <div className="grid gap-px bg-border-dark sm:grid-cols-2">
        <div className="bg-surface px-5 py-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-grey">Modelo atual</p>
          <Linha rotulo="ICMS" valor={brl(atual.icms + (atual.icms_st ?? 0))} />
          <Linha rotulo="PIS + COFINS" valor={brl(atual.pis + atual.cofins)} />
          <Linha rotulo="IPI" valor={brl(atual.ipi)} />
          <Linha rotulo="ISS" valor={brl(atual.iss)} />
          <div className="mt-2 border-t border-border-dark pt-2">
            <Linha rotulo="Total destacado" valor={brl(atual.total)} destaque="font-semibold text-pure-white" />
          </div>
        </div>
        <div className="bg-surface px-5 py-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-grey">Reforma (CBS/IBS)</p>
          <Linha rotulo={`CBS · ${rtc.aliquota_efetiva_cbs.toFixed(2)}%`} valor={brl(rtc.cbs)} />
          <Linha rotulo="IBS estadual" valor={brl(rtc.ibs_estadual)} />
          <Linha rotulo="IBS municipal" valor={brl(rtc.ibs_municipal)} />
          <Linha rotulo="Imposto Seletivo" valor={brl(rtc.imposto_seletivo)} />
          <div className="mt-2 border-t border-border-dark pt-2">
            <Linha rotulo="Total reforma" valor={brl(totalReforma)} destaque="font-semibold text-core-blue" />
          </div>
        </div>
      </div>

      <div className="border-t border-border-dark px-5 py-4">
        <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-grey">Split Payment no recebimento</p>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-raised">
          <div className="bg-core-blue" style={{ width: `${pctCaixa}%` }} />
          <div className="bg-signal-orange" style={{ width: `${100 - pctCaixa}%` }} />
        </div>
        <div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-grey">Faturado</p>
            <p className="font-mono tabular-nums">{brl(split.valor_faturado)}</p>
          </div>
          <div>
            <p className="flex items-center gap-1 text-xs text-muted-grey">
              <span className="h-2 w-2 rounded-full bg-signal-orange" /> Retido na liquidação
            </p>
            <p className="font-mono tabular-nums text-signal-orange">
              {brl(split.retencao_imediata)} <span className="text-xs">({split.percentual_impacto_caixa.toFixed(2)}%)</span>
            </p>
          </div>
          <div>
            <p className="flex items-center gap-1 text-xs text-muted-grey">
              <span className="h-2 w-2 rounded-full bg-core-blue" /> Entra no caixa
            </p>
            <p className="font-mono tabular-nums text-core-blue">{brl(split.valor_depositado_fornecedor)}</p>
          </div>
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-grey">
          <ArrowRight size={12} /> Hoje esse imposto fica cerca de {split.dias_float_modelo_atual} dias no caixa. Custo
          estimado de capital de giro: <span className="text-pure-white">{brl(split.custo_capital_giro_estimado)}</span>
        </p>
      </div>

      {(rtc.itens_com_erro.length > 0 || rtc.avisos.length > 0) && (
        <div className="space-y-1 border-t border-border-dark bg-signal-orange/5 px-5 py-3 text-xs">
          {rtc.itens_com_erro.map((e) => (
            <p key={e.item} className="flex gap-1.5 text-signal-orange">
              <AlertTriangle size={14} className="shrink-0" />
              Item {e.item}: {e.erros.map((x) => x.detail ?? x.title).join("; ") || e.estado}
            </p>
          ))}
          {rtc.avisos.map((a) => (
            <p key={a} className="text-muted-grey">
              {a}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
