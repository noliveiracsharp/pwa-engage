-- Atende.ai: padroniza Funções (sem caminhos vazios ou fictícios)
BEGIN;
-- Instâncias vira aba real em Empresas
UPDATE public.funcoes SET path = '/instancias', descricao = 'Canais & Instâncias', menu_ativo = false, status = true,
  funcoes_pai_id = '37b65103-537b-4ead-a65a-48a23305d0df'
WHERE id = 'bdef6529-5256-46fb-be13-a5ba66ccbbec';

-- Remove filhas fictícias de Pessoas (permissão de /pessoas governa o cadastro inteiro)
DELETE FROM public.menu WHERE funcoes_id IN ('cd7a228e-c270-4b6b-9b23-21d10ac8361f','20b18172-3965-46c7-8498-dc4d3a44e2c2');
DELETE FROM public.funcoes WHERE id IN ('cd7a228e-c270-4b6b-9b23-21d10ac8361f','20b18172-3965-46c7-8498-dc4d3a44e2c2');

-- Dados, Campos, Etiquetas e Notas de Empresas passam a ser seções internas do formulário (controladas por /empresas)
DELETE FROM public.menu WHERE funcoes_id IN ('2ffe6a6b-309f-4b4d-97dc-3dd8fe7cbff0','3ae37a9b-2c12-4e4c-9f04-ec30cdf44573','eca0f01f-63f1-46f3-a1c3-dc26214af3e7','5180eb96-a9b7-4453-bcf3-317ea02b6a4d');
DELETE FROM public.funcoes WHERE id IN ('2ffe6a6b-309f-4b4d-97dc-3dd8fe7cbff0','3ae37a9b-2c12-4e4c-9f04-ec30cdf44573','eca0f01f-63f1-46f3-a1c3-dc26214af3e7','5180eb96-a9b7-4453-bcf3-317ea02b6a4d');
COMMIT;
