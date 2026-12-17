import { describe, expect, it } from "vitest";
import { navegarPeriodo, periodoPreset, rotuloPeriodo } from "./periodo-vencimento";

const completos = { mesesCompletos: true };

describe("periodo de vencimento", () => {
  it("próximos 30 dias incluem hoje e navegam em blocos exatos de 30 dias", () => {
    const p = periodoPreset("proximos30d", "2026-12-14");
    expect(p).toMatchObject({ de: "2026-12-14", ate: "2027-01-12" });
    expect(navegarPeriodo(p, 1)).toMatchObject({ de: "2027-01-13", ate: "2027-02-11" });
    expect(navegarPeriodo(navegarPeriodo(p, 1), -1)).toEqual(p);
  });
  it("cobertura expande próximos 30 dias e navega pelos meses abrangidos", () => {
    const p = periodoPreset("proximos30d", "2026-12-14", completos);
    expect(p).toMatchObject({ de: "2026-12-01", ate: "2027-01-31" });
    expect(navegarPeriodo(p, 1, completos)).toMatchObject({ de: "2027-02-01", ate: "2027-03-31" });
    expect(navegarPeriodo(navegarPeriodo(p, 1, completos), -1, completos)).toEqual(p);
  });
  it("próximos 120 dias incluem hoje e navegam em blocos exatos de 120 dias", () => {
    const p = periodoPreset("proximos120d", "2026-12-13");
    expect(p).toMatchObject({ de: "2026-12-13", ate: "2027-04-11" });
    expect(navegarPeriodo(p, 1)).toMatchObject({ de: "2027-04-12", ate: "2027-08-09" });
    expect(navegarPeriodo(navegarPeriodo(p, 1), -1)).toEqual(p);
  });
  it("cobertura expande próximos 120 dias para dezembro a abril completos", () => {
    const p = periodoPreset("proximos120d", "2026-12-13", completos);
    expect(p).toMatchObject({ de: "2026-12-01", ate: "2027-04-30" });
    expect(navegarPeriodo(p, 1, completos)).toMatchObject({ de: "2027-05-01", ate: "2027-09-30" });
    expect(navegarPeriodo(navegarPeriodo(p, 1, completos), -1, completos)).toEqual(p);
  });
  it("próximos 12 meses começam no dia 1º do mês atual nos dois modos", () => {
    const p = periodoPreset("proximos12m", "2026-11-24");
    expect(p).toMatchObject({ de: "2026-11-01", ate: "2027-10-31" });
    expect(navegarPeriodo(p, 1)).toMatchObject({ de: "2027-11-01", ate: "2028-10-31" });
    expect(periodoPreset("proximos12m", "2027-03-15")).toMatchObject({ ate: "2028-02-29" });
    expect(periodoPreset("proximos12m", "2026-12-13", completos)).toMatchObject({ de: "2026-12-01", ate: "2027-11-30" });
  });
  it("este mês e setas pulam mês", () => {
    const p = periodoPreset("mes", "2026-10-18");
    expect(p).toMatchObject({ de: "2026-10-01", ate: "2026-10-31" });
    expect(navegarPeriodo(p, 1)).toMatchObject({ de: "2026-11-01", ate: "2026-11-30" });
    expect(navegarPeriodo(periodoPreset("mes", "2028-01-10"), 1)).toMatchObject({ ate: "2028-02-29" });
    expect(rotuloPeriodo(p)).toBe("Outubro de 2026");
  });
  it("navegação mensal atravessa dezembro/janeiro sem perder o mês selecionado", () => {
    const dezembro = periodoPreset("mes", "2026-12-01");
    const janeiro = navegarPeriodo(dezembro, 1);
    expect(janeiro).toEqual({ preset: "mes", de: "2027-01-01", ate: "2027-01-31" });
    expect(navegarPeriodo(janeiro, -1)).toEqual(dezembro);
    expect(navegarPeriodo(dezembro, -1)).toEqual({ preset: "mes", de: "2026-11-01", ate: "2026-11-30" });
  });
  it("semana vai de segunda a domingo", () => {
    const p = periodoPreset("semana", "2026-10-18");
    expect(p).toMatchObject({ de: "2026-10-12", ate: "2026-10-18" });
    expect(navegarPeriodo(p, -1)).toMatchObject({ de: "2026-10-05", ate: "2026-10-11" });
  });
  it("hoje anda um dia e ano anda um ano", () => {
    expect(navegarPeriodo(periodoPreset("hoje", "2026-12-31"), 1)).toMatchObject({ de: "2027-01-01" });
    expect(navegarPeriodo(periodoPreset("ano", "2026-05-05"), -1)).toMatchObject({ de: "2025-01-01", ate: "2025-12-31" });
  });
  it("últimos 30 dias terminam hoje e navegam em blocos exatos", () => {
    const p = periodoPreset("30d", "2026-12-14");
    expect(p).toMatchObject({ de: "2026-11-15", ate: "2026-12-14" });
    expect(navegarPeriodo(p, 1)).toMatchObject({ de: "2026-12-15", ate: "2027-01-13" });
    expect(navegarPeriodo(navegarPeriodo(p, 1), -1)).toEqual(p);
    expect(periodoPreset("30d", "2026-12-14", completos)).toMatchObject({ de: "2026-11-01", ate: "2026-12-31" });
    const t = periodoPreset("todo");
    expect(navegarPeriodo(t, 1)).toEqual(t);
  });
  it("últimos 12 meses mantêm intervalo móvel exato fora da cobertura", () => {
    const p = periodoPreset("12m", "2028-02-15");
    expect(p).toMatchObject({ de: "2027-02-16", ate: "2028-02-15" });
    expect(navegarPeriodo(p, -1)).toMatchObject({ de: "2026-02-16", ate: "2027-02-15" });
    expect(navegarPeriodo(navegarPeriodo(p, -1), 1)).toEqual(p);
  });
  it("cobertura mantém últimos 12 meses completos, inclusive fevereiro bissexto", () => {
    const p = periodoPreset("12m", "2028-02-15", completos);
    expect(p).toMatchObject({ de: "2027-03-01", ate: "2028-02-29" });
    expect(navegarPeriodo(p, -1, completos)).toMatchObject({ de: "2026-03-01", ate: "2027-02-28" });
    expect(navegarPeriodo(navegarPeriodo(p, -1, completos), 1, completos)).toEqual(p);
  });
  it("datas personalizadas continuam exatas mesmo na cobertura", () => {
    const p = { preset: "personalizado" as const, de: "2026-12-13", ate: "2026-12-15" };
    expect(rotuloPeriodo(p)).toBe("13/12/2026 a 15/12/2026");
    expect(navegarPeriodo(p, 1, completos)).toMatchObject({ de: "2026-12-16", ate: "2026-12-18" });
  });
});
