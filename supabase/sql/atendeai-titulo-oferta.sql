-- Atende.ai — vínculo de lançamentos do Financeiro com Ofertas (migração de contratos)
alter table public.financeiro_titulos add column if not exists oferta_id uuid references public.orcamentos(id) on delete set null;
create index if not exists financeiro_titulos_oferta_id_idx on public.financeiro_titulos(oferta_id);
-- Lançamentos já gerados por Oferta passam a ter o vínculo preenchido.
update public.financeiro_titulos set oferta_id = origem_id::uuid
 where origem_tipo = 'oferta' and oferta_id is null and origem_id is not null
   and origem_id::text ~ '^[0-9a-f-]{36}$'
   and exists (select 1 from public.orcamentos o where o.id::text = origem_id::text);
notify pgrst, 'reload schema';
