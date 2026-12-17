import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const script = readFileSync(new URL("../../supabase/sql/conectcon-reembolsos-pagamentos.sql", import.meta.url), "utf8");
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const EMP = id(2), OUTRA = id(3), ANA = id(11), BIA = id(12);

it("datas de pagamento: cada um vê as do próprio reembolso; gestor e Master veem a empresa", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
      CREATE FUNCTION app_is_master() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.master', true) = 'true' $$;
      CREATE FUNCTION app_usuario_empresa_id() RETURNS uuid LANGUAGE sql AS $$ SELECT '${EMP}'::uuid $$;
      CREATE TABLE usuarios(id uuid PRIMARY KEY, perfil_id uuid, nome text, email text);
      INSERT INTO usuarios VALUES ('${ANA}', '${id(5)}', 'Ana', 'ana@t'), ('${BIA}', '${id(7)}', 'Bia', 'bia@t');
      CREATE TABLE funcoes(id uuid PRIMARY KEY, path text, status boolean); INSERT INTO funcoes VALUES ('${id(6)}', '/reembolsos', true);
      CREATE TABLE menu(perfil_id uuid, funcoes_id uuid, can_read boolean); INSERT INTO menu VALUES ('${id(5)}', '${id(6)}', true);
      CREATE TABLE empresas(id uuid PRIMARY KEY, nome_fantasia text, razao_social text);
      INSERT INTO empresas VALUES ('${id(20)}', '', 'Ana Fornecedora ME');
      CREATE TABLE despesas_lancamentos(id uuid PRIMARY KEY, empresa_id uuid, usuario_id uuid);
      INSERT INTO despesas_lancamentos VALUES ('${id(31)}', '${EMP}', '${ANA}'), ('${id(32)}', '${EMP}', '${BIA}'), ('${id(33)}', '${OUTRA}', '${ANA}');
      CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, parceiro_id uuid, vencimento date, valor numeric,
        valor_pago numeric, status text, pago_em timestamptz, origem_tipo text, origem_id uuid, parcela_n int);
      INSERT INTO financeiro_titulos(empresa_id, parceiro_id, vencimento, valor, valor_pago, status, pago_em, origem_tipo, origem_id, parcela_n) VALUES
        ('${EMP}', '${id(20)}', '2027-01-20', 69.70, 0, 'aberto', NULL, 'reembolso', '${id(31)}', 2),
        ('${EMP}', '${id(20)}', '2026-12-20', 69.70, 69.70, 'pago', '2026-12-21 10:00+00', 'reembolso', '${id(31)}', 1),
        ('${EMP}', NULL, '2026-12-20', 87.79, 0, 'aberto', NULL, 'reembolso', '${id(32)}', 1),
        ('${OUTRA}', NULL, '2026-12-20', 500, 0, 'aberto', NULL, 'reembolso', '${id(33)}', 1),
        ('${EMP}', NULL, '2026-12-20', 900, 0, 'aberto', NULL, 'oferta', '${id(31)}', 1);`);
    await db.exec(script); await db.exec(script);
    const ler = async (uid: string, extra = "NULL") => {
      await db.exec(`SET test.uid = '${uid}'`);
      return (await db.query<{ origem_id: string; parcela_n: number; vencimento: string; valor: string; status: string; pago_em: string | null; favorecido: string | null }>(
        `SELECT origem_id, parcela_n, vencimento::text AS vencimento, valor::text AS valor, status, pago_em, favorecido FROM fn_reembolsos_pagamentos(${extra})`)).rows;
    };

    // Sem o perfil gestor instalado: todos da empresa, nunca outra empresa nem contas que não são de reembolso.
    const todos = await ler(ANA);
    expect(todos.map((r) => [r.origem_id, r.parcela_n])).toEqual([[id(31), 1], [id(31), 2], [id(32), 1]]);
    expect(todos[0]).toMatchObject({ vencimento: "2026-12-20", valor: "69.70", status: "pago", pago_em: "2026-12-21", favorecido: "Ana Fornecedora ME" });

    // Com o perfil gestor: quem não é gestor vê só o que lançou.
    await db.exec(`CREATE FUNCTION app_ve_tudo() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.gestor', true) = 'true' $$;
      CREATE FUNCTION app_meu_usuario_id() RETURNS uuid LANGUAGE sql AS $$ SELECT auth.uid() $$;`);
    expect((await ler(ANA)).map((r) => r.origem_id)).toEqual([id(31), id(31)]);
    await db.exec("SET test.gestor = 'true'");
    expect(await ler(ANA)).toHaveLength(3);
    // Empresa forjada por quem não é Master é ignorada.
    expect((await ler(ANA, `'${OUTRA}'`)).map((r) => r.origem_id)).toEqual([id(31), id(31), id(32)]);

    // Sem acesso à tela ou sem sessão: recusado.
    await db.exec("SET test.gestor = 'false'");
    await expect(ler(BIA)).rejects.toThrow(/sem acesso/);
    await db.exec("SET test.uid = ''");
    await expect(db.query("SELECT * FROM fn_reembolsos_pagamentos()")).rejects.toThrow(/Sessão/);

    // Master escolhe a empresa no topo.
    await db.exec("SET test.master = 'true'; SET test.gestor = 'true'");
    expect((await ler(BIA, `'${OUTRA}'`)).map((r) => [r.origem_id, r.valor])).toEqual([[id(33), "500"]]);
  } finally { await db.close(); }
}, 60_000);
