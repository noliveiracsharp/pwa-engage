-- Atende.ai — Proposta Digital + Assinatura Eletrônica
-- Rode no SQL Editor do Supabase.

CREATE TABLE IF NOT EXISTS public.orcamentos_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('CAPA','APRESENTACAO','CONTRATO','FECHAMENTO')),
  conteudo text NOT NULL,
  dt_criacao timestamptz DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orcamentos_templates TO authenticated;
GRANT ALL ON public.orcamentos_templates TO service_role;
ALTER TABLE public.orcamentos_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "orc_templates_empresa" ON public.orcamentos_templates;
CREATE POLICY "orc_templates_empresa" ON public.orcamentos_templates
FOR ALL TO authenticated
USING (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id())
WITH CHECK (public.app_is_master() OR empresa_id = public.app_usuario_empresa_id());

ALTER TABLE public.orcamentos
  ADD COLUMN IF NOT EXISTS token_publico uuid DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS visualizado_em timestamptz,
  ADD COLUMN IF NOT EXISTS blocos_selecionados jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS assinado_em timestamptz,
  ADD COLUMN IF NOT EXISTS assinado_nome text,
  ADD COLUMN IF NOT EXISTS assinado_documento text,
  ADD COLUMN IF NOT EXISTS assinado_ip text,
  ADD COLUMN IF NOT EXISTS assinado_user_agent text,
  ADD COLUMN IF NOT EXISTS assinado_hash text;
UPDATE public.orcamentos SET token_publico = gen_random_uuid() WHERE token_publico IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orcamentos_token_publico_uk ON public.orcamentos(token_publico);

-- Leitura pública pelo token (marca a 1ª visualização)
CREATE OR REPLACE FUNCTION public.obter_proposta_publica(_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_orc public.orcamentos%ROWTYPE;
BEGIN
  SELECT * INTO v_orc FROM public.orcamentos WHERE token_publico = _token;
  IF NOT FOUND THEN RETURN jsonb_build_object('encontrado', false); END IF;

  UPDATE public.orcamentos SET visualizado_em = COALESCE(visualizado_em, now()) WHERE id = v_orc.id;

  RETURN jsonb_build_object(
    'encontrado', true,
    'orcamento', to_jsonb(v_orc) - 'custo_total' - 'lucro' - 'imposto_total',
    'itens', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.ordem) FROM public.orcamento_itens i WHERE i.orcamento_id = v_orc.id), '[]'::jsonb),
    'catalogo', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', it.id, 'descricao', it.descricao, 'itens_marcas_id', it.itens_marcas_id))
                 FROM public.itens it WHERE it.id IN (SELECT item_id FROM public.orcamento_itens WHERE orcamento_id = v_orc.id)), '[]'::jsonb),
    'unidades', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'sigla', u.sigla, 'descricao', u.descricao))
                 FROM public.unidade_medida u WHERE u.id IN (SELECT unidade_medida_id FROM public.orcamento_itens WHERE orcamento_id = v_orc.id)), '[]'::jsonb),
    'marcas', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'descricao', m.descricao))
                 FROM public.itens_marcas m WHERE m.id IN (SELECT it.itens_marcas_id FROM public.itens it JOIN public.orcamento_itens oi ON oi.item_id = it.id WHERE oi.orcamento_id = v_orc.id)), '[]'::jsonb),
    'empresa', (SELECT to_jsonb(e) FROM public.empresas e WHERE e.id = v_orc.empresa_id),
    'cliente', (SELECT to_jsonb(p) FROM public.parceiros p WHERE p.id = v_orc.parceiro_id),
    'vendedor', (SELECT jsonb_build_object('nome', u.nome, 'email', u.email) FROM public.usuarios u WHERE u.id = v_orc.usuario_id)
  );
END $$;
GRANT EXECUTE ON FUNCTION public.obter_proposta_publica(uuid) TO anon, authenticated;

-- Assinatura (IP/User-Agent/hash enviados pelo navegador; horário do servidor)
CREATE OR REPLACE FUNCTION public.assinar_proposta_publica(
  _token uuid, _nome text, _documento text, _ip text, _user_agent text, _hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_assinado timestamptz;
BEGIN
  SELECT id, assinado_em INTO v_id, v_assinado FROM public.orcamentos WHERE token_publico = _token;
  IF v_id IS NULL THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Proposta não encontrada.'); END IF;
  IF v_assinado IS NOT NULL THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Esta proposta já foi assinada.'); END IF;
  IF length(trim(coalesce(_nome,''))) < 5 OR length(regexp_replace(coalesce(_documento,''), '\D', '', 'g')) NOT IN (11,14) THEN
    RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Informe nome completo e CPF/CNPJ válidos.');
  END IF;

  UPDATE public.orcamentos SET
    situacao = 'Aprovado', assinado_em = now(), assinado_nome = trim(_nome),
    assinado_documento = regexp_replace(_documento, '\D', '', 'g'),
    assinado_ip = left(_ip, 60), assinado_user_agent = left(_user_agent, 400), assinado_hash = left(_hash, 128)
  WHERE id = v_id;
  RETURN jsonb_build_object('sucesso', true);
END $$;
GRANT EXECUTE ON FUNCTION public.assinar_proposta_publica(uuid, text, text, text, text, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
