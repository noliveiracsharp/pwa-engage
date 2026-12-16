-- =====================================================================
-- Condomínios: cadastro completo do morador
--   Gênero, nascimento, profissão (CBO), RG, passaporte, acessibilidade,
--   preferências dinâmicas, status de conexão, função no condomínio,
--   delegação de síndico, aceite do regimento e flag de controle de acesso.
-- Rode no SQL Editor DEPOIS de atendeai-condominios-fotos-edicao.sql.
-- Não apaga dados existentes.
-- =====================================================================
BEGIN;

-- 1) Dados pessoais (identidade central em usuarios)
ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS genero text,
  ADD COLUMN IF NOT EXISTS data_nascimento date,
  ADD COLUMN IF NOT EXISTS profissao text,
  ADD COLUMN IF NOT EXISTS rg text,
  ADD COLUMN IF NOT EXISTS rg_orgao text,
  ADD COLUMN IF NOT EXISTS passaporte text,
  ADD COLUMN IF NOT EXISTS acessibilidade text;
DO $$ BEGIN
  ALTER TABLE public.usuarios ADD CONSTRAINT usuarios_genero_chk CHECK (genero IS NULL OR genero IN ('M','F','O'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2) Dados do vínculo com a unidade
ALTER TABLE public.cond_unidades_vinculos
  ADD COLUMN IF NOT EXISTS preferencias jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status_conexao text NOT NULL DEFAULT 'ativo',
  ADD COLUMN IF NOT EXISTS funcao_condominio text NOT NULL DEFAULT 'condomino',
  ADD COLUMN IF NOT EXISTS sindico_delegado boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sindico_ate date,
  ADD COLUMN IF NOT EXISTS controle_acesso boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS regimento_aceito_em timestamptz,
  ADD COLUMN IF NOT EXISTS regimento_aceito_por uuid;
DO $$ BEGIN
  ALTER TABLE public.cond_unidades_vinculos ADD CONSTRAINT cond_vinc_status_chk CHECK (status_conexao IN ('ativo','inativo','bloqueado'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3) Catálogo de preferências (lista dinâmica)
CREATE TABLE IF NOT EXISTS public.cond_preferencias_catalogo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chave text NOT NULL UNIQUE,
  descricao text NOT NULL,
  publico text NOT NULL DEFAULT 'todos' CHECK (publico IN ('todos','titular','familiar')),
  padrao boolean NOT NULL DEFAULT true,
  ordem int NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_preferencias_catalogo TO authenticated;
GRANT ALL ON public.cond_preferencias_catalogo TO service_role;
ALTER TABLE public.cond_preferencias_catalogo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_pref_ler ON public.cond_preferencias_catalogo;
CREATE POLICY cond_pref_ler ON public.cond_preferencias_catalogo FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS cond_pref_master ON public.cond_preferencias_catalogo;
CREATE POLICY cond_pref_master ON public.cond_preferencias_catalogo FOR ALL TO authenticated
  USING (public.app_is_master()) WITH CHECK (public.app_is_master());

INSERT INTO public.cond_preferencias_catalogo (chave, descricao, publico, padrao, ordem) VALUES
  ('divulgar_nome_profissao', 'Divulgar meu nome e profissão aos vizinhos', 'titular', false, 1),
  ('whatsapp', 'Mensagens via WhatsApp', 'todos', true, 2),
  ('boleto_email', 'Receber aviso(s) de boleto(s) por e-mail', 'titular', true, 3),
  ('entrada_saida', 'Receber avisos de entrada e saída da unidade', 'todos', true, 4),
  ('mural', 'Receber mensagens do Mural', 'todos', true, 5),
  ('portaria', 'Receber notificações de acessos a esta unidade pela portaria', 'todos', true, 6),
  ('comunicados', 'Aceito receber comunicados do condomínio', 'familiar', true, 7),
  ('anuncios_internos', 'Desejo receber mensagens de anúncios internos', 'familiar', false, 8),
  ('ofertas_locais', 'Receber ofertas de produtos, serviços de comércio local e parceiros', 'todos', false, 9)
ON CONFLICT (chave) DO NOTHING;

-- 4) Profissões (CBO — Classificação Brasileira de Ocupações)
--    Já vem com as mais comuns. Para a lista oficial completa (≈2.700 títulos),
--    baixe "Estrutura CBO (CSV)" em cbo.mte.gov.br e importe o arquivo
--    "CBO2002 - Ocupacao.csv" nesta tabela (colunas codigo; titulo).
CREATE TABLE IF NOT EXISTS public.cond_profissoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo text,
  titulo text NOT NULL UNIQUE
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_profissoes TO authenticated;
GRANT ALL ON public.cond_profissoes TO service_role;
ALTER TABLE public.cond_profissoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_prof_ler ON public.cond_profissoes;
CREATE POLICY cond_prof_ler ON public.cond_profissoes FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS cond_prof_master ON public.cond_profissoes;
CREATE POLICY cond_prof_master ON public.cond_profissoes FOR ALL TO authenticated
  USING (public.app_is_master()) WITH CHECK (public.app_is_master());

INSERT INTO public.cond_profissoes (titulo) SELECT unnest(ARRAY[
 'Administrador','Advogado','Agente de viagens','Agrônomo','Analista de sistemas','Aposentado','Arquiteto','Assistente administrativo',
 'Assistente social','Atendente','Ator','Auditor','Auxiliar administrativo','Auxiliar de enfermagem','Auxiliar de limpeza','Bancário',
 'Barbeiro','Bibliotecário','Biólogo','Biomédico','Bombeiro civil','Cabeleireiro','Caixa','Carpinteiro','Comerciante','Comissário de voo',
 'Consultor','Contador','Corretor de imóveis','Corretor de seguros','Costureira','Cozinheiro','Defensor público','Delegado de polícia',
 'Dentista','Designer gráfico','Desenvolvedor de software','Diarista','Do lar','Economista','Educador físico','Eletricista','Empresário',
 'Empregado doméstico','Enfermeiro','Engenheiro civil','Engenheiro de produção','Engenheiro eletricista','Engenheiro mecânico',
 'Esteticista','Estudante','Farmacêutico','Fisioterapeuta','Fonoaudiólogo','Fotógrafo','Funcionário público','Garçom','Geólogo',
 'Gerente administrativo','Gerente comercial','Gerente de projetos','Jardineiro','Jornalista','Juiz','Manicure','Marceneiro',
 'Mecânico de automóveis','Médico','Médico veterinário','Microempreendedor individual','Militar','Motorista','Motorista de aplicativo',
 'Músico','Nutricionista','Operador de caixa','Padeiro','Pedagogo','Pedreiro','Personal trainer','Piloto de aeronave','Pintor',
 'Policial civil','Policial militar','Porteiro','Professor de ensino fundamental','Professor de ensino médio','Professor universitário',
 'Programador','Promotor de justiça','Psicólogo','Publicitário','Químico','Recepcionista','Representante comercial','Secretária',
 'Segurança','Servidor público','Síndico','Supervisor administrativo','Técnico de enfermagem','Técnico em informática',
 'Técnico em segurança do trabalho','Terapeuta ocupacional','Tradutor','Vendedor','Vigilante','Zelador'
]) ON CONFLICT (titulo) DO NOTHING;

-- 5) Pessoas da unidade com todos os campos
DROP FUNCTION IF EXISTS public.cond_unidade_pessoas(uuid);
CREATE FUNCTION public.cond_unidade_pessoas(p_unidade uuid)
RETURNS TABLE (usuario_id uuid, nome text, email text, celular text, cpf text, foto_url text, tem_acesso boolean,
               genero text, data_nascimento date, profissao text, rg text, rg_orgao text, passaporte text, acessibilidade text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT u.id, u.nome, u.email, u.celular, u.cpf, u.foto_url, EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.id),
         u.genero, u.data_nascimento, u.profissao, u.rg, u.rg_orgao, u.passaporte, u.acessibilidade
    FROM public.usuarios u
   WHERE public.cond_pode_gerir_unidade(p_unidade)
     AND u.id IN (SELECT v.usuario_id FROM public.cond_unidades_vinculos v WHERE v.cond_unidade_id = p_unidade)
$$;

-- 6) Salvar dados pessoais completos (mesmas regras de cond_pessoa_atualizar)
CREATE OR REPLACE FUNCTION public.cond_pessoa_salvar(p_usuario uuid, p_dados jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cpf text := nullif(regexp_replace(coalesce(p_dados->>'cpf',''), '\D', '', 'g'), '');
        v_gen text := nullif(p_dados->>'genero','');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado'; END IF;
  IF NOT public.cond_pode_gerir_usuario(p_usuario) THEN
    IF p_usuario <> auth.uid() OR NOT EXISTS (
      SELECT 1 FROM public.cond_unidades_vinculos v
        JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
        JOIN public.cond_config c ON c.condominio_id = u.condominio_id
       WHERE v.usuario_id = p_usuario AND c.morador_edita_dados) THEN
      RAISE EXCEPTION 'Este condomínio não permite que o morador altere os próprios dados';
    END IF;
  END IF;
  IF NOT public.app_is_master() AND p_usuario <> auth.uid() AND EXISTS (
       SELECT 1 FROM public.usuarios WHERE id = p_usuario AND coalesce(tipo_acesso,'backoffice') = 'backoffice') THEN
    RAISE EXCEPTION 'Usuários administrativos são editados em Usuários';
  END IF;
  IF coalesce(trim(p_dados->>'nome'),'') = '' THEN RAISE EXCEPTION 'Informe o nome'; END IF;
  IF v_gen IS NOT NULL AND v_gen NOT IN ('M','F','O') THEN RAISE EXCEPTION 'Gênero inválido'; END IF;
  IF v_cpf IS NOT NULL AND EXISTS (SELECT 1 FROM public.usuarios
       WHERE id <> p_usuario AND regexp_replace(coalesce(cpf,''), '\D', '', 'g') = v_cpf) THEN
    RAISE EXCEPTION 'Este CPF já pertence a outra pessoa';
  END IF;
  UPDATE public.usuarios SET
    nome = trim(p_dados->>'nome'),
    celular = nullif(p_dados->>'celular',''),
    cpf = nullif(p_dados->>'cpf',''),
    foto_url = nullif(p_dados->>'foto_url',''),
    genero = v_gen,
    data_nascimento = nullif(p_dados->>'data_nascimento','')::date,
    profissao = nullif(p_dados->>'profissao',''),
    rg = nullif(upper(trim(coalesce(p_dados->>'rg',''))),''),
    rg_orgao = nullif(upper(trim(coalesce(p_dados->>'rg_orgao',''))),''),
    passaporte = nullif(upper(trim(coalesce(p_dados->>'passaporte',''))),''),
    acessibilidade = nullif(p_dados->>'acessibilidade','')
   WHERE id = p_usuario;
END $$;

REVOKE ALL ON FUNCTION public.cond_unidade_pessoas(uuid), public.cond_pessoa_salvar(uuid,jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cond_unidade_pessoas(uuid), public.cond_pessoa_salvar(uuid,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
