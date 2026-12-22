import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const login = (n: number | null) => db.query("SELECT set_config('test.uid',$1,false)", [n === null ? "" : id(n)]);
type Envio = { id: string; status: string; valor: number; pix_chave: string | null; erro: string | null; codigo_solicitacao: string | null; meio: string; linha_digitavel: string | null };
const LINHA = "03399201429399000037928300301026598850000066653";
const reservar = async (titulo: number, conta: number, pedido: number) =>
  (await db.query<{ r: { assumido: boolean; envio: Envio } }>("SELECT fn_pix_envio_reservar($1,$2,$3) r", [id(titulo), id(conta), id(pedido)])).rows[0]!.r;
const reservarBoleto = async (titulo: number, conta: number, pedido: number) =>
  (await db.query<{ r: { assumido: boolean; envio: Envio; vencimento: string } }>("SELECT fn_boleto_pagamento_reservar($1,$2,$3) r", [id(titulo), id(conta), id(pedido)])).rows[0]!.r;
const concluir = async (pedido: number, status: string, codigo: string | null = null, erro: string | null = null) =>
  (await db.query<{ r: Envio }>("SELECT fn_pix_envio_concluir($1,$2,$3,NULL,NULL,$4) r", [id(pedido), status, codigo, erro])).rows[0]!.r;
const titulo = async (n: number) =>
  (await db.query<{ status: string; valor_pago: string | null; forma_pagamento: string | null; conta_bancaria_id: string | null; pago_em: string | null }>(
    "SELECT status, valor_pago::text, forma_pagamento, conta_bancaria_id, pago_em::text FROM financeiro_titulos WHERE id=$1", [id(n)])).rows[0]!;

// Empresas 1 (ConectCon) e 2 (Zipp). Usuário 101 pode alterar Contas a Pagar na ConectCon, 103 só lê, 102 é da Zipp.
// Conta 50 (Inter integrado) e 51 (sem integração) são da ConectCon; 52 é da Zipp. Fornecedor 11 tem Pix, 12 não.
const ESQUEMA = `
CREATE SCHEMA auth;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE TABLE usuarios(id uuid PRIMARY KEY, empresa_id uuid, altera boolean);
CREATE TABLE parceiros(id uuid PRIMARY KEY, empresa_id uuid, razao_social text);
CREATE TABLE financeiro_contas_bancarias(id uuid PRIMARY KEY, empresa_id uuid, provedor_api text, api_ativo boolean);
CREATE TABLE financeiro_titulos(id uuid PRIMARY KEY, empresa_id uuid, parceiro_id uuid, tipo text, status text DEFAULT 'aberto', descricao text,
  valor numeric, valor_pago numeric, pago_em date, forma_pagamento text, conta_bancaria_id uuid, agendado_para date, vencimento date, linha_digitavel text,
  juros numeric(14,2) NOT NULL DEFAULT 0, desconto numeric(14,2) NOT NULL DEFAULT 0);
CREATE FUNCTION fin_rpc_empresa(p uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT u.empresa_id FROM usuarios u WHERE u.id = auth.uid() AND (p IS NULL OR p = u.empresa_id) $$;
CREATE FUNCTION cond_financeiro_permissao(a text, p text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT a = 'alterar' AND p = '/financeiro/pagar' AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.altera) $$;
INSERT INTO usuarios VALUES ('${id(101)}','${id(1)}',true),('${id(102)}','${id(2)}',true),('${id(103)}','${id(1)}',false);
INSERT INTO parceiros VALUES ('${id(11)}','${id(1)}','Maria Folha'),('${id(12)}','${id(1)}','Sem Pix');
INSERT INTO financeiro_contas_bancarias VALUES ('${id(50)}','${id(1)}','inter',true),('${id(51)}','${id(1)}',NULL,false),('${id(52)}','${id(2)}','inter',true);
INSERT INTO financeiro_titulos(id,empresa_id,parceiro_id,tipo,status,descricao,valor,valor_pago) VALUES
 ('${id(900)}','${id(1)}','${id(11)}','pagar','aberto','Salário',1000,NULL),
 ('${id(901)}','${id(1)}','${id(11)}','pagar','aberto','Adiantamento',500,200),
 ('${id(902)}','${id(1)}','${id(12)}','pagar','aberto','Sem chave',100,NULL),
 ('${id(903)}','${id(1)}','${id(11)}','receber','aberto','A receber',100,NULL),
 ('${id(904)}','${id(1)}','${id(11)}','pagar','pago','Pago',100,100),
 ('${id(905)}','${id(1)}','${id(11)}','pagar','aberto','Recusado',80,NULL),
 ('${id(906)}','${id(1)}','${id(11)}','pagar','aberto','Baixado por fora',60,NULL),
 ('${id(907)}','${id(1)}','${id(11)}','pagar','aberto','Sem resposta',40,NULL),
 ('${id(908)}','${id(1)}','${id(12)}','pagar','aberto','Boleto do fornecedor',666.53,NULL),
 ('${id(909)}','${id(1)}','${id(12)}','pagar','aberto','Sem linha digitável',50,NULL),
 ('${id(910)}','${id(1)}','${id(11)}','pagar','aberto','Boleto e Pix',70,NULL);
UPDATE financeiro_titulos SET vencimento = '2026-12-20', linha_digitavel = '03399.20142 93990.000379 28300.301026 5 98850000066653' WHERE id IN ('${id(908)}','${id(910)}');
`;

describe("Envio de Pix no banco de dados", () => {
  beforeAll(async () => {
    await db.exec(ESQUEMA);
    await db.exec(await readFile(new URL("../../supabase/sql/conectcon-parceiros-bancario.sql", import.meta.url), "utf8"));
    const sql = await readFile(new URL("../../supabase/sql/conectcon-pix-envio.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql); // rodar de novo não quebra
    await login(101);
    await db.query("SELECT fn_parceiro_bancario_salvar($1,$2::jsonb,NULL)", [id(11), JSON.stringify({ pix_tipo: "cpf", pix_chave: "52998224725" })]);
  }, 30000);
  afterAll(() => db.close());

  it("reserva com o saldo e a chave do cadastro, nunca do navegador", async () => {
    await login(101);
    const r = await reservar(900, 50, 1);
    expect(r.assumido).toBe(true);
    expect(r.envio).toMatchObject({ status: "enviando", pix_chave: "52998224725" });
    expect(Number(r.envio.valor)).toBe(1000);
    expect(Number((await reservar(901, 50, 2)).envio.valor)).toBe(300); // desconta o que já foi pago
  });

  it("repetir o mesmo pedido não cria outro envio, e outro pedido para o mesmo título é barrado", async () => {
    await login(101);
    expect((await reservar(900, 50, 1)).assumido).toBe(false);
    await expect(reservar(900, 50, 3)).rejects.toThrow(/em andamento/);
  });

  it("quem só lê, outra empresa e visitante não enviam", async () => {
    await login(103);
    await expect(reservar(905, 50, 4)).rejects.toThrow(/permissão/);
    await login(102);
    await expect(reservar(905, 52, 4)).rejects.toThrow(/permissão/);
    await login(null);
    await expect(reservar(905, 50, 4)).rejects.toThrow(/login/);
  });

  it("recusa título a receber, pago, fornecedor sem chave, conta sem integração e conta de outra empresa", async () => {
    await login(101);
    await expect(reservar(903, 50, 5)).rejects.toThrow(/contas a pagar/);
    await expect(reservar(904, 50, 5)).rejects.toThrow(/pago ou cancelado/);
    await expect(reservar(902, 50, 5)).rejects.toThrow(/chave Pix/);
    await expect(reservar(905, 51, 5)).rejects.toThrow(/integração/);
    await expect(reservar(905, 52, 5)).rejects.toThrow(/não encontrada/);
  });

  it("aguardando aprovação não baixa a conta; pago baixa uma única vez", async () => {
    expect((await concluir(1, "aguardando_aprovacao", "cod-1")).status).toBe("aguardando_aprovacao");
    expect((await titulo(900)).status).toBe("aberto");
    expect(await concluir(1, "pago")).toMatchObject({ status: "pago", codigo_solicitacao: "cod-1", erro: null });
    expect(await titulo(900)).toMatchObject({ status: "pago", valor_pago: "1000.00", forma_pagamento: "Pix", conta_bancaria_id: id(50) });
    await concluir(1, "pago"); await concluir(1, "falhou");
    expect(await titulo(900)).toMatchObject({ status: "pago", valor_pago: "1000.00" });
    expect((await concluir(2, "pago")).status).toBe("pago");
    expect(await titulo(901)).toMatchObject({ status: "pago", valor_pago: "500.00" });
  });

  it("recusa do banco libera nova tentativa e guarda o motivo", async () => {
    await login(101);
    await reservar(905, 50, 6);
    expect(await concluir(6, "falhou", null, "Inter recusou o Pix: saldo insuficiente")).toMatchObject({ status: "falhou", erro: "Inter recusou o Pix: saldo insuficiente" });
    expect((await titulo(905)).status).toBe("aberto");
    expect((await reservar(905, 50, 7)).assumido).toBe(true);
  });

  it("avisa quando o banco confirma um Pix de título já baixado por fora", async () => {
    await login(101);
    await reservar(906, 50, 8);
    await db.query("UPDATE financeiro_titulos SET status='pago', valor_pago=60 WHERE id=$1", [id(906)]);
    expect((await concluir(8, "pago")).erro).toMatch(/em dobro/);
    expect((await titulo(906)).valor_pago).toBe("60");
  });

  it("envio sem resposta só é liberado sem protocolo e depois de 10 minutos", async () => {
    await login(101);
    await reservar(907, 50, 9);
    const liberar = (n: number) => db.query("SELECT fn_pix_envio_liberar($1)", [id(n)]);
    await expect(liberar(9)).rejects.toThrow(/10 minutos/);
    await db.query("UPDATE financeiro_pix_envios SET criado_em = now() - interval '11 minutes' WHERE id=$1", [id(9)]);
    await login(103);
    await expect(liberar(9)).rejects.toThrow(/permissão/);
    await login(101);
    await liberar(9);
    expect((await reservar(907, 50, 10)).assumido).toBe(true);
    await concluir(10, "incerto", "cod-10", "sem resposta");
    await db.query("UPDATE financeiro_pix_envios SET criado_em = now() - interval '11 minutes' WHERE id=$1", [id(10)]);
    await expect(liberar(10)).rejects.toThrow(/protocolo/);
  });

  it("a lista traz o último Pix de cada título só para a própria empresa", async () => {
    await login(101);
    const r = await db.query<{ titulo_id: string; status: string; tem_protocolo: boolean }>("SELECT titulo_id, status, tem_protocolo FROM fn_pix_envios_titulos() ORDER BY titulo_id");
    expect(r.rows.find((x) => x.titulo_id === id(905))?.status).toBe("enviando");
    expect(r.rows.find((x) => x.titulo_id === id(907))).toMatchObject({ status: "incerto", tem_protocolo: true });
    await login(102);
    expect((await db.query("SELECT 1 FROM fn_pix_envios_titulos()")).rows.length).toBe(0);
  });

  it("boleto: reserva com a linha digitável e o saldo gravados na conta, sem exigir Pix do fornecedor", async () => {
    await login(101);
    const r = await reservarBoleto(908, 50, 20);
    expect(r).toMatchObject({ assumido: true, vencimento: "2026-12-20" });
    expect(r.envio).toMatchObject({ meio: "boleto", status: "enviando", linha_digitavel: LINHA, pix_chave: null });
    expect(Number(r.envio.valor)).toBe(666.53);
    expect((await reservarBoleto(908, 50, 20)).assumido).toBe(false);
    await expect(reservarBoleto(909, 50, 21)).rejects.toThrow(/linha digitável/);
    await login(103);
    await expect(reservarBoleto(909, 50, 21)).rejects.toThrow(/permissão/);
  });

  it("boleto e Pix nunca ficam em andamento juntos no mesmo título, e um pedido não troca de meio", async () => {
    await login(101);
    await reservarBoleto(910, 50, 22);
    await expect(reservar(910, 50, 23)).rejects.toThrow(/em andamento/);
    await expect(reservar(910, 50, 22)).rejects.toThrow(/Pedido inválido/);
    await concluir(22, "falhou", null, "Inter recusou o boleto");
    expect((await reservar(910, 50, 23)).envio.meio).toBe("pix");
    await expect(reservarBoleto(910, 50, 24)).rejects.toThrow(/em andamento/);
  });

  it("boleto pago baixa a conta como Boleto; aguardando aprovação não baixa", async () => {
    await concluir(20, "aguardando_aprovacao", "tx-20");
    expect((await titulo(908)).status).toBe("aberto");
    expect(await concluir(20, "pago")).toMatchObject({ status: "pago", meio: "boleto", codigo_solicitacao: "tx-20" });
    expect(await titulo(908)).toMatchObject({ status: "pago", valor_pago: "666.53", forma_pagamento: "Boleto", conta_bancaria_id: id(50) });
    await login(101);
    const r = await db.query<{ meio: string; linha_digitavel: string }>("SELECT meio, linha_digitavel FROM fn_pix_envios_titulos() WHERE titulo_id = $1", [id(908)]);
    expect(r.rows[0]).toEqual({ meio: "boleto", linha_digitavel: LINHA });
  });

  it("Pix parcial abate apenas o valor confirmado, permite novo pagamento e quita só ao completar", async () => {
    await login(101);
    await db.query("INSERT INTO financeiro_titulos(id,empresa_id,parceiro_id,tipo,valor) VALUES ($1,$2,$3,'pagar',1000)", [id(920),id(1),id(11)]);
    const parcial = (pedido: number, valor: number | string | null) => db.query<{ r: { assumido: boolean; envio: Envio } }>(
      "SELECT fn_pix_envio_reservar_valor($1,$2,$3,$4::numeric) r", [id(920),id(50),id(pedido),valor]);
    for (const valor of [0, -1, 1000.01, 0.001, "NaN", "Infinity", null]) await expect(parcial(40, valor)).rejects.toThrow(/valor/i);
    const r = (await parcial(40, 400)).rows[0]!.r;
    expect(Number(r.envio.valor)).toBe(400);
    // Mesmo pedido nunca troca o valor nem dispara outra transferência.
    expect((await parcial(40, 800)).rows[0]!.r).toMatchObject({ assumido: false, envio: { valor: 400 } });
    await concluir(40, "aguardando_aprovacao", "pix-parcial-40");
    expect((await titulo(920)).valor_pago).toBeNull();
    await expect(parcial(41, 600)).rejects.toThrow(/em andamento/);
    await concluir(40, "pago"); await concluir(40, "pago");
    expect(await titulo(920)).toMatchObject({ status: "aberto", valor_pago: "400.00", forma_pagamento: "Pix" });
    await expect(parcial(41, 600.01)).rejects.toThrow(/saldo/);
    expect(Number((await reservar(920,50,41)).envio.valor)).toBe(600);
    await concluir(41, "pago");
    expect(await titulo(920)).toMatchObject({ status: "pago", valor_pago: "1000.00" });
  });

  it("boleto vencido: paga com juros e multa, quita a conta e registra o acréscimo; com desconto também quita", async () => {
    await login(101);
    const novo = (n: number, valor: number, pago: number | null) => db.query(
      "INSERT INTO financeiro_titulos(id,empresa_id,parceiro_id,tipo,descricao,valor,valor_pago,vencimento,linha_digitavel) VALUES ($1,$2,$3,'pagar','Servidor',$4,$5,'2026-12-18',$6)",
      [id(n), id(1), id(12), valor, pago, LINHA]);
    const comValor = (t: number, pedido: number, valor: number | string | null) => db.query<{ r: { assumido: boolean; envio: Envio & { valor_titulo: number } } }>(
      "SELECT fn_boleto_pagamento_reservar_valor($1,$2,$3,$4::numeric) r", [id(t), id(50), id(pedido), valor]);
    const encargos = async (n: number) => (await db.query<{ juros: string; desconto: string }>("SELECT juros::text, desconto::text FROM financeiro_titulos WHERE id=$1", [id(n)])).rows[0]!;
    await novo(930, 1261.93, null);
    for (const valor of [0, -1, 0.001, "NaN", "Infinity", null]) await expect(comValor(930, 60, valor)).rejects.toThrow(/valor/i);
    const r = (await comValor(930, 60, 1262.33)).rows[0]!.r;
    expect(r.envio).toMatchObject({ meio: "boleto", valor: 1262.33, valor_titulo: 1261.93 });
    // Mesmo pedido nunca troca o valor nem paga de novo.
    expect((await comValor(930, 60, 1300)).rows[0]!.r).toMatchObject({ assumido: false, envio: { valor: 1262.33 } });
    await concluir(60, "aguardando_aprovacao", "tx-60");
    expect(await titulo(930)).toMatchObject({ status: "aberto", valor_pago: null });
    await concluir(60, "pago"); await concluir(60, "pago");
    expect(await titulo(930)).toMatchObject({ status: "pago", valor_pago: "1262.33", forma_pagamento: "Boleto" });
    expect(await encargos(930)).toEqual({ juros: "0.40", desconto: "0.00" });
    // Com desconto e pagamento parcial anterior: quita o saldo e guarda o desconto.
    await novo(931, 500, 200);
    expect((await comValor(931, 61, 290)).rows[0]!.r.envio).toMatchObject({ valor: 290, valor_titulo: 300 });
    await concluir(61, "pago");
    expect(await titulo(931)).toMatchObject({ status: "pago", valor_pago: "490.00" });
    expect(await encargos(931)).toEqual({ juros: "0.00", desconto: "10.00" });
    // Sem valor informado continua pelo saldo, sem juros nem desconto.
    await novo(932, 80, null);
    expect((await reservarBoleto(932, 50, 62)).envio).toMatchObject({ valor: 80, valor_titulo: 80 });
    await concluir(62, "pago");
    expect(await titulo(932)).toMatchObject({ status: "pago", valor_pago: "80.00" });
    expect(await encargos(932)).toEqual({ juros: "0.00", desconto: "0.00" });
    for (const usuario of [103, 102]) {
      await login(usuario);
      await novo(933 + usuario, 50, null);
      await expect(comValor(933 + usuario, 63, 51)).rejects.toThrow(/permissão/);
    }
    await login(101);
  });

  it("a reserva parcial exige a mesma permissão e o mesmo escopo de empresa", async () => {
    for (const usuario of [103, 102]) {
      await login(usuario);
      await expect(db.query("SELECT fn_pix_envio_reservar_valor($1,$2,$3,10)", [id(905), id(50), id(42)])).rejects.toThrow(/permissão/);
    }
    await login(101);
    const r = await db.query<{ permitido: boolean }>("SELECT has_function_privilege('authenticated','_pag_banco_reservar(text,uuid,uuid,uuid,numeric)','execute') permitido");
    expect(r.rows[0]?.permitido).toBe(false);
  });

  it("a tabela não é lida diretamente e só o motor bancário grava a resposta do banco", async () => {
    const g = await db.query<{ n: number }>("SELECT count(*)::int n FROM information_schema.role_table_grants WHERE table_name='financeiro_pix_envios' AND grantee IN ('anon','authenticated')");
    expect(g.rows[0]?.n).toBe(0);
    const f = await db.query<{ a: boolean; s: boolean }>(
      "SELECT has_function_privilege('authenticated','fn_pix_envio_concluir(uuid,text,text,text,text,text)','execute') a, has_function_privilege('service_role','fn_pix_envio_concluir(uuid,text,text,text,text,text)','execute') s");
    expect(f.rows[0]).toEqual({ a: false, s: true });
  });
});

describe("Atualização de quem já tinha só o envio de Pix", () => {
  const antigo = new PGlite();
  afterAll(() => antigo.close());
  it("mantém os Pix já enviados e passa a aceitar boleto", async () => {
    await antigo.exec(ESQUEMA);
    await antigo.exec(await readFile(new URL("../../supabase/sql/conectcon-parceiros-bancario.sql", import.meta.url), "utf8"));
    // Estado deixado pela versão anterior do script: tabela sem meio, chave obrigatória e lista com o retorno antigo.
    await antigo.exec(`
      CREATE TABLE financeiro_pix_envios (id uuid PRIMARY KEY, empresa_id uuid NOT NULL, titulo_id uuid NOT NULL, conta_bancaria_id uuid NOT NULL, parceiro_id uuid,
        valor numeric(14,2) NOT NULL, pix_tipo text, pix_chave text NOT NULL, favorecido text, status text NOT NULL DEFAULT 'enviando', codigo_solicitacao text,
        status_banco text, end_to_end text, erro text, criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now());
      INSERT INTO financeiro_pix_envios (id, empresa_id, titulo_id, conta_bancaria_id, valor, pix_tipo, pix_chave, status)
        VALUES ('${id(1)}','${id(1)}','${id(900)}','${id(50)}',1000,'cpf','52998224725','aguardando_aprovacao');
      CREATE FUNCTION fn_pix_envios_titulos(p_empresa_id uuid DEFAULT NULL) RETURNS TABLE (titulo_id uuid, id uuid, status text, valor numeric, erro text,
        tem_protocolo boolean, conta_bancaria_id uuid, pix_tipo text, pix_chave text, favorecido text, criado_em timestamptz) LANGUAGE sql STABLE AS
        $$ SELECT e.titulo_id, e.id, e.status, e.valor, e.erro, false, e.conta_bancaria_id, e.pix_tipo, e.pix_chave, e.favorecido, e.criado_em FROM financeiro_pix_envios e $$;`);
    const sql = await readFile(new URL("../../supabase/sql/conectcon-pix-envio.sql", import.meta.url), "utf8");
    await antigo.exec(sql);
    await antigo.exec(sql);
    await antigo.query("SELECT set_config('test.uid',$1,false)", [id(101)]);
    const r = await antigo.query<{ titulo_id: string; meio: string; status: string }>("SELECT titulo_id, meio, status FROM fn_pix_envios_titulos()");
    expect(r.rows).toEqual([{ titulo_id: id(900), meio: "pix", status: "aguardando_aprovacao" }]);
    const b = await antigo.query<{ r: { envio: Envio } }>("SELECT fn_boleto_pagamento_reservar($1,$2,$3) r", [id(908), id(50), id(30)]);
    expect(b.rows[0]?.r.envio).toMatchObject({ meio: "boleto", linha_digitavel: LINHA });
    // Pagamento enviado antes da atualização (sem o saldo quitado gravado) baixa pelo próprio valor, como antes.
    await antigo.query("SELECT fn_pix_envio_concluir($1,'pago')", [id(1)]);
    const t = await antigo.query<{ status: string; valor_pago: string; juros: string }>("SELECT status, valor_pago::text, juros::text FROM financeiro_titulos WHERE id=$1", [id(900)]);
    expect(t.rows[0]).toEqual({ status: "pago", valor_pago: "1000.00", juros: "0.00" });
  }, 30000);
});
