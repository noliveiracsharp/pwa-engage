import { describe, expect, it } from "vitest";
import { desfechoEnvio, erroPixEnvio, pixEnvioVivo, podeLiberarPix, statusDoBanco, statusDoRetorno } from "./pix-envio";

describe("Envio de Pix pelo banco", () => {
  it("só PAGO na consulta do banco conta como pago", () => {
    expect(statusDoBanco("PAGO")).toBe("pago");
    for (const s of ["ENVIADO", "DEBITADO", "APROVADO", "CRIADO"]) expect(statusDoBanco(s)).toBe("processando");
    expect(statusDoBanco("AGUARDANDO_APROVACAO")).toBe("aguardando_aprovacao");
  });
  it("recusa, expiração e falta de saldo liberam nova tentativa", () => {
    for (const s of ["REPROVADO", "EXPIRADO", "CANCELADO", "FALHA", "CANCELADO_SEM_SALDO", "NAO_DEBITADO", "AGENDAMENTO_CANCELADO"]) expect(statusDoBanco(s)).toBe("falhou");
  });
  it("débito parcial ou situação desconhecida fica sem confirmação, nunca pago nem liberado", () => {
    for (const s of ["PARCIALMENTE_DEBITADO", "PARCIALMENTE_PAGO", "", "OUTRO"]) expect(statusDoBanco(s)).toBe("incerto");
  });
  it("a resposta da inclusão nunca baixa a conta sozinha", () => {
    expect(statusDoRetorno("APROVACAO")).toBe("aguardando_aprovacao");
    expect(statusDoRetorno("AGENDADO")).toBe("agendado");
    expect(statusDoRetorno("PROCESSADO")).toBe("processando");
    expect(statusDoRetorno(undefined)).toBe("incerto");
  });
  it("recusa clara do banco é falha; sem resposta ou erro do banco é incerto", () => {
    expect(desfechoEnvio(200)).toBe("aceito");
    for (const h of [400, 401, 403, 422, 429]) expect(desfechoEnvio(h)).toBe("recusado");
    for (const h of [null, 408, 500, 503]) expect(desfechoEnvio(h)).toBe("incerto");
  });
  it("Pix em andamento ou sem confirmação bloqueia outro envio", () => {
    for (const s of ["enviando", "processando", "aguardando_aprovacao", "agendado", "incerto"]) expect(pixEnvioVivo(s)).toBe(true);
    for (const s of ["pago", "falhou", undefined]) expect(pixEnvioVivo(s)).toBe(false);
  });
  it("liberação manual só sem protocolo e depois de 10 minutos", () => {
    const agora = Date.parse("2026-12-15T12:00:00Z");
    const e = { status: "incerto", tem_protocolo: false, criado_em: "2026-12-15T11:49:00Z" };
    expect(podeLiberarPix(e, agora)).toBe(true);
    expect(podeLiberarPix({ ...e, criado_em: "2026-12-15T11:55:00Z" }, agora)).toBe(false);
    expect(podeLiberarPix({ ...e, tem_protocolo: true }, agora)).toBe(false);
    expect(podeLiberarPix({ ...e, status: "aguardando_aprovacao" }, agora)).toBe(false);
  });
  it("orienta a instalar o script ou atualizar o motor", () => {
    expect(erroPixEnvio("Could not find the function public.fn_pix_envio_reservar in the schema cache")).toMatch(/conectcon-pix-envio\.sql/);
    expect(erroPixEnvio("Título sem boleto emitido.")).toMatch(/versão 3/);
    expect(erroPixEnvio("Inter recusou o Pix: chave inválida")).toBe("Inter recusou o Pix: chave inválida");
  });
});
