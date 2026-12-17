-- ConectCon HUB — Painel da Carteira (Clientes e Fornecedores)
-- Rode inteiro no SQL Editor. Pode rodar mais de uma vez. Não altera nem apaga cadastros, Ofertas ou títulos.
--
-- O que faz:
--   * itens_carteira: quais serviços recorrentes aparecem no painel (como plano ou como coluna S/N) e a cor
--     de cada plano; só o Master marca;
--   * fn_carteira_painel: clientes da empresa ativa autorizada, com os serviços contratados
--     (Oferta ganha e não rescindida), contatos e data do último laudo;
--   * carteira_demandas: pedido de Oferta feito ao clicar num serviço desligado. O revendedor só pede;
--     quem gera a Oferta é a empresa dona do serviço;
--   * cria a aba "Painel da Carteira" em Clientes e Fornecedores com as permissões da tela.
--
-- Quem é quem:
--   * fornecedora  = empresa dona dos serviços marcados (ConectCon);
--   * revendedor   = qualquer outra empresa: vê os clientes que cadastrou e os condomínios em que é
--                    administradora ou facilities.

CREATE TABLE IF NOT EXISTS public.itens_carteira (
  item_id    uuid PRIMARY KEY REFERENCES public.itens(id) ON DELETE CASCADE,
  papel      text NOT NULL DEFAULT 'servico' CHECK (papel IN ('plano', 'servico')),
  created_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid
);
-- Cor do plano no painel (#RRGGBB); vazia = cor padrão da tela.
ALTER TABLE public.itens_carteira ADD COLUMN IF NOT EXISTS cor text;
ALTER TABLE public.itens_carteira ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.itens_carteira FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.itens_carteira TO service_role;

CREATE TABLE IF NOT EXISTS public.carteira_demandas (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fornecedor_id          uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id             uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  item_id                uuid NOT NULL REFERENCES public.itens(id) ON DELETE CASCADE,
  solicitante_empresa_id uuid,
  solicitado_por         uuid,
  observacao             text,
  descartada_em          timestamptz,
  descartada_por         uuid,
  motivo                 text,
  created_at             timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.carteira_demandas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.carteira_demandas FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.carteira_demandas TO service_role;
-- Uma demanda em aberto por cliente e serviço.
CREATE UNIQUE INDEX IF NOT EXISTS carteira_demandas_aberta_uidx
  ON public.carteira_demandas (cliente_id, item_id) WHERE descartada_em IS NULL;
CREATE INDEX IF NOT EXISTS carteira_demandas_fornecedor_idx ON public.carteira_demandas (fornecedor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS carteira_demandas_solicitante_idx ON public.carteira_demandas (solicitante_empresa_id, created_at DESC);

-- Usuário logado: empresa, Master e gestor (sem a coluna is_gestor todos contam como gestor).
CREATE OR REPLACE FUNCTION public._carteira_usuario()
RETURNS TABLE (usuario_id uuid, empresa_id uuid, master boolean, gestor boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.empresa_id, coalesce(p.ordem = 0, false),
         coalesce(p.ordem = 0, false) OR coalesce((to_jsonb(p) ->> 'is_gestor')::boolean, true)
    FROM public.usuarios u
    LEFT JOIN public.perfil p ON p.id = u.perfil_id
   WHERE auth.uid() IS NOT NULL
     AND (u.id::text = auth.uid()::text
          OR to_jsonb(u) ->> 'auth_user_id' = auth.uid()::text
          OR lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
   ORDER BY (u.id::text = auth.uid()::text) DESC
   LIMIT 1;
$$;

-- Contexto ativo: só Master pode escolher outra empresa; os demais ficam na empresa do login.
CREATE OR REPLACE FUNCTION public._carteira_contexto(p_empresa_id uuid DEFAULT NULL)
RETURNS TABLE (usuario_id uuid, empresa_id uuid, master boolean, gestor boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_empresa uuid;
BEGIN
  SELECT c.usuario_id, c.empresa_id, c.master, c.gestor INTO u FROM public._carteira_usuario() c;
  IF u.usuario_id IS NULL OR u.empresa_id IS NULL THEN
    RAISE EXCEPTION 'Entre no sistema para acessar a carteira.' USING ERRCODE = '42501';
  END IF;
  v_empresa := coalesce(p_empresa_id, u.empresa_id);
  IF v_empresa <> u.empresa_id AND NOT coalesce(u.master, false) THEN
    RAISE EXCEPTION 'Você não pode acessar a carteira desta empresa.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas e WHERE e.id = v_empresa) THEN
    RAISE EXCEPTION 'Empresa não encontrada.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT u.usuario_id, v_empresa, u.master, u.gestor;
END $$;

-- Clientes da carteira de uma empresa. A fornecedora enxerga também os clientes dos seus revendedores.
CREATE OR REPLACE FUNCTION public._carteira_clientes(p_empresa uuid, p_fornecedora boolean)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id
    FROM public.empresas e
   WHERE e.id <> p_empresa
     AND e.is_cliente IS TRUE
     AND coalesce(to_jsonb(e) ->> 'status', 'true') <> 'false'
     AND (
       e.empresa_pai_id = p_empresa
       OR to_jsonb(e) ->> 'administradora_id' = p_empresa::text
       OR to_jsonb(e) ->> 'facilities_id' = p_empresa::text
       OR (p_fornecedora AND EXISTS (
            SELECT 1 FROM public.empresas r
             WHERE r.empresa_pai_id = p_empresa AND r.id <> p_empresa AND r.id <> e.id
               AND (e.empresa_pai_id = r.id
                    OR to_jsonb(e) ->> 'administradora_id' = r.id::text
                    OR to_jsonb(e) ->> 'facilities_id' = r.id::text)))
     );
$$;

-- Oferta ganha: etapa marcada como ganha no Kanban ou situação de contrato ativo.
CREATE OR REPLACE FUNCTION public._carteira_oferta_ganha(o public.orcamentos)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT lower(coalesce(o.situacao, '')) IN ('ativação', 'ativacao', 'aprovado', 'ganho')
      OR EXISTS (SELECT 1 FROM public.kanban_etapas k
                  WHERE k.id::text = to_jsonb(o) ->> 'kanban_etapa_id'
                    AND coalesce(to_jsonb(k) ->> 'etapa_ganha', 'false') = 'true');
$$;

-- Contrato rescindido (só existe em bases com o módulo de rescisão instalado).
CREATE OR REPLACE FUNCTION public._carteira_rescindida(p_oferta uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r boolean;
BEGIN
  IF to_regclass('public.contratos_rescisoes') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.contratos_rescisoes WHERE oferta_id = $1 AND status = ''efetivado'')'
     INTO r USING p_oferta;
  RETURN coalesce(r, false);
EXCEPTION WHEN undefined_column THEN RETURN false;
END $$;

-- Serviços do painel que o cliente tem contratados: Ofertas ganhas e, quando instalado
-- (conectcon-contratos-central.sql), os serviços do contrato anterior ao sistema ainda não rescindido.
CREATE OR REPLACE FUNCTION public._carteira_ativos(p_cliente uuid, p_fornecedores uuid[])
RETURNS TABLE (item_id uuid, numero text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  IF to_regclass('public.clientes_contratos_itens') IS NOT NULL THEN
    BEGIN
      RETURN QUERY EXECUTE
        'SELECT ci.item_id, coalesce(nullif(c.numero, ''''), ''Contrato anterior'')::text
           FROM public.clientes_contratos_itens ci
           JOIN public.clientes_contratos c ON c.empresa_id = ci.empresa_id AND c.cliente_id = ci.cliente_id
           JOIN public.itens_carteira k ON k.item_id = ci.item_id
          WHERE ci.cliente_id = $1 AND ci.empresa_id = ANY ($2)
            AND NOT EXISTS (SELECT 1 FROM public.orcamentos o JOIN public.orcamento_itens oi ON oi.orcamento_id = o.id
                             WHERE o.parceiro_id = $1 AND o.empresa_id = ANY ($2) AND oi.item_id = ci.item_id
                               AND public._carteira_oferta_ganha(o) AND NOT public._carteira_rescindida(o.id))
            AND NOT EXISTS (SELECT 1 FROM public.contratos_rescisoes r
                             WHERE r.empresa_id = ci.empresa_id AND r.cliente_id = ci.cliente_id
                               AND r.oferta_id IS NULL AND r.status = ''efetivado'')'
        USING p_cliente, p_fornecedores;
    EXCEPTION WHEN undefined_table OR undefined_column THEN NULL;
    END;
  END IF;
  RETURN QUERY
  SELECT oi.item_id, max(o.numero)::text
    FROM public.orcamentos o
    JOIN public.orcamento_itens oi ON oi.orcamento_id = o.id
    JOIN public.itens_carteira c ON c.item_id = oi.item_id
   WHERE o.parceiro_id = p_cliente
     AND o.empresa_id = ANY (p_fornecedores)
     AND public._carteira_oferta_ganha(o)
     AND NOT public._carteira_rescindida(o.id)
   GROUP BY oi.item_id;
END $$;

-- Síndico e gerente do condomínio (quando a vertical de condomínios está instalada).
CREATE OR REPLACE FUNCTION public._carteira_contatos(p_cliente uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb; g jsonb;
BEGIN
  IF to_regclass('public.cond_sindicatura') IS NOT NULL THEN
    EXECUTE 'SELECT jsonb_build_object(''nome'', sindico_nome, ''email'', sindico_email, ''celular'', sindico_celular)
               FROM public.cond_sindicatura WHERE condominio_id = $1 LIMIT 1' INTO s USING p_cliente;
  END IF;
  IF to_regclass('public.cond_equipe') IS NOT NULL THEN
    IF s IS NULL THEN
      EXECUTE 'SELECT jsonb_build_object(''nome'', nome, ''email'', email, ''celular'', celular)
                 FROM public.cond_equipe WHERE condominio_id = $1 AND status AND cargo LIKE ''sindico%''
                ORDER BY created_at DESC LIMIT 1' INTO s USING p_cliente;
    END IF;
    EXECUTE 'SELECT jsonb_build_object(''nome'', nome, ''email'', email, ''celular'', celular)
               FROM public.cond_equipe WHERE condominio_id = $1 AND status AND cargo = ''gerente''
              ORDER BY created_at DESC LIMIT 1' INTO g USING p_cliente;
  END IF;
  RETURN jsonb_build_object('sindico', s, 'gerente', g);
EXCEPTION WHEN undefined_column THEN RETURN jsonb_build_object('sindico', NULL, 'gerente', NULL);
END $$;

-- Data da visita do último laudo técnico do cliente.
CREATE OR REPLACE FUNCTION public._carteira_laudo(p_cliente uuid, p_fornecedores uuid[])
RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d date;
BEGIN
  IF to_regclass('public.laudos_tecnicos') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT max(data_visita)::date FROM public.laudos_tecnicos WHERE parceiro_id = $1 AND empresa_id = ANY ($2)'
     INTO d USING p_cliente, p_fornecedores;
  RETURN d;
EXCEPTION WHEN undefined_column THEN RETURN NULL;
END $$;

-- Classificação do cadastro (último nível: Administradora, Condomínios, Indústria...).
CREATE OR REPLACE FUNCTION public._carteira_classificacao(p_id text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE t text;
BEGIN
  IF p_id IS NULL OR to_regclass('public.parceiros_classifica') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT descricao FROM public.parceiros_classifica WHERE id::text = $1' INTO t USING p_id;
  RETURN t;
EXCEPTION WHEN undefined_column THEN RETURN NULL;
END $$;

-- Empresas donas dos serviços que quem está logado enxerga: a própria, se for fornecedora; senão todas.
CREATE OR REPLACE FUNCTION public._carteira_fornecedores(p_empresa uuid)
RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (SELECT DISTINCT i.empresa_id FROM public.itens_carteira c JOIN public.itens i ON i.id = c.item_id
              WHERE i.empresa_id IS NOT NULL)
  SELECT coalesce(array_agg(f.empresa_id), '{}')
    FROM f
   WHERE f.empresa_id = p_empresa OR NOT EXISTS (SELECT 1 FROM f x WHERE x.empresa_id = p_empresa);
$$;

-- Descrição do serviço para o (i) do painel: o texto de "Descrição padrão na Oferta", sem formatação.
CREATE OR REPLACE FUNCTION public._carteira_texto(p_html text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(left(btrim(regexp_replace(regexp_replace(replace(replace(regexp_replace(regexp_replace(
           coalesce(p_html, ''), '<(br|/p|/li|/div|/h[1-6])[^>]*>', E'\n', 'gi'), '<[^>]*>', ' ', 'g'),
           '&nbsp;', ' '), '&amp;', '&'), '[ \t]+', ' ', 'g'), '\s*\n\s*', E'\n', 'g'), E' \n\t'), 1200), '');
$$;

-- Painel: colunas e clientes da empresa ativa autorizada (não da empresa fixa do login).
DROP FUNCTION IF EXISTS public.fn_carteira_painel();
CREATE OR REPLACE FUNCTION public.fn_carteira_painel(p_empresa_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_forn uuid[]; v_sou boolean; v_cols jsonb; v_cli jsonb;
BEGIN
  SELECT c.usuario_id, c.empresa_id, c.master, c.gestor INTO u FROM public._carteira_contexto(p_empresa_id) c;
  IF u.usuario_id IS NULL OR u.empresa_id IS NULL THEN
    RAISE EXCEPTION 'Entre no sistema para ver a carteira.' USING ERRCODE = '42501';
  END IF;
  v_forn := public._carteira_fornecedores(u.empresa_id);
  v_sou := u.empresa_id = ANY (v_forn);

  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'nome', i.descricao, 'papel', c.papel,
                                               'cor', CASE WHEN c.papel = 'plano' THEN c.cor END,
                                               'descricao', public._carteira_texto(to_jsonb(i) ->> 'especificacao'))
                            ORDER BY (c.papel = 'plano') DESC, i.descricao), '[]'::jsonb)
    INTO v_cols
    FROM public.itens_carteira c JOIN public.itens i ON i.id = c.item_id
   WHERE i.empresa_id = ANY (v_forn) AND coalesce(to_jsonb(i) ->> 'status', 'true') <> 'false';

  SELECT coalesce(jsonb_agg(q.d ORDER BY q.nome), '[]'::jsonb) INTO v_cli FROM (
    SELECT lower(coalesce(nullif(e.titulo, ''), e.nome)) AS nome, jsonb_build_object(
      'id', e.id, 'nome', e.nome, 'fantasia', e.titulo,
      'classificacao', public._carteira_classificacao(to_jsonb(e) ->> 'classificacao_id'),
      'endereco', nullif(concat_ws(', ', nullif(to_jsonb(e) ->> 'endereco', ''), nullif(to_jsonb(e) ->> 'numero', ''),
                                    nullif(to_jsonb(e) ->> 'bairro', '')), ''),
      'cidade', to_jsonb(e) ->> 'cidade', 'uf', to_jsonb(e) ->> 'uf',
      'telefone', to_jsonb(e) ->> 'telefone1', 'email', to_jsonb(e) ->> 'email',
      'revendedor', (SELECT coalesce(nullif(r.titulo, ''), r.nome) FROM public.empresas r
                      WHERE r.id::text = coalesce(to_jsonb(e) ->> 'administradora_id', to_jsonb(e) ->> 'facilities_id',
                                                   nullif(e.empresa_pai_id::text, u.empresa_id::text))
                        AND r.id <> u.empresa_id),
      'contatos', public._carteira_contatos(e.id),
      'ativos', coalesce((SELECT jsonb_object_agg(a.item_id, coalesce(a.numero, '')) FROM public._carteira_ativos(e.id, v_forn) a), '{}'::jsonb),
      'pendentes', coalesce((SELECT jsonb_agg(d.item_id) FROM public.carteira_demandas d
                              WHERE d.cliente_id = e.id AND d.descartada_em IS NULL AND d.fornecedor_id = ANY (v_forn)), '[]'::jsonb),
      'laudo', public._carteira_laudo(e.id, v_forn)
    ) AS d
      FROM public.empresas e
     WHERE e.id IN (SELECT public._carteira_clientes(u.empresa_id, v_sou))
  ) q;

  RETURN jsonb_build_object('fornecedora', v_sou, 'gestor', u.gestor OR u.master, 'colunas', v_cols, 'clientes', v_cli);
END $$;

-- Pedido de Oferta: registra a demanda para a empresa dona do serviço. Nunca cria Oferta nem cobrança.
DROP FUNCTION IF EXISTS public.fn_carteira_demanda_criar(uuid, uuid, text);
CREATE OR REPLACE FUNCTION public.fn_carteira_demanda_criar(p_cliente uuid, p_item uuid, p_observacao text DEFAULT NULL, p_empresa_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_forn uuid; v_id uuid;
BEGIN
  SELECT c.usuario_id, c.empresa_id, c.master, c.gestor INTO u FROM public._carteira_contexto(p_empresa_id) c;
  IF u.usuario_id IS NULL OR u.empresa_id IS NULL THEN
    RAISE EXCEPTION 'Entre no sistema para solicitar um serviço.' USING ERRCODE = '42501';
  END IF;
  SELECT i.empresa_id INTO v_forn FROM public.itens_carteira c JOIN public.itens i ON i.id = c.item_id WHERE c.item_id = p_item;
  IF v_forn IS NULL THEN
    RAISE EXCEPTION 'Este serviço não está no Painel da Carteira.' USING ERRCODE = '22023';
  END IF;
  IF NOT (v_forn = ANY (public._carteira_fornecedores(u.empresa_id)))
     OR p_cliente NOT IN (SELECT public._carteira_clientes(u.empresa_id, u.empresa_id = v_forn)) THEN
    RAISE EXCEPTION 'Este cliente não faz parte da sua carteira.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public._carteira_ativos(p_cliente, ARRAY[v_forn]) a WHERE a.item_id = p_item) THEN
    RAISE EXCEPTION 'O cliente já tem este serviço contratado.' USING ERRCODE = '22023';
  END IF;
  SELECT d.id INTO v_id FROM public.carteira_demandas d
   WHERE d.cliente_id = p_cliente AND d.item_id = p_item AND d.descartada_em IS NULL;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('id', v_id, 'nova', false); END IF;
  INSERT INTO public.carteira_demandas (fornecedor_id, cliente_id, item_id, solicitante_empresa_id, solicitado_por, observacao)
  VALUES (v_forn, p_cliente, p_item, u.empresa_id, u.usuario_id, nullif(left(btrim(coalesce(p_observacao, '')), 500), ''))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'nova', true);
END $$;

-- Demandas: o gestor da fornecedora vê todas as que chegaram; os demais veem as que a própria empresa pediu.
-- A situação é calculada: pendente → em Oferta (existe Oferta posterior com o serviço) → concluída (serviço contratado).
DROP FUNCTION IF EXISTS public.fn_carteira_demandas();
CREATE OR REPLACE FUNCTION public.fn_carteira_demandas(p_empresa_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_resolve boolean; v_out jsonb;
BEGIN
  SELECT c.usuario_id, c.empresa_id, c.master, c.gestor INTO u FROM public._carteira_contexto(p_empresa_id) c;
  IF u.usuario_id IS NULL OR u.empresa_id IS NULL THEN
    RAISE EXCEPTION 'Entre no sistema para ver as demandas.' USING ERRCODE = '42501';
  END IF;
  v_resolve := u.gestor OR u.master;
  SELECT coalesce(jsonb_agg(q.d ORDER BY q.created_at DESC), '[]'::jsonb) INTO v_out FROM (
    SELECT d.created_at, jsonb_build_object(
      'id', d.id, 'cliente_id', d.cliente_id, 'cliente', coalesce(nullif(c.titulo, ''), c.nome),
      'item_id', d.item_id, 'servico', i.descricao,
      'solicitante', s.nome, 'solicitante_empresa', coalesce(nullif(se.titulo, ''), se.nome),
      'observacao', d.observacao, 'criada_em', d.created_at, 'motivo', d.motivo,
      'oferta_id', o.id, 'oferta_numero', o.numero,
      'pode_resolver', d.fornecedor_id = u.empresa_id AND v_resolve,
      'situacao', CASE
        WHEN d.descartada_em IS NOT NULL THEN 'descartada'
        WHEN EXISTS (SELECT 1 FROM public._carteira_ativos(d.cliente_id, ARRAY[d.fornecedor_id]) a WHERE a.item_id = d.item_id) THEN 'concluida'
        WHEN o.id IS NOT NULL THEN 'em_oferta'
        ELSE 'pendente' END
    ) AS d
      FROM public.carteira_demandas d
      JOIN public.empresas c ON c.id = d.cliente_id
      JOIN public.itens i ON i.id = d.item_id
      LEFT JOIN public.usuarios s ON s.id = d.solicitado_por
      LEFT JOIN public.empresas se ON se.id = d.solicitante_empresa_id
      LEFT JOIN LATERAL (
        SELECT x.id, x.numero FROM public.orcamentos x
         WHERE x.empresa_id = d.fornecedor_id AND x.parceiro_id = d.cliente_id
           AND x.created_at >= d.created_at AND coalesce(x.situacao, '') <> 'Reprovado'
           AND EXISTS (SELECT 1 FROM public.orcamento_itens oi WHERE oi.orcamento_id = x.id AND oi.item_id = d.item_id)
         ORDER BY x.created_at DESC LIMIT 1
      ) o ON true
     WHERE (d.fornecedor_id = u.empresa_id AND (v_resolve OR d.solicitado_por = u.usuario_id))
        OR d.solicitante_empresa_id = u.empresa_id
     ORDER BY d.created_at DESC
     LIMIT 500
  ) q;
  RETURN v_out;
END $$;

-- Descartar uma demanda: só o gestor (ou Master) da empresa dona do serviço, com motivo.
DROP FUNCTION IF EXISTS public.fn_carteira_demanda_descartar(uuid, text);
CREATE OR REPLACE FUNCTION public.fn_carteira_demanda_descartar(p_id uuid, p_motivo text, p_empresa_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_motivo text := nullif(left(btrim(coalesce(p_motivo, '')), 300), '');
BEGIN
  SELECT c.usuario_id, c.empresa_id, c.master, c.gestor INTO u FROM public._carteira_contexto(p_empresa_id) c;
  IF u.usuario_id IS NULL OR NOT (u.gestor OR u.master) THEN
    RAISE EXCEPTION 'Somente o gestor descarta uma demanda.' USING ERRCODE = '42501';
  END IF;
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Informe o motivo para descartar a demanda.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.carteira_demandas d
     SET descartada_em = now(), descartada_por = u.usuario_id, motivo = v_motivo
   WHERE d.id = p_id AND d.fornecedor_id = u.empresa_id AND d.descartada_em IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Demanda não encontrada ou já descartada.' USING ERRCODE = 'P0002';
  END IF;
  RETURN true;
END $$;

-- Cadastro do serviço: aparece no painel? Como plano ou como coluna?
CREATE OR REPLACE FUNCTION public.fn_item_carteira(p_item uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_emp uuid; v_papel text; v_cor text;
BEGIN
  SELECT c.usuario_id, c.empresa_id, c.master, c.gestor INTO u FROM public._carteira_usuario() c;
  IF u.usuario_id IS NULL THEN
    RAISE EXCEPTION 'Entre no sistema para consultar o Painel da Carteira.' USING ERRCODE = '42501';
  END IF;
  SELECT i.empresa_id INTO v_emp FROM public.itens i WHERE i.id = p_item;
  IF NOT FOUND THEN RETURN jsonb_build_object('exibir', false, 'papel', 'servico', 'cor', NULL); END IF;
  IF NOT (u.master OR v_emp IS NOT DISTINCT FROM u.empresa_id) THEN
    RAISE EXCEPTION 'Este serviço pertence a outra empresa.' USING ERRCODE = '42501';
  END IF;
  SELECT c.papel, c.cor INTO v_papel, v_cor FROM public.itens_carteira c WHERE c.item_id = p_item;
  RETURN jsonb_build_object('exibir', v_papel IS NOT NULL, 'papel', coalesce(v_papel, 'servico'),
                            'cor', CASE WHEN v_papel = 'plano' THEN v_cor END);
END $$;

-- p_cor: NULL mantém a cor já salva; '' volta à cor padrão; '#RRGGBB' define a cor do plano. Coluna de serviço não tem cor.
DROP FUNCTION IF EXISTS public.fn_item_carteira_salvar(uuid, boolean, text);
CREATE OR REPLACE FUNCTION public.fn_item_carteira_salvar(p_item uuid, p_exibir boolean, p_papel text DEFAULT 'servico', p_cor text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u record; v_tipo text; v_papel text := coalesce(p_papel, 'servico'); v_cor text := upper(btrim(p_cor));
BEGIN
  SELECT c.usuario_id, c.empresa_id, c.master, c.gestor INTO u FROM public._carteira_usuario() c;
  IF NOT coalesce(u.master, false) THEN
    RAISE EXCEPTION 'Somente o perfil Master escolhe o que aparece no Painel da Carteira.' USING ERRCODE = '42501';
  END IF;
  SELECT i.tipo INTO v_tipo FROM public.itens i WHERE i.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Serviço não encontrado. Salve o item antes de mostrar no painel.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT coalesce(p_exibir, false) THEN
    DELETE FROM public.itens_carteira c WHERE c.item_id = p_item;
    RETURN false;
  END IF;
  IF v_tipo IS DISTINCT FROM 'Serviço Recorrente' THEN
    RAISE EXCEPTION 'Somente serviços recorrentes aparecem no Painel da Carteira.' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_papel, 'servico') NOT IN ('plano', 'servico') THEN
    RAISE EXCEPTION 'Escolha se o serviço aparece como plano ou como coluna.' USING ERRCODE = '22023';
  END IF;
  IF v_papel = 'plano' AND v_cor <> '' AND v_cor !~ '^#[0-9A-F]{6}$' THEN
    RAISE EXCEPTION 'Cor inválida. Use o formato #RRGGBB, por exemplo #7C3AED.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.itens_carteira (item_id, papel, cor, criado_por)
  VALUES (p_item, v_papel, CASE WHEN v_papel = 'plano' THEN nullif(v_cor, '') END, u.usuario_id)
  ON CONFLICT (item_id) DO UPDATE
    SET papel = excluded.papel,
        cor = CASE WHEN excluded.papel <> 'plano' THEN NULL
                   WHEN v_cor IS NULL THEN public.itens_carteira.cor
                   ELSE nullif(v_cor, '') END;
  RETURN true;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_carteira_usuario()', '_carteira_contexto(uuid)', '_carteira_clientes(uuid, boolean)', '_carteira_oferta_ganha(public.orcamentos)',
    '_carteira_rescindida(uuid)', '_carteira_ativos(uuid, uuid[])', '_carteira_contatos(uuid)',
    '_carteira_laudo(uuid, uuid[])', '_carteira_classificacao(text)', '_carteira_fornecedores(uuid)', '_carteira_texto(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'fn_carteira_painel(uuid)', 'fn_carteira_demanda_criar(uuid, uuid, text, uuid)', 'fn_carteira_demandas(uuid)',
    'fn_carteira_demanda_descartar(uuid, text, uuid)', 'fn_item_carteira(uuid)', 'fn_item_carteira_salvar(uuid, boolean, text, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

-- Aba "Painel da Carteira" em Clientes e Fornecedores, com as mesmas permissões da tela.
DO $$ DECLARE pai uuid; nova uuid; col text; BEGIN
  IF to_regclass('public.funcoes') IS NULL OR to_regclass('public.menu') IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'funcoes' AND column_name = 'funcoes_pai_id') THEN RETURN; END IF;
  SELECT id INTO pai FROM public.funcoes WHERE path = '/parceiros' AND funcoes_pai_id IS NULL LIMIT 1;
  IF pai IS NULL OR EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/parceiros/carteira') THEN RETURN; END IF;
  INSERT INTO public.funcoes (descricao, path, funcoes_pai_id, menu_ativo, status, ordem)
  VALUES ('Painel da Carteira', '/parceiros/carteira', pai, false, true, 90)
  RETURNING id INTO nova;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                            WHERE table_schema = 'public' AND table_name = 'menu' AND column_name = 'funcoes_id')
              THEN 'funcoes_id' ELSE 'funcao_id' END INTO col;
  EXECUTE format($q$
    INSERT INTO public.menu (perfil_id, %1$I, can_read, can_create, can_update, can_delete)
    SELECT m.perfil_id, $1, m.can_read, m.can_create, m.can_update, m.can_delete
      FROM public.menu m WHERE m.%1$I = $2
  $q$, col) USING nova, pai;
END $$;

NOTIFY pgrst, 'reload schema';
