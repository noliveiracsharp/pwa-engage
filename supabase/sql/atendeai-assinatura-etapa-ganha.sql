-- Assinatura da proposta passa a levar a Oferta para a etapa "Venda ganha / fechamento"
-- do Kanban da própria Oferta (nunca mais grava o texto fixo 'Aprovado').

CREATE OR REPLACE FUNCTION public.etapa_ganha_da_oferta(_orc uuid)
RETURNS public.kanban_etapas LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH o AS (
    SELECT id, empresa_id,
      COALESCE(kanban_nome_id, (
        SELECT o2.kanban_nome_id FROM public.orcamentos o2
        WHERE o2.empresa_id = o1.empresa_id AND o2.kanban_nome_id IS NOT NULL
        GROUP BY o2.kanban_nome_id ORDER BY count(*) DESC LIMIT 1)) AS kanban
    FROM public.orcamentos o1 WHERE id = _orc
  )
  SELECT e.* FROM public.kanban_etapas e JOIN o ON e.kanban_nome_id = o.kanban
  WHERE COALESCE(e.etapa_ganha, false)
  ORDER BY e.ordem LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.assinar_proposta_publica(
  _token uuid, _nome text, _documento text, _ip text, _user_agent text, _hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_assinado timestamptz; v_etapa public.kanban_etapas;
BEGIN
  SELECT id, assinado_em INTO v_id, v_assinado FROM public.orcamentos WHERE token_publico = _token;
  IF v_id IS NULL THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Proposta não encontrada.'); END IF;
  IF v_assinado IS NOT NULL THEN RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Esta proposta já foi assinada.'); END IF;
  IF length(trim(coalesce(_nome,''))) < 5 OR length(regexp_replace(coalesce(_documento,''), '\D', '', 'g')) NOT IN (11,14) THEN
    RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Informe nome completo e CPF/CNPJ válidos.');
  END IF;

  v_etapa := public.etapa_ganha_da_oferta(v_id);

  UPDATE public.orcamentos SET
    situacao        = COALESCE(v_etapa.descricao, situacao),
    kanban_nome_id  = COALESCE(v_etapa.kanban_nome_id, kanban_nome_id),
    kanban_etapa_id = COALESCE(v_etapa.id, kanban_etapa_id),
    assinado_em = now(), assinado_nome = trim(_nome),
    assinado_documento = regexp_replace(_documento, '\D', '', 'g'),
    assinado_ip = left(_ip, 60), assinado_user_agent = left(_user_agent, 400), assinado_hash = left(_hash, 128)
  WHERE id = v_id;
  RETURN jsonb_build_object('sucesso', true);
END $$;
GRANT EXECUTE ON FUNCTION public.assinar_proposta_publica(uuid, text, text, text, text, text) TO anon, authenticated;

-- Corrige as Ofertas que ficaram com 'Aprovado' (ex.: #2026-0016).
UPDATE public.orcamentos o SET
  situacao = e.descricao, kanban_nome_id = e.kanban_nome_id, kanban_etapa_id = e.id
FROM LATERAL public.etapa_ganha_da_oferta(o.id) e
WHERE lower(o.situacao) = 'aprovado' AND e.id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
