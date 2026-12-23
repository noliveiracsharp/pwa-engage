-- Execute no SQL Editor do banco próprio, após conectcon-notas-recebiveis.sql.
-- Completa somente a projeção do catálogo: preserva autorização, origem, filtros e grants.
-- Não altera títulos, preços, notas existentes nem transmite documentos fiscais.
BEGIN;
DO $patch$
DECLARE
  f regprocedure := to_regprocedure('public.fn_fiscal_contexto(uuid,text,uuid)');
  ddl text;
  antigo text := $old$jsonb_build_object('id',i.id,'descricao',i.descricao,'ncm'$old$;
  novo text := $new$jsonb_build_object('id',i.id,'descricao',i.descricao,'modelo',to_jsonb(i)->>'modelo','marca',(SELECT to_jsonb(m)->>'descricao' FROM public.itens_marcas m WHERE m.id::text=to_jsonb(i)->>'itens_marcas_id'),'ncm'$new$;
BEGIN
  IF f IS NULL THEN
    RAISE EXCEPTION 'Instale conectcon-notas-recebiveis.sql antes deste script.';
  END IF;
  ddl := pg_get_functiondef(f);
  IF position(novo IN ddl) > 0 THEN RETURN; END IF;
  IF position(antigo IN ddl) = 0 THEN
    RAISE EXCEPTION 'A consulta fiscal possui uma definição diferente. Nenhuma alteração aplicada; envie a definição de fn_fiscal_contexto para revisão.';
  END IF;
  EXECUTE replace(ddl, antigo, novo);
END
$patch$;
-- A régua automática também usa a identificação completa, sem mudar as travas de emissão.
DO $motor$
DECLARE
  f regprocedure := to_regprocedure('public.fiscal_motor_automatico(uuid)');
  ddl text;
  preparo text := $sql$
 SELECT string_agg(
   concat_ws(' — ',
     nullif(concat_ws(' ',nullif(i.descricao,''),nullif(to_jsonb(m)->>'descricao',''),nullif(to_jsonb(i)->>'modelo','')),''),
     CASE WHEN btrim(coalesce(ti.descricao,'')) IS DISTINCT FROM btrim(coalesce(i.descricao,''))
       THEN nullif(btrim(ti.descricao),'') END), '; ' ORDER BY ti.id)
 INTO descricao_completa
 FROM public.financeiro_titulos_itens ti
 LEFT JOIN public.itens i ON i.id=ti.item_id
 LEFT JOIN public.itens_marcas m ON m.id::text=to_jsonb(i)->>'itens_marcas_id'
 WHERE ti.titulo_id=t.id AND ti.empresa_id=t.empresa_id;
 descricao_completa := coalesce(nullif(btrim(descricao_completa),''),t.descricao);
 $sql$;
BEGIN
  IF f IS NULL THEN RETURN; END IF;
  ddl := pg_get_functiondef(f);
  IF position('INTO descricao_completa' IN ddl) > 0 THEN RETURN; END IF;
  IF position('DECLARE t record; nid uuid;' IN ddl)=0
     OR position('INSERT INTO public.notas_fiscais' IN ddl)=0
     OR position($check$'descricao',t.descricao$check$ IN ddl)=0
     OR position($check$)),t.descricao,'titulo:'$check$ IN ddl)=0 THEN
    RAISE EXCEPTION 'O motor fiscal possui uma definição diferente. Nenhuma alteração aplicada; envie fiscal_motor_automatico para revisão.';
  END IF;
  ddl := replace(ddl,'DECLARE t record; nid uuid;','DECLARE t record; nid uuid; descricao_completa text;');
  ddl := replace(ddl,'INSERT INTO public.notas_fiscais',preparo || 'INSERT INTO public.notas_fiscais');
  ddl := replace(ddl,$old$'descricao',t.descricao$old$,$new$'descricao',descricao_completa$new$);
  ddl := replace(ddl,$old$)),t.descricao,'titulo:'$old$,$new$)),descricao_completa,'titulo:'$new$);
  EXECUTE ddl;
END
$motor$;
COMMIT;
