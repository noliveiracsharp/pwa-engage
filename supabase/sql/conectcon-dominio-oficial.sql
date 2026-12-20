-- ConectCon — endereço oficial dos links de cobrança: https://conectcon.app
-- Troca o endereço anterior (atendeai.co) e endereços provisórios pelo oficial e ajusta o padrão de novas empresas.
-- Pode ser executado mais de uma vez. Endereços próprios já gravados (outros domínios) não são alterados.
BEGIN;

-- Endereço anterior: troca só o domínio e mantém o endereço próprio da empresa (empresa.atendeai.co -> empresa.conectcon.app).
UPDATE public.cobranca_regua
   SET link_base = regexp_replace(link_base, 'atendeai\.co', 'conectcon.app', 'i')
 WHERE link_base ~* 'atendeai\.co';

-- Vazio ou provisório: passa a usar o oficial.
UPDATE public.cobranca_regua
   SET link_base = 'https://conectcon.app'
 WHERE link_base IS NULL
    OR btrim(link_base) = ''
    OR link_base ~* 'lovable\.app|lovableproject|localhost|id-preview--';

ALTER TABLE public.cobranca_regua ALTER COLUMN link_base SET DEFAULT 'https://conectcon.app';

COMMIT;
