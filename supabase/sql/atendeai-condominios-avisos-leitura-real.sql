-- Leitura real de avisos: link pessoal por destinatário (e-mail e WhatsApp).
-- Rode no SQL Editor depois de atendeai-condominios-avisos-ciclo.sql.

-- Abre o comunicado pelo link pessoal (id do envio) e registra a leitura no canal em que a pessoa recebeu.
CREATE OR REPLACE FUNCTION public.cond_aviso_abrir_publico(p_envio uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e record; a record; c record;
BEGIN
  SELECT * INTO e FROM public.cond_avisos_envios WHERE id = p_envio;
  IF NOT FOUND THEN RETURN jsonb_build_object('encontrado', false); END IF;
  SELECT * INTO a FROM public.cond_avisos WHERE id = e.aviso_id;
  SELECT coalesce(nullif(to_jsonb(x)->>'nome_fantasia',''), to_jsonb(x)->>'nome', to_jsonb(x)->>'razao_social') AS nome INTO c FROM public.empresas x WHERE x.id = a.condominio_id;
  IF e.canal IN ('email','whatsapp') THEN
    INSERT INTO public.cond_avisos_leituras (aviso_id, envio_id, usuario_id, canal)
    VALUES (e.aviso_id, e.id, e.usuario_id, e.canal)
    ON CONFLICT (aviso_id, usuario_id, canal) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('encontrado', true,
    'titulo', a.titulo, 'mensagem', a.mensagem, 'tipo', a.tipo, 'status', a.status,
    'motivo_cancelamento', a.motivo_cancelamento, 'midia_url', a.midia_url, 'midia_tipo', a.midia_tipo, 'midia_nome', a.midia_nome,
    'enviado_em', coalesce(e.enviado_em, a.created_at), 'nome', e.nome, 'unidades', e.unidades, 'condominio', c.nome);
END $$;
REVOKE ALL ON FUNCTION public.cond_aviso_abrir_publico(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cond_aviso_abrir_publico(uuid) TO anon, authenticated;

-- Limpa leituras falsas de e-mail gravadas pelos robôs no próprio minuto do envio.
DELETE FROM public.cond_avisos_leituras l USING public.cond_avisos_envios e
 WHERE l.envio_id = e.id AND l.canal = 'email' AND e.enviado_em IS NOT NULL
   AND l.lido_em BETWEEN e.enviado_em - interval '1 minute' AND e.enviado_em + interval '1 minute';

NOTIFY pgrst, 'reload schema';
