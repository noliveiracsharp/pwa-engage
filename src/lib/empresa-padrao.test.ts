import { expect, it } from "vitest";
import { alternarEmpresaPadrao, chaveEmpresaPadrao, empresaAoSair } from "./empresa-padrao";

it("estrela marca, troca e desmarca a empresa padrão", () => {
  expect(alternarEmpresaPadrao(null, "a")).toBe("a");
  expect(alternarEmpresaPadrao("a", "b")).toBe("b");
  expect(alternarEmpresaPadrao("a", "a")).toBeNull();
  expect(alternarEmpresaPadrao("a", "")).toBeNull();
});
it("próximo acesso abre na empresa padrão; sem padrão, na última usada", () => {
  expect(empresaAoSair("conectcon", "gk")).toBe("conectcon");
  expect(empresaAoSair(null, "gk")).toBe("gk");
  expect(empresaAoSair(null, null)).toBeNull();
});
it("cada usuário tem a própria empresa padrão", () => {
  expect(chaveEmpresaPadrao("u1")).not.toBe(chaveEmpresaPadrao("u2"));
});
