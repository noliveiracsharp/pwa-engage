import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const COND = id(1), PRESTADORA = id(40), OUTRO_COND = id(20), DUPLICADO = id(21), OUTRO_CLIENTE = id(22);
const SINDICO = id(2), MORADOR = id(3), ATENDENTE = id(5), TECNICO = id(6);
async function login(n: number | null, master = false) { await db.query("SELECT set_config('test.uid',$1,false),set_config('test.master',$2,false)", [n ? id(n) : "", String(master)]); }
const os = async (n: number) => (await db.query<Record<string, string | null>>("SELECT * FROM manutencao_os WHERE id=$1", [id(n)])).rows[0]!;
const lista = async (c = COND) => (await db.query<{ r: Record<string, unknown>[] }>("SELECT cond_manutencoes_prestadoras($1) r", [c])).rows[0]!.r;

beforeAll(async () => {
  await db.exec(await readFile(new URL("../test/fixtures/cond-gestao-schema.sql", import.meta.url), "utf8"));
  await db.exec("CREATE ROLE service_role");
  await db.exec(await readFile(new URL("../../supabase/sql/atendeai-condominios-gestao-unificada.sql", import.meta.url), "utf8"));
  await db.exec(`
    ALTER TABLE empresas ADD COLUMN nome text, ADD COLUMN titulo text, ADD COLUMN cnpj_cpf text, ADD COLUMN logo text;
    ALTER TABLE manutencao_os ADD COLUMN numero text, ADD COLUMN parceiro_id uuid, ADD COLUMN tecnico_usuario_id uuid, ADD COLUMN plano_id uuid,
      ADD COLUMN iniciado_em timestamptz, ADD COLUMN anexos jsonb, ADD COLUMN token uuid DEFAULT gen_random_uuid(), ADD COLUMN created_at timestamptz DEFAULT now(),
      ADD COLUMN assinado_nome text, ADD COLUMN assinado_documento text, ADD COLUMN assinatura_img text, ADD COLUMN assinado_em timestamptz;
    CREATE TABLE manutencao_planos(id uuid PRIMARY KEY, empresa_id uuid, condominio_id uuid, nome text, tecnico_usuario_id uuid);
    CREATE VIEW parceiros AS SELECT id, nome AS razao_social, titulo AS nome_fantasia FROM empresas;`);
  const sql = await readFile(new URL("../../supabase/sql/conectcon-manutencoes-tecnico-prestadora.sql", import.meta.url), "utf8");
  await db.exec(sql); await db.exec(sql);
  await db.query(`INSERT INTO empresas(id,nome,titulo,cnpj_cpf) VALUES
    ($1,'Condomínio Manhattan',null,'13.990.347/0001-70'),($2,'ConectCon LTDA','ConectCon',null),($3,'Outro Condomínio',null,'11.111.111/0001-11'),
    ($4,'Condominio Manhattan (cadastro da prestadora)',null,'13990347000170'),($5,'Cliente comum',null,null)`, [COND, PRESTADORA, OUTRO_COND, DUPLICADO, OUTRO_CLIENTE]);
  await db.query("INSERT INTO usuarios(id,nome,email) VALUES($1,'Síndico','s@example.com'),($2,'Morador','m@example.com'),($3,'Nilton Atendente','n@example.com'),($4,'Leonardo Andrade','l@example.com')", [SINDICO, MORADOR, ATENDENTE, TECNICO]);
  await db.query("INSERT INTO cond_unidades(id,condominio_id) VALUES($1,$2)", [id(10), COND]);
  await db.query("INSERT INTO cond_unidades_vinculos(id,cond_unidade_id,usuario_id,funcao_condominio) VALUES($1,$2,$3,'sindico'),($4,$2,$5,'condomino')", [id(30), id(10), SINDICO, id(31), MORADOR]);
}, 30000);
afterAll(() => db.close());

it("guarda quem registrou e o técnico apontado em campos diferentes", async () => {
  await login(5);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,parceiro_id,status,numero,tecnico_usuario_id,data_prevista) VALUES($1,$2,$3,'agendada','OS-2026-004',$4,now())", [id(100), PRESTADORA, COND, TECNICO]);
  const r = await os(100);
  expect(r["criado_por"]).toBe(ATENDENTE);
  expect(r["criado_por_nome"]).toBe("Nilton Atendente");
  expect(r["tecnico_nome"]).toBe("Leonardo Andrade");
});

it("o navegador não consegue escolher nem trocar quem registrou", async () => {
  await login(5);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,status,criado_por,criado_por_nome) VALUES($1,$2,'agendada',$3,'Outra pessoa')", [id(101), PRESTADORA, TECNICO]);
  expect((await os(101))["criado_por_nome"]).toBe("Nilton Atendente");
  await login(6);
  await db.query("UPDATE manutencao_os SET criado_por=$2, criado_por_nome='Leonardo', descricao='ajuste' WHERE id=$1", [id(101), TECNICO]);
  const r = await os(101);
  expect(r["criado_por"]).toBe(ATENDENTE);
  expect(r["criado_por_nome"]).toBe("Nilton Atendente");
});

it("técnico externo fica pelo nome; retirar o técnico do sistema limpa o nome", async () => {
  await login(2);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,condominio_id,status,tecnico_nome) VALUES($1,$2,$2,'agendada','  João da elétrica  ')", [id(102), COND]);
  expect((await os(102))["tecnico_nome"]).toBe("João da elétrica");
  await db.query("UPDATE manutencao_os SET tecnico_usuario_id=NULL WHERE id=$1", [id(100)]);
  expect((await os(100))["tecnico_nome"]).toBeNull();
  await db.query("UPDATE manutencao_os SET tecnico_usuario_id=$2 WHERE id=$1", [id(100), TECNICO]);
  expect((await os(100))["tecnico_nome"]).toBe("Leonardo Andrade");
});

it("ordem gerada pelo plano herda o técnico e quem montou o plano, não quem abriu a tela", async () => {
  await login(5);
  await db.query("INSERT INTO manutencao_planos(id,empresa_id,nome,tecnico_usuario_id) VALUES($1,$2,'Preventiva mensal',$3)", [id(200), PRESTADORA, TECNICO]);
  await login(6);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,parceiro_id,status,plano_id,numero,data_prevista) VALUES($1,$2,$3,'agendada',$4,'OS-2026-005',now()+interval '1 day')", [id(103), PRESTADORA, DUPLICADO, id(200)]);
  const r = await os(103);
  expect(r["criado_por_nome"]).toBe("Nilton Atendente");
  expect(r["tecnico_usuario_id"]).toBe(TECNICO);
  expect(r["tecnico_nome"]).toBe("Leonardo Andrade");
});

it("sem usuário identificado (QR Code) não inventa quem registrou", async () => {
  await login(null);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,status,solicitante) VALUES($1,$2,'agendada','Portaria')", [id(104), PRESTADORA]);
  expect((await os(104))["criado_por"]).toBeNull();
});

it("o condomínio vê as ordens da prestadora abertas para o cadastro dele, nunca por CNPJ igual", async () => {
  await login(5);
  await db.query("INSERT INTO manutencao_os(id,empresa_id,parceiro_id,status,numero) VALUES($1,$2,$3,'agendada','OS-OUTRO'),($4,$2,$5,'agendada','OS-COMUM'),($6,$2,$7,'cancelada','OS-CANC')",
    [id(105), PRESTADORA, OUTRO_COND, id(106), OUTRO_CLIENTE, id(107), COND]);
  await login(2);
  await db.exec("SET ROLE authenticated");
  const r = await lista();
  await db.exec("RESET ROLE");
  expect(r.map((x) => x["numero"])).toEqual(["OS-2026-004"]);
  const a = r.find((x) => x["numero"] === "OS-2026-004")!;
  expect(a["prestadora_nome"]).toBe("ConectCon");
  expect(a["tecnico_nome"]).toBe("Leonardo Andrade");
  expect(a["criado_por_nome"]).toBe("Nilton Atendente");
  expect(r.some((x) => x["id"] === id(102))).toBe(false);
});

it("morador, síndico de outro condomínio e anônimo não consultam", async () => {
  await login(3); await expect(lista()).rejects.toThrow(/Sem permissão/);
  await login(2); await expect(lista(OUTRO_COND)).rejects.toThrow(/Sem permissão/);
  await db.exec("SET ROLE anon"); await expect(lista()).rejects.toThrow(/permission denied/); await db.exec("RESET ROLE");
});

it("relatório público mostra o técnico apontado e quem registrou", async () => {
  const token = (await os(100))["token"];
  const d = (await db.query<{ r: { tecnico: { nome: string }; os: { criado_por_nome: string } } }>("SELECT obter_os_publica($1) r", [token])).rows[0]!.r;
  expect(d.tecnico.nome).toBe("Leonardo Andrade");
  expect(d.os.criado_por_nome).toBe("Nilton Atendente");
});
