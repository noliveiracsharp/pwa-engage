-- Oculta do menu lateral as permissões de aprovação (continuam valendo em Funções/Perfis)
UPDATE public.funcoes SET menu_ativo = false
 WHERE path IN ('/manutencoes/aprovar-levantamento', '/laudos/aprovar-levantamento');
