-- Eteria CBS: dados públicos de CNPJ (OpenCNPJ, base da Receita), guardados a cada consulta.
-- Preenchida em segundo plano no cadastro e quando o usuário consulta um CNPJ no chat.

create table public.empresas_cnpj (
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
    -- Resposta completa da API, para análises futuras.
    dados jsonb not null,
    -- Como o CNPJ chegou: 'cadastro' (formulário) ou 'chat' (consulta do usuário).
    origem text not null default 'cadastro',
    consultado_por uuid references auth.users(id) on delete set null,
    consultas integer not null default 1,
    primeira_consulta timestamptz not null default now(),
    atualizado_em timestamptz not null default now()
);
create index idx_empresas_cnpj_uf on public.empresas_cnpj(uf);
create index idx_empresas_cnpj_cnae on public.empresas_cnpj(cnae_principal);

-- Sem políticas: só o backend, com a chave de serviço, lê e grava.
alter table public.empresas_cnpj enable row level security;

-- Permissão explícita para o backend (projetos novos não concedem automaticamente).
grant select, insert, update, delete on public.empresas_cnpj to service_role;
