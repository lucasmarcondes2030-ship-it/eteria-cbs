-- Eteria CBS: escritórios (multi-tenant), simulações fiscais e base vetorial da legislação.

-- 1. Extensões
create extension if not exists vector with schema extensions;

-- 2. Escritórios contábeis (tenants)
create table public.tenants_contabeis (
    id uuid primary key default gen_random_uuid(),
    nome_escritorio text not null,
    cnpj text unique not null,
    created_at timestamptz not null default now()
);

-- 3. Vínculo entre usuários do Supabase Auth e escritórios.
-- Um escritório tem vários contadores; o tenant não é o próprio usuário.
create table public.membros_escritorio (
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    papel text not null default 'contador' check (papel in ('administrador', 'contador')),
    created_at timestamptz not null default now(),
    primary key (tenant_id, user_id)
);
create index idx_membros_user on public.membros_escritorio(user_id);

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

create policy "Membros leem o proprio escritorio"
    on public.tenants_contabeis for select to authenticated
    using (id in (select public.meus_tenants()));

create policy "Usuario le os proprios vinculos"
    on public.membros_escritorio for select to authenticated
    using (user_id = (select auth.uid()));

-- 4. Simulações fiscais (OCR, cálculo oficial e Split Payment)
create table public.simulacoes_fiscais (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    nome_arquivo text not null,
    dados_extraidos_ocr jsonb not null,
    resultado_receita_rtc jsonb not null,
    impacto_split_payment jsonb not null,
    relatorio_gerado text,
    created_at timestamptz not null default now()
);
create index idx_simulacoes_tenant on public.simulacoes_fiscais(tenant_id, created_at desc);

alter table public.simulacoes_fiscais enable row level security;

create policy "Isolamento por escritorio nas simulacoes"
    on public.simulacoes_fiscais for all to authenticated
    using (tenant_id in (select public.meus_tenants()))
    with check (tenant_id in (select public.meus_tenants()));

-- 5. Base vetorial da legislação (LC 214/2025, regulamentos e notas técnicas)
create table public.documentos_fiscais_rag (
    id bigserial primary key,
    titulo text not null,
    tipo_documento text not null,
    conteudo text not null,
    metadados jsonb not null default '{}'::jsonb,
    embedding extensions.vector(1536) not null -- gemini-embedding-2 com 1536 dimensões
);

-- HNSW funciona bem desde a tabela vazia; ivfflat precisaria ser recriado após a carga.
create index idx_documentos_rag_embedding
    on public.documentos_fiscais_rag using hnsw (embedding extensions.vector_cosine_ops);

alter table public.documentos_fiscais_rag enable row level security;

create policy "Base legal visivel para usuarios autenticados"
    on public.documentos_fiscais_rag for select to authenticated
    using (true);

-- 6. Busca por similaridade de cosseno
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
