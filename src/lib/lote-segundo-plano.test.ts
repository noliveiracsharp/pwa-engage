import { describe, expect, it } from "vitest";
import { criarLotes } from "./lote-segundo-plano";

describe("lotes em segundo plano", () => {
  it("processa todos os itens em ordem e uma falha não interrompe o lote", async () => {
    const l = criarLotes();
    const chamados: number[] = [];
    await l.iniciar({ titulo: "Cancelar", itens: [1, 2, 3], rotulo: String, esperar: async () => {}, intervalo: 10,
      executar: async (n) => { chamados.push(n); if (n === 2) throw new Error("SEFAZ recusou"); return { ok: true, mensagem: "Cancelada" }; } });
    expect(chamados).toEqual([1, 2, 3]);
    const lote = l.snapshot()[0];
    expect(lote?.rodando).toBe(false);
    expect(lote?.log.map((x) => x.ok)).toEqual([true, false, true]);
    expect(lote?.log[1]?.mensagem).toBe("SEFAZ recusou");
  });
  it("ao sair do sistema interrompe o lote sem enviar os itens restantes", async () => {
    const l = criarLotes();
    const chamados: number[] = [];
    await l.iniciar({ titulo: "Cancelar", itens: [1, 2, 3], rotulo: String, esperar: async () => {}, executar: async (n) => { chamados.push(n); if (n === 1) l.reset(); return { ok: true }; } });
    expect(chamados).toEqual([1]);
    expect(l.snapshot()).toEqual([]);
  });
  it("não permite dispensar um lote em andamento", () => {
    const l = criarLotes();
    void l.iniciar({ titulo: "X", itens: [1], rotulo: String, executar: () => new Promise(() => {}) });
    l.dispensar(1);
    expect(l.snapshot()).toHaveLength(1);
  });
});
