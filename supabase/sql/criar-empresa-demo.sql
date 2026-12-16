-- =====================================================================
-- Atende.ai — EMPRESA DE TESTES (dados fictícios para treinamento e prints)
-- Rode inteiro no SQL Editor. Pode rodar mais de uma vez (não duplica).
-- Cada bloco é independente: se um módulo não existir no seu banco,
-- aparece um AVISO e o restante continua.
-- Para apagar tudo depois: veja o final do arquivo.
-- =====================================================================

DO $$
DECLARE
  v_emp uuid;
  v_cli1 uuid; v_cli2 uuid; v_cli3 uuid; v_forn uuid;
  v_it1 uuid; v_it2 uuid; v_it3 uuid;
  v_orc uuid;
  v_tit uuid;
  hoje date := current_date;
BEGIN
  -- 1) EMPRESA ----------------------------------------------------------
  SELECT id INTO v_emp FROM public.empresas WHERE cnpj_cpf = '00000000000191' LIMIT 1;
  IF v_emp IS NULL THEN
    INSERT INTO public.empresas (nome, cnpj_cpf)
    VALUES ('ConectCon Soluções Demo Ltda', '00000000000191')
    RETURNING id INTO v_emp;
  END IF;
  RAISE NOTICE 'Empresa demo: %', v_emp;

  BEGIN
    UPDATE public.empresas SET telefone1 = '(11) 4000-0000' WHERE id = v_emp;
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso empresa: %', SQLERRM; END;

  -- 2) CLIENTES E FORNECEDOR -------------------------------------------
  BEGIN
    SELECT id INTO v_cli1 FROM public.parceiros WHERE empresa_id = v_emp AND documento = '11222333000181';
    IF v_cli1 IS NULL THEN
      INSERT INTO public.parceiros (empresa_id, razao_social, nome_fantasia, documento, telefone, cidade, status)
      VALUES (v_emp, 'Condomínio Residencial Jardim Azul', 'Jardim Azul', '11222333000181', '(11) 98888-0001', 'São Paulo', 'Ativo')
      RETURNING id INTO v_cli1;
    END IF;
    SELECT id INTO v_cli2 FROM public.parceiros WHERE empresa_id = v_emp AND documento = '44555666000172';
    IF v_cli2 IS NULL THEN
      INSERT INTO public.parceiros (empresa_id, razao_social, nome_fantasia, documento, telefone, cidade, status)
      VALUES (v_emp, 'Padaria Pão Dourado Ltda', 'Pão Dourado', '44555666000172', '(11) 98888-0002', 'Campinas', 'Ativo')
      RETURNING id INTO v_cli2;
    END IF;
    SELECT id INTO v_cli3 FROM public.parceiros WHERE empresa_id = v_emp AND documento = '52998224725';
    IF v_cli3 IS NULL THEN
      INSERT INTO public.parceiros (empresa_id, razao_social, nome_fantasia, documento, telefone, cidade, status)
      VALUES (v_emp, 'Maria Aparecida Souza', 'Maria Souza', '52998224725', '(11) 98888-0003', 'Santo André', 'Ativo')
      RETURNING id INTO v_cli3;
    END IF;
    SELECT id INTO v_forn FROM public.parceiros WHERE empresa_id = v_emp AND documento = '77888999000163';
    IF v_forn IS NULL THEN
      INSERT INTO public.parceiros (empresa_id, razao_social, nome_fantasia, documento, telefone, cidade, status)
      VALUES (v_emp, 'Distribuidora Tech Peças Ltda', 'Tech Peças', '77888999000163', '(11) 98888-0004', 'São Paulo', 'Ativo')
      RETURNING id INTO v_forn;
    END IF;
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso parceiros: %', SQLERRM; END;

  -- Endereço completo (necessário para nota fiscal) — opcional
  BEGIN
    UPDATE public.parceiros SET cep = '01310100', logradouro = 'Avenida Paulista', numero = '1000',
      bairro = 'Bela Vista', uf = 'SP', email = 'financeiro@exemplo.com.br'
    WHERE id IN (v_cli1, v_cli2, v_cli3, v_forn);
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso endereço: %', SQLERRM; END;

  -- 3) CATÁLOGO DE ITENS -----------------------------------------------
  BEGIN
    SELECT id INTO v_it1 FROM public.itens WHERE empresa_id = v_emp AND codigo = 'DEMO-001';
    IF v_it1 IS NULL THEN
      INSERT INTO public.itens (empresa_id, codigo, descricao, tipo, preco_venda, status)
      VALUES (v_emp, 'DEMO-001', 'Câmera IP Full HD', 'Produto', 450.00, 'Ativo') RETURNING id INTO v_it1;
    END IF;
    SELECT id INTO v_it2 FROM public.itens WHERE empresa_id = v_emp AND codigo = 'DEMO-002';
    IF v_it2 IS NULL THEN
      INSERT INTO public.itens (empresa_id, codigo, descricao, tipo, preco_venda, status)
      VALUES (v_emp, 'DEMO-002', 'Instalação e configuração', 'Serviço', 1200.00, 'Ativo') RETURNING id INTO v_it2;
    END IF;
    SELECT id INTO v_it3 FROM public.itens WHERE empresa_id = v_emp AND codigo = 'DEMO-003';
    IF v_it3 IS NULL THEN
      INSERT INTO public.itens (empresa_id, codigo, descricao, tipo, preco_venda, status)
      VALUES (v_emp, 'DEMO-003', 'Monitoramento mensal', 'Serviço', 350.00, 'Ativo') RETURNING id INTO v_it3;
    END IF;
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso itens: %', SQLERRM; END;

  -- 4) OFERTA APROVADA -------------------------------------------------
  BEGIN
    SELECT id INTO v_orc FROM public.orcamentos WHERE empresa_id = v_emp AND descricao = 'DEMO — Sistema de câmeras Jardim Azul';
    IF v_orc IS NULL THEN
      INSERT INTO public.orcamentos (empresa_id, situacao, dt_orcamento, validade_orcamento, parceiro_id, descricao,
        total_itens, total_liquido, total_custo, total_lucro, margem_pct, forma_pagamento, qtd_parcelas)
      VALUES (v_emp, 'Aprovado', hoje - 20, hoje + 10, v_cli1, 'DEMO — Sistema de câmeras Jardim Azul',
        3000.00, 3000.00, 1600.00, 1400.00, 46.67, 'Boleto', 3)
      RETURNING id INTO v_orc;
      INSERT INTO public.orcamento_itens (orcamento_id, ordem, item_id, quantidade, valor_unitario, total_linha, preco_custo, custo_total, lucro, margem_pct)
      VALUES (v_orc, 1, v_it1, 4, 450.00, 1800.00, 250.00, 1000.00, 800.00, 44.44),
             (v_orc, 2, v_it2, 1, 1200.00, 1200.00, 600.00, 600.00, 600.00, 50.00);
    END IF;
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso Oferta: %', SQLERRM; END;

  -- Oferta em andamento (para mostrar o Kanban/negociação)
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.orcamentos WHERE empresa_id = v_emp AND descricao = 'DEMO — Monitoramento Pão Dourado') THEN
      INSERT INTO public.orcamentos (empresa_id, situacao, parceiro_id, descricao, total_itens, total_liquido, qtd_parcelas)
      VALUES (v_emp, 'Em andamento', v_cli2, 'DEMO — Monitoramento Pão Dourado', 4200.00, 4200.00, 12);
    END IF;
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso Oferta 2: %', SQLERRM; END;

  -- 5) CONTAS A RECEBER (parcelas da Oferta) ---------------------------
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.financeiro_titulos WHERE empresa_id = v_emp AND descricao LIKE 'DEMO%') THEN
      INSERT INTO public.financeiro_titulos (empresa_id, tipo, descricao, categoria, parceiro_id, vencimento, valor, status, pago_em, valor_pago, forma_pagamento, origem_tipo, origem_id, parcela_n)
      VALUES
        (v_emp,'receber','DEMO — Oferta câmeras 1/3','Vendas',v_cli1, hoje - 15, 1000.00,'pago', hoje - 15, 1000.00,'Pix','oferta',v_orc,1),
        (v_emp,'receber','DEMO — Oferta câmeras 2/3','Vendas',v_cli1, hoje - 3,  1000.00,'aberto', NULL, NULL,'Boleto','oferta',v_orc,2),
        (v_emp,'receber','DEMO — Oferta câmeras 3/3','Vendas',v_cli1, hoje + 27, 1000.00,'aberto', NULL, NULL,'Boleto','oferta',v_orc,3),
        (v_emp,'receber','DEMO — Mensalidade monitoramento','Serviços',v_cli3, hoje + 5, 350.00,'aberto', NULL, NULL,'Boleto','manual',NULL,1);
    -- 6) CONTAS A PAGAR
      INSERT INTO public.financeiro_titulos (empresa_id, tipo, descricao, categoria, parceiro_id, vencimento, valor, status, pago_em, valor_pago, forma_pagamento, parcela_n)
      VALUES
        (v_emp,'pagar','DEMO — Compra de câmeras','Fornecedores',v_forn, hoje - 10, 1000.00,'pago', hoje - 10, 1000.00,'Boleto',1),
        (v_emp,'pagar','DEMO — Aluguel do escritório','Despesas fixas',NULL, hoje + 8, 2500.00,'aberto', NULL, NULL,'Boleto',1),
        (v_emp,'pagar','DEMO — Internet e telefonia','Despesas fixas',NULL, hoje + 12, 299.90,'aberto', NULL, NULL,'Débito automático',1);
    END IF;
    SELECT id INTO v_tit FROM public.financeiro_titulos WHERE empresa_id = v_emp AND descricao = 'DEMO — Oferta câmeras 1/3';
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso financeiro: %', SQLERRM; END;

  -- 7) NOTA FISCAL (rascunho de homologação) ---------------------------
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.notas_fiscais WHERE empresa_id = v_emp) THEN
      INSERT INTO public.notas_fiscais (empresa_id, tipo, status, parceiro_id, orcamento_id, titulo_id, valor, natureza_operacao, discriminacao, observacoes)
      VALUES (v_emp, 'nfse', 'rascunho', v_cli1, v_orc, v_tit, 1000.00, 'Prestação de serviço',
        'Instalação e configuração de sistema de câmeras — parcela 1/3', 'NOTA DE TESTE — HOMOLOGAÇÃO, SEM VALOR FISCAL');
    END IF;
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso notas fiscais: %', SQLERRM; END;

  -- 8) RÉGUA DE COBRANÇA (homologação; sem token real) ------------------
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.cobranca_regua WHERE empresa_id = v_emp) THEN
      INSERT INTO public.cobranca_regua (empresa_id) VALUES (v_emp);
    END IF;
    UPDATE public.cobranca_regua SET ativo = true WHERE empresa_id = v_emp;
  EXCEPTION WHEN others THEN RAISE NOTICE 'Aviso régua: %', SQLERRM; END;

  RAISE NOTICE 'Pronto! Entre como Master e troque para a empresa "ConectCon Soluções Demo Ltda".';
END $$;

-- =====================================================================
-- PARA APAGAR A EMPRESA DE TESTES (rode só quando quiser limpar):
-- DELETE FROM public.notas_fiscais      WHERE empresa_id = (SELECT id FROM public.empresas WHERE cnpj_cpf='00000000000191');
-- DELETE FROM public.financeiro_titulos WHERE empresa_id = (SELECT id FROM public.empresas WHERE cnpj_cpf='00000000000191');
-- DELETE FROM public.orcamentos         WHERE empresa_id = (SELECT id FROM public.empresas WHERE cnpj_cpf='00000000000191');
-- DELETE FROM public.itens              WHERE empresa_id = (SELECT id FROM public.empresas WHERE cnpj_cpf='00000000000191');
-- DELETE FROM public.parceiros          WHERE empresa_id = (SELECT id FROM public.empresas WHERE cnpj_cpf='00000000000191');
-- DELETE FROM public.cobranca_regua     WHERE empresa_id = (SELECT id FROM public.empresas WHERE cnpj_cpf='00000000000191');
-- DELETE FROM public.empresas           WHERE cnpj_cpf='00000000000191';
-- =====================================================================
