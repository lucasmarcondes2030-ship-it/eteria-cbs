-- Notas dos clientes enviadas em massa: ligadas à carteira, com CBS e IBS simulados.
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
