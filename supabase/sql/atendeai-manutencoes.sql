-- Atende.ai — Módulo de Manutenções (Preventiva / Corretiva / Preditiva) — Fase 1
BEGIN;

CREATE TABLE IF NOT EXISTS public.manutencao_modelos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  categoria text,
  itens jsonb NOT NULL DEFAULT '[]'::jsonb,
  padrao boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.manutencao_os (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  numero text,
  tipo text NOT NULL DEFAULT 'corretiva' CHECK (tipo IN ('preventiva','corretiva','preditiva')),
  prioridade text NOT NULL DEFAULT 'normal' CHECK (prioridade IN ('baixa','normal','alta','urgente')),
  status text NOT NULL DEFAULT 'agendada' CHECK (status IN ('agendada','em_execucao','pendente','concluida','cancelada')),
  parceiro_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  pessoa_id uuid,
  atendimento_id uuid,
  tecnico_usuario_id uuid,
  modelo_id uuid REFERENCES public.manutencao_modelos(id) ON DELETE SET NULL,
  equipamento text,
  local text,
  descricao text,
  data_prevista timestamptz,
  prazo_sla timestamptz,
  iniciado_em timestamptz,
  concluido_em timestamptz,
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  anexos jsonb NOT NULL DEFAULT '[]'::jsonb,
  observacoes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS manut_os_empresa_idx ON public.manutencao_os(empresa_id, data_prevista);
CREATE INDEX IF NOT EXISTS manut_os_atend_idx ON public.manutencao_os(atendimento_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.manutencao_modelos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.manutencao_os TO authenticated;
GRANT ALL ON public.manutencao_modelos TO service_role;
GRANT ALL ON public.manutencao_os TO service_role;

ALTER TABLE public.manutencao_modelos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manutencao_os ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['manutencao_modelos','manutencao_os'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %1$s_sel ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_ins ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_upd ON public.%1$s', t);
    EXECUTE format('DROP POLICY IF EXISTS %1$s_del ON public.%1$s', t);
    EXECUTE format('CREATE POLICY %1$s_sel ON public.%1$s FOR SELECT TO authenticated USING (empresa_id = ANY (public.app_empresas_leitura()) OR empresa_id::text = public.app_usuario_empresa_id()::text)', t);
    EXECUTE format('CREATE POLICY %1$s_ins ON public.%1$s FOR INSERT TO authenticated WITH CHECK (empresa_id::text = public.app_usuario_empresa_id()::text)', t);
    EXECUTE format('CREATE POLICY %1$s_upd ON public.%1$s FOR UPDATE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text)', t);
    EXECUTE format('CREATE POLICY %1$s_del ON public.%1$s FOR DELETE TO authenticated USING (empresa_id::text = public.app_usuario_empresa_id()::text)', t);
  END LOOP;
END $$;

-- Menu "Manutenções" (raiz). Libera aos perfis que já gerenciam /atendimentos com exclusão.
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Manutenções', '/manutencoes', 'wrench', true, 45, true, NULL
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/manutencoes');

INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT m.perfil_id, f.id, true, true, true, true
FROM public.menu m
JOIN public.funcoes p ON p.id = m.funcoes_id AND p.path = '/atendimentos'
CROSS JOIN (SELECT id FROM public.funcoes WHERE path = '/manutencoes') f
WHERE m.can_delete = true
  AND NOT EXISTS (SELECT 1 FROM public.menu x WHERE x.perfil_id = m.perfil_id AND x.funcoes_id = f.id);

COMMIT;
NOTIFY pgrst, 'reload schema';
