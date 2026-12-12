-- Eteria CBS: conversas salvas (lista lateral), memória do Dimy e arquivos das notas fiscais.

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
