-- Eteria CBS: instalação completa do banco em um projeto Supabase novo.
-- Junta as migrações de supabase/migrations/ num arquivo só. Pode ser rodado de novo sem erro.

-- 1. Extensões ---------------------------------------------------------------------------
create extension if not exists vector with schema extensions;

-- 2. Escritórios contábeis (tenants) -------------------------------------------------------
create table if not exists public.tenants_contabeis (
    id uuid primary key default gen_random_uuid(),
    nome_escritorio text not null,
    cnpj text unique,  -- opcional: o cadastro aceita quem ainda não tem CNPJ
    created_at timestamptz not null default now()
);

-- 3. Vínculo entre usuários e escritórios (um escritório tem vários contadores) ------------
create table if not exists public.membros_escritorio (
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    papel text not null default 'contador' check (papel in ('administrador', 'contador')),
    created_at timestamptz not null default now(),
    primary key (tenant_id, user_id)
);
create index if not exists idx_membros_user on public.membros_escritorio(user_id);

-- Escritórios do usuário logado. security definer evita recursão nas políticas.
create or replace function public.meus_tenants()
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select tenant_id from public.membros_escritorio where user_id = (select auth.uid());
$$;

alter table public.tenants_contabeis enable row level security;
alter table public.membros_escritorio enable row level security;

drop policy if exists "Membros leem o proprio escritorio" on public.tenants_contabeis;
create policy "Membros leem o proprio escritorio"
    on public.tenants_contabeis for select to authenticated
    using (id in (select public.meus_tenants()));

drop policy if exists "Usuario le os proprios vinculos" on public.membros_escritorio;
create policy "Usuario le os proprios vinculos"
    on public.membros_escritorio for select to authenticated
    using (user_id = (select auth.uid()));

-- 4. Simulações fiscais (leitura da nota, cálculo oficial e Split Payment) -----------------
create table if not exists public.simulacoes_fiscais (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    nome_arquivo text not null,
    dados_extraidos_ocr jsonb not null,
    resultado_receita_rtc jsonb not null,
    impacto_split_payment jsonb not null,
    relatorio_gerado text,
    created_at timestamptz not null default now()
);
create index if not exists idx_simulacoes_tenant on public.simulacoes_fiscais(tenant_id, created_at desc);

alter table public.simulacoes_fiscais enable row level security;

drop policy if exists "Isolamento por escritorio nas simulacoes" on public.simulacoes_fiscais;
create policy "Isolamento por escritorio nas simulacoes"
    on public.simulacoes_fiscais for all to authenticated
    using (tenant_id in (select public.meus_tenants()))
    with check (tenant_id in (select public.meus_tenants()));

-- 5. Base vetorial da legislação (gemini-embedding-2 com 1536 dimensões) ------------------
create table if not exists public.documentos_fiscais_rag (
    id bigserial primary key,
    titulo text not null,
    tipo_documento text not null,
    conteudo text not null,
    metadados jsonb not null default '{}'::jsonb,
    embedding extensions.vector(1536) not null
);
create index if not exists idx_documentos_rag_embedding
    on public.documentos_fiscais_rag using hnsw (embedding extensions.vector_cosine_ops);

alter table public.documentos_fiscais_rag enable row level security;

drop policy if exists "Base legal visivel para usuarios autenticados" on public.documentos_fiscais_rag;
create policy "Base legal visivel para usuarios autenticados"
    on public.documentos_fiscais_rag for select to authenticated
    using (true);

create or replace function public.match_documentos_fiscais (
    query_embedding extensions.vector(1536),
    match_threshold float,
    match_count int
)
returns table (id bigint, titulo text, conteudo text, metadados jsonb, similarity float)
language sql stable
set search_path = ''
as $$
  select
    d.id,
    d.titulo,
    d.conteudo,
    d.metadados,
    1 - (d.embedding operator(extensions.<=>) query_embedding) as similarity
  from public.documentos_fiscais_rag d
  where 1 - (d.embedding operator(extensions.<=>) query_embedding) > match_threshold
  order by d.embedding operator(extensions.<=>) query_embedding
  limit match_count;
$$;

-- 6. Leads do formulário de captação, com a origem do acesso (UTM) -------------------------
create table if not exists public.leads_eteria_cbs (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    nome text not null,
    email text not null,
    whatsapp text not null,
    empresa text not null,
    cnpj text,
    perfil text not null check (perfil in ('contador', 'empresario', 'outro')),
    aceite_contato boolean not null default false,
    origem jsonb not null default '{}'::jsonb,
    user_id uuid references auth.users(id) on delete set null,
    tenant_id uuid references public.tenants_contabeis(id) on delete set null
);
create index if not exists idx_leads_email on public.leads_eteria_cbs(email);
create index if not exists idx_leads_created on public.leads_eteria_cbs(created_at desc);
alter table public.leads_eteria_cbs enable row level security;

-- 7. Dados públicos de CNPJ (OpenCNPJ), gravados no cadastro e nas consultas do chat --------
create table if not exists public.empresas_cnpj (
    cnpj text primary key check (cnpj ~ '^[0-9]{14}$'),
    razao_social text,
    nome_fantasia text,
    situacao_cadastral text,
    uf text,
    municipio text,
    cnae_principal text,
    natureza_juridica text,
    porte_empresa text,
    opcao_simples text,
    opcao_mei text,
    dados jsonb not null,
    origem text not null default 'cadastro',
    consultado_por uuid references auth.users(id) on delete set null,
    consultas integer not null default 1,
    primeira_consulta timestamptz not null default now(),
    atualizado_em timestamptz not null default now()
);
create index if not exists idx_empresas_cnpj_uf on public.empresas_cnpj(uf);
create index if not exists idx_empresas_cnpj_cnae on public.empresas_cnpj(cnae_principal);
alter table public.empresas_cnpj enable row level security;

-- 8. Permissões para a API (projetos novos não concedem acesso automático) -----------------
-- Backend (chave secreta): acesso completo.
grant usage on schema public to service_role, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Usuários logados: só o que as políticas de RLS permitem.
grant select on public.tenants_contabeis to authenticated;
grant select on public.membros_escritorio to authenticated;
grant select, insert, update, delete on public.simulacoes_fiscais to authenticated;
grant select on public.documentos_fiscais_rag to authenticated;
grant execute on function public.meus_tenants() to authenticated;
grant execute on function public.match_documentos_fiscais(extensions.vector, float, int) to authenticated;

-- Leads e CNPJs ficam só para o backend.
revoke all on public.leads_eteria_cbs from anon, authenticated;
revoke all on public.empresas_cnpj from anon, authenticated;

-- 9. Conferência: deve listar 6 tabelas, 2 funções e vector(1536) --------------------------
select 'tabela' as tipo, table_name as nome
from information_schema.tables
where table_schema = 'public'
  and table_name in ('tenants_contabeis', 'membros_escritorio', 'simulacoes_fiscais',
                     'documentos_fiscais_rag', 'leads_eteria_cbs', 'empresas_cnpj')
union all
select 'funcao', proname from pg_proc where proname in ('meus_tenants', 'match_documentos_fiscais')
union all
select 'dimensao_embedding', format_type(atttypid, atttypmod)
from pg_attribute
where attrelid = 'public.documentos_fiscais_rag'::regclass and attname = 'embedding';
