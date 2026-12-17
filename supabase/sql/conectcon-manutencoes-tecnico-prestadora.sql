-- ConectCon · Manutenções · técnico apontado, quem registrou e ordens da prestadora no condomínio (reaplicável)
-- Rode DEPOIS de atendeai-manutencoes.sql, -fase2, -fase3, atendeai-condominios-manutencoes.sql
-- e atendeai-condominios-gestao-unificada.sql.
--  1. Técnico que executa (tecnico_usuario_id e/ou tecnico_nome) separado de quem registrou
--     (criado_por / criado_por_nome), gravado pelo banco em toda forma de criar a ordem ou o plano.
--  2. A ordem criada pela prestadora para um cliente condomínio aparece em Condomínios → Manutenções
--     como "Realizada por <empresa>", só para consulta; o registro continua sendo da prestadora.
-- Não altera nenhuma ordem existente além de copiar o nome do técnico já apontado.
BEGIN;

ALTER TABLE public.manutencao_os
  ADD COLUMN IF NOT EXISTS tecnico_nome text,
  ADD COLUMN IF NOT EXISTS criado_por uuid,
  ADD COLUMN IF NOT EXISTS criado_por_nome text;
ALTER TABLE public.manutencao_planos
  ADD COLUMN IF NOT EXISTS tecnico_nome text,
  ADD COLUMN IF NOT EXISTS criado_por uuid,
  ADD COLUMN IF NOT EXISTS criado_por_nome text;
CREATE INDEX IF NOT EXISTS manut_os_parceiro_idx ON public.manutencao_os(parceiro_id, data_prevista);

-- Nome do usuário do sistema (cadastros antigos usam nome_completo).
CREATE OR REPLACE FUNCTION public.manut_nome_usuario(p_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT nullif(btrim(coalesce(to_jsonb(u)->>'nome', to_jsonb(u)->>'nome_completo', to_jsonb(u)->>'email', '')), '')
    FROM public.usuarios u WHERE p_id IS NOT NULL AND u.id::text = p_id LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.manut_nome_usuario(text) FROM PUBLIC, anon, authenticated;

-- Ordens antigas: só o nome do técnico já apontado. Quem registrou não é deduzido.
UPDATE public.manutencao_os o SET tecnico_nome = public.manut_nome_usuario(o.tecnico_usuario_id::text)
 WHERE o.tecnico_nome IS NULL AND o.tecnico_usuario_id IS NOT NULL;
UPDATE public.manutencao_planos p SET tecnico_nome = public.manut_nome_usuario(p.tecnico_usuario_id::text)
 WHERE p.tecnico_nome IS NULL AND p.tecnico_usuario_id IS NOT NULL;

-- Autoria: o banco grava quem registrou (nunca o navegador) e mantém o nome do técnico coerente.
CREATE OR REPLACE FUNCTION public.manut_registro_autoria() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_nome text; v_plano uuid; p jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT u.id, nullif(btrim(coalesce(to_jsonb(u)->>'nome', to_jsonb(u)->>'nome_completo', to_jsonb(u)->>'email', '')), '')
      INTO v_id, v_nome
      FROM public.usuarios u
     WHERE auth.uid() IS NOT NULL AND (u.id = auth.uid() OR lower(u.email) = lower(auth.jwt()->>'email'))
     ORDER BY (u.id = auth.uid()) DESC LIMIT 1;
    NEW.criado_por := v_id; NEW.criado_por_nome := v_nome;
    IF TG_TABLE_NAME = 'manutencao_os' THEN
      v_plano := nullif(to_jsonb(NEW)->>'plano_id', '')::uuid;
      IF v_plano IS NOT NULL THEN
        -- Ordem gerada por plano preventivo: quem registrou é quem montou o plano, não quem abriu a tela.
        SELECT to_jsonb(pl) INTO p FROM public.manutencao_planos pl WHERE pl.id = v_plano;
        NEW.criado_por := nullif(p->>'criado_por', '')::uuid; NEW.criado_por_nome := p->>'criado_por_nome';
        IF NEW.tecnico_usuario_id IS NULL AND nullif(btrim(coalesce(NEW.tecnico_nome, '')), '') IS NULL THEN
          NEW.tecnico_usuario_id := nullif(p->>'tecnico_usuario_id', '')::uuid; NEW.tecnico_nome := p->>'tecnico_nome';
        END IF;
      END IF;
    END IF;
  ELSE
    NEW.criado_por := OLD.criado_por; NEW.criado_por_nome := OLD.criado_por_nome;
    -- Técnico do sistema retirado sem informar outro nome: não deixa o nome antigo na ordem.
    IF OLD.tecnico_usuario_id IS NOT NULL AND NEW.tecnico_usuario_id IS NULL AND NEW.tecnico_nome IS NOT DISTINCT FROM OLD.tecnico_nome THEN
      NEW.tecnico_nome := NULL;
    END IF;
  END IF;
  IF NEW.tecnico_usuario_id IS NOT NULL THEN
    NEW.tecnico_nome := coalesce(public.manut_nome_usuario(NEW.tecnico_usuario_id::text), nullif(btrim(coalesce(NEW.tecnico_nome, '')), ''));
  ELSE
    NEW.tecnico_nome := nullif(btrim(left(coalesce(NEW.tecnico_nome, ''), 120)), '');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.manut_registro_autoria() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS manut_os_autoria ON public.manutencao_os;
CREATE TRIGGER manut_os_autoria BEFORE INSERT OR UPDATE ON public.manutencao_os
  FOR EACH ROW EXECUTE FUNCTION public.manut_registro_autoria();
DROP TRIGGER IF EXISTS manut_planos_autoria ON public.manutencao_planos;
CREATE TRIGGER manut_planos_autoria BEFORE INSERT OR UPDATE ON public.manutencao_planos
  FOR EACH ROW EXECUTE FUNCTION public.manut_registro_autoria();

-- Ordens que outra empresa (prestadora) abriu para este condomínio como cliente.
-- Só leitura, só para quem gere as manutenções do condomínio; a ordem continua sendo da prestadora.
CREATE OR REPLACE FUNCTION public.cond_manutencoes_prestadoras(p_condominio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  IF p_condominio IS NULL OR NOT coalesce(public.cond_gestao_autoriza(p_condominio, '/condominios/manutencoes', 'read'), false) THEN
    RAISE EXCEPTION 'Sem permissão nas manutenções deste condomínio.';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.data_prevista DESC NULLS LAST), '[]'::jsonb) INTO r FROM (
    SELECT o.id, o.numero, o.tipo, o.prioridade, o.status, o.equipamento, o.local, o.descricao,
           o.data_prevista, o.iniciado_em, o.concluido_em, o.checklist, o.observacoes, o.token, o.created_at,
           o.tecnico_nome, o.criado_por_nome, o.empresa_id AS prestadora_id,
           coalesce(nullif(btrim(e.titulo), ''), e.nome) AS prestadora_nome
      FROM public.manutencao_os o
      JOIN public.empresas e ON e.id = o.empresa_id
     WHERE o.empresa_id <> p_condominio AND o.status <> 'cancelada'
       -- Só quando o cliente da ordem é o próprio cadastro do condomínio. O CNPJ não serve de vínculo:
       -- o síndico pode editá-lo e passaria a ler ordens de outro cliente.
       AND o.parceiro_id = p_condominio
     ORDER BY o.data_prevista DESC NULLS LAST LIMIT 300) x;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.cond_manutencoes_prestadoras(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cond_manutencoes_prestadoras(uuid) TO authenticated;

-- Relatório público da ordem: mostra o técnico apontado (inclusive externo) e quem registrou.
CREATE OR REPLACE FUNCTION public.obter_os_publica(_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v public.manutencao_os;
BEGIN
  SELECT * INTO v FROM public.manutencao_os WHERE token = _token;
  IF NOT FOUND OR v.status = 'cancelada' THEN RETURN jsonb_build_object('encontrado', false); END IF;
  RETURN jsonb_build_object(
    'encontrado', true,
    'os', jsonb_build_object(
      'numero', v.numero, 'tipo', v.tipo, 'prioridade', v.prioridade, 'status', v.status,
      'equipamento', v.equipamento, 'local', v.local, 'descricao', v.descricao,
      'data_prevista', v.data_prevista, 'iniciado_em', v.iniciado_em, 'concluido_em', v.concluido_em,
      'checklist', v.checklist, 'anexos', v.anexos, 'observacoes', v.observacoes,
      'assinado_nome', v.assinado_nome, 'assinado_documento', v.assinado_documento,
      'assinatura_img', v.assinatura_img, 'assinado_em', v.assinado_em,
      'criado_por_nome', v.criado_por_nome, 'created_at', v.created_at),
    'empresa', (SELECT jsonb_build_object('nome', COALESCE(e.titulo, e.nome), 'razao_social', e.nome, 'logo', e.logo, 'cnpj', e.cnpj_cpf)
                FROM public.empresas e WHERE e.id = v.empresa_id),
    'cliente', (SELECT jsonb_build_object('nome', COALESCE(p.nome_fantasia, p.razao_social)) FROM public.parceiros p WHERE p.id = v.parceiro_id),
    'tecnico', jsonb_build_object('nome', coalesce(public.manut_nome_usuario(v.tecnico_usuario_id::text), v.tecnico_nome))
  );
END $$;
GRANT EXECUTE ON FUNCTION public.obter_os_publica(uuid) TO anon, authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
