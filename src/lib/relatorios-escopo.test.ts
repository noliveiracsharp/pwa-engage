import { describe, expect, it } from "vitest";
import { podeDefinirMetas, vendedoresDoPainel } from "@/lib/relatorios-escopo";

const equipe = [{ id: "ana", nome: "Ana" }, { id: "beto", nome: "Beto" }];

describe("escopo dos relatórios comerciais", () => {
  it("a gestão vê a meta de toda a equipe", () => {
    expect(vendedoresDoPainel(equipe, { gestor: true, usuarioId: "gil" })).toHaveLength(2);
  });
  it("quem não é gestor vê só a própria meta", () => {
    expect(vendedoresDoPainel(equipe, { gestor: false, usuarioId: "ana" }).map((u) => u["nome"])).toEqual(["Ana"]);
  });
  it("sem identificação do usuário, não lista a meta de ninguém", () => {
    expect(vendedoresDoPainel(equipe, { gestor: false, usuarioId: "" })).toEqual([]);
  });
  it("definir metas exige permissão da tela e perfil de gestão", () => {
    expect(podeDefinirMetas(true, { gestor: true, usuarioId: "gil" })).toBe(true);
    expect(podeDefinirMetas(true, { gestor: false, usuarioId: "ana" })).toBe(false);
    expect(podeDefinirMetas(false, { gestor: true, usuarioId: "gil" })).toBe(false);
  });
});
