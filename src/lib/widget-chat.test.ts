import { describe, expect, it } from "vitest";
import { ehImagem, opcoesRapidas, partesMensagem, respostaDaOpcao } from "./widget-chat";

describe("botões de resposta do chat do site", () => {
  it("lê o menu numerado no fim da mensagem", () => {
    const ops = opcoesRapidas("Como podemos ajudar?\n1. Financeiro\n2. Suporte técnico\n3) 2ª via de boleto\n");
    expect(ops).toEqual([{ numero: 1, rotulo: "Financeiro" }, { numero: 2, rotulo: "Suporte técnico" }, { numero: 3, rotulo: "2ª via de boleto" }]);
    expect(respostaDaOpcao(ops[2]!)).toBe("3. 2ª via de boleto");
  });
  it("ignora texto comum, lista que não começa em 1 e lista longa demais", () => {
    expect(opcoesRapidas("Seu protocolo é 2026.")).toEqual([]);
    expect(opcoesRapidas("Etapas:\n2. Enviar\n3. Aguardar")).toEqual([]);
    expect(opcoesRapidas("1. Financeiro\nObrigado!")).toEqual([]);
    expect(opcoesRapidas(Array.from({ length: 13 }, (_, i) => `${i + 1}. Unidade ${i + 1}`).join("\n"))).toEqual([]);
    expect(opcoesRapidas(null)).toEqual([]);
  });
});

describe("links nas mensagens", () => {
  it("separa o endereço e mantém a pontuação fora dele", () => {
    expect(partesMensagem("Veja em https://site.com/guia.pdf. Obrigado")).toEqual([
      { tipo: "texto", valor: "Veja em " }, { tipo: "link", valor: "https://site.com/guia.pdf" }, { tipo: "texto", valor: ". Obrigado" },
    ]);
    expect(partesMensagem("sem link")).toEqual([{ tipo: "texto", valor: "sem link" }]);
    expect(partesMensagem("javascript:alert(1)")).toEqual([{ tipo: "texto", valor: "javascript:alert(1)" }]);
  });
  it("reconhece imagem pelo tipo ou pela extensão", () => {
    expect(ehImagem("imagem", "https://x.com/a")).toBe(true);
    expect(ehImagem("documento", "https://x.com/a.PNG?v=1")).toBe(true);
    expect(ehImagem("documento", "https://x.com/a.pdf")).toBe(false);
    expect(ehImagem("imagem", "data:image/png;base64,xx")).toBe(false);
  });
});
