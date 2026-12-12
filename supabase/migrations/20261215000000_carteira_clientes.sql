-- Carteira de clientes do escritório: cadastro, dados do CNPJ e triagem para a reforma.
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
