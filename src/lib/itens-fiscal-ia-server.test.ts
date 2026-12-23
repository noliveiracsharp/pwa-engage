import { describe, expect, it, vi, beforeEach } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), stream: vi.fn(), fetch: vi.fn() }));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeader: () => "Bearer teste" }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/integrations/supabase/client", () => ({
  SUPABASE_URL: "https://teste.invalid",
  SUPABASE_PUBLISHABLE_KEY: "teste",
}));
vi.mock("@lovable.dev/ai-gateway", () => ({
  streamResponse: mocks.stream,
  GatewayError: class extends Error {},
}));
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
  mocks.rpc.mockResolvedValue({ data: true, error: null });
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
  it("não repete automaticamente uma chamada com falha", async () => {
    mocks.stream.mockRejectedValue(new Error("rede"));
    expect(await sugerirFiscal(input)).toHaveProperty("erro");
    expect(mocks.stream).toHaveBeenCalledTimes(1);
  });
});
