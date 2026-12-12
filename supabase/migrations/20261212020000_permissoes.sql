-- Eteria CBS: permissões das tabelas para a API do Supabase.
-- Projetos novos não concedem acesso automático às tabelas criadas por SQL; sem estes grants
-- até o backend (service_role) recebe "permission denied" (código 42501).
-- As políticas de RLS continuam valendo para os usuários logados (authenticated).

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

-- Leads e CNPJs ficam só para o backend: nenhum acesso para anon ou authenticated.
revoke all on public.leads_eteria_cbs from anon, authenticated;
