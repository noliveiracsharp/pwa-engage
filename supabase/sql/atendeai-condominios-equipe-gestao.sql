-- Atende.ai — Condomínios: Equipe & Corpo Diretivo + Gestão & Terceiros
-- Rode no SQL Editor. Requer atendeai-condominios-gestao.sql e atendeai-condominios-unidades-completo.sql.
BEGIN;

-- Contatos operacionais do contrato com administradora / portaria (ficam no próprio condomínio)
ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS cond_contato_administradora text,
  ADD COLUMN IF NOT EXISTS cond_contato_portaria text,
  ADD COLUMN IF NOT EXISTS cond_portaria_modalidade text;

-- Equipe do condomínio (síndico, gerente, zelador, porteiro...). Pessoa = public.usuarios.
CREATE TABLE IF NOT EXISTS public.cond_equipe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  nome text NOT NULL,
  email text,
  celular text,
  cpf text,
  cargo text NOT NULL CHECK (cargo IN ('sindico_morador','sindico_profissional','subsindico','conselheiro','gerente','assistente','zelador','porteiro','seguranca','limpeza','manutencao','outro')),
  vinculo text NOT NULL DEFAULT 'proprio' CHECK (vinculo IN ('proprio','administradora','facilities','terceiro','morador')),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE SET NULL,
  cond_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  turno text,
  inicio date,
  fim date,
  status boolean NOT NULL DEFAULT true,
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_equipe TO authenticated;
GRANT ALL ON public.cond_equipe TO service_role;
ALTER TABLE public.cond_equipe ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_equipe_gestao ON public.cond_equipe;
CREATE POLICY cond_equipe_gestao ON public.cond_equipe FOR ALL TO authenticated
  USING (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()))
  WITH CHECK (public.app_is_master() OR condominio_id IN (SELECT public.cond_empresas_visiveis()));
CREATE INDEX IF NOT EXISTS cond_equipe_cond_idx ON public.cond_equipe(condominio_id);

-- Funções filhas (abas do menu lateral) para liberar por perfil
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT x.descricao, x.path, x.icone, false, x.ordem, true, p.id
  FROM (VALUES ('Equipe & Diretoria','/condominios/equipe','Users',4),
               ('Gestão & Terceiros','/condominios/gestao','Briefcase',5)) AS x(descricao, path, icone, ordem)
  CROSS JOIN LATERAL (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = x.path);

COMMIT;
NOTIFY pgrst, 'reload schema';
