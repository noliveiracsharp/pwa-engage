-- Atende.ai — Manutenções Fase 2: relatório público, assinatura do cliente
-- Rode DEPOIS de atendeai-manutencoes.sql
BEGIN;

ALTER TABLE public.manutencao_os
  ADD COLUMN IF NOT EXISTS token uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS assinado_nome text,
  ADD COLUMN IF NOT EXISTS assinado_documento text,
  ADD COLUMN IF NOT EXISTS assinatura_img text,
  ADD COLUMN IF NOT EXISTS assinado_ip text,
  ADD COLUMN IF NOT EXISTS assinado_em timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS manut_os_token_idx ON public.manutencao_os(token);

-- Leitura pública pelo link: só os dados do relatório, nunca dados internos da empresa.
CREATE OR REPLACE FUNCTION public.obter_os_publica(_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v public.manutencao_os;
BEGIN
  SELECT * INTO v FROM public.manutencao_os WHERE token = _token;
  IF NOT FOUND OR v.status = 'cancelada' THEN RETURN jsonb_build_object('encontrado', false); END IF;
  RETURN jsonb_build_object(
    'encontrado', true,
    'os', jsonb_build_object(
      'numero', v.numero, 'tipo', v.tipo, 'prioridade', v.prioridade, 'status', v.status,
      'equipamento', v.equipamento, 'local', v.local, 'descricao', v.descricao,
      'data_prevista', v.data_prevista, 'iniciado_em', v.iniciado_em, 'concluido_em', v.concluido_em,
      'checklist', v.checklist, 'anexos', v.anexos, 'observacoes', v.observacoes,
      'assinado_nome', v.assinado_nome, 'assinado_documento', v.assinado_documento,
      'assinatura_img', v.assinatura_img, 'assinado_em', v.assinado_em),
    'empresa', (SELECT jsonb_build_object('nome', COALESCE(e.titulo, e.nome), 'razao_social', e.nome, 'logo', e.logo, 'cnpj', e.cnpj_cpf)
                FROM public.empresas e WHERE e.id = v.empresa_id),
    'cliente', (SELECT jsonb_build_object('nome', COALESCE(p.nome_fantasia, p.razao_social)) FROM public.parceiros p WHERE p.id = v.parceiro_id),
    'tecnico', (SELECT jsonb_build_object('nome', u.nome) FROM public.usuarios u WHERE u.id::text = v.tecnico_usuario_id::text)
  );
END $$;
GRANT EXECUTE ON FUNCTION public.obter_os_publica(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.assinar_os_publica(_token uuid, _nome text, _documento text, _imagem text, _ip text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_assinado timestamptz;
BEGIN
  SELECT id, assinado_em INTO v_id, v_assinado FROM public.manutencao_os WHERE token = _token;
  IF v_id IS NULL THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Ordem não encontrada.'); END IF;
  IF v_assinado IS NOT NULL THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Esta ordem já foi assinada.'); END IF;
  IF length(trim(coalesce(_nome, ''))) < 3 OR _imagem IS NULL OR left(_imagem, 22) <> 'data:image/png;base64,' OR length(_imagem) > 400000 THEN
    RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Informe o nome e faça a assinatura.');
  END IF;
  UPDATE public.manutencao_os
     SET assinado_nome = left(trim(_nome), 120), assinado_documento = left(regexp_replace(coalesce(_documento, ''), '\D', '', 'g'), 14),
         assinatura_img = _imagem, assinado_ip = left(coalesce(_ip, ''), 60), assinado_em = now()
   WHERE id = v_id;
  RETURN jsonb_build_object('sucesso', true);
END $$;
GRANT EXECUTE ON FUNCTION public.assinar_os_publica(uuid, text, text, text, text) TO anon, authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
