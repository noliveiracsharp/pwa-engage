import { describe, expect, it } from "vitest";
import { autorizacaoPosterior, estadoEnvio, eventoAcesso, type EnvioComprovacao, type NotaComprovacao } from "./cobranca-comprovacao";
const nota: NotaComprovacao = { id: "589", tipo: "nfse", numero: "589", status: "autorizada", criada_em: "2026-12-11T10:00:00Z", autorizacao_registrada_em: "2026-12-12T10:00:00Z" };
const envio: EnvioComprovacao = { id: "1", canal: "email", destino: "financeiro@exemplo.com", status: "enviado", erro: null, enviado_em: "2026-12-02T20:04:00Z", aberto_em: null, aberturas: 0, origem: "manual" };
describe("comprovação sem presumir leitura nem envio de nota", () => {
  it("só alerta com autorização registrada posterior a todos os envios confirmados", () => {
    expect(autorizacaoPosterior(nota, [envio])).toBe(true);
    expect(autorizacaoPosterior(nota, [envio, { ...envio, enviado_em: "2026-12-13T10:00:00Z" }])).toBe(false);
  });
  it("não usa criação, nota cancelada ou histórico vazio como prova", () => {
    expect(autorizacaoPosterior({ ...nota, autorizacao_registrada_em: null }, [envio])).toBe(false);
    expect(autorizacaoPosterior({ ...nota, status: "cancelada" }, [envio])).toBe(false);
    expect(autorizacaoPosterior(nota, [])).toBe(false);
  });
  it("tentativas falhas, incertas ou pendentes não removem alerta de envio anterior", () => {
    for (const status of ["falhou", "incerto", "pendente"]) {
      expect(autorizacaoPosterior(nota, [envio, { ...envio, status, enviado_em: "2026-12-13T10:00:00Z" }])).toBe(true);
      expect(autorizacaoPosterior(nota, [{ ...envio, status }])).toBe(false);
    }
  });
  it("acesso não transforma falha ou incerteza em envio confirmado", () => {
    expect(estadoEnvio("falhou", true)).toBe("Falhou");
    expect(estadoEnvio("incerto", true)).toBe("Sem confirmação");
    expect(estadoEnvio("pendente", true)).toBe("Aguardando confirmação");
    expect(estadoEnvio("enviado", true)).toBe("Acesso detectado");
    expect(estadoEnvio("enviado", false)).toBe("Aceito pelo provedor");
  });
  it("eventos distinguem solicitação da nota, boleto e abertura da mensagem", () => {
    expect(eventoAcesso("nota")).toBe("Solicitou a nota fiscal");
    expect(eventoAcesso("boleto")).toBe("Solicitou o boleto");
    expect(eventoAcesso("email")).toBe("Abertura de e-mail detectada");
    expect(eventoAcesso("fatura")).toBe("Acessou a página da fatura");
  });
});