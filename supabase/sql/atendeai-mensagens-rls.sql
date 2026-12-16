-- Corrige "new row violates row-level security policy for table atendimentos_mensagem"
-- e permite apagar/editar mensagens. Idempotente: rode no SQL Editor.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.atendimentos_mensagem TO authenticated;
ALTER TABLE public.atendimentos_mensagem ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS oculta_para_atendente boolean NOT NULL DEFAULT false;
ALTER TABLE public.atendimentos_mensagem ADD COLUMN IF NOT EXISTS apagada_para_todos boolean NOT NULL DEFAULT false;

-- Remove políticas antigas que bloqueavam o envio
DO $$ DECLARE p record; BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='atendimentos_mensagem' LOOP
    EXECUTE format('DROP POLICY %I ON public.atendimentos_mensagem', p.policyname);
  END LOOP;
END $$;

-- Acesso pelas mensagens do atendimento que o usuário já consegue ver (mesma regra da tabela atendimentos)
CREATE POLICY atendimentos_mensagem_por_atendimento ON public.atendimentos_mensagem
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.atendimentos a WHERE a.id = atendimentos_mensagem.atendimento_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.atendimentos a WHERE a.id = atendimentos_mensagem.atendimento_id));
