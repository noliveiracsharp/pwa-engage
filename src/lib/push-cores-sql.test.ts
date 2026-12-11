import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

const db = new PGlite();
const script = new URL("../../supabase/sql/conectcon-push-cores.sql", import.meta.url);
async function colorir(titulo: string, tag: string | null) {
  const r = await db.query<{ titulo: string }>("SELECT push_titulo_colorido($1,$2) AS titulo", [titulo, tag]);
  return r.rows[0]?.titulo;
}

describe("Cores dos títulos push sem alterar entrega", () => {
  beforeAll(async () => {
    await db.exec(`CREATE ROLE service_role;
      CREATE TABLE push_fila(id uuid DEFAULT gen_random_uuid(), usuario_id uuid,
        titulo text, corpo text, url text, tag text, urgente boolean);
      INSERT INTO push_fila(titulo,tag) VALUES('Mensagem antiga','atend-wpp-antigo');`);
    const sql = await readFile(script, "utf8");
    await db.exec(sql);
    await db.exec(sql);
  }, 30000);
  afterAll(async () => { await db.close(); });

  it("fila amarela", async () => {
    expect(await colorir("Novo chamado na fila", "fila-123")).toBe("🟡 Novo chamado na fila");
  });
  it("mensagem WhatsApp azul", async () => {
    expect(await colorir("Mensagem de Agostinho", "atend-wpp-123")).toBe("🔵 Mensagem de Agostinho");
  });
  it("resposta de atendimento condominial azul", async () => {
    expect(await colorir("Atendimento #12 respondido", "atend-123")).toBe("🔵 Atendimento #12 respondido");
  });
  it.each(["atribuído", "finalizado", "encerrado", "concluído"])("chamado %s verde quando já existe aviso", async (estado) => {
    expect(await colorir(`Chamado #12 ${estado}`, "equipe-123")).toBe(`🟢 Chamado #12 ${estado}`);
  });
  it("interfone com sino", async () => {
    expect(await colorir("🔔 Interfone tocando · Unidade 12", "interfone-123")).toBe("🔔 Interfone tocando · Unidade 12");
  });
  it("não duplica nem conserva uma cor errada", async () => {
    expect(await colorir("🟡 🔵 Mensagem de Agostinho", "atend-wpp-123")).toBe("🔵 Mensagem de Agostinho");
    expect(await colorir("🟡 Novo chamado na fila", "fila-123")).toBe("🟡 Novo chamado na fila");
  });
  it("não classifica avisos desconhecidos nem urgência como tipo", async () => {
    expect(await colorir("Oferta assinada!", "oferta-assinada-123")).toBe("Oferta assinada!");
    expect(await colorir("Aviso geral", null)).toBe("Aviso geral");
    expect(await colorir("Tarefa concluída", "equipe-123")).toBe("Tarefa concluída");
  });
  it("o gatilho muda apenas título e não cria notificações nem reescreve histórico", async () => {
    const usuario = "00000000-0000-0000-0000-000000000001";
    const r = await db.query<{ usuario_id: string; titulo: string; corpo: string; url: string; tag: string; urgente: boolean }>(
      "INSERT INTO push_fila(usuario_id,titulo,corpo,url,tag,urgente) VALUES($1,$2,$3,$4,$5,$6) RETURNING usuario_id,titulo,corpo,url,tag,urgente",
      [usuario, "Mensagem de Agostinho", "Teste", "/atendimentos", "atend-wpp-123", false],
    );
    expect(r.rows[0]).toEqual({ usuario_id: usuario, titulo: "🔵 Mensagem de Agostinho", corpo: "Teste", url: "/atendimentos", tag: "atend-wpp-123", urgente: false });
    expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM push_fila")).rows[0]?.n).toBe(2);
    expect((await db.query<{ titulo: string }>("SELECT titulo FROM push_fila WHERE tag='atend-wpp-antigo'")).rows[0]?.titulo).toBe("Mensagem antiga");
  });
});