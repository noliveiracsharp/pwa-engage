import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const emp = "00000000-0000-0000-0000-0000000000e1", cli = "00000000-0000-0000-0000-0000000000c1";
const oculto = "00000000-0000-0000-0000-0000000000c2", etapa = "00000000-0000-0000-0000-0000000000a1";
const sql = readFileSync(new URL("../../supabase/sql/conectcon-crm-consolidado.sql", import.meta.url), "utf8");
const um = async <T,>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows[0] as T;
const salvar = (dados: object, id: string | null = null, cliente = cli) =>
  um<{ id: string }>("select fn_crm_contato_salvar($1,$2,$3,$4::jsonb) id", [emp, cliente, id, JSON.stringify(dados)]);
// 21/12/2026 é segunda-feira; 10h em São Paulo.
const SEG_10H = "2026-12-21T13:00:00Z";

describe("CRM consolidado no banco", () => {
  beforeAll(async () => {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT '00000000-0000-0000-0000-0000000000f1'::uuid$$;
      CREATE FUNCTION fin_rpc_empresa(uuid) RETURNS uuid LANGUAGE sql STABLE AS 'SELECT $1';
      CREATE TABLE empresas(id uuid PRIMARY KEY, empresa_pai_id uuid, razao_social text, nome_fantasia text, titulo text, status boolean DEFAULT true, visivel boolean DEFAULT true);
      CREATE VIEW parceiros WITH (security_invoker = true) AS SELECT id, empresa_pai_id AS empresa_id, razao_social FROM empresas WHERE visivel;
      CREATE TABLE kanban_etapas(id uuid PRIMARY KEY, etapa_ganha boolean);
      CREATE TABLE orcamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, parceiro_id uuid, situacao text, numero text, kanban_etapa_id uuid);
      CREATE TABLE crm_interacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL, cliente_id uuid NOT NULL, usuario_id uuid, tipo text NOT NULL DEFAULT 'nota', texto text NOT NULL DEFAULT '', origem text NOT NULL DEFAULT 'sistema', ocorrido_em timestamptz NOT NULL DEFAULT now());
      GRANT SELECT ON empresas, parceiros TO authenticated; GRANT USAGE ON SCHEMA auth TO authenticated;
      INSERT INTO empresas(id, empresa_pai_id, razao_social, nome_fantasia, titulo) VALUES
        ('${emp}', null, 'ConectCon Ltda', 'ConectCon', 'ConectCon'),
        ('${cli}', '${emp}', 'Condominio Residencial Ybyra', 'Condomínio Ybyrá', null);
      INSERT INTO empresas(id, empresa_pai_id, razao_social, visivel) VALUES ('${oculto}', '${emp}', 'Outro', false);
      INSERT INTO kanban_etapas VALUES ('${etapa}', true);`);
    await db.exec(sql); await db.exec(sql);
  });
  afterAll(async () => { await db.close(); });

  it("lead aparece na lista e Oferta ganha o converte em cliente, com registro na linha do tempo", async () => {
    await db.query("update empresas set is_lead=true where id=$1", [cli]);
    expect((await db.query("select id from fn_parceiros_leads($1)", [emp])).rows).toHaveLength(1);
    await db.query("insert into orcamentos(empresa_id, parceiro_id, situacao, numero) values($1,$2,'Negociação','#2026-0040')", [emp, cli]);
    expect((await um<{ is_lead: boolean }>("select is_lead from empresas where id=$1", [cli])).is_lead).toBe(true);
    await db.query("update orcamentos set kanban_etapa_id=$1", [etapa]);
    const e = await um<{ is_lead: boolean; lead_convertido_em: string | null }>("select is_lead, lead_convertido_em from empresas where id=$1", [cli]);
    expect(e.is_lead).toBe(false); expect(e.lead_convertido_em).not.toBeNull();
    const n = await db.query<{ texto: string }>("select texto from crm_interacoes where cliente_id=$1", [cli]);
    expect(n.rows.map((r) => r.texto)).toEqual(["Lead convertido em cliente pela Oferta #2026-0040."]);
    await db.query("update orcamentos set numero='#2026-0040-b'"); // cliente já convertido: não repete o registro
    expect((await db.query("select 1 from crm_interacoes where cliente_id=$1", [cli])).rows).toHaveLength(1);
  });

  it("valida o contato e mantém um só principal", async () => {
    await expect(salvar({ nome: "A" })).rejects.toThrow("Informe o nome");
    await expect(salvar({ nome: "Ana", aniversario_ativo: true, telefone: "11999990000" })).rejects.toThrow("data de nascimento");
    await expect(salvar({ nome: "Ana", relacionamento_ativo: true })).rejects.toThrow("telefone ou e-mail");
    await expect(salvar({ nome: "Ana", relacionamento_dias: 3 })).rejects.toThrow("entre 7 e 730");
    const a = await salvar({ nome: "Magno Silva", cargo: "Síndico", telefone: "(11) 99999-0000", principal: true, data_nascimento: "1980-12-21", aniversario_ativo: true });
    const b = await salvar({ nome: "José Lima", cargo: "Zelador", email: "Jose@Exemplo.com", principal: true });
    const l = await um<{ d: { id: string; nome: string; principal: boolean; telefone: string | null; email: string | null; relacionamento_dias: number }[] }>("select fn_crm_contatos($1,$2) d", [cli, emp]);
    expect(l.d.map((c) => [c.nome, c.principal])).toEqual([["José Lima", true], ["Magno Silva", false]]);
    expect(l.d.find((c) => c.id === a.id)?.telefone).toBe("11999990000");
    expect(l.d.find((c) => c.id === b.id)?.email).toBe("jose@exemplo.com");
    expect(l.d[0]?.relacionamento_dias).toBe(90);
    expect((await db.query<{ cargo: string }>("select cargo from fn_crm_cargos($1)", [emp])).rows.map((r) => r.cargo)).toEqual(["Síndico", "Zelador"]);
  });

  it("aniversário: uma tentativa no dia, depois do horário, com o texto pronto e sem repetir", async () => {
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", ["2026-12-21T10:00:00Z"])).n).toBe(0); // 7h em SP
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", [SEG_10H])).n).toBe(1);
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", [SEG_10H])).n).toBe(0);
    const d = await um<{ token: string }>("select token from crm_disparos where tipo='aniversario'");
    const r = await um<{ c: { canal: string; destino: string; mensagem: string } | null }>("select crm_disparo_reservar($1,$2::timestamptz) c", [d.token, SEG_10H]);
    expect(r.c).toMatchObject({ canal: "whatsapp", destino: "11999990000" });
    expect(r.c?.mensagem).toBe("Olá, Magno! A equipe da ConectCon deseja a você um feliz aniversário, com muita saúde e sucesso!");
    expect((await um<{ c: unknown }>("select crm_disparo_reservar($1,$2::timestamptz) c", [d.token, SEG_10H])).c).toBeNull(); // reserva única
    await db.query("select crm_disparo_finalizar($1,'aceito',null,'msg-1')", [d.token]);
    const t = await db.query<{ tipo: string; texto: string }>("select tipo, texto from crm_interacoes where cliente_id=$1 and tipo='whatsapp'", [cli]);
    expect(t.rows[0]?.texto).toContain("Mensagem automática de aniversário para Magno Silva (Síndico)");
  });

  it("relacionamento: só quando vence, em dia útil, e o próximo conta do último envio", async () => {
    const c = await salvar({ nome: "Carla Reis", cargo: "Gerente", email: "carla@exemplo.com", relacionamento_ativo: true, relacionamento_dias: 30, relacionamento_mensagem: "Oi {nome}, como está o {cliente}?" });
    await db.query("update crm_contatos set relacionamento_desde='2026-11-15' where id=$1", [c.id]); // vence 15/12 (terça)
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", ["2026-12-19T13:00:00Z"])).n).toBe(0); // sábado
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", [SEG_10H])).n).toBe(1);
    const d = await um<{ token: string }>("select token from crm_disparos where tipo='relacionamento'");
    const r = await um<{ c: { canal: string; mensagem: string } }>("select crm_disparo_reservar($1,$2::timestamptz) c", [d.token, SEG_10H]);
    expect(r.c).toMatchObject({ canal: "email", mensagem: "Oi Carla, como está o Condomínio Ybyrá?" });
    await db.query("select crm_disparo_finalizar($1,'aceito')", [d.token]);
    const l = await um<{ d: { id: string; relacionamento_ultimo_em: string; relacionamento_proximo: string; ultimos: { relacionamento?: { status: string } } }[] }>("select fn_crm_contatos($1,$2) d", [cli, emp]);
    const x = l.d.find((k) => k.id === c.id);
    expect(x?.relacionamento_ultimo_em).toBe("2026-12-21"); expect(x?.relacionamento_proximo).toBe("2027-01-20");
    expect(x?.ultimos.relacionamento?.status).toBe("aceito");
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", ["2026-12-22T13:00:00Z"])).n).toBe(0);
  });

  it("mensagem desligada antes do envio é cancelada; três falhas suspendem até corrigir o contato", async () => {
    const c = await salvar({ nome: "Bia Souza", cargo: "Integrador", telefone: "11988887777", relacionamento_ativo: true, relacionamento_dias: 7 });
    await db.query("update crm_contatos set relacionamento_desde='2026-12-01', updated_at='2026-12-01' where id=$1", [c.id]);
    await db.query("select crm_disparos_preparar($1::timestamptz)", ["2026-12-22T13:00:00Z"]);
    const d = await um<{ token: string }>("select token from crm_disparos where contato_id=$1", [c.id]);
    await db.query("update crm_contatos set relacionamento_ativo=false where id=$1", [c.id]);
    expect((await um<{ c: unknown }>("select crm_disparo_reservar($1,$2::timestamptz) c", [d.token, "2026-12-22T13:00:00Z"])).c).toBeNull();
    expect((await um<{ status: string }>("select status from crm_disparos where token=$1", [d.token])).status).toBe("cancelado");
    await db.query("update crm_contatos set relacionamento_ativo=true where id=$1", [c.id]);
    for (const dia of ["23", "24", "25"]) {
      expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", [`2026-12-${dia}T13:00:00Z`])).n).toBe(1);
      const t = await um<{ token: string }>("select token from crm_disparos where contato_id=$1 and status='pendente'", [c.id]);
      await db.query("select crm_disparo_reservar($1,$2::timestamptz)", [t.token, `2026-12-${dia}T13:00:00Z`]);
      await db.query("select crm_disparo_finalizar($1,'falhou','Nenhuma linha de WhatsApp ativa.')", [t.token]);
    }
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", ["2026-12-28T13:00:00Z"])).n).toBe(0);
    expect((await um<{ u: string | null }>("select relacionamento_ultimo_em u from crm_contatos where id=$1", [c.id])).u).toBeNull();
  });

  it("régua da empresa: padrões de fábrica até alguém salvar; texto da empresa vale para quem não tem texto próprio", async () => {
    const r = await um<{ d: { relacionamento_dias: number; aniversario_mensagem: string; ativo: boolean } }>("select fn_crm_regua($1) d", [emp]);
    expect(r.d).toMatchObject({ relacionamento_dias: 90, ativo: true });
    expect(r.d.aniversario_mensagem).toContain("feliz aniversário");
    await expect(db.query("select fn_crm_regua_salvar($1,$2::jsonb)", [emp, JSON.stringify({ relacionamento_dias: 5 })])).rejects.toThrow("entre 7 e 730");
    await db.query("select fn_crm_regua_salvar($1,$2::jsonb)", [emp, JSON.stringify({ ativo: false, hora_envio: 10, relacionamento_dias: 60, aniversario_mensagem: "Parabéns, {nome}!" })]);
    expect((await um<{ d: { relacionamento_dias: number; ativo: boolean } }>("select fn_crm_regua($1) d", [emp])).d).toMatchObject({ relacionamento_dias: 60, ativo: false });
    await db.query("update crm_contatos set data_nascimento='1990-12-29', aniversario_ativo=true, telefone='11977776666' where nome='José Lima'");
    expect((await um<{ n: number }>("select crm_disparos_preparar($1::timestamptz) n", ["2026-12-29T14:00:00Z"])).n).toBe(0); // régua desligada
    await db.query("select fn_crm_regua_salvar($1,$2::jsonb)", [emp, JSON.stringify({ ativo: true, hora_envio: 10, aniversario_mensagem: "Parabéns, {nome}!" })]);
    await db.query("select crm_disparos_preparar($1::timestamptz)", ["2026-12-29T14:00:00Z"]);
    const t = await um<{ token: string }>("select d.token from crm_disparos d join crm_contatos c on c.id=d.contato_id where c.nome='José Lima'");
    expect((await um<{ c: { mensagem: string } }>("select crm_disparo_reservar($1,$2::timestamptz) c", [t.token, "2026-12-29T14:00:00Z"])).c.mensagem).toBe("Parabéns, José!");
  });

  it("tentativa que não saiu no dia não é enviada depois", async () => {
    await db.query("update crm_contatos set data_nascimento='1991-01-05', aniversario_ativo=true where nome='Carla Reis'");
    await db.query("select crm_disparos_preparar($1::timestamptz)", ["2027-01-05T14:00:00Z"]);
    const t = await um<{ token: string }>("select d.token from crm_disparos d join crm_contatos c on c.id=d.contato_id where c.nome='Carla Reis' and d.tipo='aniversario'");
    expect((await um<{ c: unknown }>("select crm_disparo_reservar($1,$2::timestamptz) c", [t.token, "2027-01-06T14:00:00Z"])).c).toBeNull();
    expect((await um<{ status: string }>("select status from crm_disparos where token=$1", [t.token])).status).toBe("cancelado");
    await db.query("update crm_disparos set status='pendente', concluido_em=null where token=$1", [t.token]);
    await db.query("select crm_disparos_preparar($1::timestamptz)", ["2027-01-07T14:00:00Z"]);
    expect((await um<{ status: string }>("select status from crm_disparos where token=$1", [t.token])).status).toBe("cancelado");
  });

  it("navegador não lê disparos nem aciona o envio; contato só em cliente que o usuário enxerga", async () => {
    await db.exec("SET ROLE authenticated");
    try {
      await expect(db.query("select 1 from crm_disparos")).rejects.toThrow("permission denied");
      await expect(db.query("select crm_disparos_preparar()")).rejects.toThrow("permission denied");
      await expect(db.query("select crm_disparo_reservar(gen_random_uuid())")).rejects.toThrow("permission denied");
      await expect(salvar({ nome: "Intruso" }, null, oculto)).rejects.toThrow(/row-level security|não gravado/);
      expect((await salvar({ nome: "Visível Ok", cargo: "Porteiro" })).id).toBeTruthy();
    } finally { await db.exec("RESET ROLE"); }
    await db.exec("SET ROLE anon");
    try { await expect(db.query("select fn_crm_contatos($1,$2)", [cli, emp])).rejects.toThrow("permission denied"); }
    finally { await db.exec("RESET ROLE"); }
  });
});
