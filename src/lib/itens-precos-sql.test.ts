import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const db = new PGlite();
beforeAll(async () => { await db.waitReady; }, 30000);
afterAll(async () => { await db.close(); });

it("script reaplicável preserva preços anteriores e aceita custo/venda com quatro casas", async () => {
    await db.exec(`CREATE TABLE itens(id int PRIMARY KEY, preco_custo numeric(14,2), preco_venda numeric(14,2));
      INSERT INTO itens VALUES(1, 999999999999.99, 15.00);`);
    const sql = readFileSync(new URL("../../supabase/sql/conectcon-itens-precos-decimais.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    await db.exec("INSERT INTO itens VALUES(2, 0.162, 0.1625)");
    expect((await db.query("SELECT preco_custo::text AS custo, preco_venda::text AS venda FROM itens ORDER BY id")).rows)
      .toEqual([{ custo: "999999999999.99", venda: "15.00" }, { custo: "0.162", venda: "0.1625" }]);
});