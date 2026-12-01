-- Corrige o domínio dos links de cobrança (troca endereços provisórios pelo oficial).
UPDATE public.cobranca_regua
   SET link_base = 'https://atendeai.co'
 WHERE link_base IS NULL OR link_base = '' OR link_base ~* 'lovable\.app|lovableproject|localhost|id-preview--';
ALTER TABLE public.cobranca_regua ALTER COLUMN link_base SET DEFAULT 'https://atendeai.co';
