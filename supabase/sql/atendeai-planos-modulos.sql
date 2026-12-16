-- Atende.ai — Limpeza dos planos duplicados + catálogo de módulos adicionais
-- Rode inteiro no SQL Editor.

begin;

-- 1) Assinaturas que apontam para o lote antigo passam para o plano oficial equivalente
update public.empresas_assinaturas set plano_base_id = '5e3982bc-8bb9-44cc-a867-2090a9004b07'
 where plano_base_id::text = '44be228e-f71f-4727-a0e3-e300eb513b02';  -- Start
update public.empresas_assinaturas set plano_base_id = 'dc3bbf49-440f-4ea1-9151-1e86f73ea78e'
 where plano_base_id::text = 'c1988faf-1358-45e9-b43a-e892a0d69a6a';  -- Pro
update public.empresas_assinaturas set plano_base_id = 'd0d59cec-38dc-4e0e-a4c8-2130a4aaf84f'
 where plano_base_id::text = 'ab6ebb7e-3d4e-4dda-b768-71ead1b7e9ab';  -- Enterprise

-- 2) Remove o lote antigo (R$ 399 / 549 / 799)
delete from public.planos_base where id::text in (
  '44be228e-f71f-4727-a0e3-e300eb513b02',
  'c1988faf-1358-45e9-b43a-e892a0d69a6a',
  'ab6ebb7e-3d4e-4dda-b768-71ead1b7e9ab'
);

-- 3) Impede novos planos com o mesmo nome
create unique index if not exists planos_base_nome_unico on public.planos_base (lower(nome));

-- 4) Módulos adicionais: ajusta os existentes
update public.modulos_adicionais set nome = 'Portal de Cotações com Fornecedores',
  descricao = 'Link para fornecedores enviarem preços, matriz comparativa e pedidos de compra fracionados.',
  valor_mensal_fixo = 149.00, status = true
 where id::text = '7e9116d8-66cf-43ce-84c6-78c913d07f56';
update public.modulos_adicionais set nome = 'Ofertas & Proposta Digital',
  descricao = 'Ofertas com markup, margem, parcelamento, proposta digital com aceite e minuta de contrato.',
  valor_mensal_fixo = 199.90, status = true
 where id::text = 'af2be2a2-ed9b-4152-a52f-45f9715fb61c';
update public.modulos_adicionais set nome = 'Gestão de Projetos & Tarefas',
  descricao = 'Projetos, tarefas, atividades, checklists, templates e Gantt para acompanhar o pós-venda.',
  valor_mensal_fixo = 149.00, status = true
 where id::text = '4349f231-ccb6-4af2-a190-ae0e063947b4';

-- 5) Novos módulos adicionais (não duplica se rodar de novo)
insert into public.modulos_adicionais (nome, descricao, valor_mensal_fixo, status)
select v.nome, v.descricao, v.valor, true
from (values
  ('Instância WhatsApp Extra', 'Mais um número de WhatsApp conectado (ex.: suporte separado de vendas ou filial).', 119.00),
  ('Ordens de Serviço & Manutenções', 'Ativos, planos preventivos/corretivos, OS e etiqueta QR Code no equipamento.', 199.00),
  ('Reembolsos & Despesas com IA', 'Leitura automática de comprovantes, cartões corporativos e envio ao Contas a Pagar.', 99.00),
  ('Frotas & Veículos', 'Abastecimentos, consumo médio por km, manutenções e alertas da frota.', 99.00),
  ('White-Label Completo', 'Sua marca: domínio próprio, logo claro/escuro, favicon e cores personalizadas.', 249.00)
) as v(nome, descricao, valor)
where not exists (select 1 from public.modulos_adicionais m where lower(m.nome) = lower(v.nome));

create unique index if not exists modulos_adicionais_nome_unico on public.modulos_adicionais (lower(nome));

commit;
notify pgrst, 'reload schema';
