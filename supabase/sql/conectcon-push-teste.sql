-- ConectCon HUB — Teste de notificação com o app fechado e desligar notificações por aparelho.
-- Idempotente. Rode no SQL Editor (depende de conectcon-push-notificacoes.sql).

-- Enfileira um aviso de teste só para o próprio usuário logado.
CREATE OR REPLACE FUNCTION public.push_teste()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.push_inscricoes WHERE usuario_id = auth.uid()) THEN
    RAISE EXCEPTION 'Nenhum aparelho com notificações ligadas';
  END IF;
  INSERT INTO public.push_fila (usuario_id, titulo, corpo, url, tag, urgente)
  VALUES (auth.uid(), 'ConectCon HUB', 'Teste recebido! As notificações chegam mesmo com o app fechado.', '/', 'teste', true);
END $$;
REVOKE ALL ON FUNCTION public.push_teste() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_teste() TO authenticated;

-- Remove a inscrição deste aparelho (só do próprio usuário).
CREATE OR REPLACE FUNCTION public.push_desinscrever(p_endpoint text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.push_inscricoes WHERE endpoint = p_endpoint AND usuario_id = auth.uid()
$$;
REVOKE ALL ON FUNCTION public.push_desinscrever(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_desinscrever(text) TO authenticated;
