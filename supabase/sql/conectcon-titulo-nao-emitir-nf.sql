-- "Não emitir nota fiscal" por título a receber. Rode no SQL Editor.
BEGIN;
ALTER TABLE public.financeiro_titulos ADD COLUMN IF NOT EXISTS nao_emitir_nf boolean NOT NULL DEFAULT false;

-- Trava no banco: nenhum caminho (lote, menu, régua) cria nota para título marcado.
CREATE OR REPLACE FUNCTION public.fiscal_bloquear_sem_nf() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.titulo_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.financeiro_titulos t WHERE t.id=NEW.titulo_id AND t.nao_emitir_nf) THEN
    RAISE EXCEPTION 'Título marcado como "Não emitir nota fiscal".';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fiscal_bloquear_sem_nf ON public.notas_fiscais;
CREATE TRIGGER fiscal_bloquear_sem_nf BEFORE INSERT ON public.notas_fiscais FOR EACH ROW EXECUTE FUNCTION public.fiscal_bloquear_sem_nf();
REVOKE ALL ON FUNCTION public.fiscal_bloquear_sem_nf() FROM PUBLIC,anon,authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
