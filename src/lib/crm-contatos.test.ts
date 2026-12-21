import { describe, expect, it } from "vitest";
import {
  aniversarioEm, canalEfetivo, erroContato, formVazio, montarMensagem, opcoesCargo, papelComercial, passaPapel,
  proximoAniversario, proximoRelacionamento, MENSAGEM_ANIVERSARIO_PADRAO, MENSAGEM_RELACIONAMENTO_PADRAO,
} from "./crm-contatos";

const base = () => ({ ...formVazio({ relacionamento_dias: 90 }), nome: "Magno Silva", cargo: "Síndico" });

describe("contatos do CRM", () => {
  it("relacionamento usa 90 dias por padrão a partir do dia em que foi ligado", () => {
    expect(formVazio({ relacionamento_dias: 0 }).relacionamento_dias).toBe(90);
    expect(proximoRelacionamento("2026-12-21", null, 90)).toBe("2027-03-22"); // 21/03/2027 é domingo → segunda
  });
  it("depois de um envio, o próximo conta do último envio e pula o fim de semana", () => {
    expect(proximoRelacionamento("2026-01-05", "2026-04-06", 90)).toBe("2026-07-06"); // 05/07 é domingo
    expect(proximoRelacionamento("2026-01-05", "2026-04-06", 89)).toBe("2026-07-06"); // 04/07 é sábado
    expect(proximoRelacionamento("2026-01-05", "2026-04-06", 30)).toBe("2026-05-06");
    expect(proximoRelacionamento(null, null, 90)).toBeNull();
  });
  it("aniversário cai no dia e mês; 29/02 vale 28/02 em ano sem 29/02", () => {
    expect(aniversarioEm("1980-12-21", "2026-12-21")).toBe(true);
    expect(aniversarioEm("1980-12-21", "2026-12-22")).toBe(false);
    expect(aniversarioEm("1992-02-29", "2027-02-28")).toBe(true);
    expect(aniversarioEm("1992-02-29", "2028-02-28")).toBe(false);
    expect(aniversarioEm("1992-02-29", "2028-02-29")).toBe(true);
    expect(aniversarioEm("", "2026-12-21")).toBe(false);
    expect(proximoAniversario("1980-03-10", "2026-12-21")).toBe("2027-03-10");
    expect(proximoAniversario("1980-12-21", "2026-12-21")).toBe("2026-12-21");
  });
  it("mensagem do contato vence a padrão da empresa, que vence a de fábrica", () => {
    const v = { nome: "Magno Silva", cliente: "Condomínio Ybyrá", empresa: "ConectCon" };
    expect(montarMensagem(["", "  ", MENSAGEM_ANIVERSARIO_PADRAO], v)).toBe("Olá, Magno! A equipe da ConectCon deseja a você um feliz aniversário, com muita saúde e sucesso!");
    expect(montarMensagem(["Oi {nome_completo}", "padrão"], v)).toBe("Oi Magno Silva");
    expect(montarMensagem([null, MENSAGEM_RELACIONAMENTO_PADRAO], v)).toContain("serviços no Condomínio Ybyrá");
  });
  it("canal: WhatsApp quando há telefone, e-mail quando não há; canal fixo sem destino não envia", () => {
    expect(canalEfetivo({ canal: "auto", telefone: "5511999990000", email: "a@b.com" })).toBe("whatsapp");
    expect(canalEfetivo({ canal: "auto", telefone: "", email: "a@b.com" })).toBe("email");
    expect(canalEfetivo({ canal: "email", telefone: "5511999990000", email: "" })).toBeNull();
    expect(canalEfetivo({ canal: "auto", telefone: "", email: "" })).toBeNull();
  });
  it("valida o contato antes de gravar", () => {
    expect(erroContato(base(), "2026-12-21")).toBeNull();
    expect(erroContato({ ...base(), nome: " " }, "2026-12-21")).toBe("Informe o nome do contato.");
    expect(erroContato({ ...base(), aniversario_ativo: true, telefone: "5511999990000" }, "2026-12-21")).toMatch(/data de nascimento/);
    expect(erroContato({ ...base(), relacionamento_ativo: true }, "2026-12-21")).toBe("Informe telefone ou e-mail para as mensagens automáticas.");
    expect(erroContato({ ...base(), relacionamento_ativo: true, canal: "whatsapp", email: "a@b.com" }, "2026-12-21")).toMatch(/telefone para enviar por WhatsApp/);
    expect(erroContato({ ...base(), relacionamento_dias: 3 }, "2026-12-21")).toMatch(/entre 7 e 730/);
    expect(erroContato({ ...base(), data_nascimento: "2027-01-01" }, "2026-12-21")).toBe("Data de nascimento inválida.");
  });
  it("cargos: lista de fábrica com os já usados, sem repetir e em ordem alfabética", () => {
    const o = opcoesCargo(["sindico", "Engenheiro", "Outro"], "Jardineiro");
    expect(o.filter((c) => /s[ií]ndico$/i.test(c) && !/sub/i.test(c))).toEqual(["Síndico"]);
    expect(o).toEqual([...o].sort((a, b) => a.localeCompare(b, "pt-BR")));
    expect(o).toEqual(expect.arrayContaining(["Engenheiro", "Gerente", "Integrador", "Jardineiro", "Zelador"]));
    expect(o).not.toContain("Outro");
  });
  it("lead é um cliente em prospecção: filtro Clientes não o inclui", () => {
    const r = { is_cliente: true, is_fornecedor: false };
    expect(papelComercial(r, true)).toBe("Lead");
    expect(papelComercial({ is_cliente: true, is_fornecedor: true }, false)).toBe("Cliente / Fornecedor");
    expect(passaPapel("cliente", r, true)).toBe(false);
    expect(passaPapel("lead", r, true)).toBe(true);
    expect(passaPapel("cliente", r, false)).toBe(true);
    expect(passaPapel("todos", r, true)).toBe(true);
    expect(passaPapel("lead", { is_cliente: false, is_fornecedor: true }, true)).toBe(false);
  });
});
