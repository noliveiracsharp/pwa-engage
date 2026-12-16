-- Atende.ai — Índices para acelerar Contas a Receber / Pagar (rodar no SQL Editor)
CREATE INDEX IF NOT EXISTS fin_titulos_empresa_tipo_venc_idx ON public.financeiro_titulos (empresa_id, tipo, vencimento, id);
CREATE INDEX IF NOT EXISTS fin_titulos_empresa_id_idx ON public.financeiro_titulos (empresa_id, id);
CREATE INDEX IF NOT EXISTS fin_titulos_serie_idx ON public.financeiro_titulos (tipo, origem_tipo, origem_id);
CREATE INDEX IF NOT EXISTS fin_titulos_itens_titulo_idx ON public.financeiro_titulos_itens (titulo_id);
ANALYZE public.financeiro_titulos;
ANALYZE public.financeiro_titulos_itens;
