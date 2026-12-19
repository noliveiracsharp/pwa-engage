import { describe, expect, it } from "vitest";
import { deixaDeVerPelaAtividade, deixaDeVerTarefa, donoDoProjeto, visaoCompletaDoProjeto } from "./projetos-escopo";

const ana = { gestor: false, usuarioId: "ana" };
const gestora = { gestor: true, usuarioId: "gestora" };
const tarefa = { id: "t1", criado_por: "beto", projeto_id: "p1" };

describe("perfil gestor em Projetos — regras de tela", () => {
  it("Gestor do projeto ou quem criou acompanha o projeto inteiro", () => {
    expect(donoDoProjeto({ gestor_id: "ana" }, ana)).toBe(true);
    expect(donoDoProjeto({ criado_por: "ana" }, ana)).toBe(true);
    expect(donoDoProjeto({ gestor_id: "beto" }, ana)).toBe(false);
    expect(donoDoProjeto(null, ana)).toBe(false);
    expect(donoDoProjeto({ gestor_id: "" }, { gestor: false, usuarioId: "" })).toBe(false);
  });

  it("visão completa: perfil de gestão ou dono do projeto", () => {
    expect(visaoCompletaDoProjeto({ gestor_id: "beto" }, gestora)).toBe(true);
    expect(visaoCompletaDoProjeto({ gestor_id: "ana" }, ana)).toBe(true);
    expect(visaoCompletaDoProjeto({ gestor_id: "beto" }, ana)).toBe(false);
  });

  it("repassar a própria tarefa a um colega faz o analista deixar de vê-la", () => {
    expect(deixaDeVerTarefa({ tarefa, responsaveisAtuais: ["ana"], novosResponsaveis: ["beto"], escopo: ana, atividades: [] })).toBe(true);
  });

  it("não avisa quando continua responsável, abriu a tarefa, tem atividade nela ou gere o projeto", () => {
    const base = { tarefa, responsaveisAtuais: ["ana"], escopo: ana, atividades: [] };
    expect(deixaDeVerTarefa({ ...base, novosResponsaveis: ["ana", "beto"] })).toBe(false);
    expect(deixaDeVerTarefa({ ...base, tarefa: { ...tarefa, criado_por: "ana" }, novosResponsaveis: [] })).toBe(false);
    expect(deixaDeVerTarefa({ ...base, novosResponsaveis: [], atividades: [{ tarefa_id: "t1", responsaveis: ["ana"] }] })).toBe(false);
    expect(deixaDeVerTarefa({ ...base, novosResponsaveis: [], atividades: [{ tarefa_id: "t2", responsaveis: ["ana"] }] })).toBe(true);
    expect(deixaDeVerTarefa({ ...base, novosResponsaveis: [], projeto: { gestor_id: "ana" } })).toBe(false);
  });

  it("sair da única atividade que ligava o analista à tarefa também avisa", () => {
    const ativ = [{ id: "a1", tarefa_id: "t1", responsaveis: ["ana"] }, { id: "a2", tarefa_id: "t1", responsaveis: ["beto"] }];
    const base = { tarefa, responsaveisTarefa: ["beto"], atividadeId: "a1", responsaveisAtuais: ["ana"], escopo: ana, atividades: ativ };
    expect(deixaDeVerPelaAtividade({ ...base, novosResponsaveis: ["beto"] })).toBe(true);
    expect(deixaDeVerPelaAtividade({ ...base, novosResponsaveis: ["ana", "beto"] })).toBe(false);
    expect(deixaDeVerPelaAtividade({ ...base, novosResponsaveis: [], responsaveisTarefa: ["ana"] })).toBe(false);
    expect(deixaDeVerPelaAtividade({ ...base, novosResponsaveis: [], atividades: [...ativ, { id: "a3", tarefa_id: "t1", responsaveis: ["ana"] }] })).toBe(false);
    expect(deixaDeVerPelaAtividade({ ...base, novosResponsaveis: [], escopo: gestora, responsaveisAtuais: ["gestora"] })).toBe(false);
  });

  it("gestor nunca perde a visão e quem não era responsável não é avisado", () => {
    expect(deixaDeVerTarefa({ tarefa, responsaveisAtuais: ["gestora"], novosResponsaveis: [], escopo: gestora, atividades: [] })).toBe(false);
    expect(deixaDeVerTarefa({ tarefa, responsaveisAtuais: ["beto"], novosResponsaveis: [], escopo: ana, atividades: [] })).toBe(false);
  });
});
