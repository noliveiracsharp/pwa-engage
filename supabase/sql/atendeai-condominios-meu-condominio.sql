-- Meu Condomínio: contatos úteis por condomínio
CREATE TABLE IF NOT EXISTS public.cond_contatos_uteis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo text NOT NULL,
  tipo text NOT NULL DEFAULT 'telefone' CHECK (tipo IN ('telefone','email','link','texto')),
  valor text NOT NULL,
  descricao text,
  ordem integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_contatos_uteis_cond_idx ON public.cond_contatos_uteis(condominio_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_contatos_uteis TO authenticated;
GRANT ALL ON public.cond_contatos_uteis TO service_role;
ALTER TABLE public.cond_contatos_uteis ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cond_contatos_uteis_gestao ON public.cond_contatos_uteis;
CREATE POLICY cond_contatos_uteis_gestao ON public.cond_contatos_uteis FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
DROP POLICY IF EXISTS cond_contatos_uteis_morador ON public.cond_contatos_uteis;
CREATE POLICY cond_contatos_uteis_morador ON public.cond_contatos_uteis FOR SELECT TO authenticated
  USING (public.cond_morador_de(condominio_id));

-- Permissão no menu (filha de /condominios)
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Meu Condomínio', '/condominios/meu', 'MapPinned', false, 0, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/meu');
