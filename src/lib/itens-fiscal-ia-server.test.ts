import { describe, expect, it, vi, beforeEach } from "vitest";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  stream: vi.fn(),
  fetch: vi.fn(),
  streamText: vi.fn(),
  openai: vi.fn(),
}));
vi.mock("ai", () => ({ streamText: mocks.streamText }));
vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: (o: unknown) => {
    mocks.openai(o);
    return { responses: (m: string) => m };
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeader: () => "Bearer teste" }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/integrations/supabase/client", () => ({
  SUPABASE_URL: "https://teste.invalid",
  SUPABASE_PUBLISHABLE_KEY: "teste",
}));
vi.mock("@lovable.dev/ai-gateway", () => ({
  streamResponse: mocks.stream,
  GatewayError: class extends Error {
    code = "unknown";
    httpStatus?: number;
    constructor(code?: string, httpStatus?: number) {
      super("falha");
      if (code) this.code = code;
      if (httpStatus) this.httpStatus = httpStatus;
    }
  },
}));
import { GatewayError } from "@lovable.dev/ai-gateway";
const erroGateway = (code: string, status?: number) =>
  new (GatewayError as unknown as new (c: string, s?: number) => Error)(code, status);
import { sugerirFiscal } from "./itens-fiscal-ia.server";
const input = {
  empresaId: "00000000-0000-0000-0000-000000000001",
  item: {
    descricao: "Switch de rede",
    marca: "",
    modelo: "",
    tipo: "Produto",
    categoria: "Redes",
    especificacao: "",
  },
  contexto: { regime: "simples" as const, operacao: "revenda_interna" as const },
};
const s = {
  ncm: "85176259",
  cest: "2106400",
  origem: "0",
  cfop_padrao: "5102",
  csosn_cst: "102",
  lc116: "",
  justificativa: "Conferir classificação técnica.",
};
function events(completo = true, recusa = false) {
  return (async function* () {
    yield { type: "response.output_text.delta", delta: JSON.stringify(s) };
    if (recusa) yield { type: "response.refusal.delta", delta: "Recusado" };
    yield {
      type: "response.completed",
      response: { status: completo ? "completed" : "incomplete" },
    };
  })();
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  // Autorização fiscal liberada; ia_autorizar ausente (bancos antigos) cai na IA da plataforma.
  mocks.rpc.mockImplementation(async (fn: string) =>
    fn === "fn_item_fiscal_ia_autorizar"
      ? { data: true, error: null }
      : { data: null, error: { message: "sem função" } },
  );
  mocks.stream.mockResolvedValue(events());
  mocks.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ codigo: "8517.62.59", descricao: "Equipamentos de rede" }),
  });
});
describe("sugestão fiscal no servidor", () => {
  it("nega autorização antes de consumir IA", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "negado" } });
    expect(await sugerirFiscal(input)).toHaveProperty("erro");
    expect(mocks.stream).not.toHaveBeenCalled();
  });
  it("consome conclusão, valida NCM e não infere origem", async () => {
    const r = await sugerirFiscal(input);
    expect(r.sugestao?.campos).toEqual({
      ncm: "85176259",
      cest: "2106400",
      cfop_padrao: "5102",
      csosn_cst: "102",
    });
    expect(mocks.fetch).toHaveBeenCalledWith("https://brasilapi.com.br/api/ncm/v1/85176259");
    expect(mocks.stream.mock.calls[0]?.[0]).toMatchObject({ model: "openai/gpt-6.1-sol" });
  });
  it("não aplica NCM nem CEST se catálogo indisponível", async () => {
    mocks.fetch.mockRejectedValue(new Error("indisponível"));
    const r = await sugerirFiscal(input);
    expect(r.sugestao?.campos).toEqual({ cfop_padrao: "5102", csosn_cst: "102" });
    expect(r.sugestao?.avisoNcm).toContain("indisponível");
  });
  it("recusa saída incompleta e recusa do provedor", async () => {
    mocks.stream.mockResolvedValueOnce(events(false)).mockResolvedValueOnce(events(true, true));
    expect(await sugerirFiscal(input)).toHaveProperty("erro");
    expect(await sugerirFiscal(input)).toHaveProperty("erro");
  });
  it("explica quando a IA da plataforma não está configurada no servidor", async () => {
    mocks.stream.mockRejectedValue(erroGateway("configuration_error"));
    const r = await sugerirFiscal(input);
    expect(r.erro).toContain("não está configurada neste servidor");
    expect(r.erro).toContain("Empresas → Inteligência Artificial");
    expect(mocks.stream).toHaveBeenCalledTimes(1);
  });
  it("diferencia falta de créditos, limite e falha desconhecida", async () => {
    mocks.stream.mockRejectedValueOnce(erroGateway("payment_required", 402));
    expect((await sugerirFiscal(input)).erro).toContain("Créditos de IA insuficientes");
    mocks.stream.mockRejectedValueOnce(erroGateway("rate_limited", 429));
    expect((await sugerirFiscal(input)).erro).toContain("Limite de solicitações");
    mocks.stream.mockRejectedValueOnce(erroGateway("network_error"));
    expect((await sugerirFiscal(input)).erro).toContain("motivo: network_error");
  });
  describe("com chave de IA da empresa", () => {
    const propria = (extra: Record<string, unknown> = {}) =>
      mocks.rpc.mockImplementation(async (fn: string) =>
        fn === "fn_item_fiscal_ia_autorizar"
          ? { data: true, error: null }
          : {
              data: {
                permitido: true,
                origem: "propria",
                provedor: "openai",
                chave: "k",
                ...extra,
              },
              error: null,
            },
      );
    it("usa a chave da empresa e não chama a IA da plataforma", async () => {
      propria();
      mocks.streamText.mockReturnValue({
        text: Promise.resolve("```json\n" + JSON.stringify(s) + "\n```"),
      });
      const r = await sugerirFiscal(input);
      expect(r.sugestao?.campos).toEqual({
        ncm: "85176259",
        cest: "2106400",
        cfop_padrao: "5102",
        csosn_cst: "102",
      });
      expect(mocks.openai).toHaveBeenCalledWith({ apiKey: "k" });
      expect(mocks.stream).not.toHaveBeenCalled();
      expect(mocks.streamText.mock.calls[0]?.[0]).toMatchObject({ maxRetries: 0 });
    });
    it("avisa quando a chave da empresa é recusada, sem repetir", async () => {
      propria();
      mocks.streamText.mockImplementation((o: { onError: (e: { error: unknown }) => void }) => {
        // Como a biblioteca real: avisa o erro do provedor e rejeita o texto sem status.
        o.onError({ error: Object.assign(new Error("401"), { statusCode: 401 }) });
        return { text: Promise.reject(new Error("NoOutputGeneratedError")) };
      });
      const r = await sugerirFiscal(input);
      expect(r.erro).toContain("chave de IA da empresa foi recusada");
      expect(mocks.streamText).toHaveBeenCalledTimes(1);
    });
    it("não aplica nada quando a resposta não é JSON válido", async () => {
      propria();
      mocks.streamText.mockReturnValue({ text: Promise.resolve("Não sei classificar.") });
      const r = await sugerirFiscal(input);
      expect(r.sugestao).toBeUndefined();
      expect(r.erro).toContain("formato");
    });
    it("recusa provedor desconhecido e empresa sem IA liberada", async () => {
      propria({ provedor: "outro" });
      expect((await sugerirFiscal(input)).erro).toContain("provedor de IA configurado");
      mocks.rpc.mockImplementation(async (fn: string) =>
        fn === "fn_item_fiscal_ia_autorizar"
          ? { data: true, error: null }
          : { data: { permitido: false, motivo: "sem_empresa" }, error: null },
      );
      expect((await sugerirFiscal(input)).erro).toContain("não está liberado");
      expect(mocks.streamText).not.toHaveBeenCalled();
      expect(mocks.stream).not.toHaveBeenCalled();
    });
  });
  it("não repete automaticamente uma chamada com falha", async () => {
    mocks.stream.mockRejectedValue(new Error("rede"));
    expect(await sugerirFiscal(input)).toHaveProperty("erro");
    expect(mocks.stream).toHaveBeenCalledTimes(1);
  });
});
