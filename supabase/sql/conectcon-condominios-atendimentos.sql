-- ConectCon HUB · Condomínios · Atendimentos & Ocorrências
-- Rode inteiro no SQL Editor. Idempotente.
BEGIN;

-- 1) Catálogo padrão de assuntos (global, pré-formatado)
CREATE TABLE IF NOT EXISTS public.cond_atend_catalogo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL UNIQUE,
  sla_horas integer NOT NULL DEFAULT 24 CHECK (sla_horas BETWEEN 1 AND 720),
  status boolean NOT NULL DEFAULT true
);
GRANT SELECT ON public.cond_atend_catalogo TO authenticated;
GRANT ALL ON public.cond_atend_catalogo TO service_role;
ALTER TABLE public.cond_atend_catalogo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cond_atend_catalogo_ler ON public.cond_atend_catalogo;
CREATE POLICY cond_atend_catalogo_ler ON public.cond_atend_catalogo FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS cond_atend_catalogo_master ON public.cond_atend_catalogo;
CREATE POLICY cond_atend_catalogo_master ON public.cond_atend_catalogo FOR ALL TO authenticated USING (public.app_is_master()) WITH CHECK (public.app_is_master());
INSERT INTO public.cond_atend_catalogo (nome, sla_horas) VALUES
 ('Adm. Assuntos gerais',12),('Adm. Atas',24),('Adm. Boletos',15),('Adm. Financeiro',24),('Adm. RH',24),
 ('Administração local',24),('Alteração de dados cadastrais',24),('Alteração de titularidade',24),
 ('Boletos - Dúvidas sobre cobranças',24),('Campanhas',24),('Clube',14),('Comissão de esporte e lazer',8),
 ('Comissão disciplinar',24),('DPO (LGPD)',24),('Dúvida',16),('Elogio',24),('Fale com o síndico',24),
 ('Livro de ocorrências virtual',24),('Manutenção predial',24),('Barulho / perturbação do sossego',12),
 ('Reclamação da administradora',24),('Reclamação de condômino',24),('Reclamação de funcionários',24),
 ('Reclamação do síndico',24),('Segurança e portaria',8),('Sugestão',48)
ON CONFLICT (nome) DO NOTHING;

-- 2) Assuntos do condomínio (copiados do catálogo ou próprios) + responsáveis (1..N da Equipe)
CREATE TABLE IF NOT EXISTS public.cond_atend_assuntos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  catalogo_id uuid REFERENCES public.cond_atend_catalogo(id) ON DELETE SET NULL,
  nome text NOT NULL,
  sla_horas integer NOT NULL DEFAULT 24 CHECK (sla_horas BETWEEN 1 AND 720),
  visivel_morador boolean NOT NULL DEFAULT true,
  responsaveis uuid[] NOT NULL DEFAULT '{}',   -- ids de cond_equipe
  status boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (condominio_id, nome)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_atend_assuntos TO authenticated;
GRANT ALL ON public.cond_atend_assuntos TO service_role;
ALTER TABLE public.cond_atend_assuntos ENABLE ROW LEVEL SECURITY;

-- 3) Horário de atendimento (base das horas úteis do SLA)
CREATE TABLE IF NOT EXISTS public.cond_atend_config (
  condominio_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  horarios jsonb NOT NULL DEFAULT '[null,[8,17],[8,17],[8,17],[8,17],[8,17],[9,13]]', -- índice 0=domingo
  pedir_avaliacao boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.cond_atend_config TO authenticated;
GRANT ALL ON public.cond_atend_config TO service_role;
ALTER TABLE public.cond_atend_config ENABLE ROW LEVEL SECURITY;

-- 4) Atendimentos (tickets)
CREATE SEQUENCE IF NOT EXISTS public.cond_atendimentos_numero_seq START 100001;
CREATE TABLE IF NOT EXISTS public.cond_atendimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  numero bigint NOT NULL UNIQUE DEFAULT nextval('public.cond_atendimentos_numero_seq'),
  condominio_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  assunto_id uuid REFERENCES public.cond_atend_assuntos(id) ON DELETE SET NULL,
  titulo text NOT NULL CHECK (char_length(titulo) BETWEEN 3 AND 80),
  texto text NOT NULL CHECK (char_length(texto) <= 40000),
  anexos jsonb NOT NULL DEFAULT '[]',
  espaco_id uuid,
  local text CHECK (local IS NULL OR char_length(local) <= 100),
  data_ocorrencia timestamptz,
  aberto_por uuid NOT NULL DEFAULT auth.uid(),     -- quem digitou (pessoa X)
  aberto_por_gestao boolean NOT NULL DEFAULT false,
  aberto_para uuid NOT NULL,                       -- para quem foi aberto (pessoa Y)
  unidade_id uuid REFERENCES public.cond_unidades(id) ON DELETE SET NULL,
  mencionados jsonb NOT NULL DEFAULT '[]',         -- [{tipo,id,rotulo}] — só a gestão vê
  origem_id uuid REFERENCES public.cond_atendimentos(id) ON DELETE SET NULL, -- chamado lateral
  status text NOT NULL DEFAULT 'pendente_resposta'
    CHECK (status IN ('pendente_resposta','respondida','em_analise','ocorrencias','em_manutencao','finalizado')),
  prazo_sla timestamptz,
  primeira_resposta_em timestamptz,
  finalizado_em timestamptz,
  avaliacao smallint CHECK (avaliacao BETWEEN 0 AND 5),
  avaliacao_comentario text,
  avaliado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_atend_cond_idx ON public.cond_atendimentos(condominio_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cond_atend_para_idx ON public.cond_atendimentos(aberto_para);
CREATE INDEX IF NOT EXISTS cond_atend_origem_idx ON public.cond_atendimentos(origem_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cond_atendimentos TO authenticated;
GRANT USAGE ON SEQUENCE public.cond_atendimentos_numero_seq TO authenticated;
GRANT ALL ON public.cond_atendimentos TO service_role;
ALTER TABLE public.cond_atendimentos ENABLE ROW LEVEL SECURITY;

-- 5) Interações (chat vivo)
CREATE TABLE IF NOT EXISTS public.cond_atend_mensagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  atendimento_id uuid NOT NULL REFERENCES public.cond_atendimentos(id) ON DELETE CASCADE,
  autor_id uuid NOT NULL DEFAULT auth.uid(),
  autor_nome text,
  autor_gestao boolean NOT NULL DEFAULT false,
  interna boolean NOT NULL DEFAULT false,          -- nota só da gestão
  texto text NOT NULL CHECK (char_length(texto) <= 40000),
  anexos jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cond_atend_msg_idx ON public.cond_atend_mensagens(atendimento_id, created_at);
GRANT SELECT, INSERT ON public.cond_atend_mensagens TO authenticated;
GRANT ALL ON public.cond_atend_mensagens TO service_role;
ALTER TABLE public.cond_atend_mensagens ENABLE ROW LEVEL SECURITY;

-- 6) Permissões auxiliares
CREATE OR REPLACE FUNCTION public.cond_atend_eh_gestor(p_cond uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.app_is_master() OR p_cond IN (SELECT public.cond_empresas_visiveis())
$$;
CREATE OR REPLACE FUNCTION public.cond_atend_eh_morador(p_cond uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.cond_unidades_vinculos v JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
                  WHERE v.usuario_id = auth.uid() AND u.condominio_id = p_cond AND coalesce(v.arquivado,false) = false)
$$;
CREATE OR REPLACE FUNCTION public.cond_atend_pode_ver(p_atend uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.cond_atendimentos a WHERE a.id = p_atend
    AND (public.cond_atend_eh_gestor(a.condominio_id) OR a.aberto_por = auth.uid() OR a.aberto_para = auth.uid()))
$$;

-- Assuntos: gestão gerencia; morador lê os ativos e visíveis do seu condomínio
DROP POLICY IF EXISTS cond_atend_assuntos_gestao ON public.cond_atend_assuntos;
CREATE POLICY cond_atend_assuntos_gestao ON public.cond_atend_assuntos FOR ALL TO authenticated
  USING (public.cond_atend_eh_gestor(condominio_id)) WITH CHECK (public.cond_atend_eh_gestor(condominio_id));
DROP POLICY IF EXISTS cond_atend_assuntos_morador ON public.cond_atend_assuntos;
CREATE POLICY cond_atend_assuntos_morador ON public.cond_atend_assuntos FOR SELECT TO authenticated
  USING (status AND visivel_morador AND public.cond_atend_eh_morador(condominio_id));

DROP POLICY IF EXISTS cond_atend_config_gestao ON public.cond_atend_config;
CREATE POLICY cond_atend_config_gestao ON public.cond_atend_config FOR ALL TO authenticated
  USING (public.cond_atend_eh_gestor(condominio_id)) WITH CHECK (public.cond_atend_eh_gestor(condominio_id));
DROP POLICY IF EXISTS cond_atend_config_morador ON public.cond_atend_config;
CREATE POLICY cond_atend_config_morador ON public.cond_atend_config FOR SELECT TO authenticated
  USING (public.cond_atend_eh_morador(condominio_id));

-- Atendimentos: gestão tudo do condomínio; morador só os que abriu ou que foram abertos para ele
DROP POLICY IF EXISTS cond_atend_gestao ON public.cond_atendimentos;
CREATE POLICY cond_atend_gestao ON public.cond_atendimentos FOR ALL TO authenticated
  USING (public.cond_atend_eh_gestor(condominio_id))
  WITH CHECK (public.cond_atend_eh_gestor(condominio_id));
DROP POLICY IF EXISTS cond_atend_morador_ler ON public.cond_atendimentos;
CREATE POLICY cond_atend_morador_ler ON public.cond_atendimentos FOR SELECT TO authenticated
  USING (aberto_por = auth.uid() OR aberto_para = auth.uid());
DROP POLICY IF EXISTS cond_atend_morador_abrir ON public.cond_atendimentos;
CREATE POLICY cond_atend_morador_abrir ON public.cond_atendimentos FOR INSERT TO authenticated
  WITH CHECK (aberto_por = auth.uid() AND aberto_para = auth.uid() AND NOT aberto_por_gestao
              AND origem_id IS NULL AND status = 'pendente_resposta' AND public.cond_atend_eh_morador(condominio_id));

-- Mensagens: quem vê o chamado lê (nota interna só gestão) e escreve como si mesmo
DROP POLICY IF EXISTS cond_atend_msg_ler ON public.cond_atend_mensagens;
CREATE POLICY cond_atend_msg_ler ON public.cond_atend_mensagens FOR SELECT TO authenticated
  USING (public.cond_atend_pode_ver(atendimento_id) AND (NOT interna OR EXISTS (
    SELECT 1 FROM public.cond_atendimentos a WHERE a.id = atendimento_id AND public.cond_atend_eh_gestor(a.condominio_id))));
DROP POLICY IF EXISTS cond_atend_msg_enviar ON public.cond_atend_mensagens;
CREATE POLICY cond_atend_msg_enviar ON public.cond_atend_mensagens FOR INSERT TO authenticated
  WITH CHECK (autor_id = auth.uid() AND EXISTS (SELECT 1 FROM public.cond_atendimentos a WHERE a.id = atendimento_id
    AND (CASE WHEN public.cond_atend_eh_gestor(a.condominio_id) THEN autor_gestao
              ELSE (NOT autor_gestao AND NOT interna AND a.status <> 'finalizado' AND (a.aberto_por = auth.uid() OR a.aberto_para = auth.uid())) END)));

-- 7) Trigger: cada interação move o status e marca a primeira resposta
CREATE OR REPLACE FUNCTION public.cond_atend_msg_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.interna THEN RETURN NEW; END IF;
  IF NEW.autor_gestao THEN
    UPDATE public.cond_atendimentos SET
      primeira_resposta_em = coalesce(primeira_resposta_em, NEW.created_at),
      status = CASE WHEN status IN ('pendente_resposta') THEN 'respondida' ELSE status END,
      updated_at = now()
     WHERE id = NEW.atendimento_id;
  ELSE
    UPDATE public.cond_atendimentos SET
      status = CASE WHEN status = 'respondida' THEN 'pendente_resposta' ELSE status END,
      updated_at = now()
     WHERE id = NEW.atendimento_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_atend_msg_status ON public.cond_atend_mensagens;
CREATE TRIGGER trg_cond_atend_msg_status AFTER INSERT ON public.cond_atend_mensagens FOR EACH ROW EXECUTE FUNCTION public.cond_atend_msg_status();

CREATE OR REPLACE FUNCTION public.cond_atend_finalizar_ts()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'finalizado' AND OLD.status <> 'finalizado' THEN NEW.finalizado_em := now(); END IF;
  IF NEW.status <> 'finalizado' AND OLD.status = 'finalizado' THEN NEW.finalizado_em := NULL; NEW.avaliacao := NULL; NEW.avaliado_em := NULL; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_cond_atend_finalizar ON public.cond_atendimentos;
CREATE TRIGGER trg_cond_atend_finalizar BEFORE UPDATE ON public.cond_atendimentos FOR EACH ROW EXECUTE FUNCTION public.cond_atend_finalizar_ts();

-- 8) RPCs
-- Morador avalia (0–5) somente chamado finalizado aberto por/para ele
CREATE OR REPLACE FUNCTION public.cond_atend_avaliar(p_atend uuid, p_nota smallint, p_comentario text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_nota < 0 OR p_nota > 5 THEN RAISE EXCEPTION 'Nota inválida.'; END IF;
  UPDATE public.cond_atendimentos SET avaliacao = p_nota, avaliacao_comentario = left(p_comentario, 1000), avaliado_em = now()
   WHERE id = p_atend AND status = 'finalizado' AND (aberto_por = auth.uid() OR aberto_para = auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Só é possível avaliar atendimentos finalizados.'; END IF;
END $$;

-- Quem pode ser mencionado: unidades (sem nome do morador — LGPD) + equipe ADM com nome
CREATE OR REPLACE FUNCTION public.cond_atend_mencionaveis(p_cond uuid)
RETURNS TABLE (tipo text, id uuid, rotulo text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT 'unidade', u.id, trim(coalesce(b.nome, '') || ' · ' || u.numero)
    FROM public.cond_unidades u LEFT JOIN public.cond_blocos b ON b.id = u.cond_bloco_id
   WHERE u.condominio_id = p_cond AND (public.cond_atend_eh_gestor(p_cond) OR public.cond_atend_eh_morador(p_cond))
  UNION ALL
  SELECT 'equipe', e.id, e.nome || ' (ADM)'
    FROM public.cond_equipe e
   WHERE e.condominio_id = p_cond AND e.status AND (e.fim IS NULL OR e.fim >= current_date)
     AND (public.cond_atend_eh_gestor(p_cond) OR public.cond_atend_eh_morador(p_cond))
  ORDER BY 1 DESC, 3
$$;

-- Moradores do condomínio (para a gestão abrir em nome de alguém)
CREATE OR REPLACE FUNCTION public.cond_atend_moradores(p_cond uuid)
RETURNS TABLE (usuario_id uuid, nome text, celular text, unidade_id uuid, rotulo text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT ON (us.id, u.id) us.id, us.nome, us.celular, u.id, trim(coalesce(b.nome,'') || ' · ' || u.numero)
    FROM public.cond_unidades_vinculos v
    JOIN public.cond_unidades u ON u.id = v.cond_unidade_id
    LEFT JOIN public.cond_blocos b ON b.id = u.cond_bloco_id
    JOIN public.usuarios us ON us.id = v.usuario_id
   WHERE u.condominio_id = p_cond AND coalesce(v.arquivado,false) = false AND public.cond_atend_eh_gestor(p_cond)
$$;

-- Nomes/unidades dos envolvidos (gestão vê todos; morador só a si e ao autor ADM)
CREATE OR REPLACE FUNCTION public.cond_atend_pessoas(p_ids uuid[])
RETURNS TABLE (id uuid, nome text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT us.id, us.nome FROM public.usuarios us
   WHERE us.id = ANY(p_ids) AND (public.app_is_master() OR us.id = auth.uid()
     OR EXISTS (SELECT 1 FROM public.cond_atendimentos a WHERE (a.aberto_por = us.id OR a.aberto_para = us.id)
                AND public.cond_atend_eh_gestor(a.condominio_id))
     OR EXISTS (SELECT 1 FROM public.cond_atend_mensagens m JOIN public.cond_atendimentos a ON a.id = m.atendimento_id
                WHERE m.autor_id = us.id AND m.autor_gestao AND (a.aberto_por = auth.uid() OR a.aberto_para = auth.uid())))
$$;

-- Destinatários do aviso (WhatsApp) de uma interação: o outro lado do diálogo
CREATE OR REPLACE FUNCTION public.cond_atend_destinatarios(p_atend uuid)
RETURNS TABLE (nome text, celular text, lado text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.cond_atendimentos; v_resp uuid[];
BEGIN
  SELECT * INTO a FROM public.cond_atendimentos WHERE id = p_atend;
  IF NOT FOUND OR NOT public.cond_atend_pode_ver(p_atend) THEN RETURN; END IF;
  IF public.cond_atend_eh_gestor(a.condominio_id) THEN
    RETURN QUERY SELECT us.nome, us.celular, 'morador'::text FROM public.usuarios us
      WHERE us.id IN (a.aberto_para, CASE WHEN a.aberto_por_gestao THEN NULL ELSE a.aberto_por END) AND us.id <> auth.uid();
  END IF;
  SELECT responsaveis INTO v_resp FROM public.cond_atend_assuntos WHERE id = a.assunto_id;
  RETURN QUERY SELECT e.nome, e.celular, 'gestao'::text FROM public.cond_equipe e
    WHERE e.condominio_id = a.condominio_id AND e.status AND coalesce(e.usuario_id, '00000000-0000-0000-0000-000000000000') <> auth.uid()
      AND (CASE WHEN coalesce(array_length(v_resp,1),0) > 0 THEN e.id = ANY(v_resp)
                ELSE e.cargo IN ('sindico_morador','sindico_profissional','gerente') END);
END $$;

REVOKE ALL ON FUNCTION public.cond_atend_eh_gestor(uuid), public.cond_atend_eh_morador(uuid), public.cond_atend_pode_ver(uuid),
  public.cond_atend_avaliar(uuid, smallint, text), public.cond_atend_mencionaveis(uuid), public.cond_atend_moradores(uuid),
  public.cond_atend_pessoas(uuid[]), public.cond_atend_destinatarios(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_atend_eh_gestor(uuid), public.cond_atend_eh_morador(uuid), public.cond_atend_pode_ver(uuid),
  public.cond_atend_avaliar(uuid, smallint, text), public.cond_atend_mencionaveis(uuid), public.cond_atend_moradores(uuid),
  public.cond_atend_pessoas(uuid[]), public.cond_atend_destinatarios(uuid) TO authenticated;

-- 9) Anexos: pasta atendimentos/<condominio>/... no bucket privado cond-documentos
DROP POLICY IF EXISTS cond_atend_anexos_ins ON storage.objects;
CREATE POLICY cond_atend_anexos_ins ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'cond-documentos' AND (storage.foldername(name))[1] = 'atendimentos'
    AND (public.cond_atend_eh_gestor(((storage.foldername(name))[2])::uuid) OR public.cond_atend_eh_morador(((storage.foldername(name))[2])::uuid)));
DROP POLICY IF EXISTS cond_atend_anexos_sel ON storage.objects;
CREATE POLICY cond_atend_anexos_sel ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'cond-documentos' AND (storage.foldername(name))[1] = 'atendimentos'
    AND (public.cond_atend_eh_gestor(((storage.foldername(name))[2])::uuid) OR public.cond_atend_eh_morador(((storage.foldername(name))[2])::uuid)));

-- 10) Tempo real
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cond_atend_mensagens;
EXCEPTION WHEN others THEN NULL; END $$;
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cond_atendimentos;
EXCEPTION WHEN others THEN NULL; END $$;

-- 11) Menu
INSERT INTO public.funcoes (descricao, path, icone, menu_ativo, ordem, status, funcoes_pai_id)
SELECT 'Atendimentos & Ocorrências', '/condominios/atendimentos', 'MessageSquareText', false, 20, true, p.id
  FROM (SELECT id FROM public.funcoes WHERE path = '/condominios' AND funcoes_pai_id IS NULL LIMIT 1) p
 WHERE NOT EXISTS (SELECT 1 FROM public.funcoes f WHERE f.path = '/condominios/atendimentos');
COMMIT;
NOTIFY pgrst, 'reload schema';
