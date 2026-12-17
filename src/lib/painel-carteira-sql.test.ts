import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
/** Executa como o usuário logado (papel authenticated). */
async function como<T = Record<string, unknown>>(n: number, consulta: string): Promise<T> {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${id(n)}',false); SET ROLE authenticated;`);
  try { return (await db.query<{ r: T }>(`SELECT (${consulta}) AS r`)).rows[0]!.r; } finally { await db.exec("RESET ROLE;"); }
}
type Cliente = { id: string; nome: string; classificacao: string | null; ativos: Record<string, string>; pendentes: string[]; laudo: string | null; contatos: { sindico: { nome: string } | null; gerente: { nome: string } | null }; revendedor: string | null };
type Painel = { fornecedora: boolean; gestor: boolean; colunas: { item_id: string; nome: string; papel: string; cor: string | null; descricao: string | null }[]; clientes: Cliente[] };
type Demanda = { id: string; cliente: string; servico: string; situacao: string; pode_resolver: boolean; oferta_numero: string | null; solicitante_empresa: string };
const painel = (n: number) => como<Painel>(n, "fn_carteira_painel()");
const demandas = (n: number) => como<Demanda[]>(n, "fn_carteira_demandas()");
const pedir = (n: number, cliente: number, item: number) =>
  como<{ id: string; nova: boolean }>(n, `fn_carteira_demanda_criar('${id(cliente)}','${id(item)}','obs')`);

// Empresas: 1 ConectCon (fornecedora) · 2 Zipp (administradora, cliente da ConectCon) · 3 Facil (facilities) · 9 Outra.
// Clientes: 20 Ybyrá (da Zipp, administradora Zipp) · 21 Manhattan (cadastro da ConectCon, facilities Facil)
//           22 Indústria (direto da ConectCon) · 23 fornecedor (não é cliente) · 24 cliente inativo · 25 cliente da Outra.
// Itens da ConectCon: 11 Blindagem Pro · 12 Smart Access · 13 Portaria · 14 Câmera (produto).
// Usuários: 100 Master · 101 gestor · 102 analista (ConectCon) · 201 Zipp · 301 Facil · 901 Outra.
const ESQUEMA = `
CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE empresas(id uuid PRIMARY KEY, nome text, titulo text, empresa_pai_id uuid, administradora_id uuid, facilities_id uuid,
  is_cliente boolean DEFAULT true, is_tenant boolean DEFAULT false, status boolean DEFAULT true, classificacao_id uuid, cidade text, uf text);
CREATE TABLE parceiros_classifica(id uuid PRIMARY KEY, descricao text);
CREATE TABLE perfil(id uuid PRIMARY KEY, descricao text, ordem int4, is_gestor boolean NOT NULL DEFAULT false);
CREATE TABLE usuarios(id uuid PRIMARY KEY, nome text, email text, empresa_id uuid, perfil_id uuid);
CREATE TABLE itens(id uuid PRIMARY KEY, empresa_id uuid, tipo text, descricao text, status boolean DEFAULT true, especificacao text);
CREATE TABLE kanban_etapas(id uuid PRIMARY KEY, etapa_ganha boolean);
CREATE TABLE orcamentos(id uuid PRIMARY KEY, empresa_id uuid, parceiro_id uuid, numero text, situacao text, kanban_etapa_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE orcamento_itens(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), orcamento_id uuid REFERENCES orcamentos(id), item_id uuid);
CREATE TABLE contratos_rescisoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), oferta_id uuid, status text);
CREATE TABLE laudos_tecnicos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, parceiro_id uuid, data_visita date);
CREATE TABLE cond_sindicatura(condominio_id uuid, sindico_nome text, sindico_email text, sindico_celular text);
CREATE TABLE cond_equipe(condominio_id uuid, nome text, email text, celular text, cargo text, status boolean DEFAULT true, created_at timestamptz DEFAULT now());
CREATE TABLE funcoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), descricao text, path text, funcoes_pai_id uuid, menu_ativo boolean, status boolean, ordem int);
CREATE TABLE menu(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), perfil_id uuid, funcoes_id uuid, can_read boolean, can_create boolean, can_update boolean, can_delete boolean);
INSERT INTO parceiros_classifica VALUES ('${id(70)}','Administradora'),('${id(71)}','Condomínios'),('${id(72)}','Indústria');
INSERT INTO empresas(id,nome,empresa_pai_id,administradora_id,facilities_id,is_cliente,is_tenant,status,classificacao_id) VALUES
 ('${id(1)}','ConectCon',NULL,NULL,NULL,false,true,true,NULL),
 ('${id(2)}','Zipp','${id(1)}',NULL,NULL,true,true,true,'${id(70)}'),
 ('${id(3)}','Facil','${id(1)}',NULL,NULL,true,true,true,NULL),
 ('${id(9)}','Outra',NULL,NULL,NULL,false,true,true,NULL),
 ('${id(20)}','Ybyrá','${id(2)}','${id(2)}',NULL,true,false,true,'${id(71)}'),
 ('${id(21)}','Manhattan','${id(1)}',NULL,'${id(3)}',true,false,true,'${id(71)}'),
 ('${id(22)}','Indústria Sol','${id(1)}',NULL,NULL,true,false,true,'${id(72)}'),
 ('${id(23)}','Fornecedor','${id(1)}',NULL,NULL,false,false,true,NULL),
 ('${id(24)}','Inativo','${id(1)}',NULL,NULL,true,false,false,NULL),
 ('${id(25)}','Cliente da Outra','${id(9)}',NULL,NULL,true,false,true,NULL);
INSERT INTO perfil VALUES ('${id(90)}','Master',0,false),('${id(91)}','Gerente',2,true),('${id(92)}','Analista',5,false);
INSERT INTO usuarios VALUES ('${id(100)}','M','m@x','${id(1)}','${id(90)}'),('${id(101)}','Gil','g@x','${id(1)}','${id(91)}'),
 ('${id(102)}','Ana','a@x','${id(1)}','${id(92)}'),('${id(201)}','Zé','z@x','${id(2)}','${id(92)}'),
 ('${id(301)}','Fá','f@x','${id(3)}','${id(91)}'),('${id(901)}','Ou','o@x','${id(9)}','${id(91)}');
INSERT INTO itens VALUES ('${id(11)}','${id(1)}','Serviço Recorrente','Blindagem Pro',true),('${id(12)}','${id(1)}','Serviço Recorrente','Smart Access',true),
 ('${id(13)}','${id(1)}','Serviço Recorrente','Portaria',true),('${id(14)}','${id(1)}','Produto','Câmera',true);
INSERT INTO kanban_etapas VALUES ('${id(80)}',true),('${id(81)}',false);
INSERT INTO orcamentos(id,empresa_id,parceiro_id,numero,situacao,kanban_etapa_id,created_at) VALUES
 ('${id(40)}','${id(1)}','${id(20)}','#2026-0001','Em andamento','${id(80)}','2026-01-01'),
 ('${id(41)}','${id(1)}','${id(20)}','#2026-0002','Em andamento','${id(81)}','2026-01-02'),
 ('${id(42)}','${id(1)}','${id(22)}','#2026-0003','Aprovado',NULL,'2026-01-03'),
 ('${id(43)}','${id(9)}','${id(20)}','#X','Aprovado',NULL,'2026-01-03');
INSERT INTO orcamento_itens(orcamento_id,item_id) VALUES ('${id(40)}','${id(11)}'),('${id(41)}','${id(12)}'),('${id(42)}','${id(12)}'),('${id(43)}','${id(13)}');
INSERT INTO contratos_rescisoes(oferta_id,status) VALUES ('${id(42)}','efetivado');
INSERT INTO laudos_tecnicos(empresa_id,parceiro_id,data_visita) VALUES ('${id(1)}','${id(20)}','2026-03-10'),('${id(1)}','${id(20)}','2026-05-20');
INSERT INTO cond_sindicatura VALUES ('${id(20)}','Sra. Síndica','s@x','11999');
INSERT INTO cond_equipe(condominio_id,nome,cargo) VALUES ('${id(20)}','Gerente Gui','gerente');
INSERT INTO funcoes(id,descricao,path,funcoes_pai_id,menu_ativo,status,ordem) VALUES ('${id(60)}','Clientes e Fornecedores','/parceiros',NULL,true,true,4);
INSERT INTO menu(perfil_id,funcoes_id,can_read,can_create,can_update,can_delete) VALUES ('${id(91)}','${id(60)}',true,true,false,false);
`;

describe("Painel da Carteira", () => {
  beforeAll(async () => {
    await db.exec(ESQUEMA);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-painel-carteira.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não quebra nem duplica
    await db.exec(`CREATE SCHEMA net; CREATE TABLE test_http(id serial PRIMARY KEY, body jsonb);
      CREATE FUNCTION net.http_post(url text,body jsonb DEFAULT '{}',params jsonb DEFAULT '{}',headers jsonb DEFAULT '{}',timeout_milliseconds integer DEFAULT 5000)
      RETURNS bigint LANGUAGE plpgsql AS $$ DECLARE v bigint; BEGIN INSERT INTO test_http(body) VALUES(body) RETURNING id INTO v; RETURN v; END $$;`);
    const avisos = await readFile(new URL("../../supabase/sql/conectcon-carteira-avisos.sql", import.meta.url), "utf8");
    await db.exec(avisos);
    await db.exec(avisos);
  }, 30000);
  afterAll(() => db.close());

  it("só o Master escolhe os serviços do painel, e só serviço recorrente entra", async () => {
    await expect(como(101, `fn_item_carteira_salvar('${id(11)}',true,'plano')`)).rejects.toThrow(/Master/);
    await expect(como(100, `fn_item_carteira_salvar('${id(14)}',true,'servico')`)).rejects.toThrow(/recorrentes/);
    await como(100, `fn_item_carteira_salvar('${id(11)}',true,'plano')`);
    await como(100, `fn_item_carteira_salvar('${id(12)}',true,'servico')`);
    await como(100, `fn_item_carteira_salvar('${id(13)}',true,'servico')`);
    await como(100, `fn_item_carteira_salvar('${id(13)}',false,'servico')`);
    expect(await como(100, `fn_item_carteira('${id(11)}')`)).toEqual({ exibir: true, papel: "plano", cor: null });
    expect((await painel(101)).colunas.map((c) => `${c.papel}:${c.nome}`)).toEqual(["plano:Blindagem Pro", "servico:Smart Access"]);
  });

  it("só o Master escolhe a cor do plano; cor inválida é recusada e coluna de serviço não tem cor", async () => {
    await expect(como(101, `fn_item_carteira_salvar('${id(11)}',true,'plano','#7C3AED')`)).rejects.toThrow(/Master/);
    await expect(como(100, `fn_item_carteira_salvar('${id(11)}',true,'plano','roxo')`)).rejects.toThrow(/Cor inválida/);
    await como(100, `fn_item_carteira_salvar('${id(11)}',true,'plano','#7c3aed')`);
    await como(100, `fn_item_carteira_salvar('${id(12)}',true,'servico','#2563EB')`);
    expect(await como(100, `fn_item_carteira('${id(11)}')`)).toEqual({ exibir: true, papel: "plano", cor: "#7C3AED" });
    const cores = async () => Object.fromEntries((await painel(201)).colunas.map((c) => [c.nome, c.cor]));
    expect(await cores()).toEqual({ "Blindagem Pro": "#7C3AED", "Smart Access": null });
    await como(100, `fn_item_carteira_salvar('${id(11)}',true,'plano')`); // salvar sem informar a cor mantém a escolhida
    expect((await cores())["Blindagem Pro"]).toBe("#7C3AED");
    await como(100, `fn_item_carteira_salvar('${id(11)}',true,'plano','')`); // vazio volta à cor padrão
    expect((await cores())["Blindagem Pro"]).toBeNull();
    await como(100, `fn_item_carteira_salvar('${id(11)}',true,'plano','#7C3AED')`);
  });

  it("a descrição do serviço vem do texto da Oferta, sem formatação; vazia quando não há", async () => {
    await db.exec(`UPDATE itens SET especificacao = '<p>Controle de <b>acesso</b> &amp; visitantes</p><p>Sem&nbsp;chaves</p>' WHERE id = '${id(12)}'`);
    const c = (await painel(201)).colunas;
    expect(c.find((k) => k.nome === "Smart Access")!.descricao).toBe("Controle de acesso & visitantes\nSem chaves");
    expect(c.find((k) => k.nome === "Blindagem Pro")!.descricao).toBeNull();
  });

  it("a fornecedora vê clientes diretos e os dos revendedores; fornecedor e inativo ficam fora", async () => {
    const p = await painel(101);
    expect(p.fornecedora).toBe(true);
    expect(p.clientes.map((c) => c.nome)).toEqual(["Facil", "Indústria Sol", "Manhattan", "Ybyrá", "Zipp"]);
    const y = p.clientes.find((c) => c.nome === "Ybyrá")!;
    expect(y.classificacao).toBe("Condomínios");
    expect(y.revendedor).toBe("Zipp");
    expect(y.contatos.sindico?.nome).toBe("Sra. Síndica");
    expect(y.contatos.gerente?.nome).toBe("Gerente Gui");
    expect(y.laudo).toBe("2026-05-20");
  });

  it("serviço só conta com Oferta ganha da fornecedora e sem rescisão", async () => {
    const p = await painel(101);
    // Ybyrá: Oferta 40 ganha (Blindagem); 41 não ganha (Smart Access); 43 é de outra empresa.
    expect(p.clientes.find((c) => c.nome === "Ybyrá")!.ativos).toEqual({ [id(11)]: "#2026-0001" });
    // Indústria: Oferta aprovada, mas rescindida.
    expect(p.clientes.find((c) => c.nome === "Indústria Sol")!.ativos).toEqual({});
  });

  it("revendedor vê só a própria carteira: administradora, facilities ou quem cadastrou", async () => {
    const zipp = await painel(201);
    expect(zipp.fornecedora).toBe(false);
    expect(zipp.clientes.map((c) => c.nome)).toEqual(["Ybyrá"]);
    expect(zipp.clientes[0]!.ativos).toEqual({ [id(11)]: "#2026-0001" });
    expect((await painel(301)).clientes.map((c) => c.nome)).toEqual(["Manhattan"]);
    expect((await painel(901)).clientes.map((c) => c.nome)).toEqual(["Cliente da Outra"]);
  });

  it("revendedor pede o serviço: vira demanda pendente para o gestor da fornecedora, sem criar Oferta", async () => {
    const antes = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM orcamentos")).rows[0]!.n;
    const r = await pedir(201, 20, 12);
    expect(r.nova).toBe(true);
    expect((await pedir(201, 20, 12)).nova).toBe(false); // não duplica
    expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM orcamentos")).rows[0]!.n).toBe(antes);
    expect((await painel(201)).clientes[0]!.pendentes).toEqual([id(12)]);
    const g = await demandas(101);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ cliente: "Ybyrá", servico: "Smart Access", situacao: "pendente", pode_resolver: true, solicitante_empresa: "Zipp" });
    // O revendedor acompanha o pedido, mas não resolve; o analista da fornecedora não vê pedidos alheios.
    expect((await demandas(201))[0]).toMatchObject({ situacao: "pendente", pode_resolver: false });
    expect(await demandas(102)).toEqual([]);
    expect(await demandas(301)).toEqual([]);
  });

  it("não aceita pedido de cliente fora da carteira nem de serviço já contratado", async () => {
    await expect(pedir(301, 20, 12)).rejects.toThrow(/carteira/);
    await expect(pedir(901, 25, 12)).resolves.toMatchObject({ nova: true }); // carteira própria da Outra
    await expect(pedir(201, 20, 11)).rejects.toThrow(/já tem/);
    await expect(pedir(201, 20, 13)).rejects.toThrow(/não está no Painel/);
  });

  it("a demanda acompanha a Oferta: em Oferta, depois concluída quando a Oferta é ganha", async () => {
    await db.exec(`INSERT INTO orcamentos(id,empresa_id,parceiro_id,numero,situacao,kanban_etapa_id) VALUES ('${id(44)}','${id(1)}','${id(20)}','#2026-0009','Em andamento','${id(81)}');
      INSERT INTO orcamento_itens(orcamento_id,item_id) VALUES ('${id(44)}','${id(12)}');`);
    expect((await demandas(101)).find((d) => d.cliente === "Ybyrá")).toMatchObject({ situacao: "em_oferta", oferta_numero: "#2026-0009" });
    await db.exec(`UPDATE orcamentos SET situacao='Reprovado' WHERE id='${id(44)}'`);
    expect((await demandas(101)).find((d) => d.cliente === "Ybyrá")!.situacao).toBe("pendente");
    await db.exec(`UPDATE orcamentos SET situacao='Em andamento', kanban_etapa_id='${id(80)}' WHERE id='${id(44)}'`);
    expect((await demandas(101)).find((d) => d.cliente === "Ybyrá")!.situacao).toBe("concluida");
    expect((await painel(201)).clientes[0]!.ativos[id(12)]).toBe("#2026-0009");
  });

  it("só o gestor da fornecedora descarta, com motivo; depois o revendedor pode pedir de novo", async () => {
    const r = await pedir(301, 21, 12);
    await expect(como(301, `fn_carteira_demanda_descartar('${r.id}','x')`)).rejects.toThrow(/não encontrada/);
    await expect(como(102, `fn_carteira_demanda_descartar('${r.id}','x')`)).rejects.toThrow(/gestor/);
    await expect(como(101, `fn_carteira_demanda_descartar('${r.id}','  ')`)).rejects.toThrow(/motivo/);
    await como(101, `fn_carteira_demanda_descartar('${r.id}','Cliente sem interesse')`);
    expect((await demandas(301))[0]).toMatchObject({ situacao: "descartada" });
    expect((await painel(301)).clientes[0]!.pendentes).toEqual([]);
    expect((await pedir(301, 21, 12)).nova).toBe(true);
  });

  it("ninguém acessa as tabelas direto e a aba nasce com as permissões da tela", async () => {
    await expect(como(101, "SELECT count(*) FROM carteira_demandas")).rejects.toThrow(/permission denied/);
    await expect(como(101, "SELECT count(*) FROM itens_carteira")).rejects.toThrow(/permission denied/);
    const m = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM menu m JOIN funcoes f ON f.id = m.funcoes_id WHERE f.path = '/parceiros/carteira' AND m.can_read");
    expect(m.rows[0]!.n).toBe(1);
  });
  it("Master alterna entre fornecedora e revendedores sem misturar clientes, planos ou serviços", async () => {
    const p = (empresa: number) => como<Painel>(100, `fn_carteira_painel('${id(empresa)}')`);
    expect((await p(1)).clientes.map((c) => c.nome)).toEqual(["Facil", "Indústria Sol", "Manhattan", "Ybyrá", "Zipp"]);
    expect((await p(3)).clientes.map((c) => c.nome)).toEqual(["Manhattan"]);
    const z = await p(2);
    expect(z.fornecedora).toBe(false);
    expect(z.clientes.map((c) => c.nome)).toEqual(["Ybyrá"]);
    expect(z.clientes[0]!.ativos[id(11)]).toBe("#2026-0001");
    expect((await p(1)).fornecedora).toBe(true);
  });

  it("usuário de revendedor não consegue forjar outra empresa nas quatro ações", async () => {
    for (const fn of [
      `fn_carteira_painel('${id(1)}')`, `fn_carteira_demandas('${id(1)}')`,
      `fn_carteira_demanda_criar('${id(21)}','${id(12)}',NULL,'${id(1)}')`,
      `fn_carteira_demanda_descartar('${id(999)}','x','${id(1)}')`,
    ]) await expect(como(201, fn)).rejects.toThrow(/não pode acessar/);
    await expect(como(100, `fn_carteira_painel('${id(999)}')`)).rejects.toThrow(/não encontrada/);
    await expect(como(999, `fn_carteira_painel('${id(1)}')`)).rejects.toThrow(/Entre no sistema/);
  });

  it("demandas do Master respeitam a empresa ativa e revendedor nunca resolve", async () => {
    const z = await como<Demanda[]>(100, `fn_carteira_demandas('${id(2)}')`);
    expect(z.length).toBeGreaterThan(0);
    expect(z.every((d) => d.cliente === "Ybyrá" && !d.pode_resolver)).toBe(true);
    const g = await como<Demanda[]>(100, `fn_carteira_demandas('${id(3)}')`);
    expect(g.every((d) => d.cliente === "Manhattan" && !d.pode_resolver)).toBe(true);
    expect((await como<Demanda[]>(100, `fn_carteira_demandas('${id(1)}')`)).some((d) => d.pode_resolver)).toBe(true);
  });

  it("pedido e descarte do Master usam a empresa ativa e preservam autoria", async () => {
    const r = await como<{ id: string; nova: boolean }>(100, `fn_carteira_demanda_criar('${id(25)}','${id(11)}','teste','${id(9)}')`);
    const row = (await db.query<{ solicitante_empresa_id: string; solicitado_por: string }>(`SELECT solicitante_empresa_id, solicitado_por FROM carteira_demandas WHERE id='${r.id}'`)).rows[0]!;
    expect(row).toEqual({ solicitante_empresa_id: id(9), solicitado_por: id(100) });
    await expect(como(100, `fn_carteira_demanda_descartar('${r.id}','x','${id(9)}')`)).rejects.toThrow(/não encontrada/);
    await como(100, `fn_carteira_demanda_descartar('${r.id}','sem interesse','${id(1)}')`);
    expect((await como<Demanda[]>(100, `fn_carteira_demandas('${id(9)}')`)).find((d) => d.id === r.id)?.situacao).toBe("descartada");
    await expect(como(100, `fn_carteira_demanda_criar('${id(22)}','${id(11)}',NULL,'${id(2)}')`)).rejects.toThrow(/sua carteira/);
  });

  it("avisos começam desligados e só gestor da empresa pode configurar", async () => {
    expect(await como(101, `fn_carteira_avisos_config('${id(1)}')`)).toMatchObject({ whatsapp: false, email: false, todos: true });
    await expect(como(102, `fn_carteira_avisos_salvar('${id(1)}',true,true,true,'{}')`)).rejects.toThrow(/Somente gestores/);
    await expect(como(301, `fn_carteira_avisos_config('${id(1)}')`)).rejects.toThrow(/não pode acessar/);
    await expect(como(101, `fn_carteira_avisos_salvar('${id(1)}',true,true,false,ARRAY['${id(301)}']::uuid[])`)).rejects.toThrow(/desta empresa/);
    await expect(como(101, `fn_carteira_avisos_salvar('${id(1)}',true,false,false,'{}')`)).rejects.toThrow(/ao menos um/);
  });
  it("nova demanda notifica somente gestores comerciais da fornecedora; duplicada não reenvia", async () => {
    await db.exec(`INSERT INTO funcoes(id,descricao,path) VALUES('${id(61)}','Ofertas','/orcamentos');
      INSERT INTO menu(perfil_id,funcoes_id,can_read) VALUES('${id(91)}','${id(61)}',true);`);
    await como(101, `fn_carteira_avisos_salvar('${id(1)}',true,true,false,ARRAY['${id(101)}']::uuid[])`);
    // Novo serviço marcado e cliente sem contrato desse serviço.
    await como(100, `fn_item_carteira_salvar('${id(13)}',true,'servico')`);
    const r = await pedir(201,20,13);
    expect(r.nova).toBe(true);
    expect((await db.query<{ n: number }>(`SELECT count(*)::int n FROM test_http`)).rows[0]!.n).toBe(2);
    const linhas = (await db.query<{ usuario_id: string; empresa_id: string; canal: string; token: string }>(`SELECT usuario_id,empresa_id,canal,token FROM carteira_avisos WHERE demanda_id='${r.id}' ORDER BY canal`)).rows;
    expect(linhas.map((x) => [x.usuario_id,x.empresa_id,x.canal])).toEqual([[id(101),id(1),'email'],[id(101),id(1),'whatsapp']]);
    expect((await pedir(201,20,13)).nova).toBe(false);
    expect((await db.query<{ n: number }>(`SELECT count(*)::int n FROM carteira_avisos WHERE demanda_id='${r.id}'`)).rows[0]!.n).toBe(2);
    await expect(como(100, `carteira_aviso_reservar('${linhas[0]!.token}')`)).rejects.toThrow(/permission denied/);
    const ctx = (await db.query<{ c: { empresa_id: string; cliente: string; canal: string } }>(`SELECT carteira_aviso_reservar('${linhas[0]!.token}') c`)).rows[0]!.c;
    expect(ctx).toMatchObject({ empresa_id: id(1), cliente:'Ybyrá',canal:'email' });
    expect((await db.query<{ c: unknown }>(`SELECT carteira_aviso_reservar('${linhas[0]!.token}') c`)).rows[0]!.c).toBeNull();
    await db.exec(`SELECT carteira_aviso_finalizar('${linhas[0]!.token}','incerto','sem confirmação',NULL)`);
    await db.exec(`SELECT carteira_avisos_despachar()`);
    expect((await db.query<{ status: string }>(`SELECT status FROM carteira_avisos WHERE token='${linhas[0]!.token}'`)).rows[0]!.status).toBe('incerto');
    // Desligar um canal antes da reserva cancela só esse canal.
    await como(101, `fn_carteira_avisos_salvar('${id(1)}',false,true,false,ARRAY['${id(101)}']::uuid[])`);
    expect((await db.query<{ c: unknown }>(`SELECT carteira_aviso_reservar('${linhas[1]!.token}') c`)).rows[0]!.c).toBeNull();
    expect((await db.query<{ status: string }>(`SELECT status FROM carteira_avisos WHERE token='${linhas[1]!.token}'`)).rows[0]!.status).toBe('cancelado');
  });
  it("canal independente e todos gestores não incluem analista ou gestor de outra empresa", async () => {
    await como(101, `fn_carteira_avisos_salvar('${id(1)}',false,true,true,'{}')`);
    const r = await pedir(301,21,13);
    const rows = (await db.query<{ usuario_id: string; canal: string }>(`SELECT usuario_id,canal FROM carteira_avisos WHERE demanda_id='${r.id}' ORDER BY usuario_id`)).rows;
    expect(rows).toEqual([{usuario_id:id(100),canal:'email'},{usuario_id:id(101),canal:'email'}]);
    await expect(como(101,'SELECT count(*) FROM carteira_avisos')).rejects.toThrow(/permission denied/);
    await expect(como(101,'SELECT count(*) FROM carteira_avisos_config')).rejects.toThrow(/permission denied/);
  });

  it("contrato anterior ao sistema liga os serviços na carteira e deixa de valer quando é rescindido", async () => {
    await db.exec(`BEGIN;
      ALTER TABLE contratos_rescisoes ADD COLUMN empresa_id uuid, ADD COLUMN cliente_id uuid;
      CREATE TABLE clientes_contratos(empresa_id uuid, cliente_id uuid, numero text, mensalidade numeric);
      CREATE TABLE clientes_contratos_itens(empresa_id uuid, cliente_id uuid, item_id uuid, valor numeric);
      DELETE FROM itens_carteira; INSERT INTO itens_carteira(item_id, papel) VALUES ('${id(11)}','plano'),('${id(12)}','servico');
      INSERT INTO clientes_contratos VALUES ('${id(1)}','${id(21)}','CT-2019',900),('${id(9)}','${id(22)}','CT-OUTRA',100);
      INSERT INTO clientes_contratos_itens VALUES ('${id(1)}','${id(21)}','${id(11)}',600),('${id(1)}','${id(21)}','${id(12)}',300),
        ('${id(1)}','${id(21)}','${id(13)}',50),('${id(9)}','${id(22)}','${id(12)}',100);`);
    try {
      const ativos = async (cliente: number) => (await painel(101)).clientes.find((c) => c.id === id(cliente))!.ativos;
      // Serviço fora do painel (13) e contrato de outra empresa (cliente 22) não contam.
      expect(await ativos(21)).toEqual({ [id(11)]: "CT-2019", [id(12)]: "CT-2019" });
      expect(Object.keys(await ativos(22))).not.toContain(id(12));
      await db.exec(`INSERT INTO contratos_rescisoes(empresa_id,cliente_id,oferta_id,status) VALUES ('${id(1)}','${id(21)}',NULL,'efetivado')`);
      expect(await ativos(21)).toEqual({});
    } finally { await db.exec("ROLLBACK"); }
  });
});
