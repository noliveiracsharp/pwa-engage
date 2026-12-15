-- ConectCon HUB — Funções (telas) liberadas por serviço recorrente (plano)
-- Rode inteiro no SQL Editor. Pode rodar mais de uma vez.
--
-- O que faz:
--   * cria itens_funcoes: quais telas cada serviço recorrente do catálogo libera;
--   * leitura e gravação somente por rotinas (sem acesso direto à tabela);
--   * só o perfil Master grava; o Master e a empresa dona do item leem.
-- Não muda o acesso de nenhum cliente: é apenas o cadastro dos pacotes.

CREATE TABLE IF NOT EXISTS public.itens_funcoes (
  item_id    uuid NOT NULL REFERENCES public.itens(id)   ON DELETE CASCADE,
  funcao_id  uuid NOT NULL REFERENCES public.funcoes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid,
  PRIMARY KEY (item_id, funcao_id)
);
CREATE INDEX IF NOT EXISTS itens_funcoes_funcao_idx ON public.itens_funcoes (funcao_id);

ALTER TABLE public.itens_funcoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.itens_funcoes FROM PUBLIC, anon, authenticated;

-- Usuário logado: empresa e se é Master.
CREATE OR REPLACE FUNCTION public._planos_usuario()
RETURNS TABLE (usuario_id uuid, empresa_id uuid, master boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.empresa_id, coalesce(p.ordem = 0, false)
    FROM public.usuarios u
    LEFT JOIN public.perfil p ON p.id = u.perfil_id
   WHERE auth.uid() IS NOT NULL
     AND (u.id::text = auth.uid()::text
          OR to_jsonb(u) ->> 'auth_user_id' = auth.uid()::text
          OR lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
   ORDER BY (u.id::text = auth.uid()::text) DESC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._planos_usuario() FROM PUBLIC, anon, authenticated;

-- Funções liberadas por um serviço recorrente.
CREATE OR REPLACE FUNCTION public.fn_item_funcoes(p_item uuid)
RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_emp uuid;
BEGIN
  SELECT * INTO u FROM public._planos_usuario();
  IF u.usuario_id IS NULL THEN
    RAISE EXCEPTION 'Entre no sistema para consultar as funções do plano.' USING ERRCODE = '42501';
  END IF;
  SELECT i.empresa_id INTO v_emp FROM public.itens i WHERE i.id = p_item;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT (coalesce(u.master, false) OR v_emp IS NOT DISTINCT FROM u.empresa_id) THEN
    RAISE EXCEPTION 'Este serviço pertence a outra empresa.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT f.funcao_id FROM public.itens_funcoes f WHERE f.item_id = p_item;
END $$;

-- Grava a lista completa de funções do serviço recorrente (troca a anterior de uma vez).
CREATE OR REPLACE FUNCTION public.fn_item_funcoes_salvar(p_item uuid, p_funcoes uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_tipo text; v_total integer;
        v_lista uuid[] := coalesce(p_funcoes, ARRAY[]::uuid[]);
BEGIN
  SELECT * INTO u FROM public._planos_usuario();
  IF NOT coalesce(u.master, false) THEN
    RAISE EXCEPTION 'Somente o perfil Master define as funções de um plano.' USING ERRCODE = '42501';
  END IF;
  SELECT i.tipo INTO v_tipo FROM public.itens i WHERE i.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Serviço não encontrado. Salve o item antes de escolher as funções.' USING ERRCODE = 'P0002';
  END IF;
  IF v_tipo IS DISTINCT FROM 'Serviço Recorrente' THEN
    RAISE EXCEPTION 'Somente serviços recorrentes liberam funções do sistema.' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.itens_funcoes f WHERE f.item_id = p_item AND NOT (f.funcao_id = ANY (v_lista));
  INSERT INTO public.itens_funcoes (item_id, funcao_id, criado_por)
  SELECT p_item, fn.id, u.usuario_id
    FROM public.funcoes fn
   WHERE fn.id = ANY (v_lista)
  ON CONFLICT (item_id, funcao_id) DO NOTHING;

  SELECT count(*) INTO v_total FROM public.itens_funcoes f WHERE f.item_id = p_item;
  RETURN v_total;
END $$;

REVOKE ALL ON FUNCTION public.fn_item_funcoes(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_item_funcoes_salvar(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_item_funcoes(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_item_funcoes_salvar(uuid, uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
