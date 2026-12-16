-- Atende.ai — Etapa P0: garantir a lista de Contatos (telefones/e-mails) no banco
-- Seguro para rodar mais de uma vez. Não apaga nada.
-- Depende de public.acompanhamento_empresa() (script de Ofertas/WhatsApp).

DO $$ BEGIN
  IF to_regprocedure('public.acompanhamento_empresa()') IS NULL THEN
    RAISE EXCEPTION 'Rode antes o script atendeai-ofertas-acompanhamento.sql (cria acompanhamento_empresa()).';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.cadastro_contatos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) DEFAULT public.acompanhamento_empresa(),
  entidade text NOT NULL CHECK (entidade IN ('parceiro','empresa')),
  entidade_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('telefone','email')),
  valor text NOT NULL CHECK (char_length(valor) BETWEEN 3 AND 200),
  finalidade text NOT NULL DEFAULT 'geral' CHECK (finalidade IN ('geral','financeiro','fiscal','comercial')),
  nome text,
  principal boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cadastro_contatos_email_ok CHECK (tipo <> 'email' OR valor ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  CONSTRAINT cadastro_contatos_unico UNIQUE (entidade, entidade_id, tipo, valor)
);

-- Colunas de auditoria no mesmo padrão das demais tabelas
ALTER TABLE public.cadastro_contatos
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS criado_por uuid DEFAULT auth.uid(),
  ADD COLUMN IF NOT EXISTS alterado_por uuid;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cadastro_contatos TO authenticated;
GRANT ALL ON public.cadastro_contatos TO service_role;
ALTER TABLE public.cadastro_contatos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cadastro_contatos_rw ON public.cadastro_contatos;
CREATE POLICY cadastro_contatos_rw ON public.cadastro_contatos FOR ALL TO authenticated
  USING (empresa_id = public.acompanhamento_empresa())
  WITH CHECK (empresa_id = public.acompanhamento_empresa());

-- Índices: abrir cadastro, achar o contato principal e localizar quem mandou mensagem
CREATE INDEX IF NOT EXISTS cadastro_contatos_ent ON public.cadastro_contatos (entidade, entidade_id);
CREATE INDEX IF NOT EXISTS cadastro_contatos_emp_tipo ON public.cadastro_contatos (empresa_id, tipo, finalidade) WHERE ativo;
CREATE INDEX IF NOT EXISTS cadastro_contatos_valor ON public.cadastro_contatos (empresa_id, valor);
-- No máximo um contato principal por tipo em cada cadastro
UPDATE public.cadastro_contatos c SET principal = false
 WHERE principal AND id <> (SELECT id FROM public.cadastro_contatos x
   WHERE x.entidade = c.entidade AND x.entidade_id = c.entidade_id AND x.tipo = c.tipo AND x.principal
   ORDER BY created_at LIMIT 1);
CREATE UNIQUE INDEX IF NOT EXISTS cadastro_contatos_um_principal
  ON public.cadastro_contatos (entidade, entidade_id, tipo) WHERE principal;

-- Traz para a lista os telefones/e-mails antigos que ainda não estão lá
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT p.empresa_id, 'parceiro', p.id, 'email', lower(trim(p.email)),
       NOT EXISTS (SELECT 1 FROM public.cadastro_contatos x WHERE x.entidade='parceiro' AND x.entidade_id=p.id AND x.tipo='email' AND x.principal)
  FROM public.parceiros p
 WHERE p.empresa_id IS NOT NULL AND trim(coalesce(p.email,'')) ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
ON CONFLICT DO NOTHING;
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT p.empresa_id, 'parceiro', p.id, 'telefone', regexp_replace(p.telefone,'\D','','g'),
       NOT EXISTS (SELECT 1 FROM public.cadastro_contatos x WHERE x.entidade='parceiro' AND x.entidade_id=p.id AND x.tipo='telefone' AND x.principal)
  FROM public.parceiros p
 WHERE p.empresa_id IS NOT NULL AND length(regexp_replace(coalesce(p.telefone,''),'\D','','g')) >= 10
ON CONFLICT DO NOTHING;
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT p.empresa_id, 'parceiro', p.id, 'telefone', regexp_replace(p.telefone2,'\D','','g'), false
  FROM public.parceiros p
 WHERE p.empresa_id IS NOT NULL AND length(regexp_replace(coalesce(p.telefone2,''),'\D','','g')) >= 10
ON CONFLICT DO NOTHING;
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT e.id, 'empresa', e.id, 'telefone', regexp_replace(e.telefone1,'\D','','g'),
       NOT EXISTS (SELECT 1 FROM public.cadastro_contatos x WHERE x.entidade='empresa' AND x.entidade_id=e.id AND x.tipo='telefone' AND x.principal)
  FROM public.empresas e
 WHERE length(regexp_replace(coalesce(e.telefone1,''),'\D','','g')) >= 10
ON CONFLICT DO NOTHING;
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT e.id, 'empresa', e.id, 'telefone', regexp_replace(e.telefone2,'\D','','g'), false
  FROM public.empresas e
 WHERE length(regexp_replace(coalesce(e.telefone2,''),'\D','','g')) >= 10
ON CONFLICT DO NOTHING;

-- Conferência: quantos contatos ficaram por tipo
SELECT entidade, tipo, count(*) AS contatos, count(*) FILTER (WHERE principal) AS principais
  FROM public.cadastro_contatos GROUP BY 1, 2 ORDER BY 1, 2;
