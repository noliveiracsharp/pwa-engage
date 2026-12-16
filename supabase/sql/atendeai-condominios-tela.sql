-- Atende.ai — Tela Condomínios (rode DEPOIS do script de estrutura de condomínios)
-- Seguro para rodar mais de uma vez.
BEGIN;
ALTER TABLE public.cond_blocos ADD COLUMN IF NOT EXISTS alterado_por uuid;
ALTER TABLE public.cond_unidades ADD COLUMN IF NOT EXISTS alterado_por uuid;
ALTER TABLE public.cond_unidades_vinculos ADD COLUMN IF NOT EXISTS alterado_por uuid;
ALTER TABLE public.cond_unidades_veiculos ADD COLUMN IF NOT EXISTS alterado_por uuid;

INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status)
SELECT 'Condomínios', '/condominios', 'building-2', true, 60, true
WHERE NOT EXISTS (SELECT 1 FROM public.funcoes WHERE path = '/condominios');

-- Libera só para perfis Master/administradores (ordem 0). Ajuste os demais em Funções/Perfis.
INSERT INTO public.menu (perfil_id, funcoes_id, can_read, can_create, can_update, can_delete)
SELECT p.id, f.id, true, true, true, true
FROM public.perfil p
JOIN public.funcoes f ON f.path = '/condominios'
WHERE p.ordem = 0
  AND NOT EXISTS (SELECT 1 FROM public.menu m WHERE m.perfil_id = p.id AND m.funcoes_id = f.id);
COMMIT;

-- Preenche o condomínio da unidade a partir do bloco escolhido
CREATE OR REPLACE FUNCTION public.cond_unidades_set_parceiro() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  SELECT parceiro_id INTO NEW.parceiro_id FROM public.cond_blocos WHERE id = NEW.cond_bloco_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_unidades_parceiro ON public.cond_unidades;
CREATE TRIGGER trg_cond_unidades_parceiro BEFORE INSERT OR UPDATE OF cond_bloco_id ON public.cond_unidades
FOR EACH ROW EXECUTE FUNCTION public.cond_unidades_set_parceiro();
