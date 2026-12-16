import { describe, expect, it } from "vitest";
import { ESCOPO_ABERTO, escopoDe, ofertaNoEscopo, vendedorDoFiltro } from "./escopo-usuario";

const analista = { gestor: false, usuarioId: "ana" };
const gerente = { gestor: true, usuarioId: "gil" };

describe("escopo do usuário nas Ofertas", () => {
  it("gestor vê as Ofertas de toda a equipe", () => {
    expect(ofertaNoEscopo({ usuario_id: "outro" }, gerente)).toBe(true);
    expect(ofertaNoEscopo({ usuario_id: null }, gerente)).toBe(true);
  });
  it("quem não é gestor vê só a Oferta em que é o vendedor ou que criou", () => {
    expect(ofertaNoEscopo({ usuario_id: "ana" }, analista)).toBe(true);
    expect(ofertaNoEscopo({ usuario_id: "outro", criado_por: "ana" }, analista)).toBe(true);
    expect(ofertaNoEscopo({ usuario_id: "outro" }, analista)).toBe(false);
    expect(ofertaNoEscopo({ usuario_id: null }, analista)).toBe(false);
  });
  it("o filtro de vendedor de quem não é gestor fica preso nele mesmo", () => {
    expect(vendedorDoFiltro("todos", analista)).toBe("ana");
    expect(vendedorDoFiltro("outro", analista)).toBe("ana");
    expect(vendedorDoFiltro("outro", gerente)).toBe("outro");
  });
  it("Master sempre é gestor; sem resposta do banco ninguém perde visão", () => {
    expect(escopoDe([{ usuario_id: "m", gestor: false }], true).gestor).toBe(true);
    expect(escopoDe([{ usuario_id: "ana", gestor: false }])).toEqual(analista);
    expect(escopoDe([])).toEqual(ESCOPO_ABERTO);
    expect(escopoDe(null)).toEqual(ESCOPO_ABERTO);
  });
});
