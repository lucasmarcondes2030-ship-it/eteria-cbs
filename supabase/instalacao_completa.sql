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

-- ===== Conversas, memória e arquivos das notas =====
-- 1. Arquivo original da nota guardado no Storage (bucket privado) --------------------------
alter table public.simulacoes_fiscais add column if not exists arquivo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notas-fiscais', 'notas-fiscais', false, 20971520,
        array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- Caminho: <tenant_id>/<arquivo>. Membro do escritório lê só a pasta do próprio escritório;
-- o backend grava e gera links temporários com a chave secreta.
drop policy if exists "Notas do proprio escritorio" on storage.objects;
create policy "Notas do proprio escritorio"
    on storage.objects for select to authenticated
    using (
        bucket_id = 'notas-fiscais'
        and (storage.foldername(name))[1] in (select t::text from public.meus_tenants() t)
    );

-- 2. Conversas: lista lateral e histórico que sobrevive a reinícios do servidor -------------
create table if not exists public.conversas (
    id uuid primary key,  -- gerado no navegador ao abrir a conversa
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    titulo text not null default 'Nova conversa',
    -- Histórico no formato do Gemini (inclui chamadas de ferramentas), para o modelo continuar.
    historico jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now(),
    atualizada_em timestamptz not null default now()
);
create index if not exists idx_conversas_usuario on public.conversas(user_id, atualizada_em desc);

-- Mensagens como aparecem na tela (texto, etiquetas de ferramentas, botões e cartões).
create table if not exists public.mensagens_conversa (
    id bigserial primary key,
    conversa_id uuid not null references public.conversas(id) on delete cascade,
    papel text not null check (papel in ('usuario', 'assistente', 'sistema')),
    texto text not null default '',
    extras jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);
create index if not exists idx_mensagens_conversa on public.mensagens_conversa(conversa_id, id);

alter table public.conversas enable row level security;
alter table public.mensagens_conversa enable row level security;

drop policy if exists "Usuario le as proprias conversas" on public.conversas;
create policy "Usuario le as proprias conversas"
    on public.conversas for select to authenticated
    using (user_id = (select auth.uid()));

drop policy if exists "Usuario le as proprias mensagens" on public.mensagens_conversa;
create policy "Usuario le as proprias mensagens"
    on public.mensagens_conversa for select to authenticated
    using (conversa_id in (select id from public.conversas where user_id = (select auth.uid())));

-- 3. Memória: fatos que o Dimy guarda sobre o contador e usa em todas as conversas ---------
create table if not exists public.memorias_usuario (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    conteudo text not null check (length(conteudo) between 3 and 500),
    created_at timestamptz not null default now()
);
create index if not exists idx_memorias_usuario on public.memorias_usuario(user_id, created_at);

alter table public.memorias_usuario enable row level security;

drop policy if exists "Usuario le as proprias memorias" on public.memorias_usuario;
create policy "Usuario le as proprias memorias"
    on public.memorias_usuario for select to authenticated
    using (user_id = (select auth.uid()));

-- 4. Permissões para a API ---------------------------------------------------------------
grant select, insert, update, delete on public.conversas, public.mensagens_conversa, public.memorias_usuario to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select on public.conversas, public.mensagens_conversa, public.memorias_usuario to authenticated;

-- 5. Post-its: anotações que o Dimy ou o contador colam no quadro, à vista e editáveis.
create table if not exists public.postits (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    texto text not null check (length(texto) between 1 and 500),
    cor text not null default 'amarelo'
        check (cor in ('amarelo', 'rosa', 'azul', 'verde', 'laranja', 'roxo')),
    autor text not null default 'usuario' check (autor in ('usuario', 'dimy')),
    created_at timestamptz not null default now(),
    atualizado_em timestamptz not null default now()
);
create index if not exists idx_postits_usuario on public.postits(user_id, created_at desc);

alter table public.postits enable row level security;

drop policy if exists "Usuario le os proprios postits" on public.postits;
create policy "Usuario le os proprios postits"
    on public.postits for select to authenticated
    using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.postits to service_role;
grant select on public.postits to authenticated;

-- 6. Carteira de clientes do escritório: cadastro, dados do CNPJ e triagem para a reforma.
create table if not exists public.clientes_escritorio (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    cadastrado_por uuid references auth.users(id) on delete set null,
    nome text not null check (length(nome) between 1 and 200),
    documento text not null check (documento ~ '^[0-9]{11}$|^[0-9]{14}$'),  -- CPF ou CNPJ, só dígitos
    email text,
    telefone text,
    faturamento_anual numeric(14, 2) check (faturamento_anual is null or faturamento_anual >= 0),
    situacao_cadastral text,
    opcao_mei boolean,
    opcao_simples boolean,
    natureza_juridica text,
    cnae_principal text,
    municipio text,
    uf text,
    -- Resultado da triagem: categoria, rótulo, ação e prioridade.
    triagem jsonb not null default '{}'::jsonb,
    observacoes text,
    created_at timestamptz not null default now(),
    atualizado_em timestamptz not null default now(),
    unique (tenant_id, documento)
);
create index if not exists idx_clientes_escritorio_tenant on public.clientes_escritorio(tenant_id, nome);

alter table public.clientes_escritorio enable row level security;

drop policy if exists "Escritorio le os proprios clientes" on public.clientes_escritorio;
create policy "Escritorio le os proprios clientes"
    on public.clientes_escritorio for select to authenticated
    using (tenant_id in (select public.meus_tenants()));

grant select, insert, update, delete on public.clientes_escritorio to service_role;
grant select on public.clientes_escritorio to authenticated;

-- 7. Notas dos clientes enviadas em massa: ligadas à carteira, com CBS e IBS simulados.
create table if not exists public.notas_clientes (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    cliente_id uuid references public.clientes_escritorio(id) on delete set null,
    enviado_por uuid references auth.users(id) on delete set null,
    papel text not null check (papel in ('venda', 'compra')),
    origem text not null check (origem in ('xml', 'pdf', 'imagem')),
    tipo_documento text,
    numero text,
    chave text,  -- chave de acesso ou código da nota; evita a mesma nota duas vezes
    data_emissao date,
    emitente_documento text,
    emitente_nome text,
    destinatario_documento text,
    destinatario_nome text,
    valor_total numeric(14, 2) not null default 0,
    tributos_atuais jsonb not null default '{}'::jsonb,
    reforma jsonb not null default '{}'::jsonb,       -- CBS, IBS, alíquotas e avisos da calculadora
    split_payment jsonb not null default '{}'::jsonb,
    nota jsonb not null default '{}'::jsonb,          -- dados lidos da nota
    nome_arquivo text,
    arquivo_path text,
    created_at timestamptz not null default now()
);
create unique index if not exists uq_notas_clientes_chave on public.notas_clientes(tenant_id, chave) where chave is not null;
create index if not exists idx_notas_clientes_cliente on public.notas_clientes(cliente_id, data_emissao desc);

alter table public.notas_clientes enable row level security;

drop policy if exists "Escritorio le as notas dos clientes" on public.notas_clientes;
create policy "Escritorio le as notas dos clientes"
    on public.notas_clientes for select to authenticated
    using (tenant_id in (select public.meus_tenants()));

grant select, insert, update, delete on public.notas_clientes to service_role;
grant select on public.notas_clientes to authenticated;

-- Faturamento que vem das notas de venda dos últimos 12 meses (a triagem usa o maior valor).
alter table public.clientes_escritorio add column if not exists faturamento_notas_12m numeric(14, 2);
alter table public.clientes_escritorio add column if not exists notas_12m integer not null default 0;

-- O bucket das notas passa a aceitar XML.
update storage.buckets
set allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'application/xml', 'text/xml']
where id = 'notas-fiscais';

-- 8. Avisos aos clientes: o Dimy prepara, o contador revisa e envia (e-mail ou WhatsApp).
create table if not exists public.avisos_clientes (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references public.tenants_contabeis(id) on delete cascade,
    cliente_id uuid not null references public.clientes_escritorio(id) on delete cascade,
    tipo text not null,          -- cnpj_pf, das_mei, dasn_simei, teto_mei, pedir_faturamento, regularizar...
    referencia text not null,    -- período do aviso (ex.: 2027-01), para não repetir o mesmo aviso
    titulo text not null,
    mensagem text not null check (length(mensagem) between 1 and 4000),
    prazo date,
    status text not null default 'pendente' check (status in ('pendente', 'enviado', 'descartado')),
    canal text check (canal in ('email', 'whatsapp', 'manual')),
    enviado_em timestamptz,
    erro_envio text,
    created_at timestamptz not null default now(),
    atualizado_em timestamptz not null default now(),
    unique (cliente_id, tipo, referencia)
);
create index if not exists idx_avisos_clientes_tenant on public.avisos_clientes(tenant_id, status, prazo);

alter table public.avisos_clientes enable row level security;

drop policy if exists "Escritorio le os avisos dos clientes" on public.avisos_clientes;
create policy "Escritorio le os avisos dos clientes"
    on public.avisos_clientes for select to authenticated
    using (tenant_id in (select public.meus_tenants()));

grant select, insert, update, delete on public.avisos_clientes to service_role;
grant select on public.avisos_clientes to authenticated;

-- 9. Conferência: deve listar 13 tabelas, 2 funções, vector(1536) e o bucket --------------
select 'tabela' as tipo, table_name as nome
from information_schema.tables
where table_schema = 'public'
  and table_name in ('tenants_contabeis', 'membros_escritorio', 'simulacoes_fiscais',
                     'documentos_fiscais_rag', 'leads_eteria_cbs', 'empresas_cnpj',
                     'conversas', 'mensagens_conversa', 'memorias_usuario', 'postits', 'clientes_escritorio', 'notas_clientes', 'avisos_clientes')
union all
select 'funcao', proname from pg_proc where proname in ('meus_tenants', 'match_documentos_fiscais')
union all
select 'dimensao_embedding', format_type(atttypid, atttypmod)
from pg_attribute
where attrelid = 'public.documentos_fiscais_rag'::regclass and attname = 'embedding'
union all
select 'bucket', id from storage.buckets where id = 'notas-fiscais';
