-- ConectCon — CRM consolidado no cliente: Lead, contatos do CRM, aniversário e relacionamento periódico.
-- Rode no SQL Editor depois de conectcon-crm-cliente.sql. Reaplicável: não apaga dados nem altera a view parceiros.
-- Os envios saem pela função cobranca-regua (v27). Tudo começa desligado: nada é enviado sem a chave do contato.
BEGIN;

-- 1) Lead: cliente em prospecção. Fica no cadastro compartilhado (a view parceiros não é alterada).
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS is_lead boolean NOT NULL DEFAULT false;
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS lead_convertido_em timestamptz;
CREATE INDEX IF NOT EXISTS idx_empresas_leads ON public.empresas (empresa_pai_id) WHERE is_lead;

CREATE OR REPLACE FUNCTION public.crm_lead_marca() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.is_lead AND NOT NEW.is_lead AND NEW.lead_convertido_em IS NULL THEN NEW.lead_convertido_em := now(); END IF;
  IF NEW.is_lead THEN NEW.lead_convertido_em := NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_lead_marca ON public.empresas;
CREATE TRIGGER crm_lead_marca BEFORE UPDATE OF is_lead ON public.empresas
  FOR EACH ROW EXECUTE FUNCTION public.crm_lead_marca();

-- Leads da empresa (a lista de clientes usa para o selo e o filtro).
CREATE OR REPLACE FUNCTION public.fn_parceiros_leads(p_empresa_id uuid DEFAULT NULL)
RETURNS TABLE (id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT e.id FROM public.empresas e WHERE e.is_lead AND e.empresa_pai_id = v;
END $$;
REVOKE ALL ON FUNCTION public.fn_parceiros_leads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_parceiros_leads(uuid) TO authenticated;

-- Oferta ganha (mesma regra da Carteira): etapa ganha do Kanban ou situação de contrato ativo.
CREATE OR REPLACE FUNCTION public._crm_oferta_ganha(o public.orcamentos) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT lower(coalesce(o.situacao, '')) IN ('ativação', 'ativacao', 'aprovado', 'ganho')
      OR EXISTS (SELECT 1 FROM public.kanban_etapas k
                  WHERE k.id::text = to_jsonb(o) ->> 'kanban_etapa_id'
                    AND coalesce(to_jsonb(k) ->> 'etapa_ganha', 'false') = 'true');
$$;
REVOKE ALL ON FUNCTION public._crm_oferta_ganha(public.orcamentos) FROM PUBLIC, anon, authenticated;

-- Oferta ganha converte o lead em cliente e registra na linha do tempo. Nunca impede salvar a Oferta.
CREATE OR REPLACE FUNCTION public.crm_lead_converter() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  IF NEW.parceiro_id IS NULL OR NOT public._crm_oferta_ganha(NEW) THEN RETURN NEW; END IF;
  UPDATE public.empresas SET is_lead = false WHERE id = NEW.parceiro_id AND is_lead AND empresa_pai_id = NEW.empresa_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 AND to_regclass('public.crm_interacoes') IS NOT NULL THEN
    INSERT INTO public.crm_interacoes (empresa_id, cliente_id, tipo, texto, origem)
    VALUES (NEW.empresa_id, NEW.parceiro_id, 'nota',
            'Lead convertido em cliente pela Oferta ' || coalesce(nullif(to_jsonb(NEW) ->> 'numero', ''), '') || '.', 'sistema');
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.crm_lead_converter() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS crm_lead_converter ON public.orcamentos;
CREATE TRIGGER crm_lead_converter AFTER INSERT OR UPDATE ON public.orcamentos
  FOR EACH ROW EXECUTE FUNCTION public.crm_lead_converter();

-- 2) Contatos do CRM: pessoas do cliente. Separados de cadastro_contatos, que alimenta cobrança, nota e Oferta.
CREATE TABLE IF NOT EXISTS public.crm_contatos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome text NOT NULL CHECK (char_length(btrim(nome)) BETWEEN 2 AND 120),
  cargo text NOT NULL DEFAULT 'Outro' CHECK (char_length(btrim(cargo)) BETWEEN 2 AND 60),
  telefone text,
  email text CHECK (email IS NULL OR email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  principal boolean NOT NULL DEFAULT false,
  data_nascimento date,
  canal text NOT NULL DEFAULT 'auto' CHECK (canal IN ('auto', 'whatsapp', 'email')),
  aniversario_ativo boolean NOT NULL DEFAULT false,
  aniversario_mensagem text,
  relacionamento_ativo boolean NOT NULL DEFAULT false,
  relacionamento_mensagem text,
  relacionamento_dias integer NOT NULL DEFAULT 90 CHECK (relacionamento_dias BETWEEN 7 AND 730),
  relacionamento_desde date,
  relacionamento_ultimo_em date,
  observacao text,
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_crm_contatos_cliente ON public.crm_contatos (empresa_id, cliente_id);
CREATE INDEX IF NOT EXISTS idx_crm_contatos_envios ON public.crm_contatos (empresa_id) WHERE ativo AND (aniversario_ativo OR relacionamento_ativo);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_contatos TO authenticated;
GRANT ALL ON public.crm_contatos TO service_role;
REVOKE ALL ON public.crm_contatos FROM PUBLIC, anon;
ALTER TABLE public.crm_contatos ENABLE ROW LEVEL SECURITY;
-- Mesma empresa do CRM e somente clientes que o usuário enxerga no cadastro.
DROP POLICY IF EXISTS crm_contatos_ler ON public.crm_contatos;
CREATE POLICY crm_contatos_ler ON public.crm_contatos FOR SELECT TO authenticated
  USING (empresa_id = public.fin_rpc_empresa(empresa_id));
DROP POLICY IF EXISTS crm_contatos_inserir ON public.crm_contatos;
CREATE POLICY crm_contatos_inserir ON public.crm_contatos FOR INSERT TO authenticated
  WITH CHECK (empresa_id = public.fin_rpc_empresa(empresa_id)
              AND EXISTS (SELECT 1 FROM public.parceiros p WHERE p.id = cliente_id));
DROP POLICY IF EXISTS crm_contatos_alterar ON public.crm_contatos;
CREATE POLICY crm_contatos_alterar ON public.crm_contatos FOR UPDATE TO authenticated
  USING (empresa_id = public.fin_rpc_empresa(empresa_id))
  WITH CHECK (empresa_id = public.fin_rpc_empresa(empresa_id)
              AND EXISTS (SELECT 1 FROM public.parceiros p WHERE p.id = cliente_id));
DROP POLICY IF EXISTS crm_contatos_excluir ON public.crm_contatos;
CREATE POLICY crm_contatos_excluir ON public.crm_contatos FOR DELETE TO authenticated
  USING (empresa_id = public.fin_rpc_empresa(empresa_id));

-- 3) Régua de disparos do CRM: textos e frequência padrão da empresa.
CREATE TABLE IF NOT EXISTS public.crm_regua (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  ativo boolean NOT NULL DEFAULT true,
  hora_envio integer NOT NULL DEFAULT 9 CHECK (hora_envio BETWEEN 7 AND 19),
  aniversario_mensagem text,
  relacionamento_mensagem text,
  relacionamento_dias integer NOT NULL DEFAULT 90 CHECK (relacionamento_dias BETWEEN 7 AND 730),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.crm_regua TO service_role;
REVOKE ALL ON public.crm_regua FROM PUBLIC, anon, authenticated;
ALTER TABLE public.crm_regua ENABLE ROW LEVEL SECURITY;

-- Textos de fábrica (espelhados em src/lib/crm-contatos.ts).
CREATE OR REPLACE FUNCTION public.crm_mensagem_padrao(p_tipo text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_tipo
    WHEN 'aniversario' THEN 'Olá, {nome}! A equipe da {empresa} deseja a você um feliz aniversário, com muita saúde e sucesso!'
    ELSE 'Olá, {nome}, tudo bem? Aqui é da {empresa}. Passando para saber como estão os serviços no {cliente} e se podemos ajudar em algo.'
  END;
$$;

-- Aniversário cai hoje? 29/02 é comemorado em 28/02 nos anos sem 29/02.
CREATE OR REPLACE FUNCTION public.crm_aniversario_em(p_nascimento date, p_dia date) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_nascimento IS NOT NULL AND p_dia IS NOT NULL AND (
    (extract(month FROM p_nascimento) = extract(month FROM p_dia) AND extract(day FROM p_nascimento) = extract(day FROM p_dia))
    OR (extract(month FROM p_nascimento) = 2 AND extract(day FROM p_nascimento) = 29
        AND extract(month FROM p_dia) = 2 AND extract(day FROM p_dia) = 28
        AND extract(day FROM (make_date(extract(year FROM p_dia)::int, 3, 1) - 1)) = 28));
$$;

-- Próximo relacionamento: último envio (ou a data em que foi ligado) + X dias; sábado e domingo passam para segunda.
CREATE OR REPLACE FUNCTION public.crm_relacionamento_proximo(p_desde date, p_ultimo date, p_dias integer) RETURNS date
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN coalesce(p_ultimo, p_desde) IS NULL THEN NULL ELSE (
    SELECT CASE extract(isodow FROM d) WHEN 6 THEN d + 2 WHEN 7 THEN d + 1 ELSE d END
      FROM (SELECT coalesce(p_ultimo, p_desde) + greatest(coalesce(p_dias, 90), 1) AS d) x) END;
$$;

-- Gestão (chave de gestor do perfil ou Master). Em bases sem o Perfil Gestor instalado, vale a permissão da tela.
CREATE OR REPLACE FUNCTION public._crm_gestao() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r boolean;
BEGIN
  IF to_regprocedure('public.app_ve_tudo()') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT public.app_ve_tudo()' INTO r;
  RETURN coalesce(r, false);
END $$;
REVOKE ALL ON FUNCTION public._crm_gestao() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._crm_gestao() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_crm_regua(p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); r public.crm_regua;
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.crm_regua x WHERE x.empresa_id = v;
  RETURN jsonb_build_object(
    'ativo', coalesce(r.ativo, true), 'hora_envio', coalesce(r.hora_envio, 9),
    'aniversario_mensagem', coalesce(nullif(btrim(r.aniversario_mensagem), ''), public.crm_mensagem_padrao('aniversario')),
    'relacionamento_mensagem', coalesce(nullif(btrim(r.relacionamento_mensagem), ''), public.crm_mensagem_padrao('relacionamento')),
    'relacionamento_dias', coalesce(r.relacionamento_dias, 90),
    'empresa_nome', (SELECT coalesce(nullif(to_jsonb(e) ->> 'titulo', ''), nullif(to_jsonb(e) ->> 'nome_fantasia', ''), nullif(to_jsonb(e) ->> 'nome', ''), to_jsonb(e) ->> 'razao_social', '')
                       FROM public.empresas e WHERE e.id = v),
    'pode_alterar', public._crm_gestao(),
    'envio_disponivel', to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NOT NULL AND to_regclass('cron.job') IS NOT NULL);
END $$;

-- Só a gestão altera os padrões da empresa (chave de gestor do perfil ou Master).
CREATE OR REPLACE FUNCTION public.fn_crm_regua_salvar(p_empresa_id uuid, p_dados jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); dias int; hora int;
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE = '42501'; END IF;
  IF NOT public._crm_gestao() THEN
    RAISE EXCEPTION 'Somente a gestão altera as mensagens padrão.' USING ERRCODE = '42501';
  END IF;
  dias := coalesce((p_dados ->> 'relacionamento_dias')::int, 90);
  hora := coalesce((p_dados ->> 'hora_envio')::int, 9);
  IF dias NOT BETWEEN 7 AND 730 THEN RAISE EXCEPTION 'Informe a frequência entre 7 e 730 dias.'; END IF;
  IF hora NOT BETWEEN 7 AND 19 THEN RAISE EXCEPTION 'Informe o horário entre 7h e 19h.'; END IF;
  IF char_length(coalesce(p_dados ->> 'aniversario_mensagem', '')) > 1000 OR char_length(coalesce(p_dados ->> 'relacionamento_mensagem', '')) > 1000 THEN
    RAISE EXCEPTION 'A mensagem pode ter até 1000 caracteres.';
  END IF;
  INSERT INTO public.crm_regua (empresa_id, ativo, hora_envio, aniversario_mensagem, relacionamento_mensagem, relacionamento_dias, updated_at)
  VALUES (v, coalesce((p_dados ->> 'ativo')::boolean, true), hora, nullif(btrim(p_dados ->> 'aniversario_mensagem'), ''),
          nullif(btrim(p_dados ->> 'relacionamento_mensagem'), ''), dias, now())
  ON CONFLICT (empresa_id) DO UPDATE SET ativo = excluded.ativo, hora_envio = excluded.hora_envio,
    aniversario_mensagem = excluded.aniversario_mensagem, relacionamento_mensagem = excluded.relacionamento_mensagem,
    relacionamento_dias = excluded.relacionamento_dias, updated_at = now();
END $$;
REVOKE ALL ON FUNCTION public.fn_crm_regua(uuid), public.fn_crm_regua_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_crm_regua(uuid), public.fn_crm_regua_salvar(uuid, jsonb) TO authenticated;

-- 4) Disparos: uma tentativa por contato, tipo e dia. O serviço precisa conquistar a reserva pelo token.
CREATE TABLE IF NOT EXISTS public.crm_disparos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  contato_id uuid NOT NULL REFERENCES public.crm_contatos(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('aniversario', 'relacionamento')),
  referencia date NOT NULL,
  canal text CHECK (canal IN ('whatsapp', 'email')),
  destino text,
  mensagem text,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviando', 'aceito', 'falhou', 'incerto', 'cancelado')),
  criado_em timestamptz NOT NULL DEFAULT now(), solicitado_em timestamptz, iniciado_em timestamptz, concluido_em timestamptz,
  tentativas integer NOT NULL DEFAULT 0, erro text, provedor_id text,
  UNIQUE (contato_id, tipo, referencia)
);
CREATE INDEX IF NOT EXISTS idx_crm_disparos_contato ON public.crm_disparos (contato_id, tipo, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_crm_disparos_pendente ON public.crm_disparos (solicitado_em, criado_em) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS idx_crm_disparos_empresa ON public.crm_disparos (empresa_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_crm_disparos_cliente ON public.crm_disparos (cliente_id);
GRANT ALL ON public.crm_disparos TO service_role;
REVOKE ALL ON public.crm_disparos FROM PUBLIC, anon, authenticated;
ALTER TABLE public.crm_disparos ENABLE ROW LEVEL SECURITY;

-- Lista dos contatos do cliente com a próxima data e o resultado do último envio de cada tipo.
CREATE OR REPLACE FUNCTION public.fn_crm_contatos(p_cliente_id uuid, p_empresa_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'nome', c.nome, 'cargo', c.cargo, 'telefone', c.telefone, 'email', c.email, 'principal', c.principal,
      'data_nascimento', c.data_nascimento, 'canal', c.canal,
      'aniversario_ativo', c.aniversario_ativo, 'aniversario_mensagem', c.aniversario_mensagem,
      'relacionamento_ativo', c.relacionamento_ativo, 'relacionamento_mensagem', c.relacionamento_mensagem,
      'relacionamento_dias', c.relacionamento_dias, 'relacionamento_desde', c.relacionamento_desde,
      'relacionamento_ultimo_em', c.relacionamento_ultimo_em, 'observacao', c.observacao, 'ativo', c.ativo,
      'relacionamento_proximo', CASE WHEN c.ativo AND c.relacionamento_ativo
        THEN public.crm_relacionamento_proximo(c.relacionamento_desde, c.relacionamento_ultimo_em, c.relacionamento_dias) END,
      'ultimos', public._crm_contato_ultimos(c.id)
    ) ORDER BY c.principal DESC, lower(c.nome))
    FROM public.crm_contatos c WHERE c.empresa_id = v AND c.cliente_id = p_cliente_id), '[]'::jsonb);
END $$;

-- Último disparo de cada tipo (a tabela de disparos é fechada ao navegador; só o resumo do contato já visível sai daqui).
CREATE OR REPLACE FUNCTION public._crm_contato_ultimos(p_contato uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_object_agg(x.tipo, jsonb_build_object('status', x.status, 'canal', x.canal, 'erro', x.erro,
           'em', coalesce(x.concluido_em, x.criado_em))), '{}'::jsonb)
    FROM (SELECT DISTINCT ON (d.tipo) d.tipo, d.status, d.canal, d.erro, d.concluido_em, d.criado_em
            FROM public.crm_disparos d
           WHERE d.contato_id = p_contato
             AND EXISTS (SELECT 1 FROM public.crm_contatos c WHERE c.id = d.contato_id AND c.empresa_id = public.fin_rpc_empresa(c.empresa_id))
           ORDER BY d.tipo, d.criado_em DESC) x;
$$;

-- Cargos já usados na empresa, para o seletor sugerir além da lista de fábrica.
CREATE OR REPLACE FUNCTION public.fn_crm_cargos(p_empresa_id uuid DEFAULT NULL) RETURNS TABLE (cargo text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
BEGIN
  IF v IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT DISTINCT btrim(c.cargo) FROM public.crm_contatos c WHERE c.empresa_id = v ORDER BY 1;
END $$;

-- Grava o contato com as regras num só lugar (a política da tabela confere empresa e cliente).
CREATE OR REPLACE FUNCTION public.fn_crm_contato_salvar(p_empresa_id uuid, p_cliente_id uuid, p_id uuid, p_dados jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v uuid := public.fin_rpc_empresa(p_empresa_id);
  hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  fone text := nullif(regexp_replace(coalesce(p_dados ->> 'telefone', ''), '\D', '', 'g'), '');
  mail text := nullif(lower(btrim(coalesce(p_dados ->> 'email', ''))), '');
  nasc date := nullif(p_dados ->> 'data_nascimento', '')::date;
  aniv boolean := coalesce((p_dados ->> 'aniversario_ativo')::boolean, false);
  rel boolean := coalesce((p_dados ->> 'relacionamento_ativo')::boolean, false);
  dias int := coalesce((p_dados ->> 'relacionamento_dias')::int, 90);
  v_canal text := coalesce(nullif(p_dados ->> 'canal', ''), 'auto');
  v_principal boolean := coalesce((p_dados ->> 'principal')::boolean, false);
  v_ativo boolean := coalesce((p_dados ->> 'ativo')::boolean, true);
  atual public.crm_contatos; r uuid;
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE = '42501'; END IF;
  IF char_length(btrim(coalesce(p_dados ->> 'nome', ''))) < 2 THEN RAISE EXCEPTION 'Informe o nome do contato.'; END IF;
  IF fone IS NOT NULL AND char_length(fone) NOT BETWEEN 10 AND 15 THEN RAISE EXCEPTION 'Telefone incompleto.'; END IF;
  IF mail IS NOT NULL AND mail !~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' THEN RAISE EXCEPTION 'E-mail inválido.'; END IF;
  IF nasc IS NOT NULL AND (nasc > hoje OR nasc < date '1900-01-01') THEN RAISE EXCEPTION 'Data de nascimento inválida.'; END IF;
  IF dias NOT BETWEEN 7 AND 730 THEN RAISE EXCEPTION 'Informe a frequência entre 7 e 730 dias.'; END IF;
  IF v_canal NOT IN ('auto', 'whatsapp', 'email') THEN RAISE EXCEPTION 'Canal inválido.'; END IF;
  IF aniv AND nasc IS NULL THEN RAISE EXCEPTION 'Informe a data de nascimento para enviar a mensagem de aniversário.'; END IF;
  IF (aniv OR rel) AND fone IS NULL AND mail IS NULL THEN RAISE EXCEPTION 'Informe telefone ou e-mail para as mensagens automáticas.'; END IF;
  IF (aniv OR rel) AND v_canal = 'whatsapp' AND fone IS NULL THEN RAISE EXCEPTION 'Informe o telefone para enviar por WhatsApp.'; END IF;
  IF (aniv OR rel) AND v_canal = 'email' AND mail IS NULL THEN RAISE EXCEPTION 'Informe o e-mail para enviar por e-mail.'; END IF;
  IF char_length(coalesce(p_dados ->> 'aniversario_mensagem', '')) > 1000 OR char_length(coalesce(p_dados ->> 'relacionamento_mensagem', '')) > 1000 THEN
    RAISE EXCEPTION 'A mensagem pode ter até 1000 caracteres.';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO atual FROM public.crm_contatos c WHERE c.id = p_id AND c.empresa_id = v AND c.cliente_id = p_cliente_id;
    IF atual.id IS NULL THEN RAISE EXCEPTION 'Contato não encontrado.' USING ERRCODE = '42501'; END IF;
  END IF;
  IF v_principal THEN
    UPDATE public.crm_contatos x SET principal = false
     WHERE x.empresa_id = v AND x.cliente_id = p_cliente_id AND x.principal AND x.id IS DISTINCT FROM p_id;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.crm_contatos (empresa_id, cliente_id, nome, cargo, telefone, email, principal, data_nascimento, canal,
      aniversario_ativo, aniversario_mensagem, relacionamento_ativo, relacionamento_mensagem, relacionamento_dias,
      relacionamento_desde, observacao, ativo, criado_por)
    VALUES (v, p_cliente_id, btrim(p_dados ->> 'nome'), coalesce(nullif(btrim(p_dados ->> 'cargo'), ''), 'Outro'), fone, mail, v_principal, nasc, v_canal,
      aniv, nullif(btrim(p_dados ->> 'aniversario_mensagem'), ''), rel, nullif(btrim(p_dados ->> 'relacionamento_mensagem'), ''), dias,
      CASE WHEN rel THEN hoje END, nullif(btrim(p_dados ->> 'observacao'), ''), v_ativo, auth.uid())
    RETURNING crm_contatos.id INTO r;
  ELSE
    -- Ligar o relacionamento (de novo) recomeça a contagem hoje; mudar só a frequência preserva o último envio.
    UPDATE public.crm_contatos SET
      nome = btrim(p_dados ->> 'nome'), cargo = coalesce(nullif(btrim(p_dados ->> 'cargo'), ''), 'Outro'),
      telefone = fone, email = mail, principal = v_principal, data_nascimento = nasc, canal = v_canal,
      aniversario_ativo = aniv, aniversario_mensagem = nullif(btrim(p_dados ->> 'aniversario_mensagem'), ''),
      relacionamento_ativo = rel, relacionamento_mensagem = nullif(btrim(p_dados ->> 'relacionamento_mensagem'), ''),
      relacionamento_dias = dias,
      relacionamento_desde = CASE WHEN rel AND NOT atual.relacionamento_ativo THEN hoje WHEN rel THEN coalesce(atual.relacionamento_desde, hoje) ELSE atual.relacionamento_desde END,
      relacionamento_ultimo_em = CASE WHEN rel AND NOT atual.relacionamento_ativo THEN NULL ELSE atual.relacionamento_ultimo_em END,
      observacao = nullif(btrim(p_dados ->> 'observacao'), ''), ativo = v_ativo, updated_at = now()
    WHERE crm_contatos.id = p_id RETURNING crm_contatos.id INTO r;
  END IF;
  IF r IS NULL THEN RAISE EXCEPTION 'Contato não gravado: confira seu acesso a este cliente.' USING ERRCODE = '42501'; END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.fn_crm_contato_excluir(p_empresa_id uuid, p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id); n int;
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.crm_contatos c WHERE c.id = p_id AND c.empresa_id = v;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Contato não encontrado.' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.fn_crm_contatos(uuid, uuid), public.fn_crm_cargos(uuid), public._crm_contato_ultimos(uuid),
  public.fn_crm_contato_salvar(uuid, uuid, uuid, jsonb), public.fn_crm_contato_excluir(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_crm_contatos(uuid, uuid), public.fn_crm_cargos(uuid), public._crm_contato_ultimos(uuid),
  public.fn_crm_contato_salvar(uuid, uuid, uuid, jsonb), public.fn_crm_contato_excluir(uuid, uuid) TO authenticated;

-- 5) Agenda: cria as tentativas do dia e aciona o serviço. Aniversário sai no dia; relacionamento, de segunda a sexta.
CREATE OR REPLACE FUNCTION public.crm_disparos_preparar(p_agora timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  hoje date := (p_agora AT TIME ZONE 'America/Sao_Paulo')::date;
  hora int := extract(hour FROM p_agora AT TIME ZONE 'America/Sao_Paulo');
  n int := 0; m int := 0; a record;
BEGIN
  UPDATE public.crm_disparos SET status = 'incerto', erro = 'Envio sem confirmação. Não reenviado automaticamente.', concluido_em = now()
   WHERE status = 'enviando' AND iniciado_em < now() - interval '10 minutes';
  -- Tentativa incerta conta como contato feito: a próxima só depois do intervalo.
  UPDATE public.crm_contatos c SET relacionamento_ultimo_em = d.referencia
    FROM public.crm_disparos d
   WHERE d.contato_id = c.id AND d.tipo = 'relacionamento' AND d.status = 'incerto'
     AND (c.relacionamento_ultimo_em IS NULL OR c.relacionamento_ultimo_em < d.referencia);

  -- Tentativa de outro dia que não saiu não é enviada depois (nada de parabéns atrasado nem mensagens acumuladas).
  UPDATE public.crm_disparos SET status = 'cancelado', erro = 'Tentativa vencida: não enviada no dia previsto.', concluido_em = now()
   WHERE status = 'pendente' AND referencia < hoje;

  INSERT INTO public.crm_disparos (empresa_id, cliente_id, contato_id, tipo, referencia)
  SELECT c.empresa_id, c.cliente_id, c.id, 'aniversario', hoje
    FROM public.crm_contatos c
    JOIN public.empresas e ON e.id = c.cliente_id
    LEFT JOIN public.crm_regua r ON r.empresa_id = c.empresa_id
   WHERE c.ativo AND c.aniversario_ativo AND coalesce(r.ativo, true)
     AND hora >= coalesce(r.hora_envio, 9) AND hora < 20
     AND coalesce(to_jsonb(e) ->> 'status', 'true') <> 'false'
     AND public.crm_aniversario_em(c.data_nascimento, hoje)
  ON CONFLICT (contato_id, tipo, referencia) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;

  -- Três falhas seguidas depois da última alteração do contato suspendem as tentativas até o cadastro ser corrigido.
  INSERT INTO public.crm_disparos (empresa_id, cliente_id, contato_id, tipo, referencia)
  SELECT c.empresa_id, c.cliente_id, c.id, 'relacionamento', hoje
    FROM public.crm_contatos c
    JOIN public.empresas e ON e.id = c.cliente_id
    LEFT JOIN public.crm_regua r ON r.empresa_id = c.empresa_id
   WHERE c.ativo AND c.relacionamento_ativo AND coalesce(r.ativo, true)
     AND hora >= coalesce(r.hora_envio, 9) AND hora < 20
     AND extract(isodow FROM hoje) < 6
     AND coalesce(to_jsonb(e) ->> 'status', 'true') <> 'false'
     AND public.crm_relacionamento_proximo(c.relacionamento_desde, c.relacionamento_ultimo_em, c.relacionamento_dias) <= hoje
     AND (SELECT count(*) FROM public.crm_disparos d
           WHERE d.contato_id = c.id AND d.tipo = 'relacionamento' AND d.status = 'falhou' AND d.criado_em > c.updated_at) < 3
  ON CONFLICT (contato_id, tipo, referencia) DO NOTHING;
  GET DIAGNOSTICS m = ROW_COUNT;

  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN RETURN n + m; END IF;
  FOR a IN SELECT d.id, d.token FROM public.crm_disparos d
            WHERE d.status = 'pendente' AND d.tentativas < 3
              AND (d.solicitado_em IS NULL OR d.solicitado_em < now() - interval '5 minutes')
            ORDER BY d.solicitado_em NULLS FIRST, d.criado_em LIMIT 30 FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      PERFORM net.http_post(url := 'https://kvzxnubbdsbfqzcrrwmg.supabase.co/functions/v1/cobranca-regua',
        headers := '{"Content-Type":"application/json"}'::jsonb,
        body := jsonb_build_object('acao', 'crm_disparo', 'token', a.token), timeout_milliseconds := 20000);
      UPDATE public.crm_disparos SET solicitado_em = now(), tentativas = tentativas + 1 WHERE id = a.id;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.crm_disparos SET solicitado_em = now(), tentativas = tentativas + 1, erro = 'Não foi possível acionar o serviço de envio.' WHERE id = a.id;
    END;
  END LOOP;
  UPDATE public.crm_disparos SET status = 'falhou', erro = 'O serviço de envio não confirmou a reserva após três chamadas. Confira a instalação.', concluido_em = now()
   WHERE status = 'pendente' AND tentativas >= 3 AND solicitado_em < now() - interval '5 minutes';
  RETURN n + m;
END $$;

-- Reserva única (somente service_role): confere de novo as chaves, escolhe o canal e monta o texto.
DROP FUNCTION IF EXISTS public.crm_disparo_reservar(uuid);
CREATE OR REPLACE FUNCTION public.crm_disparo_reservar(p_token uuid, p_agora timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.crm_disparos; c public.crm_contatos; r public.crm_regua; emp jsonb; cli jsonb;
  fone text; mail text; v_canal text; v_destino text; modelo text; msg text; nome_emp text; nome_cli text; ligado boolean;
BEGIN
  SELECT * INTO d FROM public.crm_disparos x WHERE x.token = p_token FOR UPDATE;
  IF d.id IS NULL OR d.status <> 'pendente' THEN RETURN NULL; END IF;
  IF d.referencia < (p_agora AT TIME ZONE 'America/Sao_Paulo')::date THEN
    UPDATE public.crm_disparos SET status = 'cancelado', erro = 'Tentativa vencida: não enviada no dia previsto.', concluido_em = now() WHERE id = d.id;
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.crm_contatos x WHERE x.id = d.contato_id;
  SELECT * INTO r FROM public.crm_regua x WHERE x.empresa_id = d.empresa_id;
  SELECT to_jsonb(x) INTO emp FROM public.empresas x WHERE x.id = d.empresa_id;
  SELECT to_jsonb(x) INTO cli FROM public.empresas x WHERE x.id = d.cliente_id;
  ligado := c.id IS NOT NULL AND c.ativo AND coalesce(r.ativo, true) AND coalesce(cli ->> 'status', 'true') <> 'false'
    AND CASE d.tipo WHEN 'aniversario' THEN c.aniversario_ativo ELSE c.relacionamento_ativo END;
  IF NOT coalesce(ligado, false) THEN
    UPDATE public.crm_disparos SET status = 'cancelado', erro = 'Mensagem desligada antes do envio.', concluido_em = now() WHERE id = d.id;
    RETURN NULL;
  END IF;
  fone := nullif(regexp_replace(coalesce(c.telefone, ''), '\D', '', 'g'), '');
  mail := nullif(lower(btrim(coalesce(c.email, ''))), '');
  v_canal := CASE c.canal WHEN 'whatsapp' THEN CASE WHEN fone IS NOT NULL THEN 'whatsapp' END
                        WHEN 'email' THEN CASE WHEN mail IS NOT NULL THEN 'email' END
                        ELSE CASE WHEN fone IS NOT NULL THEN 'whatsapp' WHEN mail IS NOT NULL THEN 'email' END END;
  IF v_canal IS NULL THEN
    UPDATE public.crm_disparos SET status = 'falhou', erro = 'Contato sem telefone ou e-mail para o canal escolhido.', concluido_em = now() WHERE id = d.id;
    RETURN NULL;
  END IF;
  v_destino := CASE v_canal WHEN 'whatsapp' THEN fone ELSE mail END;
  nome_emp := coalesce(nullif(emp ->> 'titulo', ''), nullif(emp ->> 'nome_fantasia', ''), nullif(emp ->> 'nome', ''), emp ->> 'razao_social', '');
  nome_cli := coalesce(nullif(cli ->> 'nome_fantasia', ''), nullif(cli ->> 'titulo', ''), nullif(cli ->> 'nome', ''), cli ->> 'razao_social', '');
  modelo := CASE d.tipo
    WHEN 'aniversario' THEN coalesce(nullif(btrim(c.aniversario_mensagem), ''), nullif(btrim(r.aniversario_mensagem), ''), public.crm_mensagem_padrao('aniversario'))
    ELSE coalesce(nullif(btrim(c.relacionamento_mensagem), ''), nullif(btrim(r.relacionamento_mensagem), ''), public.crm_mensagem_padrao('relacionamento')) END;
  msg := replace(replace(replace(replace(modelo, '{nome_completo}', btrim(c.nome)), '{nome}', split_part(btrim(c.nome), ' ', 1)),
                 '{empresa}', nome_emp), '{cliente}', nome_cli);
  UPDATE public.crm_disparos SET status = 'enviando', iniciado_em = now(), erro = NULL, canal = v_canal,
         destino = v_destino, mensagem = msg WHERE id = d.id;
  RETURN jsonb_build_object('tipo', d.tipo, 'canal', v_canal, 'destino', v_destino, 'mensagem', msg, 'empresa_id', d.empresa_id,
    'empresa', emp, 'nome', split_part(btrim(c.nome), ' ', 1), 'cliente', nome_cli);
END $$;

-- Resultado do envio: aceito/incerto contam como contato feito e entram na linha do tempo do cliente.
CREATE OR REPLACE FUNCTION public.crm_disparo_finalizar(p_token uuid, p_status text, p_erro text DEFAULT NULL, p_provedor_id text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.crm_disparos; c public.crm_contatos;
BEGIN
  IF p_status NOT IN ('aceito', 'falhou', 'incerto') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
  UPDATE public.crm_disparos SET status = p_status, erro = left(p_erro, 500), provedor_id = left(p_provedor_id, 200), concluido_em = now()
   WHERE token = p_token AND status = 'enviando' RETURNING * INTO d;
  IF d.id IS NULL OR p_status = 'falhou' THEN RETURN; END IF;
  SELECT * INTO c FROM public.crm_contatos x WHERE x.id = d.contato_id;
  IF d.tipo = 'relacionamento' THEN
    UPDATE public.crm_contatos SET relacionamento_ultimo_em = d.referencia WHERE id = d.contato_id;
  END IF;
  IF to_regclass('public.crm_interacoes') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.crm_interacoes (empresa_id, cliente_id, tipo, texto, origem)
      VALUES (d.empresa_id, d.cliente_id, d.canal,
        'Mensagem automática de ' || CASE d.tipo WHEN 'aniversario' THEN 'aniversário' ELSE 'relacionamento' END ||
        ' para ' || coalesce(c.nome, 'contato') || coalesce(' (' || c.cargo || ')', '') ||
        CASE WHEN p_status = 'incerto' THEN ' — sem confirmação do envio.' ELSE ' — aceita para envio.' END ||
        E'\n\n' || coalesce(d.mensagem, ''), 'sistema');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.crm_disparos_preparar(timestamptz), public.crm_disparo_reservar(uuid, timestamptz),
  public.crm_disparo_finalizar(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_disparos_preparar(timestamptz), public.crm_disparo_reservar(uuid, timestamptz),
  public.crm_disparo_finalizar(uuid, text, text, text) TO service_role;

-- Reaplicável e sem tocar outros agendamentos.
DO $$ BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'crm-disparos') THEN
      PERFORM cron.schedule('crm-disparos', '*/15 * * * *', 'select public.crm_disparos_preparar()');
    END IF;
  END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
