"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, FileStack, FileUp, Loader2, MessageSquare, Plus, Search, Trash2, Users, X } from "lucide-react";
import { api, brl } from "@/lib/api";

type Triagem = { categoria: string; rotulo: string; acao: string; prioridade: number };
export type Cliente = {
  id: string;
  nome: string;
  documento: string;
  email: string | null;
  telefone: string | null;
  faturamento_anual: number | null;
  faturamento_notas_12m: number | null;
  notas_12m: number;
  situacao_cadastral: string | null;
  opcao_mei: boolean | null;
  opcao_simples: boolean | null;
  municipio: string | null;
  uf: string | null;
  triagem: Triagem;
};
type NotaCliente = {
  id: string;
  papel: "venda" | "compra";
  tipo_documento: string | null;
  numero: string | null;
  data_emissao: string | null;
  emitente_nome: string | null;
  destinatario_nome: string | null;
  valor_total: number;
  cbs: number | null;
  ibs: number | null;
};
type ResultadoEnvio = { arquivo: string; status: "ok" | "repetida" | "erro"; cliente?: string | null; papel?: string; erro?: string; aviso?: string | null };
type Resumo = { total: number; categorias: { categoria: string; rotulo: string; prioridade: number; quantidade: number }[] };
type Entrada = { documento: string; nome?: string; faturamento_anual?: number | null; email?: string; telefone?: string };

// Cor por prioridade: 1 urgente, 5 em dia.
const TONS: Record<number, string> = {
  1: "border-danger/50 bg-danger/10 text-[#fca5a5]",
  2: "border-signal-orange/50 bg-signal-orange/10 text-[#fdba74]",
  3: "border-border-dark bg-raised text-[#d4d4d8]",
  4: "border-core-blue/40 bg-core-blue/10 text-[#93c5fd]",
  5: "border-success/40 bg-success/10 text-[#86efac]",
};

function formatarDocumento(d: string) {
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
}

/** "81.000,00", "81000.5" ou "R$ 81.000" viram número; vazio vira null. */
function numero(texto: string | undefined): number | null {
  const t = (texto ?? "").replace(/[R$\s]/g, "");
  if (!t) return null;
  const milhar = /^\d{1,3}(\.\d{3})+$/.test(t); // "81.000" é oitenta e um mil
  const normal = t.includes(",") || milhar ? t.replace(/\./g, "").replace(",", ".") : t;
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}

/** Planilha CSV (vírgula ou ponto e vírgula) com cabeçalho: nome, documento (ou cpf/cnpj), faturamento, email, telefone. */
function lerCsv(conteudo: string): Entrada[] {
  const linhas = conteudo.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (linhas.length < 2) return [];
  const sep = (linhas[0].match(/;/g)?.length ?? 0) >= (linhas[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const partir = (l: string) => {
    const campos: string[] = [];
    let atual = "";
    let aspas = false;
    for (const c of l) {
      if (c === '"') aspas = !aspas;
      else if (c === sep && !aspas) {
        campos.push(atual.trim());
        atual = "";
      } else atual += c;
    }
    campos.push(atual.trim());
    return campos;
  };
  const cab = partir(linhas[0]).map((c) => c.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""));
  const col = (...nomes: string[]) => cab.findIndex((c) => nomes.some((n) => c.includes(n)));
  const iDoc = col("documento", "cnpj", "cpf");
  const iNome = col("nome", "razao", "cliente");
  const iFat = col("faturamento", "receita");
  const iEmail = col("email", "e-mail");
  const iTel = col("telefone", "celular", "whatsapp");
  if (iDoc < 0) throw new Error("A planilha precisa de uma coluna documento, CPF ou CNPJ.");
  return linhas.slice(1).map((l) => {
    const c = partir(l);
    return {
      documento: c[iDoc] ?? "",
      nome: iNome >= 0 ? c[iNome] : undefined,
      faturamento_anual: iFat >= 0 ? numero(c[iFat]) : null,
      email: iEmail >= 0 ? c[iEmail] : undefined,
      telefone: iTel >= 0 ? c[iTel] : undefined,
    };
  });
}

/** Carteira de clientes do escritório, com a triagem da reforma. Abre como painel grande. */
export function Carteira({ aberto, aoFechar, aoPerguntar }: { aberto: boolean; aoFechar: () => void; aoPerguntar: (texto: string) => void }) {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [resumo, setResumo] = useState<Resumo>({ total: 0, categorias: [] });
  const [categoria, setCategoria] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; erro?: boolean } | null>(null);
  const [novo, setNovo] = useState<{ documento: string; nome: string; faturamento: string; email: string; telefone: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [editandoFat, setEditandoFat] = useState<{ id: string; valor: string } | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const arquivoNotas = useRef<HTMLInputElement>(null);
  const [envio, setEnvio] = useState<{ feitas: number; total: number; resultados: ResultadoEnvio[] } | null>(null);
  const [aberta, setAberta] = useState<{ id: string; notas: NotaCliente[] | null } | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const q = new URLSearchParams();
      if (categoria) q.set("categoria", categoria);
      if (busca.trim()) q.set("busca", busca.trim());
      const r = await api<{ clientes: Cliente[]; resumo: Resumo }>(`/api/clientes?${q}`);
      setClientes(r.clientes);
      setResumo(r.resumo);
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    } finally {
      setCarregando(false);
    }
  }, [categoria, busca]);

  useEffect(() => {
    if (!aberto) return;
    const t = setTimeout(carregar, busca ? 300 : 0);
    return () => clearTimeout(t);
  }, [aberto, carregar, busca]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [aoFechar]);

  async function cadastrar() {
    if (!novo?.documento.trim()) return;
    setSalvando(true);
    try {
      const c = await api<Cliente>("/api/clientes", {
        method: "POST",
        body: JSON.stringify({
          documento: novo.documento,
          nome: novo.nome || undefined,
          faturamento_anual: numero(novo.faturamento),
          email: novo.email || undefined,
          telefone: novo.telefone || undefined,
        }),
      });
      setNovo(null);
      setAviso({ texto: `${c.nome}: ${c.triagem.rotulo}.` });
      carregar();
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    } finally {
      setSalvando(false);
    }
  }

  async function importar(file: File) {
    setSalvando(true);
    setAviso({ texto: "Lendo a planilha e consultando os CNPJs na Receita..." });
    try {
      const entradas = lerCsv(await file.text());
      if (!entradas.length) throw new Error("Nenhuma linha de cliente na planilha.");
      const r = await api<{ importados: number; erros: { linha: number; erro: string }[] }>("/api/clientes/importar", {
        method: "POST",
        body: JSON.stringify({ clientes: entradas.slice(0, 200) }),
      });
      const extra = entradas.length > 200 ? ` Só as 200 primeiras linhas entraram; envie o resto em outra planilha.` : "";
      const falhas = r.erros.length ? ` ${r.erros.length} com erro: ${r.erros.slice(0, 3).map((e) => `linha ${e.linha} (${e.erro})`).join("; ")}.` : "";
      setAviso({ texto: `${r.importados} cliente(s) importado(s).${falhas}${extra}`, erro: r.erros.length > 0 });
      carregar();
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    } finally {
      setSalvando(false);
      if (arquivo.current) arquivo.current.value = "";
    }
  }

  /** Manda as notas em envios de 10, com barra de progresso; XML é lido sem IA. */
  async function enviarNotas(todas: File[]) {
    // Só XML: leitura exata, sem IA. PDF e foto seguem no "Simular nota", um por vez.
    const lista = todas.filter((f) => f.name.toLowerCase().endsWith(".xml"));
    const ignorados = todas.length - lista.length;
    if (!lista.length) {
      setAviso({ texto: "Envie arquivos XML de notas. PDF e foto podem ser simulados um por vez em Simular nota.", erro: true });
      if (arquivoNotas.current) arquivoNotas.current.value = "";
      return;
    }
    const POR_ENVIO = 10;
    setEnvio({ feitas: 0, total: lista.length, resultados: [] });
    setAviso(null);
    for (let i = 0; i < lista.length; i += POR_ENVIO) {
      const parte = lista.slice(i, i + POR_ENVIO);
      const dados = new FormData();
      parte.forEach((f) => dados.append("arquivos", f));
      let resultados: ResultadoEnvio[];
      try {
        resultados = (await api<{ resultados: ResultadoEnvio[] }>("/api/notas/lote", { method: "POST", body: dados })).resultados;
      } catch (e) {
        resultados = parte.map((f) => ({ arquivo: f.name, status: "erro" as const, erro: (e as Error).message }));
      }
      setEnvio((v) => v && { ...v, feitas: v.feitas + parte.length, resultados: [...v.resultados, ...resultados] });
    }
    if (arquivoNotas.current) arquivoNotas.current.value = "";
    if (ignorados) setAviso({ texto: `${ignorados} arquivo(s) fora do formato XML ficaram de fora.`, erro: true });
    setAberta(null);
    carregar();
  }

  async function alternarNotas(c: Cliente) {
    if (aberta?.id === c.id) return setAberta(null);
    setAberta({ id: c.id, notas: null });
    try {
      const notas = await api<NotaCliente[]>(`/api/notas?cliente_id=${c.id}`);
      setAberta((a) => (a?.id === c.id ? { id: c.id, notas } : a));
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
      setAberta(null);
    }
  }

  async function salvarFaturamento() {
    if (!editandoFat) return;
    const { id, valor } = editandoFat;
    setEditandoFat(null);
    try {
      await api(`/api/clientes/${id}`, { method: "PATCH", body: JSON.stringify({ faturamento_anual: numero(valor) }) });
      carregar();
    } catch (e) {
      setAviso({ texto: (e as Error).message, erro: true });
    }
  }

  async function apagar(c: Cliente) {
    if (!window.confirm(`Tirar ${c.nome} da carteira?`)) return;
    setClientes((l) => l.filter((x) => x.id !== c.id));
    await api(`/api/clientes/${c.id}`, { method: "DELETE" }).catch((e) => setAviso({ texto: (e as Error).message, erro: true }));
    carregar();
  }

  if (!aberto) return null;
  const campo = "w-full rounded-lg border border-border-dark bg-obsidian px-3 py-2 text-sm outline-none focus:border-core-blue/60";

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm" onClick={aoFechar} aria-hidden />
      <section className="fixed inset-2 z-50 mx-auto flex max-w-[980px] flex-col overflow-hidden rounded-2xl border border-border-dark bg-obsidian shadow-2xl shadow-black/70">
        <header className="flex flex-wrap items-center gap-3 border-b border-border-dark px-5 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-electric-purple/15 text-[#c4b5fd]">
            <Users size={18} />
          </span>
          <div className="mr-auto">
            <h2 className="text-[17px] font-semibold">Carteira de clientes</h2>
            <p className="text-xs text-muted-grey">Quem precisa agir com a reforma: CNPJ da pessoa física, teto do MEI e regime.</p>
          </div>
          <button
            onClick={() => setNovo({ documento: "", nome: "", faturamento: "", email: "", telefone: "" })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-core-blue px-3 py-2 text-sm font-medium hover:brightness-110"
          >
            <Plus size={15} /> Adicionar cliente
          </button>
          <button
            onClick={() => arquivo.current?.click()}
            disabled={salvando}
            title="CSV com as colunas: nome, documento (CPF ou CNPJ), faturamento, email, telefone"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-dark px-3 py-2 text-sm hover:bg-raised disabled:opacity-50"
          >
            <FileUp size={15} /> Importar planilha
          </button>
          <button
            onClick={() => arquivoNotas.current?.click()}
            disabled={!!envio && envio.feitas < envio.total}
            title="XML das notas dos clientes (NF-e, NFC-e ou NFS-e). Cada nota vai para o cliente certo pelo CNPJ."
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-dark px-3 py-2 text-sm hover:bg-raised disabled:opacity-50"
          >
            <FileStack size={15} /> Enviar notas
          </button>
          <input
            ref={arquivoNotas}
            type="file"
            multiple
            accept=".xml,text/xml,application/xml"
            className="hidden"
            onChange={(e) => e.target.files?.length && enviarNotas(Array.from(e.target.files))}
          />
          <input ref={arquivo} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && importar(e.target.files[0])} />
          <button onClick={aoFechar} aria-label="Fechar" className="rounded-lg p-1.5 text-muted-grey hover:bg-raised hover:text-pure-white">
            <X size={18} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {/* Resumo da triagem: cada cartão filtra a lista */}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setCategoria(null)}
              className={`rounded-xl border px-3 py-2 text-left text-sm transition ${categoria === null ? "border-pure-white/60 bg-raised" : "border-border-dark hover:bg-raised/60"}`}
            >
              <span className="block text-lg font-semibold">{resumo.total}</span>
              <span className="text-xs text-muted-grey">Todos</span>
            </button>
            {resumo.categorias.map((c) => (
              <button
                key={c.categoria}
                onClick={() => setCategoria(categoria === c.categoria ? null : c.categoria)}
                className={`rounded-xl border px-3 py-2 text-left text-sm transition ${TONS[c.prioridade]} ${
                  categoria === c.categoria ? "ring-2 ring-pure-white/40" : "opacity-90 hover:opacity-100"
                }`}
              >
                <span className="block text-lg font-semibold">{c.quantidade}</span>
                <span className="text-xs">{c.rotulo}</span>
              </button>
            ))}
          </div>

          {aviso && (
            <p className={`mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${aviso.erro ? "bg-signal-orange/10 text-signal-orange" : "bg-success/10 text-[#86efac]"}`}>
              <span className="flex-1">{aviso.texto}</span>
              <button onClick={() => setAviso(null)} aria-label="Fechar aviso">
                <X size={14} />
              </button>
            </p>
          )}

          {envio && (
            <div className="mt-3 rounded-xl border border-border-dark bg-surface p-4">
              <div className="flex items-center justify-between text-sm">
                <span>
                  {envio.feitas < envio.total ? "Lendo e calculando as notas..." : "Envio concluído"} · {envio.feitas} de {envio.total}
                </span>
                {envio.feitas >= envio.total && (
                  <button onClick={() => setEnvio(null)} aria-label="Fechar o resumo do envio" className="text-muted-grey hover:text-pure-white">
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
                <div className="h-full bg-core-blue transition-all" style={{ width: `${(envio.feitas / Math.max(envio.total, 1)) * 100}%` }} />
              </div>
              {envio.feitas >= envio.total && (
                <div className="mt-3 text-[13px] leading-6 text-[#d4d4d8]">
                  <p>
                    {envio.resultados.filter((r) => r.status === "ok").length} nova(s) ·{" "}
                    {envio.resultados.filter((r) => r.status === "repetida").length} já enviada(s) ·{" "}
                    {envio.resultados.filter((r) => r.status === "erro").length} com erro
                  </p>
                  {envio.resultados
                    .filter((r) => r.status === "erro" || r.aviso)
                    .slice(0, 6)
                    .map((r, i) => (
                      <p key={i} className="text-signal-orange">
                        {r.arquivo}: {r.erro ?? r.aviso}
                      </p>
                    ))}
                </div>
              )}
            </div>
          )}

          {novo && (
            <div className="mt-4 grid gap-2 rounded-xl border border-border-dark bg-surface p-4 sm:grid-cols-6">
              <input autoFocus placeholder="CPF ou CNPJ *" value={novo.documento} onChange={(e) => setNovo({ ...novo, documento: e.target.value })} className={`${campo} sm:col-span-2`} />
              <input placeholder="Nome (o CNPJ completa sozinho)" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} className={`${campo} sm:col-span-4`} />
              <input placeholder="Faturamento 12 meses (R$)" inputMode="decimal" value={novo.faturamento} onChange={(e) => setNovo({ ...novo, faturamento: e.target.value })} className={`${campo} sm:col-span-2`} />
              <input placeholder="E-mail" type="email" value={novo.email} onChange={(e) => setNovo({ ...novo, email: e.target.value })} className={`${campo} sm:col-span-2`} />
              <input placeholder="Telefone" value={novo.telefone} onChange={(e) => setNovo({ ...novo, telefone: e.target.value })} className={`${campo} sm:col-span-2`} />
              <div className="flex justify-end gap-2 sm:col-span-6">
                <button onClick={() => setNovo(null)} className="rounded-lg px-3 py-2 text-sm text-muted-grey hover:text-pure-white">
                  Cancelar
                </button>
                <button onClick={cadastrar} disabled={salvando || !novo.documento.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-core-blue px-4 py-2 text-sm font-medium disabled:opacity-50">
                  {salvando && <Loader2 size={14} className="animate-spin" />} Cadastrar e fazer a triagem
                </button>
              </div>
            </div>
          )}

          <label className="mt-4 flex items-center gap-2 rounded-lg border border-border-dark bg-surface px-3 py-2">
            <Search size={15} className="text-muted-grey" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, CPF ou CNPJ" className="flex-1 bg-transparent text-sm outline-none" />
            {carregando && <Loader2 size={14} className="animate-spin text-muted-grey" />}
          </label>

          {clientes.length === 0 && !carregando ? (
            <div className="py-12 text-center text-sm leading-6 text-muted-grey">
              {resumo.total === 0 ? (
                <>
                  Nenhum cliente ainda. Adicione um a um ou importe uma planilha CSV com as colunas
                  <br />
                  <code className="text-[#d4d4d8]">nome; documento; faturamento; email; telefone</code>.
                  <br />O Dimy completa os CNPJs com a Receita e mostra quem precisa agir.
                  <br />Ou clique em <b>Enviar notas</b>: cada XML de nota entra no cliente certo pelo CNPJ.
                </>
              ) : (
                "Nenhum cliente com esse filtro."
              )}
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-border-dark">
              {clientes.map((c) => (
                <li key={c.id} className="group flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="truncate text-[15px] font-medium">{c.nome}</p>
                    <p className="font-mono text-[12px] text-muted-grey">
                      {formatarDocumento(c.documento)}
                      {c.opcao_mei ? " · MEI" : c.opcao_simples ? " · Simples" : ""}
                      {c.municipio ? ` · ${c.municipio}/${c.uf}` : ""}
                    </p>
                    <p className="mt-1 text-[13px] leading-5 text-[#d4d4d8]">{c.triagem.acao}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <span className={`rounded-full border px-2.5 py-0.5 text-[12px] ${TONS[c.triagem.prioridade] ?? TONS[3]}`}>{c.triagem.rotulo}</span>
                    {editandoFat?.id === c.id ? (
                      <input
                        autoFocus
                        inputMode="decimal"
                        value={editandoFat.valor}
                        onChange={(e) => setEditandoFat({ id: c.id, valor: e.target.value })}
                        onBlur={salvarFaturamento}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") salvarFaturamento();
                          if (e.key === "Escape") setEditandoFat(null);
                        }}
                        className="w-36 rounded-md border border-core-blue/60 bg-obsidian px-2 py-1 text-right text-[12px] outline-none"
                      />
                    ) : (
                      <button
                        onClick={() => setEditandoFat({ id: c.id, valor: c.faturamento_anual?.toString().replace(".", ",") ?? "" })}
                        title="Clique para informar o faturamento dos últimos 12 meses"
                        className="text-[12px] text-muted-grey underline-offset-2 hover:text-pure-white hover:underline"
                      >
                        {c.faturamento_anual != null ? `${brl(c.faturamento_anual)} / ano` : "Informar faturamento"}
                      </button>
                    )}
                    {c.notas_12m > 0 && (
                      <button onClick={() => alternarNotas(c)} className="inline-flex items-center gap-1 text-[12px] text-[#93c5fd] hover:underline">
                        {c.notas_12m} nota(s) · {brl(c.faturamento_notas_12m ?? 0)} em 12 meses
                        <ChevronDown size={12} className={`transition ${aberta?.id === c.id ? "rotate-180" : ""}`} />
                      </button>
                    )}
                    <div className="flex gap-1">
                      <button
                        onClick={() => {
                          aoPerguntar(
                            `Meu cliente ${c.nome} (${formatarDocumento(c.documento)}) está como "${c.triagem.rotulo}". O que eu faço e como explico isso para ele em linguagem simples?`,
                          );
                          aoFechar();
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-[#c4b5fd] hover:bg-electric-purple/10"
                      >
                        <MessageSquare size={12} /> Perguntar ao Dimy
                      </button>
                      <button onClick={() => apagar(c)} aria-label={`Tirar ${c.nome}`} className="rounded-md p-1 text-muted-grey hover:bg-raised hover:text-danger">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  {aberta?.id === c.id && (
                    <div className="basis-full rounded-lg border border-border-dark bg-surface/60 px-3 py-2">
                      {aberta.notas === null ? (
                        <p className="py-2 text-xs text-muted-grey">Carregando as notas...</p>
                      ) : aberta.notas.length === 0 ? (
                        <p className="py-2 text-xs text-muted-grey">Nenhuma nota deste cliente.</p>
                      ) : (
                        <table className="w-full text-left text-[12px]">
                          <thead className="text-muted-grey">
                            <tr>
                              <th className="py-1 font-normal">Data</th>
                              <th className="font-normal">Nota</th>
                              <th className="font-normal">Com quem</th>
                              <th className="text-right font-normal">Valor</th>
                              <th className="text-right font-normal">CBS + IBS (2027)</th>
                            </tr>
                          </thead>
                          <tbody className="font-mono">
                            {aberta.notas.map((n) => (
                              <tr key={n.id} className="border-t border-border-dark">
                                <td className="py-1">{n.data_emissao ? new Date(n.data_emissao + "T12:00").toLocaleDateString("pt-BR") : "—"}</td>
                                <td>
                                  <span className={n.papel === "venda" ? "text-[#86efac]" : "text-[#fdba74]"}>{n.papel}</span> {n.tipo_documento} {n.numero}
                                </td>
                                <td className="max-w-[220px] truncate font-sans">{n.papel === "venda" ? n.destinatario_nome : n.emitente_nome}</td>
                                <td className="text-right">{brl(n.valor_total)}</td>
                                <td className="text-right">{n.cbs == null ? "—" : brl((n.cbs ?? 0) + (n.ibs ?? 0))}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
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
