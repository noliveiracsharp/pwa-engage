-- Recalcula os totais das Ofertas que ficaram com R$ 0,00 mas têm itens.
update orcamentos o set
  total_itens = s.total, total_liquido = s.total, total_custo = s.custo,
  total_lucro = s.total - s.custo,
  margem_pct = case when s.total > 0 then round(((s.total - s.custo) / s.total) * 100, 2) else 0 end
from (
  select orcamento_id, sum(coalesce(total_linha,0)) total, sum(coalesce(custo_total,0)) custo
  from orcamento_itens where coalesce(incluso,false) = false group by orcamento_id
) s
where s.orcamento_id = o.id and coalesce(o.total_liquido,0) = 0 and s.total > 0;
