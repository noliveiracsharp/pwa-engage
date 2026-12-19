import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
/** Executa como o usuário (role authenticated, com RLS). */
async function como<T>(u: number | null, q: string, params: unknown[] = []) {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${u === null ? "" : id(u)}',false); ${u === null ? "" : "SET ROLE authenticated;"}`);
  try { return (await db.query<T>(q, params)).rows; } finally { await db.exec("RESET ROLE"); }
}
const nomes = async (u: number) => (await como<{ nome: string }>(u, "SELECT nome FROM sdr_leads ORDER BY nome")).map((r) => r.nome);
const conta = async (u: number, q: string) => Number((await como<{ n: number }>(u, `SELECT count(*)::int n FROM ${q}`))[0]?.n);
// Definição real enviada pelo usuário; mantém o teste independente do arquivo de upload.
const controllerOriginal = `CREATE OR REPLACE FUNCTION public.fn_financeiro_controller(p_empresa_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, tipo text, status text, vencimento date, pago_em date, valor numeric, valor_pago numeric, categoria text, descricao text, parceiro_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_empresa uuid;
  v_limite_pagos date;
BEGIN
  v_empresa := COALESCE(p_empresa_id, public.app_usuario_empresa_id());
  IF v_empresa IS NULL THEN
    RETURN;
  END IF;

  v_limite_pagos := CURRENT_DATE - INTERVAL '24 months';

  RETURN QUERY
  SELECT 
    t.id,
    t.tipo::text,
    t.status::text,
    t.vencimento::date,
    t.pago_em::date,
    COALESCE(t.valor, 0)::numeric,
    COALESCE(t.valor_pago, 0)::numeric,
    t.categoria::text,
    t.descricao::text,
    t.parceiro_id
  FROM public.financeiro_titulos t
  WHERE t.empresa_id = v_empresa
    AND t.status != 'cancelado'
    AND (
      t.status IN ('aberto', 'parcial', 'vencido', 'pendente')
      OR
      (t.status = 'pago' AND t.pago_em >= v_limite_pagos)
    );
END;
$function$
`;
const script = readFileSync("supabase/sql/conectcon-perfil-gestor-financeiro-sdr.sql", "utf8");

// Usuários da empresa 1: 100 Ana (vendas, sem Financeiro), 101 Fábio (Financeiro, sem gestão), 102 Gestora, 103 Master. 104 = outra empresa.
describe("Perfil gestor: relatórios no banco e Radar de Leads", () => {
  beforeAll(async () => {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
      CREATE TABLE perfil(id uuid PRIMARY KEY, descricao text, ordem int, is_gestor boolean);
      CREATE TABLE usuarios(id uuid PRIMARY KEY, empresa_id uuid, nome text, email text, perfil_id uuid, recebe_leads boolean);
      CREATE TABLE funcoes(id uuid PRIMARY KEY, path text, status boolean);
      CREATE TABLE menu(perfil_id uuid, funcoes_id uuid, can_read boolean);
      INSERT INTO perfil VALUES ('${id(10)}','Vendas',2,false),('${id(11)}','Financeiro',2,false),('${id(12)}','Gestão',1,true),('${id(13)}','Master',0,true);
      INSERT INTO usuarios VALUES ('${id(100)}','${id(1)}','Ana','ana@x.com','${id(10)}',true),('${id(101)}','${id(1)}','Fábio','fabio@x.com','${id(11)}',true),
        ('${id(102)}','${id(1)}','Gestora','g@x.com','${id(12)}',true),('${id(103)}','${id(1)}','Master','m@x.com','${id(13)}',true),('${id(104)}','${id(2)}','Outra','o@x.com','${id(10)}',true);
      INSERT INTO funcoes VALUES ('${id(20)}','/financeiro/pagar',true),('${id(21)}','/sdr',true);
      INSERT INTO menu VALUES ('${id(11)}','${id(20)}',true),('${id(10)}','${id(21)}',true),('${id(10)}','${id(20)}',false);
      CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT auth.uid()$$;
      CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid()='${id(103)}'::uuid$$;
      CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NULL OR auth.uid() IN ('${id(102)}'::uuid,'${id(103)}'::uuid)$$;
      CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT empresa_id FROM usuarios WHERE id=auth.uid()$$;
      CREATE FUNCTION app_empresas_leitura() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT ARRAY(SELECT empresa_id FROM usuarios WHERE id=auth.uid())$$;
      CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT CASE WHEN auth.uid() IS NOT NULL AND (p IS NULL OR p = app_usuario_empresa_id() OR app_is_master()) THEN coalesce(p, app_usuario_empresa_id()) END$$;

      CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, tipo text, status text, vencimento date, pago_em date, data_competencia date, valor numeric, valor_pago numeric, categoria text, descricao text, parceiro_id uuid);
      CREATE TABLE financeiro_titulos_itens(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), titulo_id uuid);
      INSERT INTO financeiro_titulos(id,empresa_id,tipo,status,vencimento,valor) VALUES ('${id(700)}','${id(1)}','receber','aberto','2026-12-10',1000);
      INSERT INTO financeiro_titulos_itens(titulo_id) VALUES ('${id(700)}');
      CREATE FUNCTION fn_financeiro_titulos_periodo(p_empresa_id uuid DEFAULT NULL, p_de date DEFAULT NULL, p_ate date DEFAULT NULL)
      RETURNS SETOF financeiro_titulos LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $f$
      DECLARE v uuid := public.fin_rpc_empresa(p_empresa_id);
      BEGIN
        IF v IS NULL OR p_de IS NULL OR p_ate IS NULL THEN RETURN; END IF;
        RETURN QUERY SELECT t.* FROM public.financeiro_titulos t WHERE t.empresa_id = v AND t.vencimento BETWEEN p_de AND p_ate;
      END $f$;
      CREATE FUNCTION fn_financeiro_titulos_itens_periodo(p_empresa_id uuid DEFAULT NULL, p_de date DEFAULT NULL, p_ate date DEFAULT NULL)
      RETURNS SETOF financeiro_titulos_itens LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $f$
        SELECT i.* FROM public.financeiro_titulos_itens i WHERE i.titulo_id IN (SELECT id FROM public.fn_financeiro_titulos_periodo(p_empresa_id, p_de, p_ate));
      $f$;
      CREATE FUNCTION fn_financeiro_fluxo_caixa(p_de date, p_ate date, p_empresa_id uuid DEFAULT NULL)
      RETURNS TABLE (id uuid, valor numeric) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $f$
      DECLARE v_empresa uuid := public.fin_rpc_empresa(p_empresa_id);
      BEGIN
        IF v_empresa IS NULL THEN RETURN; END IF;
        RETURN QUERY SELECT t.id, t.valor FROM public.financeiro_titulos t WHERE t.empresa_id = v_empresa AND t.vencimento BETWEEN p_de AND p_ate;
      END $f$;

      CREATE TABLE parceiros(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, razao_social text, nome_fantasia text, email text, telefone text, is_cliente boolean);
      CREATE TABLE orcamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, parceiro_id uuid, usuario_id uuid, created_at timestamptz DEFAULT now(), origem_lead text);
      CREATE TABLE sdr_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL, nome text NOT NULL, segmento text, telefone text, whatsapp text, email text, site text,
        endereco text, cidade text, uf text, origem text, origem_ref text, status text NOT NULL DEFAULT 'novo', cadencia_ativa boolean DEFAULT false, orcamento_id uuid, updated_at timestamptz);
      CREATE UNIQUE INDEX sdr_leads_empresa_ref ON sdr_leads (empresa_id, origem_ref) WHERE origem_ref IS NOT NULL;
      CREATE TABLE sdr_cadencia_config(empresa_id uuid PRIMARY KEY, limite_diario int);
      CREATE TABLE sdr_config(empresa_id uuid PRIMARY KEY, nome_agente text);
      INSERT INTO sdr_cadencia_config VALUES ('${id(1)}',30);
      INSERT INTO sdr_leads(id,empresa_id,nome,origem_ref) VALUES ('${id(800)}','${id(1)}','Antigo sem dono','ref-antigo'),('${id(801)}','${id(2)}','Outra empresa','ref-outra');
      CREATE FUNCTION sdr_converter_lead(p_lead uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
      DECLARE l public.sdr_leads;
      BEGIN
        SELECT * INTO l FROM public.sdr_leads WHERE id = p_lead;
        IF l.id IS NULL OR NOT (l.empresa_id = ANY (public.app_empresas_leitura())) THEN
          RAISE EXCEPTION 'lead nao encontrado';
        END IF;
        UPDATE public.sdr_leads SET status = 'convertido' WHERE id = l.id;
        RETURN jsonb_build_object('ok', true);
      END $f$;
      GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
      GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated,service_role;
    `);
    for (const t of ["sdr_leads", "sdr_cadencia_config", "sdr_config"]) {
      await db.exec(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;
        CREATE POLICY empresa ON ${t} FOR ALL TO authenticated USING (empresa_id = ANY (app_empresas_leitura())) WITH CHECK (empresa_id = ANY (app_empresas_leitura()));`);
    }
    await db.exec(controllerOriginal);
    await db.exec(script); await db.exec(script); // reaplicável
  }, 60000);
  afterAll(() => db.close());

  const periodo = "(NULL,'2026-12-01','2026-12-31')";
  it("relatórios da empresa só respondem à gestão", async () => {
    expect(await conta(100, `fn_financeiro_titulos_periodo${periodo}`)).toBe(0);
    expect(await conta(101, `fn_financeiro_titulos_periodo${periodo}`)).toBe(0);
    expect(await conta(100, `fn_financeiro_titulos_itens_periodo${periodo}`)).toBe(0);
    expect(await conta(102, `fn_financeiro_titulos_periodo${periodo}`)).toBe(1);
    expect(await conta(102, `fn_financeiro_titulos_itens_periodo${periodo}`)).toBe(1);
    expect(await conta(103, `fn_financeiro_titulos_periodo${periodo}`)).toBe(1);
  });

  it("fluxo de caixa segue aberto a quem lê o Financeiro e fechado a quem não lê", async () => {
    const fluxo = "fn_financeiro_fluxo_caixa('2026-12-01','2026-12-31')";
    expect(await conta(100, fluxo)).toBe(0);
    expect(await conta(101, fluxo)).toBe(1);
    expect(await conta(102, fluxo)).toBe(1);
  });

  it("controller instalado preserva a definição exceto pela seleção autorizada de empresa", async () => {
    const original = new PGlite();
    try {
      await original.exec(controllerOriginal);
      const query = "SELECT pg_get_functiondef('fn_financeiro_controller(uuid)'::regprocedure) AS fonte";
      const antes = (await original.query<{ fonte: string }>(query)).rows[0]?.fonte;
      const depois = (await db.query<{ fonte: string }>(query)).rows[0]?.fonte;
      expect(antes).toBeDefined();
      expect(depois).toBe(antes?.replace(
        "v_empresa := COALESCE(p_empresa_id, public.app_usuario_empresa_id());",
        "v_empresa := public.fin_rpc_empresa_financeiro(p_empresa_id);",
      ));
    } finally { await original.close(); }
  });

  it("controller permite gestão e Financeiro, mas não consulta anônima nem outra empresa não autorizada", async () => {
    expect(await conta(100, "fn_financeiro_controller(NULL)")).toBe(0);
    expect(await conta(101, "fn_financeiro_controller(NULL)")).toBe(1);
    expect(await conta(102, "fn_financeiro_controller(NULL)")).toBe(1);
    expect(await conta(103, "fn_financeiro_controller(NULL)")).toBe(1);
    expect(await conta(101, `fn_financeiro_controller('${id(2)}')`)).toBe(0);
    expect((await como(null, "SELECT id FROM fn_financeiro_controller(NULL)")).length).toBe(0);
  });

  it("controller mantém pagos recentes e parciais e exclui cancelados e pagos antigos sem mudar registros", async () => {
    await db.exec(`INSERT INTO financeiro_titulos(id,empresa_id,tipo,status,pago_em,valor,valor_pago) VALUES
      ('${id(710)}','${id(1)}','receber','pago',CURRENT_DATE,250,250),
      ('${id(711)}','${id(1)}','receber','pago',CURRENT_DATE - INTERVAL '25 months',300,300),
      ('${id(712)}','${id(1)}','receber','cancelado',NULL,400,0),
      ('${id(713)}','${id(1)}','receber','parcial',NULL,500,100)`);
    try {
      const rows = await como<{ id: string; valor_pago: string }>(101, "SELECT id, valor_pago FROM fn_financeiro_controller(NULL) ORDER BY id");
      expect(rows.map((r) => r.id)).toEqual([id(700), id(710), id(713)]);
      expect(Number(rows.find((r) => r.id === id(713))?.valor_pago)).toBe(100);
      await db.exec(script);
      expect((await db.query<{ n: number }>("SELECT count(*)::int n FROM financeiro_titulos")).rows[0]?.n).toBe(5);
    } finally { await db.exec(`DELETE FROM financeiro_titulos WHERE id IN ('${id(710)}','${id(711)}','${id(712)}','${id(713)}')`); }
  });

  it("lead colocado na fila pelo colaborador nasce com ele; os sem dono ficam com a gestão", async () => {
    const r = await como<{ r: { adicionados: number; ja_na_fila: number } }>(100, "SELECT sdr_leads_adicionar($1,$2) r",
      [id(1), [{ nome: "Lead da Ana", origem_ref: "ref-ana" }, { nome: "Repetido", origem_ref: "ref-antigo" }]]);
    expect(r[0]?.r).toEqual({ adicionados: 1, ja_na_fila: 1 });
    expect(await nomes(100)).toEqual(["Lead da Ana"]);
    expect(await nomes(101)).toEqual([]);
    expect(await nomes(102)).toEqual(["Antigo sem dono", "Lead da Ana"]);
    const dono = await como<{ responsavel_id: string; criado_por: string }>(102, "SELECT responsavel_id, criado_por FROM sdr_leads WHERE nome='Lead da Ana'");
    expect(dono[0]).toEqual({ responsavel_id: id(100), criado_por: id(100) });
    await expect(como(100, "SELECT sdr_leads_adicionar($1,$2)", [id(2), [{ nome: "x", origem_ref: "y" }]])).rejects.toThrow(/não autorizada/);
  });

  it("colaborador não se apropria nem repassa lead; a gestão distribui dentro da empresa", async () => {
    await como(100, `UPDATE sdr_leads SET responsavel_id='${id(100)}' WHERE id='${id(800)}'`);
    expect(await nomes(100)).toEqual(["Lead da Ana"]);
    await expect(como(100, `UPDATE sdr_leads SET responsavel_id='${id(101)}' WHERE nome='Lead da Ana'`)).rejects.toThrow(/perfil de gestão/);
    await como(100, "UPDATE sdr_leads SET status='contatado' WHERE nome='Lead da Ana'");
    await expect(como(102, `UPDATE sdr_leads SET responsavel_id='${id(104)}' WHERE id='${id(800)}'`)).rejects.toThrow(/desta empresa/);
    await como(102, `UPDATE sdr_leads SET responsavel_id='${id(101)}' WHERE id='${id(800)}'`);
    expect(await nomes(101)).toEqual(["Antigo sem dono"]);
  });

  it("enviar ao CRM só vale para o lead que a pessoa enxerga", async () => {
    await expect(como(100, `SELECT sdr_converter_lead('${id(800)}')`)).rejects.toThrow(/lead nao encontrado/);
    await como(101, `SELECT sdr_converter_lead('${id(800)}')`);
    const st = await como<{ status: string }>(102, `SELECT status FROM sdr_leads WHERE id='${id(800)}'`);
    expect(st[0]?.status).toBe("convertido");
  });

  it("só a gestão altera a sequência de abordagem; todos leem", async () => {
    expect(await conta(100, "sdr_cadencia_config")).toBe(1);
    await como(100, "UPDATE sdr_cadencia_config SET limite_diario=99");
    expect((await como<{ limite_diario: number }>(102, "SELECT limite_diario FROM sdr_cadencia_config"))[0]?.limite_diario).toBe(30);
    await como(102, "UPDATE sdr_cadencia_config SET limite_diario=50");
    expect((await como<{ limite_diario: number }>(100, "SELECT limite_diario FROM sdr_cadencia_config"))[0]?.limite_diario).toBe(50);
    await expect(como(100, `INSERT INTO sdr_config VALUES ('${id(1)}','SDR')`)).rejects.toThrow();
  });

  it("automação do servidor continua gravando e lendo tudo", async () => {
    await como(null, `INSERT INTO sdr_leads(empresa_id,nome,origem_ref) VALUES ('${id(1)}','Da busca automática','ref-auto')`);
    const r = await como<{ responsavel_id: string | null }>(null, "SELECT responsavel_id FROM sdr_leads WHERE origem_ref='ref-auto'");
    expect(r[0]?.responsavel_id).toBeNull();
    expect(await nomes(100)).toEqual(["Lead da Ana"]);
  });

  it("uma versão desconhecida do controller continua interrompendo o script sem sobrescrever a função", async () => {
    await db.exec(controllerOriginal.replace(
      "v_empresa := COALESCE(p_empresa_id, public.app_usuario_empresa_id());",
      "v_empresa := p_empresa_id;",
    ));
    try {
      await expect(db.exec(script)).rejects.toThrow(/fn_financeiro_controller está diferente do esperado/);
      await db.exec("ROLLBACK");
      const fonte = (await db.query<{ fonte: string }>(
        "SELECT pg_get_functiondef('fn_financeiro_controller(uuid)'::regprocedure) AS fonte",
      )).rows[0]?.fonte;
      expect(fonte).toContain("v_empresa := p_empresa_id;");
      expect(fonte).not.toContain("v_empresa := public.fin_rpc_empresa_financeiro(p_empresa_id);");
    } finally {
      await db.exec("ROLLBACK");
      await db.exec(controllerOriginal);
      await db.exec(script);
    }
  });
});
