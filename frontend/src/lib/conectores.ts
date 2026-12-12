import { api } from "./api";

/** Apps liberados no Eteria CBS. Os slugs são os da Composio; os logos ficam em public/apps. */
export const CATALOGO: { slug: string; nome: string; descricao: string }[] = [
  { slug: "gmail", nome: "Gmail", descricao: "Enviar pareceres e ler e-mails" },
  { slug: "googlecalendar", nome: "Google Agenda", descricao: "Marcar reuniões com clientes" },
  { slug: "googledrive", nome: "Google Drive", descricao: "Salvar relatórios e notas" },
  { slug: "googledocs", nome: "Google Docs", descricao: "Gerar o parecer em documento" },
  { slug: "googlesheets", nome: "Google Planilhas", descricao: "Montar planilhas de impacto" },
  { slug: "googlemeet", nome: "Google Meet", descricao: "Criar links de reunião" },
  { slug: "outlook", nome: "Outlook", descricao: "E-mail e agenda da Microsoft" },
  { slug: "microsoft_teams", nome: "Microsoft Teams", descricao: "Avisar a equipe no Teams" },
  { slug: "one_drive", nome: "OneDrive", descricao: "Arquivos na nuvem Microsoft" },
  { slug: "slack", nome: "Slack", descricao: "Avisar a equipe no Slack" },
  { slug: "notion", nome: "Notion", descricao: "Registrar decisões no Notion" },
  { slug: "hubspot", nome: "HubSpot", descricao: "Atualizar clientes no CRM" },
];

export type Conector = { slug: string; nome: string; descricao: string; conectado: boolean; ativo: boolean };

export const nomeApp = (slug: string) =>
  CATALOGO.find((c) => c.slug === slug)?.nome ??
  slug.replace(/(^|_)(\w)/g, (_, sep: string, c: string) => (sep ? " " : "") + c.toUpperCase());

export const logoApp = (slug: string) => `/apps/${slug}.svg`;

/** Sem o backend (prévia ou falha), mostra o catálogo como não conectado. */
export const catalogoPadrao = (): Conector[] => CATALOGO.map((c) => ({ ...c, conectado: false, ativo: true }));

type Resposta = { slug: string; conectado: boolean; ativo: boolean }[];

const mesclar = (lista: Resposta): Conector[] =>
  CATALOGO.map((c) => {
    const estado = lista.find((x) => x.slug === c.slug);
    return { ...c, conectado: !!estado?.conectado, ativo: estado?.ativo ?? true };
  });

export async function carregarConectores(conversaId: string): Promise<Conector[]> {
  return mesclar(await api<Resposta>(`/api/conectores?conversa_id=${encodeURIComponent(conversaId)}`));
}

export async function salvarAtivos(conversaId: string, toolkits: string[]): Promise<Conector[]> {
  return mesclar(
    await api<Resposta>("/api/conectores/ativos", {
      method: "POST",
      body: JSON.stringify({ conversa_id: conversaId, toolkits }),
    }),
  );
}
