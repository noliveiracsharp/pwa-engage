import { afterEach, describe, expect, it, vi } from "vitest";
import { dispararMensagem, separarLink } from "@/lib/atendimentos-envio";

describe("separarLink", () => {
  it("move o link para o botão sem apagar o rótulo escrito", () => {
    const r = separarLink("Olá! Aguarda aprovação.\n\nRevise e aprove: https://x.co/cotacoes?id=1");
    expect(r.url).toBe("https://x.co/cotacoes?id=1");
    expect(r.mensagem).toBe("Olá! Aguarda aprovação.\n\nRevise e aprove:");
  });
  it("sem link mantém o texto", () => {
    expect(separarLink("Oi")).toEqual({ mensagem: "Oi", url: null });
  });
  it("preserva a frase da agenda e a assinatura do atendente", () => {
    const frase = "*Miguel Marques:*\nPara hoje não seria possível, porém eles podem marcar um horário a partir de segunda-feira pela nossa agenda:";
    expect(separarLink(`${frase} https://conectcon.com/suporte#capacita`)).toEqual({
      mensagem: frase, url: "https://conectcon.com/suporte#capacita",
    });
  });
  it("mantém a vírgula fora do link e conserva o restante da frase", () => {
    expect(separarLink("*Miguel Marques:*\nTambém realizamos um Webinar referente a tela de Smart Mail: https://conectcon.com/suporte#webinar, onde é mostrado todos os detalhes do produto.")).toEqual({
      mensagem: "*Miguel Marques:*\nTambém realizamos um Webinar referente a tela de Smart Mail: , onde é mostrado todos os detalhes do produto.",
      url: "https://conectcon.com/suporte#webinar",
    });
  });
  it.each([".", ",", ";", "!", "?", ":", ").", "];"])("pontuação final %s não vai para o botão", (pontuacao) => {
    const r = separarLink(`Confira: https://x.co/pagina${pontuacao}`);
    expect(r.url).toBe("https://x.co/pagina");
    expect(r.mensagem).toBe(`Confira: ${pontuacao}`);
  });
  it("preserva parênteses internos, query e fragmento da URL", () => {
    expect(separarLink("Confira https://x.co/item_(a)?id=1&origem=chat#parte").url)
      .toBe("https://x.co/item_(a)?id=1&origem=chat#parte");
  });
  it("não apaga outros links nem quebra de linha do texto", () => {
    expect(separarLink("Um: https://x.co/um\n\n\nDois: https://x.co/dois")).toEqual({
      mensagem: "Um: https://x.co/um\n\n\nDois:", url: "https://x.co/dois",
    });
  });
  it("usa orientação padrão somente quando a mensagem é apenas o link", () => {
    expect(separarLink("https://x.co")).toEqual({ mensagem: "Toque no botão abaixo.", url: "https://x.co" });
  });
});

describe("envio de texto com link", () => {
  afterEach(() => vi.unstubAllGlobals());
  const instancia = { instance_id: "teste", token: "simulado" };
  const texto = "*Atendente:*\nAgende pela nossa agenda: https://x.co/agenda";
  const envio = { instancia, telefone: "11999999999", texto, mensagemId: null, atendimentoId: null };

  it("envia o corpo completo com botão, uma única vez", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ messageId: "id-teste" })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(dispararMensagem(envio)).resolves.toBe("id-teste");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opcoes] = fetchMock.mock.calls[0]!;
    expect(url).toContain("/send-button-actions");
    expect(JSON.parse(opcoes.body)).toEqual({
      phone: "5511999999999", message: "*Atendente:*\nAgende pela nossa agenda:",
      buttonActions: [{ id: "1", type: "URL", url: "https://x.co/agenda", label: "Acesse" }],
    });
  });
  it("quando o botão é recusado envia o texto original com o link na posição original", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("recusado", { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ messageId: "id-texto" })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(dispararMensagem(envio)).resolves.toBe("id-texto");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, opcoes] = fetchMock.mock.calls[1]!;
    expect(url).toContain("/send-text");
    expect(JSON.parse(opcoes.body).message).toBe(texto);
  });
});
