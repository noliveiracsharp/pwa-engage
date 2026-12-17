import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../../supabase/external/cobranca-regua-v22.ts", import.meta.url), "utf8");
const section = source.slice(source.indexOf("async function processarCarteiraAviso"), source.indexOf("Deno.serve"));
const js = ts.transpileModule(section, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function setup(canal = "whatsapp", repeated = false) {
  const ctx = { canal, empresa_id: "fornecedora", empresa: { nome: "Empresa" }, nome: "Gil", destino: canal === "email" ? "gil@example.test" : "11999998888", cliente: "Ybyrá", servico: "Access", observacao: "Prioridade", solicitante: "Zipp" };
  const insts = [{ instance_id: "atendimento", token: "fake", finalidade: "atendimento" }, { instance_id: "notificacoes", token: "fake", finalidade: "notificacoes" }];
  const admin = { rpc: vi.fn().mockImplementation((n: string) => n === "fn_motor_empresas_instancias" ? { eq: vi.fn().mockResolvedValue({ data: insts, error: null }) } : Promise.resolve({ data: n === "carteira_aviso_reservar" && !repeated ? ctx : null, error: null })) };
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ messageId: "msg-1" }), { status: 200 }));
  const email = vi.fn().mockResolvedValue(undefined);
  const padrao = vi.fn().mockReturnValue("<html>layout oficial</html>");
  const send = new Function("admin", "fetch", "enviarEmail", "emailPadrao", "esc", "DOMINIO_PADRAO", `${js};return processarCarteiraAviso;`)(admin, fetch, email, padrao, (v: unknown) => String(v), "https://atendeai.co") as (token: string) => Promise<void>;
  return { ctx, send, admin, fetch, email, padrao, insts };
}
describe("avisos comerciais de demandas", () => {
  it("WhatsApp usa fornecedora, instância de avisos e confirma ID aceito", async () => {
    const s = setup(); await s.send("token");
    expect(s.fetch).toHaveBeenCalledOnce();
    expect(s.fetch.mock.calls[0]![0]).toContain("/instances/notificacoes/");
    const req = s.fetch.mock.calls[0]![1] as RequestInit;
    expect(JSON.parse(String(req.body))).toMatchObject({ phone: "5511999998888" });
    expect(String(req.body)).toContain("Ybyrá");
    expect(s.admin.rpc).toHaveBeenCalledWith("carteira_aviso_finalizar", { p_token: "token", p_status: "aceito", p_erro: null, p_provedor_id: "msg-1" });
    expect(s.email).not.toHaveBeenCalled();
  });
  it("e-mail reutiliza layout oficial e remetente comercial da fornecedora", async () => {
    const s = setup("email"); await s.send("token");
    expect(s.email).toHaveBeenCalledWith({ empresa_id: "fornecedora" }, {}, "gil@example.test", "Nova demanda: Access", "<html>layout oficial</html>", "comercial");
    expect(s.padrao).toHaveBeenCalledWith(s.ctx.empresa, expect.objectContaining({ link: "https://atendeai.co/parceiros?aba=parceiros/carteira&visao=demandas" }));
    expect(s.fetch).not.toHaveBeenCalled();
  });
  it("reserva já tomada não envia de novo", async () => {
    const s = setup("email", true); await s.send("token");
    expect(s.email).not.toHaveBeenCalled(); expect(s.fetch).not.toHaveBeenCalled();
  });
  it("timeout fica incerto sem repetir", async () => {
    const s = setup(); s.fetch.mockRejectedValueOnce(new Error("timeout")); await s.send("token");
    expect(s.fetch).toHaveBeenCalledOnce();
    expect(s.admin.rpc).toHaveBeenCalledWith("carteira_aviso_finalizar", expect.objectContaining({ p_status: "incerto" }));
  });
  it("telefone inválido falha sem chamar provedor", async () => {
    const s = setup(); s.ctx.destino = ""; await s.send("token");
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.admin.rpc).toHaveBeenCalledWith("carteira_aviso_finalizar", expect.objectContaining({ p_status: "falhou" }));
  });
  it("sucesso sem ID não promete envio", async () => {
    const s = setup(); s.fetch.mockResolvedValueOnce(new Response('{}')); await s.send("token");
    expect(s.admin.rpc).toHaveBeenCalledWith("carteira_aviso_finalizar", expect.objectContaining({ p_status: "incerto" }));
  });
  it("recusa explícita fica falha", async () => {
    const s = setup(); s.fetch.mockResolvedValueOnce(new Response('{}', { status: 403 })); await s.send("token");
    expect(s.admin.rpc).toHaveBeenCalledWith("carteira_aviso_finalizar", expect.objectContaining({ p_status: "falhou" }));
  });
});
