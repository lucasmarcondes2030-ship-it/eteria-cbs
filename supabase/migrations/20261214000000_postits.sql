-- Post-its: anotações que o Dimy ou o contador colam no quadro, à vista e editáveis.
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
