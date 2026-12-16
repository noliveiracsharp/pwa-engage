-- AtendeAI · Assembleia FICTÍCIA para testes (check-in, votação, debate com e sem mediação).
-- Rode depois dos scripts de assembleias e de debate.
-- 1) Troque o nome abaixo pelo nome (ou parte do nome) do seu condomínio de teste.
-- 2) Rode no SQL Editor. Para apagar depois, veja o bloco no final.
DO $$
DECLARE
  v_nome text := 'NOME DO CONDOMINIO';   -- <<< troque aqui
  v_cond uuid; v_a uuid; p1 uuid; p2 uuid; p3 uuid; p4 uuid;
BEGIN
  SELECT e.id INTO v_cond FROM public.empresas e
   WHERE e.id IN (SELECT condominio_id FROM public.cond_unidades)
     AND (v_nome = 'NOME DO CONDOMINIO' OR e.nome ILIKE '%' || v_nome || '%')
   ORDER BY e.nome LIMIT 1;
  IF v_cond IS NULL THEN RAISE EXCEPTION 'Nenhum condomínio com unidades encontrado para "%".', v_nome; END IF;

  INSERT INTO public.cond_assembleias (condominio_id, titulo, tipo, formato, data_hora, data_hora_2a, local, edital,
         criterio_peso, limite_procuracoes, presidente, secretario, status, aberta_em)
  VALUES (v_cond, '[TESTE] AGE - Melhorias 2027', 'AGE', 'mista', now() - interval '10 minutes', now() + interval '20 minutes',
          'Salão de festas', '<p>Edital fictício de convocação para testes do sistema.</p>',
          'unidade', 2, 'Presidente Teste', 'Secretária Teste', 'em_andamento', now())
  RETURNING id INTO v_a;

  INSERT INTO public.cond_assembleia_pautas (assembleia_id, ordem, titulo, descricao, quorum, status, aberta_em, debate_ativo, debate_moderado)
  VALUES (v_a, 1, 'Aprovação da reforma da quadra', '<p>Orçamento de R$ 48.000,00 em 6 parcelas, sem taxa extra.</p>', 'simples', 'em_votacao', now(), true, false)
  RETURNING id INTO p1;
  INSERT INTO public.cond_assembleia_pautas (assembleia_id, ordem, titulo, descricao, quorum, debate_ativo, debate_moderado)
  VALUES (v_a, 2, 'Instalação de carregadores para carros elétricos', '<p>Debate com <strong>mediação</strong>: mensagens passam pela mesa.</p>', 'dois_tercos', true, true)
  RETURNING id INTO p2;
  INSERT INTO public.cond_assembleia_pautas (assembleia_id, ordem, titulo, descricao, quorum, debate_ativo, debate_moderado)
  VALUES (v_a, 3, 'Escolha da empresa de portaria', '<p>Três propostas recebidas.</p>', 'eleicao', true, false)
  RETURNING id INTO p3;
  INSERT INTO public.cond_assembleia_pautas (assembleia_id, ordem, titulo, descricao, quorum, debate_ativo)
  VALUES (v_a, 4, 'Assuntos gerais', NULL, 'simples', false)
  RETURNING id INTO p4;

  INSERT INTO public.cond_assembleia_opcoes_voto (pauta_id, ordem, descricao, tipo) VALUES
    (p1, 1, 'Sim', 'sim'), (p1, 2, 'Não', 'nao'), (p1, 3, 'Abstenção', 'abstencao'),
    (p2, 1, 'Sim', 'sim'), (p2, 2, 'Não', 'nao'), (p2, 3, 'Abstenção', 'abstencao'),
    (p3, 1, 'Portaria Alfa', 'outro'), (p3, 2, 'Vigilância Beta', 'outro'), (p3, 3, 'Gama Serviços', 'outro'), (p3, 4, 'Abstenção', 'abstencao'),
    (p4, 1, 'Sim', 'sim'), (p4, 2, 'Não', 'nao'), (p4, 3, 'Abstenção', 'abstencao');

  INSERT INTO public.cond_assembleia_mensagens (assembleia_id, pauta_id, autor_nome, texto, oficial, fixada, status) VALUES
    (v_a, p1, 'Mesa diretora', 'Os três orçamentos estão no mural da portaria. Dúvidas aqui, por favor.', true, true, 'publicada'),
    (v_a, p1, 'Condômino exemplo', 'O piso novo terá garantia de quantos anos?', false, false, 'publicada'),
    (v_a, p2, 'Condômino exemplo', 'Quem vai pagar a energia dos carregadores?', false, false, 'pendente'),
    (v_a, p3, 'Condômino exemplo', 'A Portaria Alfa já atende o prédio vizinho e é bem avaliada.', false, false, 'publicada');

  RAISE NOTICE 'Assembleia de teste criada: % (condomínio %)', v_a, v_cond;
END $$;

-- Para apagar todas as assembleias de teste:
-- DELETE FROM public.cond_assembleias WHERE titulo LIKE '[TESTE]%';
-- (votos são imutáveis por regra; se houver trava, apague antes: DELETE FROM public.cond_assembleia_votos WHERE assembleia_id IN (SELECT id FROM public.cond_assembleias WHERE titulo LIKE '[TESTE]%');)
