-- ConectCon HUB — Serviços recorrentes exibidos na página inicial pública
-- Rode inteiro no SQL Editor. Pode rodar mais de uma vez.
--
-- O que faz:
--   * cria itens_site: quais serviços recorrentes aparecem no site e a frase de cada um;
--   * só o perfil Master marca; ninguém acessa a tabela direto;
--   * fn_site_planos entrega ao visitante somente nome, frase e preço dos serviços
--     marcados, recorrentes e ativos — nenhum outro dado do catálogo.

CREATE TABLE IF NOT EXISTS public.itens_site (
  item_id    uuid PRIMARY KEY REFERENCES public.itens(id) ON DELETE CASCADE,
  resumo     text,
  created_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid
);
ALTER TABLE public.itens_site ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.itens_site FROM PUBLIC, anon, authenticated;

-- Usuário logado: empresa e se é Master (mesma rotina do script de funções do plano).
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

-- Cadastro: o serviço aparece no site? Com qual frase?
CREATE OR REPLACE FUNCTION public.fn_item_site(p_item uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_emp uuid; v_resumo text; v_exibir boolean;
BEGIN
  SELECT * INTO u FROM public._planos_usuario();
  IF u.usuario_id IS NULL THEN
    RAISE EXCEPTION 'Entre no sistema para consultar a exibição no site.' USING ERRCODE = '42501';
  END IF;
  SELECT i.empresa_id INTO v_emp FROM public.itens i WHERE i.id = p_item;
  IF NOT FOUND THEN RETURN jsonb_build_object('exibir', false, 'resumo', ''); END IF;
  IF NOT (coalesce(u.master, false) OR v_emp IS NOT DISTINCT FROM u.empresa_id) THEN
    RAISE EXCEPTION 'Este serviço pertence a outra empresa.' USING ERRCODE = '42501';
  END IF;
  SELECT true, s.resumo INTO v_exibir, v_resumo FROM public.itens_site s WHERE s.item_id = p_item;
  RETURN jsonb_build_object('exibir', coalesce(v_exibir, false), 'resumo', coalesce(v_resumo, ''));
END $$;

-- Cadastro: marca ou desmarca o serviço para o site (só o Master).
CREATE OR REPLACE FUNCTION public.fn_item_site_salvar(p_item uuid, p_exibir boolean, p_resumo text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_tipo text; v_resumo text := nullif(left(btrim(coalesce(p_resumo, '')), 200), '');
BEGIN
  SELECT * INTO u FROM public._planos_usuario();
  IF NOT coalesce(u.master, false) THEN
    RAISE EXCEPTION 'Somente o perfil Master escolhe o que aparece no site.' USING ERRCODE = '42501';
  END IF;
  SELECT i.tipo INTO v_tipo FROM public.itens i WHERE i.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Serviço não encontrado. Salve o item antes de mostrar no site.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT coalesce(p_exibir, false) THEN
    DELETE FROM public.itens_site s WHERE s.item_id = p_item;
    RETURN false;
  END IF;
  IF v_tipo IS DISTINCT FROM 'Serviço Recorrente' THEN
    RAISE EXCEPTION 'Somente serviços recorrentes aparecem no site.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.itens_site (item_id, resumo, criado_por) VALUES (p_item, v_resumo, u.usuario_id)
  ON CONFLICT (item_id) DO UPDATE SET resumo = excluded.resumo;
  RETURN true;
END $$;

-- Site público: somente nome, frase e preço dos serviços marcados, recorrentes e ativos.
CREATE OR REPLACE FUNCTION public.fn_site_planos()
RETURNS TABLE (id uuid, nome text, resumo text, valor numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, i.descricao::text, coalesce(s.resumo, ''), i.preco_venda::numeric
    FROM public.itens_site s
    JOIN public.itens i ON i.id = s.item_id
   WHERE i.tipo = 'Serviço Recorrente' AND i.status IS NOT FALSE
   ORDER BY i.preco_venda NULLS LAST, i.descricao;
$$;

REVOKE ALL ON FUNCTION public.fn_item_site(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_item_site_salvar(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_site_planos() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_item_site(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_item_site_salvar(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_site_planos() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
