-- Avisos aos clientes: o Dimy prepara, o contador revisa e envia (e-mail ou WhatsApp).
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
