import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ ler: vi.fn(), enviar: vi.fn() }));
vi.mock("./procedures-lista", () => ({ tabelaLeitura: mocks.ler }));
vi.mock("./atendimentos-envio", () => ({ dispararMensagem: mocks.enviar, sanitizarTelefone: (v: unknown) => String(v ?? "") }));
import { criarEnvioWhatsappCondominio, instanciaAvisoCondominio } from "./cond-manutencoes-envio";
import { motivoAvisoManutencao, processarAvisosManutencao } from "./cond-manutencoes";
const consultas: string[] = [];
let rows: Record<string, unknown>;
beforeEach(() => {
  consultas.length = 0; rows = {}; mocks.enviar.mockReset(); mocks.ler.mockReset();
  mocks.ler.mockImplementation((t: string) => {
    let id = "";
    const q = { select: () => q, eq: (_: string, v: string) => { id = v; return q; }, maybeSingle: () => q,
      then: (resolve: (v: unknown) => void) => { consultas.push(`${t}:${id}`); return Promise.resolve({ data: rows[`${t}:${id}`] ?? (t === "empresas_instancias" ? [] : null), error: null }).then(resolve); } };
    return q;
  });
});
it("prefere a conexão própria e não consulta outra empresa", async () => {
  rows["empresas_instancias:c"] = [{ id: "propria" }];
  expect(await instanciaAvisoCondominio("c")).toEqual({ id: "propria" });
  expect(consultas).toEqual(["empresas_instancias:c"]);
});
it("usa só a administradora atualmente vinculada e resolve uma vez para vários contatos", async () => {
  rows["parceiros:c"] = { administradora_id: "atual", empresa_id: "antiga" };
  rows["empresas_instancias:atual"] = [{ id: "gestora" }];
  const enviar = criarEnvioWhatsappCondominio("c");
  await enviar("5511111111111", "teste"); await enviar("5522222222222", "teste");
  expect(consultas).toEqual(["empresas_instancias:c", "parceiros:c", "empresas_instancias:atual"]);
  expect(mocks.enviar).toHaveBeenCalledTimes(2);
});
it("sem parceiro usa apenas a empresa pai persistida", async () => {
  rows["empresas:c"] = { empresa_pai_id: "pai" }; rows["empresas_instancias:pai"] = [{ id: "pai" }];
  expect(await instanciaAvisoCondominio("c")).toEqual({ id: "pai" });
});
it("sem conexão não dispara", async () => {
  expect(await criarEnvioWhatsappCondominio("c")("5511111111111", "teste")).toContain("Nenhum WhatsApp disponível");
  expect(mocks.enviar).not.toHaveBeenCalled();
});
it("erro de acesso não vira ausência de conexão nem busca outra empresa", async () => {
  mocks.ler.mockImplementationOnce(() => ({ eq: () => Promise.resolve({ data: [], error: { message: "denied" } }) }));
  await expect(instanciaAvisoCondominio("c")).rejects.toThrow("Não foi possível consultar o WhatsApp autorizado");
  expect(mocks.ler).toHaveBeenCalledTimes(1);
  expect(mocks.enviar).not.toHaveBeenCalled();
});
it("ignora instância própria desativada e preserva a finalidade da gestora", async () => {
  rows["empresas_instancias:c"] = [{ id: "desativada", status: false }];
  rows["parceiros:c"] = { administradora_id: "atual" };
  rows["empresas_instancias:atual"] = [{ id: "atendimento", finalidade: "atendimento" }, { id: "avisos", finalidade: "notificacoes" }];
  expect(await instanciaAvisoCondominio("c")).toEqual({ id: "avisos", finalidade: "notificacoes" });
});
it("não tenta a gestora depois de um envio próprio incerto e continua o e-mail", async () => {
  rows["empresas_instancias:c"] = [{ id: "propria" }]; mocks.enviar.mockRejectedValue(new Error("Failed to fetch"));
  const enviar = criarEnvioWhatsappCondominio("c");
  const r = await processarAvisosManutencao([{ nome: "A", canal: "whatsapp", destino: "5511111111111" }, { nome: "A", canal: "email", destino: "a@example.com" }], d => d.canal === "whatsapp" ? enviar(d.destino, "teste") : Promise.resolve(null));
  expect(r).toMatchObject({ whatsapp: 0, email: 1, falhas: 1 });
  expect(r.detalhes[0]?.motivo).toContain("não houve nova tentativa automática");
  expect(consultas).toEqual(["empresas_instancias:c"]); expect(mocks.enviar).toHaveBeenCalledTimes(1);
});
it("diagnostica autorização e SMTP sem expor respostas privadas", () => {
  expect(motivoAvisoManutencao("SMTP não configurado", "email")).toContain("configuração de e-mail");
  expect(motivoAvisoManutencao("Z-API respondeu 403: token=segredo", "whatsapp")).toContain("falta de autorização");
  expect(motivoAvisoManutencao("erro desconhecido token=segredo", "whatsapp")).not.toContain("segredo");
});it("usa a matriz/empresa pai do cadastro (parceiro_pai_id) quando a administradora não tem WhatsApp", async () => {
  rows["parceiros:c"] = { administradora_id: "gk", parceiro_pai_id: "conectcon" };
  rows["empresas_instancias:conectcon"] = [{ id: "conectcon", finalidade: "notificacoes" }];
  expect(await instanciaAvisoCondominio("c")).toEqual({ id: "conectcon", finalidade: "notificacoes" });
  expect(consultas).toEqual(["empresas_instancias:c", "parceiros:c", "empresas_instancias:gk", "empresas_instancias:conectcon"]);
});
it("usa a empresa dona do condomínio como último recurso", async () => {
  rows["parceiros:c"] = { empresa_id: "dona" }; rows["empresas_instancias:dona"] = [{ id: "dona" }];
  expect(await instanciaAvisoCondominio("c")).toEqual({ id: "dona" });
});
it("aviso sem conexão na ordem do condomínio sai pela empresa de quem envia", async () => {
  rows["empresas_instancias:emp"] = [{ id: "empresa" }];
  expect(await criarEnvioWhatsappCondominio("c", "emp")("5511111111111", "teste")).toBeNull();
  expect(mocks.enviar).toHaveBeenCalledTimes(1);
  expect(mocks.enviar.mock.calls[0]?.[0]).toMatchObject({ instancia: { id: "empresa" } });
});
it("com conexão própria o aviso não usa a empresa de quem envia, nem depois de uma falha no disparo", async () => {
  rows["empresas_instancias:c"] = [{ id: "propria" }]; rows["empresas_instancias:emp"] = [{ id: "empresa" }];
  mocks.enviar.mockRejectedValue(new Error("Failed to fetch"));
  await expect(criarEnvioWhatsappCondominio("c", "emp")("5511111111111", "teste")).rejects.toThrow("Failed to fetch");
  expect(mocks.enviar).toHaveBeenCalledTimes(1);
  expect(mocks.enviar.mock.calls[0]?.[0]).toMatchObject({ instancia: { id: "propria" } });
});
