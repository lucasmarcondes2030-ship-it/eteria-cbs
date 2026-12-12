"use client";

import { useRef, useState } from "react";
import { FileText, Loader2, UploadCloud, X } from "lucide-react";
import { api, brl, type Nota, type Simulacao } from "@/lib/api";

type Extracao = { nome_arquivo: string; nota: Nota; arquivo_path?: string | null };

const ANOS = [2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033];

/** Envio de DANFE/NFS-e: OCR, conferência dos dados extraídos e simulação na calculadora da Receita. */
export function FileUploader({
  aoFechar,
  aoSimular,
}: {
  aoFechar: () => void;
  aoSimular: (simulacao: Simulacao) => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  const [etapa, setEtapa] = useState<"arquivo" | "lendo" | "conferir" | "calculando">("arquivo");
  const [extracao, setExtracao] = useState<Extracao | null>(null);
  const [ano, setAno] = useState(2027);
  const [credito, setCredito] = useState("0");
  const [erro, setErro] = useState<string | null>(null);

  async function ler(arquivo: File) {
    setErro(null);
    setEtapa("lendo");
    const dados = new FormData();
    dados.append("arquivo", arquivo);
    try {
      setExtracao(await api<Extracao>("/api/ocr-nota", { method: "POST", body: dados }));
      setEtapa("conferir");
    } catch (e) {
      setErro((e as Error).message);
      setEtapa("arquivo");
    }
  }

  async function simular() {
    if (!extracao) return;
    setErro(null);
    setEtapa("calculando");
    try {
      const simulacao = await api<Simulacao>("/api/simular-reforma", {
        method: "POST",
        body: JSON.stringify({
          nota: extracao.nota,
          nome_arquivo: extracao.nome_arquivo,
          arquivo_path: extracao.arquivo_path ?? null,
          ano_fato_gerador: ano,
          credito_presumido: Number(credito.replace(",", ".")) || 0,
        }),
      });
      aoSimular(simulacao);
    } catch (e) {
      setErro((e as Error).message);
      setEtapa("conferir");
    }
  }

  const nota = extracao?.nota;

  return (
    <div className="rounded-lg border border-border-dark bg-surface p-5">
      <div className="mb-4 flex items-center justify-between">
        <p className="font-medium">Simular nota fiscal</p>
        <button onClick={aoFechar} aria-label="Fechar" className="text-muted-grey hover:text-pure-white">
          <X size={18} />
        </button>
      </div>

      {(etapa === "arquivo" || etapa === "lendo") && (
        <button
          type="button"
          disabled={etapa === "lendo"}
          onClick={() => entrada.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setArrastando(true);
          }}
          onDragLeave={() => setArrastando(false)}
          onDrop={(e) => {
            e.preventDefault();
            setArrastando(false);
            const arquivo = e.dataTransfer.files[0];
            if (arquivo) ler(arquivo);
          }}
          className={`flex w-full flex-col items-center gap-2 rounded-md border border-dashed px-6 py-10 transition ${
            arrastando ? "border-electric-purple bg-electric-purple/10" : "border-border-dark hover:border-muted-grey"
          }`}
        >
          {etapa === "lendo" ? (
            <>
              <Loader2 className="animate-spin text-electric-purple" />
              <span>Lendo a nota com a Eteria IA...</span>
            </>
          ) : (
            <>
              <UploadCloud className="text-muted-grey" />
              <span>Arraste a DANFE ou NFS-e aqui, ou clique para escolher</span>
              <span className="text-xs text-muted-grey">PDF, PNG ou JPEG até 20 MB</span>
            </>
          )}
        </button>
      )}
      <input
        ref={entrada}
        type="file"
        accept="application/pdf,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => e.target.files?.[0] && ler(e.target.files[0])}
      />

      {nota && (etapa === "conferir" || etapa === "calculando") && (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-md border border-border-dark bg-obsidian p-4">
            <FileText className="mt-0.5 shrink-0 text-core-blue" size={18} />
            <div className="min-w-0 text-sm">
              <p className="font-medium">
                {nota.tipo_documento} {nota.numero && `nº ${nota.numero}`} · {nota.itens.length} itens ·{" "}
                {brl(nota.totais.valor_total_nota ?? 0)}
              </p>
              <p className="truncate text-muted-grey">
                {nota.emitente.razao_social} ({nota.emitente.municipio}/{nota.emitente.uf}) →{" "}
                {nota.destinatario.razao_social ?? "destinatário"} ({nota.destinatario.municipio}/{nota.destinatario.uf})
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-muted-grey">
              Ano do fato gerador
              <select
                value={ano}
                onChange={(e) => setAno(Number(e.target.value))}
                className="mt-1 h-10 w-full rounded-md border border-border-dark bg-obsidian px-3 text-sm text-pure-white"
              >
                {ANOS.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted-grey">
              Crédito da operação anterior (R$)
              <input
                value={credito}
                onChange={(e) => setCredito(e.target.value)}
                inputMode="decimal"
                className="mt-1 h-10 w-full rounded-md border border-border-dark bg-obsidian px-3 font-mono text-sm text-pure-white"
              />
            </label>
          </div>
          <p className="text-xs text-muted-grey">
            Sem classificação informada, cada item é calculado com tributação integral (CST 000, cClassTrib 000001).
          </p>
          <button
            onClick={simular}
            disabled={etapa === "calculando"}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-core-blue font-semibold hover:brightness-110 disabled:opacity-60"
          >
            {etapa === "calculando" && <Loader2 size={16} className="animate-spin" />}
            {etapa === "calculando" ? "Calculando na calculadora da Receita..." : "Simular CBS, IBS e Split Payment"}
          </button>
        </div>
      )}
      {erro && <p className="mt-3 text-sm text-danger">{erro}</p>}
    </div>
  );
}
