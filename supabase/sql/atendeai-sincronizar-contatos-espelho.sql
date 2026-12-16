-- Atende.ai — Contatos como fonte oficial; colunas do cadastro viram espelho automático
-- Rode inteiro no SQL Editor. Pode rodar mais de uma vez.

-- 1) Espelha os contatos ativos (Principal ⭐ primeiro) nas colunas do cadastro pai
CREATE OR REPLACE FUNCTION public.contatos_espelhar(_entidade text, _id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE f1 text; f2 text; em text;
BEGIN
  SELECT valor INTO f1 FROM cadastro_contatos WHERE entidade=_entidade AND entidade_id=_id AND tipo='telefone' AND ativo
    ORDER BY principal DESC, created_at LIMIT 1;
  SELECT valor INTO f2 FROM cadastro_contatos WHERE entidade=_entidade AND entidade_id=_id AND tipo='telefone' AND ativo
    ORDER BY principal DESC, created_at OFFSET 1 LIMIT 1;
  SELECT valor INTO em FROM cadastro_contatos WHERE entidade=_entidade AND entidade_id=_id AND tipo='email' AND ativo
    ORDER BY principal DESC, created_at LIMIT 1;
  IF _entidade = 'parceiro' THEN
    UPDATE parceiros SET telefone=f1, telefone2=f2, email=em
     WHERE id=_id AND (telefone IS DISTINCT FROM f1 OR telefone2 IS DISTINCT FROM f2 OR email IS DISTINCT FROM em);
  ELSE
    UPDATE empresas SET telefone1=f1, telefone2=f2
     WHERE id=_id AND (telefone1 IS DISTINCT FROM f1 OR telefone2 IS DISTINCT FROM f2);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.tg_contatos_espelho() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM contatos_espelhar(OLD.entidade, OLD.entidade_id); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM contatos_espelhar(NEW.entidade, NEW.entidade_id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS contatos_espelho ON public.cadastro_contatos;
CREATE TRIGGER contatos_espelho AFTER INSERT OR UPDATE OR DELETE ON public.cadastro_contatos
  FOR EACH ROW EXECUTE FUNCTION public.tg_contatos_espelho();

-- 2) Cadastro novo: telefones/e-mail digitados no formulário viram contatos automaticamente
CREATE OR REPLACE FUNCTION public.tg_parceiro_contatos_iniciais() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
  SELECT NEW.empresa_id, 'parceiro', NEW.id, t, v, p FROM (VALUES
    ('telefone', NULLIF(trim(NEW.telefone),''), true),
    ('telefone', NULLIF(trim(NEW.telefone2),''), false),
    ('email', NULLIF(lower(trim(NEW.email)),''), true)) x(t, v, p)
  WHERE v IS NOT NULL AND char_length(v) >= 3
    AND (t <> 'email' OR v ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
  ON CONFLICT (entidade, entidade_id, tipo, valor) DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS parceiro_contatos_iniciais ON public.parceiros;
CREATE TRIGGER parceiro_contatos_iniciais AFTER INSERT ON public.parceiros
  FOR EACH ROW EXECUTE FUNCTION public.tg_parceiro_contatos_iniciais();

CREATE OR REPLACE FUNCTION public.tg_empresa_contatos_iniciais() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
  SELECT NEW.id, 'empresa', NEW.id, 'telefone', v, p FROM (VALUES
    (NULLIF(trim(NEW.telefone1),''), true),
    (NULLIF(trim(NEW.telefone2),''), false)) x(v, p)
  WHERE v IS NOT NULL AND char_length(v) >= 3
  ON CONFLICT (entidade, entidade_id, tipo, valor) DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS empresa_contatos_iniciais ON public.empresas;
CREATE TRIGGER empresa_contatos_iniciais AFTER INSERT ON public.empresas
  FOR EACH ROW EXECUTE FUNCTION public.tg_empresa_contatos_iniciais();

-- 3) Migração retroativa: cadastros antigos sem nenhum contato na lista
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT p.empresa_id, 'parceiro', p.id, x.t, x.v, x.pr
FROM public.parceiros p
CROSS JOIN LATERAL (VALUES
  ('telefone', NULLIF(trim(p.telefone),''), true),
  ('telefone', NULLIF(trim(p.telefone2),''), false),
  ('email', NULLIF(lower(trim(p.email)),''), true)) x(t, v, pr)
WHERE x.v IS NOT NULL AND char_length(x.v) >= 3 AND p.empresa_id IS NOT NULL
  AND (x.t <> 'email' OR x.v ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
  AND NOT EXISTS (SELECT 1 FROM public.cadastro_contatos c WHERE c.entidade='parceiro' AND c.entidade_id=p.id AND c.tipo=x.t)
ON CONFLICT (entidade, entidade_id, tipo, valor) DO NOTHING;

INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT e.id, 'empresa', e.id, 'telefone', x.v, x.pr
FROM public.empresas e
CROSS JOIN LATERAL (VALUES (NULLIF(trim(e.telefone1),''), true), (NULLIF(trim(e.telefone2),''), false)) x(v, pr)
WHERE x.v IS NOT NULL AND char_length(x.v) >= 3
  AND NOT EXISTS (SELECT 1 FROM public.cadastro_contatos c WHERE c.entidade='empresa' AND c.entidade_id=e.id AND c.tipo='telefone')
ON CONFLICT (entidade, entidade_id, tipo, valor) DO NOTHING;

-- 4) Garante um único Principal ⭐ por tipo (o mais antigo, se nenhum estiver marcado)
UPDATE public.cadastro_contatos c SET principal = true
WHERE c.id IN (
  SELECT DISTINCT ON (entidade, entidade_id, tipo) id FROM public.cadastro_contatos x
  WHERE ativo AND NOT EXISTS (SELECT 1 FROM public.cadastro_contatos y
    WHERE y.entidade=x.entidade AND y.entidade_id=x.entidade_id AND y.tipo=x.tipo AND y.principal)
  ORDER BY entidade, entidade_id, tipo, created_at);

-- 5) Alinha todas as colunas espelho com a lista de contatos
SELECT public.contatos_espelhar(entidade, entidade_id)
FROM (SELECT DISTINCT entidade, entidade_id FROM public.cadastro_contatos) s;
