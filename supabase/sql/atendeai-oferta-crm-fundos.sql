-- ============================================================================
-- Ofertas: detalhe da origem do lead + Fundos/Reservas nas comissões
-- ============================================================================

-- 1. Detalhe da origem do lead (ex.: nome do evento)
ALTER TABLE public.orcamentos ADD COLUMN IF NOT EXISTS origem_lead_desc text;

-- 2. Papéis de comissão: pessoa ou fundo/reserva com conta de aplicação
ALTER TABLE public.comissao_papeis ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'pessoa';
ALTER TABLE public.comissao_papeis DROP CONSTRAINT IF EXISTS comissao_papeis_tipo_chk;
ALTER TABLE public.comissao_papeis ADD CONSTRAINT comissao_papeis_tipo_chk CHECK (tipo IN ('pessoa','fundo'));
ALTER TABLE public.comissao_papeis ADD COLUMN IF NOT EXISTS conta_bancaria_id uuid
  REFERENCES public.financeiro_contas_bancarias(id) ON DELETE SET NULL;

-- 3. Comissão registrada para um fundo leva a conta de aplicação
ALTER TABLE public.orcamento_comissoes ADD COLUMN IF NOT EXISTS conta_bancaria_id uuid
  REFERENCES public.financeiro_contas_bancarias(id) ON DELETE SET NULL;

-- 4. Já marca Marketing, Inovação e Fundo de Reserva como fundos
UPDATE public.comissao_papeis SET tipo = 'fundo'
WHERE lower(nome) SIMILAR TO '%(marketing|inova|fundo|reserva)%';

-- 5. Permite editar itens da linha do tempo (a política da empresa já cobre)
GRANT UPDATE ON public.orcamento_interacoes TO authenticated;

NOTIFY pgrst, 'reload schema';
