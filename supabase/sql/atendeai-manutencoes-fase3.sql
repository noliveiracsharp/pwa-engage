-- Atende.ai — Manutenções Fase 3: equipamentos, preventivas recorrentes e QR Code
-- Rode DEPOIS de atendeai-manutencoes.sql e atendeai-manutencoes-fase2.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.manutencao_ativos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  parceiro_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  nome text NOT NULL,
  categoria text,
  marca text,
  modelo text,
  numero_serie text,
  local text,
  instalado_em date,
  garantia_ate date,
  observacoes text,
  ativo boolean NOT NULL DEFAULT true,
  token uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS manut_ativos_token_idx ON public.manutencao_ativos(token);
CREATE INDEX IF NOT EXISTS manut_ativos_empresa_idx ON public.manutencao_ativos(empresa_id, parceiro_id);

CREATE TABLE IF NOT EXISTS public.manutencao_planos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  parceiro_id uuid REFERENCES public.parceiros(id) ON DELETE SET NULL,
  ativo_id uuid REFERENCES public.manutencao_ativos(id) ON DELETE CASCADE,
  modelo_id uuid REFERENCES public.manutencao_modelos(id) ON DELETE SET NULL,
  tecnico_usuario_id uuid,
  nome text NOT NULL,
  frequencia_meses int NOT NULL DEFAULT 1 CHECK (frequencia_meses > 0),
  proxima_data date NOT NULL,
  hora text NOT NULL DEFAULT '09:00',
  antecedencia_dias int NOT NULL DEFAULT 7 CHECK (antecedencia_dias >= 0),
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS manut_planos_empresa_idx ON public.manutencao_planos(empresa_id, proxima_data);

ALTER TABLE public.manutencao_os
  ADD COLUMN IF NOT EXISTS ativo_id uuid REFERENCES public.manutencao_ativos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS plano_id uuid REFERENCES public.manutencao_planos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS solicitante text;
CREATE INDEX IF NOT EXISTS manut_os_ativo_idx ON public.manutencao_os(ativo_id);
-- Evita OS preventiva duplicada para o mesmo plano e data.
CREATE UNIQUE INDEX IF NOT EXISTS manut_os_plano_data_idx ON public.manutencao_os(plano_id, ((data_prevista AT TIME ZONE 'America/Sao_Paulo')::date)) WHERE plano_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.manutencao_ativos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.manutencao_planos TO authenticated;
GRANT ALL ON public.manutencao_ativos TO service_role;
GRANT ALL ON public.manutencao_planos TO service_role;

ALTER TABLE public.manutencao_ativos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manutencao_planos ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['manutencao_ativos','manutencao_planos'] LOOP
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

-- Ficha pública do equipamento (QR Code): dados técnicos e histórico, sem dados internos.
CREATE OR REPLACE FUNCTION public.obter_ativo_publico(_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.manutencao_ativos;
BEGIN
  SELECT * INTO a FROM public.manutencao_ativos WHERE token = _token AND ativo = true;
  IF NOT FOUND THEN RETURN jsonb_build_object('encontrado', false); END IF;
  RETURN jsonb_build_object(
    'encontrado', true,
    'ativo', jsonb_build_object('nome', a.nome, 'categoria', a.categoria, 'marca', a.marca, 'modelo', a.modelo,
      'numero_serie', a.numero_serie, 'local', a.local, 'instalado_em', a.instalado_em, 'garantia_ate', a.garantia_ate),
    'empresa', (SELECT jsonb_build_object('nome', COALESCE(e.titulo, e.nome), 'logo', e.logo) FROM public.empresas e WHERE e.id = a.empresa_id),
    'cliente', (SELECT jsonb_build_object('nome', COALESCE(p.nome_fantasia, p.razao_social)) FROM public.parceiros p WHERE p.id = a.parceiro_id),
    'historico', COALESCE((SELECT jsonb_agg(jsonb_build_object('numero', o.numero, 'tipo', o.tipo, 'status', o.status,
        'data', COALESCE(o.concluido_em, o.data_prevista, o.created_at), 'token', o.token) ORDER BY COALESCE(o.concluido_em, o.data_prevista, o.created_at) DESC)
      FROM (SELECT * FROM public.manutencao_os WHERE ativo_id = a.id AND status <> 'cancelada' ORDER BY created_at DESC LIMIT 30) o), '[]'::jsonb)
  );
END $$;
GRANT EXECUTE ON FUNCTION public.obter_ativo_publico(uuid) TO anon, authenticated;

-- Chamado aberto pelo QR Code: cria OS corretiva para o equipamento.
CREATE OR REPLACE FUNCTION public.abrir_chamado_ativo(_token uuid, _nome text, _telefone text, _descricao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.manutencao_ativos; v_ano text := to_char(now(), 'YYYY'); v_seq int; v_num text; v_recentes int;
BEGIN
  SELECT * INTO a FROM public.manutencao_ativos WHERE token = _token AND ativo = true;
  IF NOT FOUND THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Equipamento não encontrado.'); END IF;
  IF length(trim(coalesce(_nome, ''))) < 3 OR length(trim(coalesce(_descricao, ''))) < 5 THEN
    RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Informe seu nome e descreva o problema.');
  END IF;
  SELECT count(*) INTO v_recentes FROM public.manutencao_os WHERE ativo_id = a.id AND solicitante IS NOT NULL AND created_at > now() - interval '10 minutes';
  IF v_recentes >= 3 THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Já recebemos chamados para este equipamento agora há pouco.'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('manut_os_' || a.empresa_id::text || v_ano));
  SELECT COALESCE(max(NULLIF(split_part(numero, '-', 3), '')::int), 0) + 1 INTO v_seq
    FROM public.manutencao_os WHERE empresa_id = a.empresa_id AND numero LIKE 'OS-' || v_ano || '-%' AND split_part(numero, '-', 3) ~ '^\d+$';
  v_num := 'OS-' || v_ano || '-' || lpad(v_seq::text, 3, '0');
  INSERT INTO public.manutencao_os (empresa_id, numero, tipo, prioridade, status, parceiro_id, ativo_id, equipamento, local, descricao, prazo_sla, solicitante)
  VALUES (a.empresa_id, v_num, 'corretiva', 'normal', 'agendada', a.parceiro_id, a.id, a.nome, a.local,
    left(trim(_descricao), 2000), now() + interval '48 hours',
    left(trim(_nome), 120) || COALESCE(' · ' || NULLIF(left(regexp_replace(coalesce(_telefone, ''), '\D', '', 'g'), 20), ''), ''));
  RETURN jsonb_build_object('sucesso', true, 'numero', v_num);
END $$;
GRANT EXECUTE ON FUNCTION public.abrir_chamado_ativo(uuid, text, text, text) TO anon, authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
