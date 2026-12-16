-- Migra telefones/e-mails soltos dos cadastros para public.cadastro_contatos (idempotente).
INSERT INTO public.cadastro_contatos (entidade, entidade_id, tipo, valor, finalidade, principal)
SELECT 'parceiro', p.id, 'telefone', regexp_replace(p.telefone, '\D', '', 'g'), 'geral', true
FROM public.parceiros p WHERE length(regexp_replace(coalesce(p.telefone,''), '\D', '', 'g')) >= 10
ON CONFLICT ON CONSTRAINT cadastro_contatos_unico DO NOTHING;

INSERT INTO public.cadastro_contatos (entidade, entidade_id, tipo, valor, finalidade, principal)
SELECT 'parceiro', p.id, 'telefone', regexp_replace(p.telefone2, '\D', '', 'g'), 'geral', false
FROM public.parceiros p WHERE length(regexp_replace(coalesce(p.telefone2,''), '\D', '', 'g')) >= 10
ON CONFLICT ON CONSTRAINT cadastro_contatos_unico DO NOTHING;

INSERT INTO public.cadastro_contatos (entidade, entidade_id, tipo, valor, finalidade, principal)
SELECT 'parceiro', p.id, 'email', lower(trim(p.email)), 'geral', true
FROM public.parceiros p WHERE trim(coalesce(p.email,'')) ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
ON CONFLICT ON CONSTRAINT cadastro_contatos_unico DO NOTHING;

INSERT INTO public.cadastro_contatos (entidade, entidade_id, tipo, valor, finalidade, principal)
SELECT 'empresa', e.id, 'telefone', regexp_replace(e.telefone1, '\D', '', 'g'), 'geral', true
FROM public.empresas e WHERE length(regexp_replace(coalesce(e.telefone1,''), '\D', '', 'g')) >= 10
ON CONFLICT ON CONSTRAINT cadastro_contatos_unico DO NOTHING;

INSERT INTO public.cadastro_contatos (entidade, entidade_id, tipo, valor, finalidade, principal)
SELECT 'empresa', e.id, 'telefone', regexp_replace(e.telefone2, '\D', '', 'g'), 'geral', false
FROM public.empresas e WHERE length(regexp_replace(coalesce(e.telefone2,''), '\D', '', 'g')) >= 10
ON CONFLICT ON CONSTRAINT cadastro_contatos_unico DO NOTHING;
