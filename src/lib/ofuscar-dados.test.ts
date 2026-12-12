import { describe, expect, it } from "vitest";
import {
  descreverSensiveis,
  detectarSensiveis,
  ofuscarCartao,
  ofuscarCnpj,
  ofuscarCpf,
  ofuscarEmail,
  ofuscarSenha,
  ofuscarTelefone,
  ofuscarTexto,
} from "@/lib/ofuscar-dados";

describe("ofuscarEmail", () => {
  it("mantém o domínio e esconde o meio do nome", () => {
    expect(ofuscarEmail("niltoncsharp@gmail.com")).toBe("n*****p@gmail.com");
  });
  it("nome curto esconde tudo depois da primeira letra", () => {
    expect(ofuscarEmail("ab@x.com")).toBe("a*****@x.com");
    expect(ofuscarEmail("a@x.com")).toBe("a*****@x.com");
  });
  it("sem @ não altera", () => {
    expect(ofuscarEmail("nilton")).toBe("nilton");
  });
});

describe("ofuscarCpf / ofuscarCnpj", () => {
  it("CPF some o meio e os dígitos verificadores", () => {
    expect(ofuscarCpf("123.456.789-01")).toBe("123.456.***-01");
    expect(ofuscarCpf("12345678901")).toBe("123.456.***-01");
  });
  it("CNPJ some o meio da raiz e os verificadores", () => {
    expect(ofuscarCnpj("12.345.678/0001-90")).toBe("12.345.***/0001-**");
    expect(ofuscarCnpj("12345678000190")).toBe("12.345.***/0001-**");
  });
  it("número com tamanho errado fica como está", () => {
    expect(ofuscarCpf("123.456.789-0")).toBe("123.456.789-0");
    expect(ofuscarCnpj("12.345.678/0001-9")).toBe("12.345.678/0001-9");
  });
});

describe("ofuscarTelefone / ofuscarCartao", () => {
  it("telefone mantém DDD e os 4 últimos", () => {
    expect(ofuscarTelefone("(11) 91234-5678")).toBe("(11) 9****-5678");
    expect(ofuscarTelefone("5511912345678")).toBe("55 (11) 9****-5678");
    expect(ofuscarTelefone("(11) 3456-7890")).toBe("(11) ****-7890");
  });
  it("cartão mostra só os 4 últimos", () => {
    expect(ofuscarCartao("4111 1111 1111 1234")).toBe("**** **** **** 1234");
    expect(ofuscarCartao("4111111111111234")).toBe("**** **** **** 1234");
  });
});

describe("detectarSensiveis", () => {
  it("senha digitada no texto some, o rótulo fica", () => {
    const r = detectarSensiveis("A senha do portal é senha: MinhaSenha123 ok?");
    expect(r.map((x) => x.tipo)).toEqual(["senha"]);
    expect(r[0]?.ofuscado).toBe("senha: ****");
  });
  it("acha e-mail e CPF na mesma frase, na ordem em que aparecem", () => {
    const r = detectarSensiveis("Segue o cadastro: niltoncsharp@gmail.com e CPF 123.456.789-01");
    expect(r.map((x) => x.tipo)).toEqual(["email", "cpf"]);
    expect(r.map((x) => x.ofuscado)).toEqual(["n*****p@gmail.com", "123.456.***-01"]);
  });
  it("telefone com DDD não é lido como CPF", () => {
    expect(detectarSensiveis("Contato: (11) 91234-5678").map((x) => x.tipo)).toEqual(["telefone"]);
  });
  it("CNPJ formatado não é lido como telefone", () => {
    const r = detectarSensiveis("CNPJ 12.345.678/0001-90");
    expect(r.map((x) => x.tipo)).toEqual(["cnpj"]);
    expect(r[0]?.ofuscado).toBe("12.345.***/0001-**");
  });
  it("cartão em 4 grupos vira só os 4 últimos", () => {
    const r = detectarSensiveis("Pague com 4111 1111 1111 1234");
    expect(r.map((x) => x.tipo)).toEqual(["cartao"]);
    expect(r[0]?.ofuscado).toBe("**** **** **** 1234");
  });
  it("não ofusca nada dentro de link", () => {
    const texto = "Acesse https://conectcon.com/suporte?email=niltoncsharp@gmail.com";
    expect(detectarSensiveis(texto)).toEqual([]);
  });
  it("texto sem dado sensível não detecta nada", () => {
    expect(detectarSensiveis("Bom dia! Seu técnico chega às 14h, tudo bem?")).toEqual([]);
  });
  it("texto vazio não detecta nada", () => {
    expect(detectarSensiveis("")).toEqual([]);
  });
});

describe("ofuscarTexto", () => {
  it("reescreve só os trechos sensíveis, preservando o resto", () => {
    const antes = "Confirma pra mim: niltoncsharp@gmail.com / 123.456.789-01 ?";
    expect(ofuscarTexto(antes).texto).toBe("Confirma pra mim: n*****p@gmail.com / 123.456.***-01 ?");
  });
  it("sem sensível devolve o mesmo texto", () => {
    expect(ofuscarTexto("Oi, tudo bem?")).toEqual({ texto: "Oi, tudo bem?", itens: [] });
  });
  it("não perde quebra de linha nem pontuação ao ofuscar", () => {
    const antes = "Dados:\nniltoncsharp@gmail.com,\n(11) 91234-5678.";
    expect(ofuscarTexto(antes).texto).toBe("Dados:\nn*****p@gmail.com,\n(11) 9****-5678.");
  });
});

describe("descreverSensiveis", () => {
  it("resume um tipo só", () => {
    expect(descreverSensiveis(detectarSensiveis("a@b.com"))).toBe("1 e-mail");
  });
  it("conta e junta tipos diferentes", () => {
    const itens = detectarSensiveis("a@b.com, c@d.com e CPF 123.456.789-01");
    expect(descreverSensiveis(itens)).toBe("2 e-mails e 1 CPF");
  });
});
