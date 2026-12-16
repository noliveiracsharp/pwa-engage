-- =====================================================================
-- Atende.ai — Padronização de Centros de Custo e Plano de Contas
-- Roda POR EMPRESA (empresa_id). Seguro para rodar mais de uma vez.
-- Nada é apagado: centros antigos são remapeados e desativados.
-- =====================================================================
BEGIN;

DO $$
DECLARE
  e RECORD; r RECORD; col RECORD;
  v_pai uuid; v_id uuid; v_novo uuid;
BEGIN
  FOR e IN SELECT id FROM public.empresas LOOP

    -- ---------------- 1) CENTROS DE CUSTO ----------------
    FOR r IN SELECT * FROM (VALUES
      ('1.0', 'Contratos & Recorrência', NULL),
      ('1.1', 'SaaS & Licenças de Software', '1.0'),
      ('1.2', 'Contratos de Manutenção & Suporte', '1.0'),
      ('2.0', 'Projetos, Obras & Instalações', NULL),
      ('2.1', 'Implantações de CFTV e Controle de Acesso', '2.0'),
      ('2.2', 'Manutenções Avulsas & Chamados Técnicos', '2.0'),
      ('3.0', 'Revenda de Mercadorias & Peças', NULL),
      ('3.1', 'Venda de Equipamentos & Hardware', '3.0'),
      ('3.2', 'Peças de Reposição & Consumíveis', '3.0'),
      ('4.0', 'Corporativo & Estrutura Compartilhada', NULL),
      ('4.1', 'Diretoria & Gestão Geral', '4.0'),
      ('4.2', 'Administrativo & Financeiro', '4.0'),
      ('4.3', 'Comercial & Marketing', '4.0')
    ) AS t(codigo, descricao, pai) ORDER BY codigo LOOP
      v_pai := NULL;
      IF r.pai IS NOT NULL THEN
        SELECT id INTO v_pai FROM public.centro_custo
         WHERE empresa_id = e.id AND codigo = r.pai LIMIT 1;
      END IF;
      SELECT id INTO v_id FROM public.centro_custo
       WHERE empresa_id = e.id AND codigo = r.codigo LIMIT 1;
      IF v_id IS NULL THEN
        INSERT INTO public.centro_custo (empresa_id, codigo, descricao, status, centro_custo_pai_id)
        VALUES (e.id, r.codigo, r.descricao, true, v_pai);
      ELSE
        UPDATE public.centro_custo SET descricao = r.descricao, status = true, centro_custo_pai_id = v_pai
         WHERE id = v_id;
      END IF;
    END LOOP;

    -- Remapeia lançamentos dos centros antigos para os novos (todas as tabelas com centro_custo_id)
    FOR r IN SELECT * FROM (VALUES
      ('1.1.0','1.1'), ('1.2.0','4.2'), ('1.3.0','4.2'), ('1.4.0','4.3'), ('1.0.0','4.0'),
      ('2.1.0','1.1'), ('2.2.0','1.2'), ('2.3.0','2.1'), ('2.0.0','2.0'),
      ('3.1.0','3.1'), ('3.2.0','3.1'), ('3.3.0','3.2'), ('3.4.0','3.1'), ('3.0.0','3.0')
    ) AS m(antigo, novo) LOOP
      SELECT id INTO v_id   FROM public.centro_custo WHERE empresa_id = e.id AND codigo = r.antigo LIMIT 1;
      SELECT id INTO v_novo FROM public.centro_custo WHERE empresa_id = e.id AND codigo = r.novo   LIMIT 1;
      CONTINUE WHEN v_id IS NULL OR v_novo IS NULL;
      FOR col IN SELECT table_name FROM information_schema.columns
                  WHERE table_schema = 'public' AND column_name = 'centro_custo_id'
                    AND table_name <> 'centro_custo' LOOP
        EXECUTE format('UPDATE public.%I SET centro_custo_id = $1 WHERE centro_custo_id = $2', col.table_name)
          USING v_novo, v_id;
      END LOOP;
      UPDATE public.centro_custo SET centro_custo_pai_id = v_novo WHERE centro_custo_pai_id = v_id;
      UPDATE public.centro_custo SET status = false WHERE id = v_id;  -- desativa, não apaga
    END LOOP;

    -- ---------------- 2) PLANO DE CONTAS ----------------
    -- Ajuste de descrições (impostos separados Serviços x Produtos)
    UPDATE public.plano_contas SET descricao = 'Impostos sobre Serviços (ISS / DAS Serviços)'
     WHERE empresa_id = e.id AND codigo = '1.2.01';
    UPDATE public.plano_contas SET descricao = 'Impostos sobre Vendas (ICMS / DAS Comércio)'
     WHERE empresa_id = e.id AND codigo = '1.2.02';

    -- Novas contas analíticas
    FOR r IN SELECT * FROM (VALUES
      ('2.1.04', 'Combustível, estacionamento e deslocamento técnico', 'custo',   '2.1'),
      ('2.1.05', 'Locação de ferramentas e equipamentos para obras',   'custo',   '2.1'),
      ('2.2.02', 'Fretes sobre compras de mercadorias',                'custo',   '2.2'),
      ('3.1.05', 'Rescisões e indenizações trabalhistas',              'despesa', '3.1'),
      ('3.1.06', 'Treinamentos, certificações e cursos',               'despesa', '3.1')
    ) AS t(codigo, descricao, natureza, pai) LOOP
      SELECT id INTO v_pai FROM public.plano_contas WHERE empresa_id = e.id AND codigo = r.pai LIMIT 1;
      CONTINUE WHEN v_pai IS NULL;
      IF NOT EXISTS (SELECT 1 FROM public.plano_contas WHERE empresa_id = e.id AND codigo = r.codigo) THEN
        INSERT INTO public.plano_contas (empresa_id, codigo, descricao, natureza, plano_contas_pai_id, status)
        VALUES (e.id, r.codigo, r.descricao, r.natureza, v_pai, true);
      END IF;
    END LOOP;

  END LOOP;
END $$;

COMMIT;

-- Conferência (rode depois):
-- SELECT empresa_id, codigo, descricao, status FROM public.centro_custo ORDER BY empresa_id, codigo;
-- SELECT empresa_id, codigo, descricao, natureza FROM public.plano_contas ORDER BY empresa_id, codigo;
