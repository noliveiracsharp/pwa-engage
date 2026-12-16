-- AtendeAI · Condomínios · Espaços & Reservas: tipo (social/operacional) e natureza
BEGIN;
ALTER TABLE public.cond_espacos ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'social';
ALTER TABLE public.cond_espacos ADD COLUMN IF NOT EXISTS icone text;
ALTER TABLE public.cond_espacos DROP CONSTRAINT IF EXISTS cond_espacos_tipo_chk;
ALTER TABLE public.cond_espacos ADD CONSTRAINT cond_espacos_tipo_chk CHECK (tipo IN ('social','operacional'));
-- Classifica os cadastros existentes pelo nome
UPDATE public.cond_espacos SET tipo='operacional', icone = CASE
  WHEN nome ~* 'mudan' THEN 'mudanca' WHEN nome ~* 'reform|obra' THEN 'reforma'
  WHEN nome ~* 'loca|short|h[oó]sped|tempor' THEN 'locacao' WHEN nome ~* 'prestador|servi' THEN 'prestador'
  WHEN nome ~* 'visit' THEN 'visitante' END
 WHERE icone IS NULL AND nome ~* 'mudan|reform|obra|loca|short|h[oó]sped|tempor|prestador|servi|visit';
COMMIT;
NOTIFY pgrst, 'reload schema';
