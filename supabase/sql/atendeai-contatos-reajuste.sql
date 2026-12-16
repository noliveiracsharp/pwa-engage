-- Atende.ai — Telefones e e-mails múltiplos (Parceiros e Empresas)
-- Rode no SQL Editor. Depende de acompanhamento_empresa() (script de Ofertas/WhatsApp).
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
CREATE INDEX IF NOT EXISTS cadastro_contatos_ent ON public.cadastro_contatos (entidade, entidade_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cadastro_contatos TO authenticated;
GRANT ALL ON public.cadastro_contatos TO service_role;
ALTER TABLE public.cadastro_contatos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cadastro_contatos_rw ON public.cadastro_contatos;
CREATE POLICY cadastro_contatos_rw ON public.cadastro_contatos FOR ALL TO authenticated
  USING (empresa_id = public.acompanhamento_empresa())
  WITH CHECK (empresa_id = public.acompanhamento_empresa());

-- Importa os telefones/e-mails já existentes como contatos principais
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT p.empresa_id, 'parceiro', p.id, 'email', lower(trim(p.email)), true FROM public.parceiros p
 WHERE p.empresa_id IS NOT NULL AND trim(coalesce(p.email,'')) ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
ON CONFLICT DO NOTHING;
INSERT INTO public.cadastro_contatos (empresa_id, entidade, entidade_id, tipo, valor, principal)
SELECT p.empresa_id, 'parceiro', p.id, 'telefone', regexp_replace(p.telefone,'\D','','g'), true FROM public.parceiros p
 WHERE p.empresa_id IS NOT NULL AND length(regexp_replace(coalesce(p.telefone,''),'\D','','g')) >= 10
ON CONFLICT DO NOTHING;
