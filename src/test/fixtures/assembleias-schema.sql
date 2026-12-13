CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('email',current_setting('test.email',true)) $$;
CREATE TABLE empresas(id uuid PRIMARY KEY);
CREATE TABLE perfil(id uuid PRIMARY KEY,descricao text,ordem integer);
CREATE TABLE usuarios(id uuid PRIMARY KEY,nome text,email text,perfil_id uuid);
CREATE TABLE funcoes(id uuid PRIMARY KEY,path text);
CREATE TABLE menu(perfil_id uuid,funcoes_id uuid,status boolean,can_create boolean,can_update boolean);
CREATE TABLE cond_blocos(id uuid PRIMARY KEY,nome text);
CREATE TABLE cond_unidades(id uuid PRIMARY KEY,condominio_id uuid,cond_bloco_id uuid,numero text,status boolean DEFAULT true,fracao_ideal numeric);
CREATE TABLE cond_unidades_vinculos(cond_unidade_id uuid,usuario_id uuid,papel text,status boolean DEFAULT true,arquivado boolean DEFAULT false,data_fim date,funcao_condominio text,status_conexao text);
CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.master',true)='true' $$;
CREATE FUNCTION cond_atend_eh_gestor(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.gestor',true)='true' $$;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean);
CREATE TABLE storage.objects(bucket_id text,name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage,auth TO authenticated,anon; GRANT ALL ON storage.objects TO authenticated;
CREATE TABLE IF NOT EXISTS public.cond_assembleias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE SET NULL,
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo text NOT NULL,
  tipo text NOT NULL DEFAULT 'AGO' CHECK (tipo IN ('AGO','AGE')),
  formato text NOT NULL DEFAULT 'presencial' CHECK (formato IN ('presencial','virtual','mista')),
  data_hora timestamptz,
  data_hora_2a timestamptz,
  local text,
  link_video text,
  edital text,
  criterio_peso text NOT NULL DEFAULT 'fracao_ideal' CHECK (criterio_peso IN ('fracao_ideal','unidade')),
  limite_procuracoes integer NOT NULL DEFAULT 0 CHECK (limite_procuracoes >= 0),
  presidente text,
  secretario text,
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','convocada','em_andamento','sessao_permanente','finalizada','cancelada')),
  sessao_ate timestamptz,
  aberta_em timestamptz,
  finalizada_em timestamptz,
  ata_html text,
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_assembleia_pautas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  ordem integer NOT NULL DEFAULT 0,
  titulo text NOT NULL,
  descricao text,
  quorum text NOT NULL DEFAULT 'simples' CHECK (quorum IN ('simples','absoluta','dois_tercos','unanimidade','eleicao')),
  status text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','em_votacao','encerrada')),
  aberta_em timestamptz,
  encerrada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_assembleia_opcoes_voto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pauta_id uuid NOT NULL REFERENCES public.cond_assembleia_pautas(id) ON DELETE CASCADE,
  ordem integer NOT NULL DEFAULT 0,
  descricao text NOT NULL,
  tipo text NOT NULL DEFAULT 'outro' CHECK (tipo IN ('sim','nao','abstencao','outro'))
);
CREATE TABLE IF NOT EXISTS public.cond_procuracoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  assembleia_id uuid REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  outorgante_unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  outorgado_nome text NOT NULL,
  outorgado_documento text,
  outorgado_unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  validade date,
  anexo_url text,
  status text NOT NULL DEFAULT 'valida' CHECK (status IN ('pendente','valida','recusada','revogada')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.cond_assembleia_presencas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  pessoa_nome text,
  usuario_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
  is_procurador boolean NOT NULL DEFAULT false,
  procuracao_id uuid REFERENCES public.cond_procuracoes(id) ON DELETE SET NULL,
  procuracao_url text,
  adimplente boolean NOT NULL DEFAULT true,
  liberado_motivo text,
  liberado_por uuid,
  direito_voto boolean NOT NULL DEFAULT true,
  origem text NOT NULL DEFAULT 'presencial' CHECK (origem IN ('presencial','virtual')),
  registrado_por uuid DEFAULT auth.uid(),
  checkin_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assembleia_id, unidade_id)
);
CREATE TABLE IF NOT EXISTS public.cond_assembleia_votos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  pauta_id uuid NOT NULL REFERENCES public.cond_assembleia_pautas(id) ON DELETE CASCADE,
  unidade_id uuid NOT NULL REFERENCES public.cond_unidades(id) ON DELETE CASCADE,
  opcao_id uuid NOT NULL REFERENCES public.cond_assembleia_opcoes_voto(id) ON DELETE CASCADE,
  peso_fracao numeric NOT NULL DEFAULT 0,
  usuario_id uuid,
  origem text NOT NULL DEFAULT 'app' CHECK (origem IN ('app','mesa')),
  ip text,
  user_agent text,
  hash_anterior text,
  hash_auditoria text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (pauta_id, unidade_id, opcao_id)
);
ALTER TABLE cond_assembleia_pautas ADD COLUMN debate_ativo boolean DEFAULT true, ADD COLUMN debate_moderado boolean DEFAULT false, ADD COLUMN debate_encerrado boolean DEFAULT false, ADD COLUMN multipla_escolha boolean DEFAULT false, ADD COLUMN max_escolhas integer DEFAULT 1;
CREATE TABLE IF NOT EXISTS public.cond_assembleia_mensagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembleia_id uuid NOT NULL REFERENCES public.cond_assembleias(id) ON DELETE CASCADE,
  pauta_id uuid NOT NULL REFERENCES public.cond_assembleia_pautas(id) ON DELETE CASCADE,
  unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  usuario_id uuid DEFAULT auth.uid(),
  autor_nome text,
  texto text NOT NULL CHECK (length(btrim(texto)) BETWEEN 1 AND 4000),
  oficial boolean NOT NULL DEFAULT false,
  fixada boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'publicada' CHECK (status IN ('pendente','publicada','rejeitada')),
  motivo_rejeicao text,
  moderada_por uuid,
  moderada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION public.cond_assembleia_presenca_regra()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.direito_voto := NEW.adimplente OR COALESCE(trim(NEW.liberado_motivo), '') <> '';
  IF NOT NEW.adimplente AND COALESCE(trim(NEW.liberado_motivo), '') <> '' AND NEW.liberado_por IS NULL THEN NEW.liberado_por := auth.uid(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cond_assembleia_presenca_regra BEFORE INSERT OR UPDATE ON cond_assembleia_presencas FOR EACH ROW EXECUTE FUNCTION cond_assembleia_presenca_regra();
CREATE OR REPLACE FUNCTION public.cond_assembleia_debate_moderar(p_mensagem uuid, p_acao text, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.cond_assembleia_mensagens;
BEGIN
  SELECT * INTO m FROM public.cond_assembleia_mensagens WHERE id = p_mensagem;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mensagem não encontrada.'; END IF;
  IF NOT public.cond_assembleia_eh_gestor(m.assembleia_id) THEN RAISE EXCEPTION 'Somente a gestão modera o debate.'; END IF;
  IF p_acao = 'aprovar' THEN UPDATE public.cond_assembleia_mensagens SET status = 'publicada', motivo_rejeicao = NULL, moderada_por = auth.uid(), moderada_em = now() WHERE id = m.id;
  ELSIF p_acao = 'rejeitar' THEN UPDATE public.cond_assembleia_mensagens SET status = 'rejeitada', fixada = false, motivo_rejeicao = NULLIF(btrim(p_motivo), ''), moderada_por = auth.uid(), moderada_em = now() WHERE id = m.id;
  ELSIF p_acao = 'fixar' THEN UPDATE public.cond_assembleia_mensagens SET fixada = NOT fixada WHERE id = m.id AND status = 'publicada';
  ELSIF p_acao = 'excluir' THEN DELETE FROM public.cond_assembleia_mensagens WHERE id = m.id;
  ELSE RAISE EXCEPTION 'Ação inválida.'; END IF;
END $$;

GRANT ALL ON cond_assembleias,cond_assembleia_pautas,cond_assembleia_presencas,cond_assembleia_opcoes_voto TO authenticated;
ALTER TABLE cond_assembleias ENABLE ROW LEVEL SECURITY;
ALTER TABLE cond_assembleia_pautas ENABLE ROW LEVEL SECURITY;
ALTER TABLE cond_assembleia_opcoes_voto ENABLE ROW LEVEL SECURITY;
ALTER TABLE cond_assembleia_presencas ENABLE ROW LEVEL SECURITY;
