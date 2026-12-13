import { describe, expect, it } from "vitest";
import { CONFIG_MANUTENCOES, validarConfigManutencoes, planoComPoucaAntecedencia, canalManutencaoHabilitado } from "./cond-manutencoes-config";
import { preventivasAGerar } from "./manutencoes";
describe("Configurações de manutenções", () => {
  it("aceita zero dias e horário válido", () => {
    expect(validarConfigManutencoes({ ...CONFIG_MANUTENCOES, antecedencia_dias: 0, horario: "08:30" })).toBeNull();
  });
  it("recusa antecedência inválida", () => {
    for (const antecedencia_dias of [-1, 366, 1.5, NaN]) expect(validarConfigManutencoes({ ...CONFIG_MANUTENCOES, antecedencia_dias })).not.toBeNull();
  });
  it("recusa horário inválido", () => expect(validarConfigManutencoes({ ...CONFIG_MANUTENCOES, horario: "24:00" })).not.toBeNull());
  it("orienta primeira ocorrência de hoje, passada ou dentro da antecedência", () => {
    for (const data of ["2026-12-12", "2026-12-13", "2026-12-20"]) expect(planoComPoucaAntecedencia(data, "2026-12-13", 7)).toBe(true);
    expect(planoComPoucaAntecedencia("2026-12-21", "2026-12-13", 7)).toBe(false);
  });
  it("zero dias não alerta data futura", () => {
    expect(planoComPoucaAntecedencia("2026-12-14", "2026-12-13", 0)).toBe(false);
    expect(planoComPoucaAntecedencia("2026-12-13", "2026-12-13", 0)).toBe(true);
  });
  it("geração respeita antecedência do plano, inclusive zero, sem modificar o plano", () => {
    const p = { id: "a", ativo: true, proxima_data: "2026-12-14", frequencia_meses: 1, antecedencia_dias: 0 };
    expect(preventivasAGerar([p], "2026-12-13")).toEqual([]);
    expect(preventivasAGerar([{ ...p, antecedencia_dias: 1 }], "2026-12-13")).toEqual([{ id: "a", datas: ["2026-12-14"], proxima: "2027-01-14" }]);
    expect(p.proxima_data).toBe("2026-12-14");
  });
  it("desliga cada canal independentemente", () => {
    expect(canalManutencaoHabilitado({ ...CONFIG_MANUTENCOES, avisar_whatsapp: false }, "whatsapp")).toBe(false);
    expect(canalManutencaoHabilitado({ ...CONFIG_MANUTENCOES, avisar_whatsapp: false }, "email")).toBe(true);
    expect(canalManutencaoHabilitado({ ...CONFIG_MANUTENCOES, avisar_email: false }, "email")).toBe(false);
  });
});