-- Execute no SQL Editor do banco próprio, após os scripts de parcelas e KM.
-- Preserva despesas antigas e não agrupa viagens automaticamente.
BEGIN;
ALTER TABLE public.despesas_lancamentos ADD COLUMN IF NOT EXISTS itens jsonb;
CREATE INDEX IF NOT EXISTS reembolso_titulos_origem_idx ON public.financeiro_titulos(empresa_id,origem_id,parcela_n) WHERE origem_tipo='reembolso';

CREATE OR REPLACE FUNCTION public.reembolso_permissao(p_acao text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH proprio AS (
    SELECT u.perfil_id FROM public.usuarios u
    WHERE auth.uid() IS NOT NULL AND (u.id::text = auth.uid()::text
      OR to_jsonb(u)->>'auth_user_id' = auth.uid()::text OR lower(u.email) = lower(auth.jwt()->>'email'))
    ORDER BY (u.id::text = auth.uid()::text) DESC LIMIT 1
  ) SELECT auth.uid() IS NOT NULL AND (coalesce(public.app_is_master(),false) OR EXISTS (
    SELECT 1 FROM proprio u JOIN public.menu m ON m.perfil_id = u.perfil_id
    JOIN public.funcoes f ON f.id = m.funcoes_id WHERE f.path = '/reembolsos'
      AND f.status IS DISTINCT FROM false AND m.can_read IS TRUE
      AND CASE p_acao WHEN 'alterar' THEN m.can_update WHEN 'excluir' THEN m.can_delete ELSE false END IS TRUE
  ))
$$;

CREATE OR REPLACE FUNCTION public.reembolso_validar_itens()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_total numeric; v_pessoal numeric;
BEGIN
  IF NEW.itens IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'pendente' AND NEW.itens IS DISTINCT FROM OLD.itens THEN
    RAISE EXCEPTION 'Reembolso já analisado: itens não podem ser alterados.';
  END IF;
  IF jsonb_typeof(NEW.itens) <> 'array' OR jsonb_array_length(NEW.itens) = 0 THEN
    RAISE EXCEPTION 'Adicione ao menos um item ao reembolso.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.itens) i WHERE jsonb_typeof(i) <> 'object'
    OR coalesce((i->>'valor')::numeric,0) <= 0 OR coalesce(i->>'modalidade','') NOT IN ('reembolso','cartao')) THEN
    RAISE EXCEPTION 'Item inválido: confira valor e modalidade.';
  END IF;
  SELECT round(sum((i->>'valor')::numeric),2), round(coalesce(sum((i->>'valor')::numeric)
    FILTER (WHERE i->>'modalidade' = 'reembolso'),0),2) INTO v_total,v_pessoal FROM jsonb_array_elements(NEW.itens) i;
  NEW.valor := v_total;
  NEW.modalidade := CASE WHEN v_pessoal > 0 THEN 'reembolso' ELSE 'cartao' END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reembolso_validar_itens ON public.despesas_lancamentos;
CREATE TRIGGER reembolso_validar_itens BEFORE INSERT OR UPDATE ON public.despesas_lancamentos
FOR EACH ROW EXECUTE FUNCTION public.reembolso_validar_itens();

-- Bloqueia exclusão/reprovação de prestação que já gerou títulos, inclusive por outras telas.
CREATE OR REPLACE FUNCTION public.reembolso_proteger_financeiro()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP='DELETE' OR NEW.status='reprovado' THEN
    IF OLD.titulo_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.financeiro_titulos t
      WHERE t.empresa_id=OLD.empresa_id AND t.origem_tipo='reembolso' AND t.origem_id=OLD.id) THEN
      RAISE EXCEPTION 'Este reembolso já possui contas a pagar. Confira o Financeiro antes de excluir ou reprovar.';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reembolso_proteger_financeiro ON public.despesas_lancamentos;
CREATE TRIGGER reembolso_proteger_financeiro BEFORE DELETE OR UPDATE ON public.despesas_lancamentos
FOR EACH ROW EXECUTE FUNCTION public.reembolso_proteger_financeiro();

-- Um título por vencimento/parcela em qualquer caminho de gravação; sem alterar duplicados antigos.
CREATE OR REPLACE FUNCTION public.reembolso_titulo_unico()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.origem_tipo='reembolso' AND NEW.origem_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.empresa_id::text||':'||NEW.origem_id::text,0));
    IF EXISTS (SELECT 1 FROM public.financeiro_titulos t WHERE t.empresa_id=NEW.empresa_id
      AND t.origem_tipo='reembolso' AND t.origem_id=NEW.origem_id
      AND coalesce(t.parcela_n,1)=coalesce(NEW.parcela_n,1) AND t.id<>NEW.id) THEN
      RAISE EXCEPTION 'Já existe a conta a pagar desta parcela do reembolso.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reembolso_titulo_unico ON public.financeiro_titulos;
CREATE TRIGGER reembolso_titulo_unico BEFORE INSERT OR UPDATE OF origem_tipo,origem_id,parcela_n,empresa_id ON public.financeiro_titulos
FOR EACH ROW EXECUTE FUNCTION public.reembolso_titulo_unico();

-- INVOKER: todas as operações continuam sujeitas às políticas RLS existentes.
-- O bloqueio do reembolso serializa aprovações e a transação desfaz tudo em caso de falha.
CREATE OR REPLACE FUNCTION public.fn_reembolso_aprovar(p_id uuid, p_vencimento date, p_fornecedor_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE d record; v_actor uuid; v_total numeric; v_qtd integer;
  v_n integer; v_valor numeric; v_base numeric; v_data date; v_id uuid; v_primeiro uuid; v_nome text; v_detalhes text;
BEGIN
  IF NOT coalesce(public.reembolso_permissao('alterar'),false) THEN RAISE EXCEPTION 'Perfil sem permissão para aprovar reembolsos.'; END IF;
  SELECT l.id,l.empresa_id,l.usuario_id,l.status,l.titulo_id,l.itens,l.modalidade,l.valor,l.parcelas,l.estabelecimento,l.data,l.comprovante INTO d FROM public.despesas_lancamentos l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reembolso não autorizado.'; END IF;
  IF d.id IS NULL OR (NOT coalesce(public.app_is_master(),false) AND d.empresa_id IS DISTINCT FROM public.app_usuario_empresa_id()) THEN
    RAISE EXCEPTION 'Reembolso não autorizado.';
  END IF;
  IF d.status = 'aprovado' THEN RETURN jsonb_build_object('titulo_id',d.titulo_id,'ja_aprovado',true); END IF;
  IF d.status <> 'pendente' THEN RAISE EXCEPTION 'Somente reembolsos pendentes podem ser aprovados.'; END IF;
  IF d.titulo_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.financeiro_titulos t WHERE t.origem_tipo='reembolso' AND t.origem_id=d.id AND t.empresa_id=d.empresa_id) THEN
    RAISE EXCEPTION 'Já existe uma conta a pagar para este reembolso. Confira o Financeiro antes de aprovar.';
  END IF;
  SELECT u.id INTO v_actor FROM public.usuarios u WHERE u.id::text=auth.uid()::text
    OR to_jsonb(u)->>'auth_user_id'=auth.uid()::text OR lower(u.email)=lower(auth.jwt()->>'email')
    ORDER BY (u.id::text=auth.uid()::text) DESC LIMIT 1;
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Usuário não identificado.'; END IF;
  SELECT coalesce(u.nome,u.email,'colaborador') INTO v_nome FROM public.usuarios u WHERE u.id=d.usuario_id;
  v_total := CASE WHEN d.itens IS NULL THEN CASE WHEN d.modalidade='reembolso' THEN d.valor ELSE 0 END
    ELSE (SELECT round(coalesce(sum((i->>'valor')::numeric),0),2) FROM jsonb_array_elements(d.itens) i WHERE i->>'modalidade'='reembolso') END;
  IF v_total > 0 AND p_vencimento IS NULL THEN RAISE EXCEPTION 'Informe o vencimento.'; END IF;
  IF p_fornecedor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.empresas e WHERE e.id=p_fornecedor_id) THEN
    RAISE EXCEPTION 'Fornecedor não autorizado.';
  END IF;
  -- Faz UPDATE antes do INSERT para exigir permissão de escrita no reembolso, ainda na mesma transação.
  UPDATE public.despesas_lancamentos SET status='aprovado', motivo=NULL, aprovado_por=v_actor, aprovado_em=now(),
    fornecedor_id=p_fornecedor_id WHERE id=d.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sem permissão de aprovação.'; END IF;
  IF d.itens IS NOT NULL THEN
    SELECT string_agg(coalesce(nullif(i->>'estabelecimento',''),i->>'categoria','Item')||' — R$ '||
      replace(round((i->>'valor')::numeric,2)::text,'.',',')||coalesce(' — '||nullif(i->>'observacao',''),''), E'\n')
      INTO v_detalhes FROM jsonb_array_elements(d.itens) i WHERE i->>'modalidade'='reembolso';
  END IF;
  v_qtd := greatest(1,least(24,coalesce(d.parcelas,1)));
  v_base := floor((v_total/v_qtd)*100)/100;
  IF v_total > 0 THEN
    FOR v_n IN 1..v_qtd LOOP
      v_valor := CASE WHEN v_n=v_qtd THEN v_total-v_base*(v_qtd-1) ELSE v_base END;
      v_data := (p_vencimento + make_interval(months=>v_n-1))::date;
      IF v_n > 1 THEN
        WHILE extract(isodow FROM v_data) IN (6,7) LOOP v_data:=v_data+1; END LOOP;
      END IF;
      INSERT INTO public.financeiro_titulos(empresa_id,tipo,categoria,parceiro_id,descricao,vencimento,data_competencia,valor,origem_tipo,origem_id,parcela_n,comprovante,observacao)
      VALUES(d.empresa_id,'pagar','Reembolsos',p_fornecedor_id,
        'Reembolso — '||coalesce(v_nome,'colaborador')||' — '||coalesce(nullif(d.estabelecimento,''),'Prestação de contas')||
        CASE WHEN v_qtd>1 THEN ' ('||v_n||'/'||v_qtd||')' ELSE '' END,
        v_data,coalesce(d.data,v_data),v_valor,'reembolso',d.id,v_n,d.comprovante,v_detalhes) RETURNING id INTO v_id;
      IF v_n=1 THEN v_primeiro:=v_id; END IF;
    END LOOP;
  END IF;
  UPDATE public.despesas_lancamentos SET titulo_id=v_primeiro WHERE id=d.id;
  RETURN jsonb_build_object('titulo_id',v_primeiro,'parcelas',CASE WHEN v_total>0 THEN v_qtd ELSE 0 END,'valor',v_total);
END $$;

-- União explícita dos registros escolhidos: mesma empresa/colaborador, todos pendentes e sem títulos.
CREATE OR REPLACE FUNCTION public.fn_reembolso_unir(p_ids uuid[], p_motivo text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE d record; v_emp uuid; v_user uuid; v_id uuid; v_qtd integer;
  v_parcelas integer; v_itens jsonb := '[]'::jsonb; v_count integer := 0;
BEGIN
  IF NOT coalesce(public.reembolso_permissao('alterar'),false) OR NOT coalesce(public.reembolso_permissao('excluir'),false) THEN RAISE EXCEPTION 'Perfil sem permissão para unir reembolsos.'; END IF;
  SELECT count(DISTINCT x) INTO v_qtd FROM unnest(p_ids) x;
  IF v_qtd<2 OR coalesce(length(trim(p_motivo)),0)=0 THEN RAISE EXCEPTION 'Escolha pelo menos dois registros e informe o motivo.'; END IF;
  FOR d IN SELECT l.id,l.empresa_id,l.usuario_id,l.status,l.titulo_id,l.itens,l.modalidade,l.valor,l.parcelas,l.estabelecimento,l.data,l.comprovante,l.categoria,l.cnpj,l.cartao_id,l.fornecedor_id,l.observacao,to_jsonb(l)-'itens' AS snapshot FROM public.despesas_lancamentos l WHERE l.id=ANY(p_ids) ORDER BY l.id FOR UPDATE LOOP
    IF d.status<>'pendente' OR d.titulo_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.financeiro_titulos t WHERE t.origem_tipo='reembolso' AND t.origem_id=d.id AND t.empresa_id=d.empresa_id) THEN
      RAISE EXCEPTION 'Somente pendentes sem contas a pagar podem ser unidos.';
    END IF;
    IF NOT coalesce(public.app_is_master(),false) AND d.empresa_id IS DISTINCT FROM public.app_usuario_empresa_id() THEN RAISE EXCEPTION 'Empresa não autorizada.'; END IF;
    IF v_id IS NULL THEN v_id:=d.id; v_emp:=d.empresa_id; v_user:=d.usuario_id; v_parcelas:=coalesce(d.parcelas,1); END IF;
    IF d.empresa_id IS DISTINCT FROM v_emp OR d.usuario_id IS DISTINCT FROM v_user THEN RAISE EXCEPTION 'Escolha registros da mesma empresa e colaborador.'; END IF;
    IF coalesce(d.parcelas,1)<>v_parcelas THEN RAISE EXCEPTION 'Os registros devem ter o mesmo parcelamento antes de unir.'; END IF;
    v_count:=v_count+1;
    v_itens:=v_itens||CASE WHEN d.itens IS NOT NULL THEN (SELECT jsonb_agg(i || jsonb_build_object('origem_id',coalesce(i->'origem_id',to_jsonb(d.id)), 'origem_reembolso',d.snapshot)) FROM jsonb_array_elements(d.itens) i) ELSE jsonb_build_array(jsonb_build_object('origem_id',d.id,'categoria',d.categoria,'data',d.data,
      'estabelecimento',d.estabelecimento,'cnpj',d.cnpj,'valor',d.valor,'modalidade',d.modalidade,'cartao_id',d.cartao_id,
      'fornecedor_id',d.fornecedor_id,'comprovante',d.comprovante,'observacao',d.observacao,'origem_reembolso',d.snapshot)) END;
  END LOOP;
  IF v_count<>v_qtd THEN RAISE EXCEPTION 'Um registro não está acessível. Nada foi unido.'; END IF;
  UPDATE public.despesas_lancamentos SET itens=v_itens,estabelecimento=left(trim(p_motivo),200),categoria='outros' WHERE id=v_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sem permissão de edição.'; END IF;
  DELETE FROM public.despesas_lancamentos WHERE id=ANY(p_ids) AND id<>v_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count<>v_qtd-1 THEN RAISE EXCEPTION 'Sem permissão para unir todos os registros.'; END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.reembolso_permissao(text), public.fn_reembolso_aprovar(uuid,date,uuid), public.fn_reembolso_unir(uuid[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reembolso_permissao(text), public.fn_reembolso_aprovar(uuid,date,uuid), public.fn_reembolso_unir(uuid[],text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
