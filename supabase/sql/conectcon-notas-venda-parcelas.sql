-- Nota integral de venda parcelada: quando a NF-e/NFS-e da Oferta é autorizada, todas as parcelas pontuais
-- (não mensalidade) da venda recebem número, série e valor integral; a partir da 2ª ficam "Não emitir nota fiscal".
-- Pode rodar quantas vezes quiser. Rodar depois de conectcon-notas-recebiveis.sql.
CREATE OR REPLACE FUNCTION public.fiscal_preencher_parcelas_venda(p_nota_id uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n record; qtd integer; v_pagador uuid; v_pagadores integer;
BEGIN
 SELECT * INTO n FROM public.notas_fiscais WHERE id=p_nota_id AND status='autorizada' AND orcamento_id IS NOT NULL AND titulo_id IS NULL;
 IF n.id IS NULL THEN RETURN 0; END IF;
 -- Pagador das parcelas: o mesmo da nota; se a venda tem um único pagador (cadastro com outro nome), usa ele.
 SELECT count(DISTINCT t.parceiro_id), min(t.parceiro_id::text)::uuid INTO v_pagadores, v_pagador FROM public.financeiro_titulos t
  WHERE t.empresa_id=n.empresa_id AND t.tipo='receber' AND t.origem_tipo='oferta' AND t.origem_id=n.orcamento_id
   AND t.status IS DISTINCT FROM 'cancelado' AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato';
 IF EXISTS(SELECT 1 FROM public.financeiro_titulos t WHERE t.empresa_id=n.empresa_id AND t.tipo='receber' AND t.origem_tipo='oferta' AND t.origem_id=n.orcamento_id
   AND t.parceiro_id=n.parceiro_id AND t.status IS DISTINCT FROM 'cancelado' AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato') THEN v_pagador:=n.parceiro_id;
 ELSIF v_pagadores<>1 THEN RETURN 0; END IF;
 WITH parc AS (
  SELECT t.id,row_number() OVER (ORDER BY t.vencimento,t.id) AS ordem FROM public.financeiro_titulos t
  WHERE t.empresa_id=n.empresa_id AND t.tipo='receber' AND t.origem_tipo='oferta' AND t.origem_id=n.orcamento_id
   AND t.parceiro_id=v_pagador AND t.status IS DISTINCT FROM 'cancelado' AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato')
 UPDATE public.financeiro_titulos t SET
  nfe_numero=CASE WHEN n.tipo='nfe' THEN n.numero ELSE t.nfe_numero END,
  nfe_serie=CASE WHEN n.tipo='nfe' THEN coalesce(n.serie,t.nfe_serie) ELSE t.nfe_serie END,
  nfe_valor=CASE WHEN n.tipo='nfe' THEN n.valor ELSE t.nfe_valor END,
  nfse_numero=CASE WHEN n.tipo='nfse' THEN n.numero ELSE t.nfse_numero END,
  nfse_valor=CASE WHEN n.tipo='nfse' THEN n.valor ELSE t.nfse_valor END,
  nao_emitir_nf=(parc.ordem>1)
 FROM parc WHERE t.id=parc.id;
 GET DIAGNOSTICS qtd=ROW_COUNT; RETURN qtd;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_preencher_parcelas_venda(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.fiscal_sincronizar_nota() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF pg_trigger_depth()>1 THEN RETURN NEW; END IF;
 IF NEW.titulo_id IS NOT NULL THEN
  IF NEW.tipo='nfse' THEN
   UPDATE public.financeiro_titulos SET nota_ref=NEW.ref,nota_status=NEW.status,nota_erro=NEW.erro,nota_numero=NEW.numero,nota_pdf_url=NEW.pdf_url,nota_xml_url=NEW.xml_url,
   nfse_numero=CASE WHEN NEW.status='autorizada' THEN NEW.numero ELSE nfse_numero END WHERE id=NEW.titulo_id AND empresa_id=NEW.empresa_id;
  ELSE
   UPDATE public.financeiro_titulos SET nfe_numero=CASE WHEN NEW.status='autorizada' THEN NEW.numero ELSE nfe_numero END,nfe_serie=CASE WHEN NEW.status='autorizada' THEN NEW.serie ELSE nfe_serie END WHERE id=NEW.titulo_id AND empresa_id=NEW.empresa_id;
  END IF;
 -- Nota de venda (não mensalidade): sem competência ou com chave de implantação.
 ELSIF NEW.orcamento_id IS NOT NULL AND NEW.status='autorizada' AND (NEW.competencia IS NULL OR coalesce(NEW.chave_origem,'') LIKE '%:implantacao') THEN
  PERFORM public.fiscal_preencher_parcelas_venda(NEW.id);
 END IF;
 RETURN NEW;
END $$;

-- Corrige as notas já autorizadas (ex.: Oferta #2026-0036).
SELECT public.fiscal_preencher_parcelas_venda(id) FROM public.notas_fiscais
WHERE status='autorizada' AND orcamento_id IS NOT NULL AND titulo_id IS NULL
 AND (competencia IS NULL OR coalesce(chave_origem,'') LIKE '%:implantacao') ORDER BY created_at;

-- Conferência: parcelas das vendas com nota autorizada.
SELECT t.descricao,t.vencimento,t.valor,t.nfe_numero,t.nfe_serie,t.nfe_valor,t.nfse_numero,t.nfse_valor,t.nao_emitir_nf
FROM public.financeiro_titulos t
WHERE t.tipo='receber' AND t.origem_tipo='oferta' AND t.categoria IS DISTINCT FROM 'Mensalidade de contrato'
 AND t.origem_id IN (SELECT orcamento_id FROM public.notas_fiscais WHERE status='autorizada' AND titulo_id IS NULL AND orcamento_id IS NOT NULL)
ORDER BY t.origem_id,t.vencimento;
