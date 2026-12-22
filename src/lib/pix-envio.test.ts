import { describe, expect, it } from "vitest";
import { conferenciaMudouAlgo, ajusteBoleto, erroValorBoleto, valorMinimoDaRecusa, meioDaForma, erroValorPix, desfechoEnvio, erroPixEnvio, pixEnvioDe, pixEnvioVivo, podeLiberarPix, statusDoBanco, statusDoBoleto, statusDoRetorno, statusPagamentoBanco, contarConferencia, enviosParaConferir, LIMITE_CONFERENCIA_BANCO, podeConsultarEnvio, resumoConferencia } from "./pix-envio";

describe("Envio de Pix pelo banco", () => {
  it("Registrar pagamento envia Pix e boleto; outras formas não disparam o banco", () => {
    expect(meioDaForma("Pix")).toBe("pix");
    expect(meioDaForma("Boleto")).toBe("boleto");
    for (const forma of ["Dinheiro", "Transferência", "Cheque", "Cartão de crédito", ""]) expect(meioDaForma(forma)).toBeNull();
  });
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
    expect(erroPixEnvio("Título sem boleto emitido.")).toMatch(/versão 6/);
    expect(erroPixEnvio("Inter recusou o Pix: chave inválida")).toBe("Inter recusou o Pix: chave inválida");
    expect(erroPixEnvio("Could not find the function public.fn_boleto_pagamento_reservar in the schema cache", "boleto")).toMatch(/boleto.*conectcon-pix-envio\.sql/);
  });
  it("boleto: só REALIZADO ou PAGO no banco conta como pago", () => {
    for (const s of ["REALIZADO", "PAGO", "AGENDADO_REALIZADO"]) expect(statusDoBoleto(s)).toBe("pago");
    expect(statusDoBoleto("AGUARDANDO_APROVACAO")).toBe("aguardando_aprovacao");
    for (const s of ["AGENDADO", "PAGAMENTO_AGENDADO"]) expect(statusDoBoleto(s)).toBe("agendado");
    for (const s of ["EMPROCESSAMENTO", "APROVADO", "APROVADO_AGUARDO_RETENTATIVA"]) expect(statusDoBoleto(s)).toBe("processando");
  });
  it("boleto: cancelamento, reprovação, erro e aprovação expirada liberam nova tentativa", () => {
    for (const s of ["CANCELADO", "AGENDADO_CANCELADO", "REPROVADO", "ERRO", "ERRO_PAGAMENTO", "APROVACAO_EXPIRADA", "AGENDADO_NAO_REALIZADO"]) expect(statusDoBoleto(s)).toBe("falhou");
  });
  it("boleto: não compensado ou situação desconhecida fica sem confirmação, nunca pago nem liberado", () => {
    for (const s of ["NAO_COMPENSADO", "", undefined, "OUTRO"]) expect(statusDoBoleto(s)).toBe("incerto");
  });
  it("o selo fala do meio usado e registros antigos, sem meio, são Pix", () => {
    expect(statusPagamentoBanco("boleto", "aguardando_aprovacao").label).toBe("Boleto aguardando aprovação");
    expect(statusPagamentoBanco("pix", "pago").label).toBe("Pix pago");
    expect(pixEnvioDe({ id: "1", status: "pago" })?.meio).toBe("pix");
    expect(pixEnvioDe({ id: "1", status: "agendado", meio: "boleto", linha_digitavel: "123" })).toMatchObject({ meio: "boleto", linha_digitavel: "123" });
  });
});

describe("Valor do Pix parcial", () => {
  it("aceita valor parcial e saldo integral", () => {
    expect(erroValorPix(400, 1000)).toBeNull();
    expect(erroValorPix(1000, 1000)).toBeNull();
    expect(erroValorPix(0.01, 0.01)).toBeNull();
  });
  it("barra zero, negativo e inválido", () => {
    for (const valor of [0, -1, NaN, Infinity]) expect(erroValorPix(valor, 1000)).toMatch(/maior que zero/);
  });
  it("barra valor acima do saldo", () => {
    expect(erroValorPix(1000.01, 1000)).toMatch(/saldo/);
  });
  it("boleto vencido: o valor informado quita o saldo e a diferença é juros e multa ou desconto", () => {
    expect(ajusteBoleto(1262.33, 1261.93)).toEqual({ acrescimo: 0.4, desconto: 0 });
    expect(ajusteBoleto(1261.93, 1261.93)).toEqual({ acrescimo: 0, desconto: 0 });
    expect(ajusteBoleto(1200, 1261.93)).toEqual({ acrescimo: 0, desconto: 61.93 });
    for (const valor of [0, -1, NaN, Infinity]) expect(erroValorBoleto(valor)).toMatch(/maior que zero/);
    expect(erroValorBoleto(1262.33)).toBeNull();
  });
  it("lê o valor mínimo que o banco informou ao recusar o boleto", () => {
    expect(valorMinimoDaRecusa("Inter recusou o boleto: Pagamento mínimo aceito: R$ 1262.27. Gentileza alterar o valor total pago para prosseguir.")).toBe(1262.27);
    expect(valorMinimoDaRecusa("Pagamento minimo aceito: R$ 1.262,27.")).toBe(1262.27);
    expect(valorMinimoDaRecusa("Inter recusou o boleto: saldo insuficiente")).toBeNull();
    expect(valorMinimoDaRecusa("")).toBeNull();
  });
});

describe("Botão Atualizar: conferência dos pagamentos no banco", () => {
  const envio = (o: Record<string, unknown>) => pixEnvioDe({ id: "1", meio: "pix", status: "aguardando_aprovacao", tem_protocolo: true, ...o })!;
  it("confere só pagamento em andamento que o banco consegue localizar", () => {
    expect(podeConsultarEnvio(envio({}))).toBe(true);
    expect(podeConsultarEnvio(envio({ status: "agendado", meio: "boleto" }))).toBe(true);
    expect(podeConsultarEnvio(envio({ status: "incerto", meio: "boleto", tem_protocolo: false }))).toBe(true);
    expect(podeConsultarEnvio(envio({ status: "incerto", tem_protocolo: false }))).toBe(false);
    expect(podeConsultarEnvio(envio({ status: "enviando", tem_protocolo: false }))).toBe(false);
    expect(podeConsultarEnvio(envio({ status: "pago" }))).toBe(false);
    expect(podeConsultarEnvio(envio({ status: "falhou" }))).toBe(false);
  });
  it("respeita o teto por clique e informa o que ficou para depois", () => {
    const lista = Array.from({ length: 32 }, (_, i) => envio({ id: String(i + 1) }));
    const r = enviosParaConferir([...lista, envio({ id: "x", status: "pago" })]);
    expect(r.conferir.length).toBe(LIMITE_CONFERENCIA_BANCO);
    expect(r.restantes).toBe(2);
    expect(enviosParaConferir([envio({ status: "pago" })])).toEqual({ conferir: [], restantes: 0 });
  });
  it("ao abrir a tela só avisa quando o banco confirmou ou recusou algum pagamento", () => {
    expect(conferenciaMudouAlgo(contarConferencia([]))).toBe(false);
    expect(conferenciaMudouAlgo(contarConferencia(["aguardando_aprovacao", "agendado", null], 2))).toBe(false);
    expect(conferenciaMudouAlgo(contarConferencia(["aguardando_aprovacao", "pago"]))).toBe(true);
    expect(conferenciaMudouAlgo(contarConferencia(["falhou"]))).toBe(true);
  });
  it("resume o que o banco respondeu, sem aviso quando não havia o que conferir", () => {
    expect(resumoConferencia(contarConferencia([]))).toBeNull();
    expect(resumoConferencia(contarConferencia(["pago", "pago"]))).toEqual({ tipo: "success", texto: "2 pagamentos confirmados pelo banco e baixados." });
    expect(resumoConferencia(contarConferencia(["aguardando_aprovacao"]))).toEqual({ tipo: "info", texto: "1 pagamento ainda sem confirmação do banco." });
    const misto = resumoConferencia(contarConferencia(["pago", "falhou", "agendado", null], 3));
    expect(misto?.tipo).toBe("error");
    expect(misto?.texto).toBe("1 pagamento confirmado pelo banco e baixado; 1 pagamento recusado pelo banco (continua em aberto); 1 pagamento ainda sem confirmação do banco; 1 pagamento não pôde ser consultado agora; 3 ficaram para a próxima atualização.");
  });
});
