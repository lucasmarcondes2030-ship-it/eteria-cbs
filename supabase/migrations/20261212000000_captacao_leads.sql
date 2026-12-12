-- Eteria CBS: cadastro aberto por formulário de captação de interesse.

-- 1. CNPJ do escritório passa a ser opcional (o formulário aceita quem ainda não tem CNPJ).
alter table public.tenants_contabeis alter column cnpj drop not null;

-- 2. Tabela auxiliar de leads: cada preenchimento do formulário, com a origem do acesso.
create table public.leads_eteria_cbs (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    nome text not null,
    email text not null,
    whatsapp text not null,
    empresa text not null,
    cnpj text,
    perfil text not null check (perfil in ('contador', 'empresario', 'outro')),
    aceite_contato boolean not null default false,
    -- Parâmetros UTM, página de origem e referência do link de entrada.
    origem jsonb not null default '{}'::jsonb,
    user_id uuid references auth.users(id) on delete set null,
    tenant_id uuid references public.tenants_contabeis(id) on delete set null
);
create index idx_leads_email on public.leads_eteria_cbs(email);
create index idx_leads_created on public.leads_eteria_cbs(created_at desc);

-- Sem políticas: só o backend, com a chave de serviço, lê e grava os leads.
alter table public.leads_eteria_cbs enable row level security;
