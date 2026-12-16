-- Atende.ai — Checklists obrigatórios para ENTRAR em uma etapa do Kanban (Stage-Gate)
-- Execute no SQL Editor do Supabase. Pode rodar mais de uma vez.

CREATE TABLE IF NOT EXISTS public.checklists_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  dt_criacao timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.checklists_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES public.checklists_templates(id) ON DELETE CASCADE,
  descricao text NOT NULL,
  tipo text NOT NULL DEFAULT 'checkbox' CHECK (tipo IN ('checkbox','texto','anexo')),
  obrigatorio boolean DEFAULT true,
  ordem integer DEFAULT 0
);
ALTER TABLE public.checklists_itens ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'checkbox';

ALTER TABLE public.kanban_etapas
  ADD COLUMN IF NOT EXISTS exige_checklist boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS checklist_template_id uuid REFERENCES public.checklists_templates(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.atendimentos_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  atendimento_id uuid NOT NULL REFERENCES public.atendimentos(id) ON DELETE CASCADE,
  etapa_destino_id uuid NOT NULL REFERENCES public.kanban_etapas(id) ON DELETE CASCADE,
  template_id uuid REFERENCES public.checklists_templates(id) ON DELETE SET NULL,
  preenchido_por uuid NOT NULL REFERENCES public.usuarios(id),
  respostas jsonb NOT NULL,          -- { item_id: { descricao, tipo, valor } }
  ignorado boolean DEFAULT false,     -- gestor pulou o checklist
  justificativa text,
  dt_preenchimento timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.checklists_templates, public.checklists_itens, public.atendimentos_checklists TO authenticated;
GRANT ALL ON public.checklists_templates, public.checklists_itens, public.atendimentos_checklists TO service_role;

ALTER TABLE public.checklists_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checklists_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.atendimentos_checklists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS checklists_templates_empresa ON public.checklists_templates;
CREATE POLICY checklists_templates_empresa ON public.checklists_templates FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text)
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);

DROP POLICY IF EXISTS checklists_itens_empresa ON public.checklists_itens;
CREATE POLICY checklists_itens_empresa ON public.checklists_itens FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.checklists_templates t WHERE t.id = template_id
         AND (public.app_is_master() OR t.empresa_id::text = public.app_usuario_empresa_id()::text)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.checklists_templates t WHERE t.id = template_id
         AND (public.app_is_master() OR t.empresa_id::text = public.app_usuario_empresa_id()::text)));

DROP POLICY IF EXISTS atendimentos_checklists_empresa ON public.atendimentos_checklists;
CREATE POLICY atendimentos_checklists_empresa ON public.atendimentos_checklists FOR ALL TO authenticated
  USING (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text)
  WITH CHECK (public.app_is_master() OR empresa_id::text = public.app_usuario_empresa_id()::text);

NOTIFY pgrst, 'reload schema';
