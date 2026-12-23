-- Execute no SQL Editor do banco próprio.
-- Acrescenta o código à consulta fiscal sem alterar notas, preços, autorizações ou grants.
BEGIN;
DO $patch$
DECLARE
  f regprocedure := to_regprocedure('public.fn_fiscal_contexto(uuid,text,uuid)');
  ddl text;
  antigo text := $old$jsonb_build_object('id',i.id,'descricao',i.descricao,$old$;
  novo text := $new$jsonb_build_object('id',i.id,'descricao',i.descricao,'codigo',to_jsonb(i)->>'codigo',$new$;
BEGIN
  IF f IS NULL THEN
    RAISE EXCEPTION 'Instale conectcon-notas-recebiveis.sql antes deste script.';
  END IF;
  ddl := pg_get_functiondef(f);
  IF position(novo IN ddl)>0 THEN RETURN; END IF;
  IF position(antigo IN ddl)=0 THEN
    RAISE EXCEPTION 'Consulta fiscal incompatível. Nenhuma alteração aplicada; envie a definição de fn_fiscal_contexto para revisão.';
  END IF;
  EXECUTE replace(ddl,antigo,novo);
END
$patch$;
NOTIFY pgrst, 'reload schema';
COMMIT;