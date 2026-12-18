import { describe, expect, it } from "vitest";
import { canalDoLink, canalEmUso, celularValido, respostaLinkAcesso, resumoCanal, type EloCanal } from "./cond-canais";

const elo = (papel: EloCanal["papel"], nome: string, tem_email = false, tem_whatsapp = false): EloCanal => ({ id: papel, papel, nome, tem_email, tem_whatsapp });

describe("canais de envio do condomínio", () => {
  it("o que o condomínio gravou tem preferência", () => {
    const cadeia = [elo("condominio", "Sol", true, true), elo("administradora", "GK", true, true)];
    expect(canalEmUso(cadeia, "whatsapp")).toMatchObject({ situacao: "proprio", elo: { nome: "Sol" } });
    expect(resumoCanal(canalEmUso(cadeia, "email"), "email")).toBe("O condomínio envia pelo próprio e-mail.");
  });

  it("em branco usa a empresa acima, na ordem administradora e depois empresa responsável", () => {
    const cadeia = [elo("condominio", "Sol"), elo("administradora", "GK", false, true), elo("empresa", "ConectCon", true, true)];
    expect(canalEmUso(cadeia, "whatsapp")).toMatchObject({ situacao: "herdado", elo: { nome: "GK" } });
    expect(canalEmUso(cadeia, "email")).toMatchObject({ situacao: "herdado", elo: { nome: "ConectCon" } });
    expect(resumoCanal(canalEmUso(cadeia, "whatsapp"), "whatsapp")).toContain("WhatsApp de GK (administradora)");
  });

  it("cada canal é resolvido separadamente", () => {
    const cadeia = [elo("condominio", "Sol", true, false), elo("empresa", "ConectCon", true, true)];
    expect(canalEmUso(cadeia, "email").situacao).toBe("proprio");
    expect(canalEmUso(cadeia, "whatsapp").situacao).toBe("herdado");
  });

  it("sem nenhum canal na ordem avisa que não há como enviar", () => {
    const uso = canalEmUso([elo("condominio", "Sol"), elo("empresa", "ConectCon")], "whatsapp");
    expect(uso).toEqual({ situacao: "nenhum", elo: null });
    expect(resumoCanal(uso, "whatsapp")).toContain("Nenhum WhatsApp disponível");
  });
});

describe("link de acesso do morador", () => {
  it("vai por WhatsApp quando há celular e por e-mail só quando não há", () => {
    expect(canalDoLink({ celular: "(11) 98888-0002" })).toBe("whatsapp");
    expect(canalDoLink({ celular: "+5511988880002" })).toBe("whatsapp");
    expect(canalDoLink({ celular: "" })).toBe("email");
    expect(canalDoLink({ celular: null })).toBe("email");
    expect(canalDoLink({ celular: "98888-0002" })).toBe("email"); // sem DDD não chega
    expect(celularValido("1133334444")).toBe(true);
  });

  it("mostra o motivo que o serviço de envios devolveu", async () => {
    const erro = { context: { json: async () => ({ erro: "Nenhum WhatsApp conectado no condomínio.", sem_whatsapp: true }) } };
    expect(await respostaLinkAcesso(erro, null)).toEqual({ erro: "Nenhum WhatsApp conectado no condomínio.", semWhatsapp: true });
    expect(await respostaLinkAcesso(null, { ok: true })).toEqual({ erro: null, semWhatsapp: false });
  });

  it("serviço fora do ar ou desatualizado recebe orientação clara", async () => {
    expect((await respostaLinkAcesso(new Error("Failed to send"), null)).erro).toContain("não respondeu");
    const antiga = { context: { json: async () => ({ erro: "Ação desconhecida." }) } };
    expect((await respostaLinkAcesso(antiga, null)).erro).toContain("versão 23");
  });
});
