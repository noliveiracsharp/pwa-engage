-- ConectCon HUB — Perfil oficial "Morador" (idempotente; pode rodar mais de uma vez)
-- Proprietário e inquilino usam o mesmo perfil; a diferença vem do vínculo da unidade.

-- 1) Perfil padrão do sistema (sem empresa, nível 99 = menor privilégio)
INSERT INTO public.perfil (descricao, ordem, empresa_id)
SELECT 'Morador', 99, NULL
WHERE NOT EXISTS (SELECT 1 FROM public.perfil WHERE lower(descricao) = 'morador' AND empresa_id IS NULL);

-- 2) Função "Portal do Morador"
INSERT INTO public.funcoes (descricao, path, icone, ordem, status)
SELECT 'Portal do Morador', '/minha-unidade', 'home', 1, true
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/minha-unidade');

-- 3) Permissão: somente leitura do portal (as ações internas são controladas pelo vínculo)
INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT p.id, f.id, true, false, false, false
FROM public.perfil p, public.funcoes f
WHERE lower(p.descricao) = 'morador' AND p.empresa_id IS NULL AND f.path = '/minha-unidade'
  AND NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = p.id AND m.funcoes_id = f.id);

-- 4) Novo morador já nasce com o perfil Morador (não altera quem já tem perfil)
CREATE OR REPLACE FUNCTION public.usuarios_perfil_morador_padrao()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.perfil_id IS NULL AND NEW.tipo_acesso = 'morador' THEN
    SELECT id INTO NEW.perfil_id FROM public.perfil
     WHERE lower(descricao) = 'morador' AND empresa_id IS NULL LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.usuarios_perfil_morador_padrao() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS trg_usuarios_perfil_morador ON public.usuarios;
CREATE TRIGGER trg_usuarios_perfil_morador BEFORE INSERT ON public.usuarios
  FOR EACH ROW EXECUTE FUNCTION public.usuarios_perfil_morador_padrao();

-- 5) Moradores já cadastrados sem perfil passam a ter o perfil Morador
UPDATE public.usuarios u SET perfil_id = p.id
FROM public.perfil p
WHERE lower(p.descricao) = 'morador' AND p.empresa_id IS NULL
  AND u.perfil_id IS NULL
  AND (u.tipo_acesso = 'morador'
       OR EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v WHERE v.usuario_id = u.id));

-- Conferência
SELECT p.descricao, p.ordem, (SELECT count(*) FROM public.usuarios u WHERE u.perfil_id = p.id) AS usuarios
FROM public.perfil p WHERE lower(p.descricao) = 'morador';
