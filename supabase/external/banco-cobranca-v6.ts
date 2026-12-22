// Supabase Edge Function: banco-cobranca
// Motor bancário genérico. Deno permite certificado mTLS por empresa (Deno.createHttpClient),
// o que o servidor do site não permite — por isso este motor roda aqui.
//
// Deploy: Supabase → Edge Functions → Create function "banco-cobranca" → cole este arquivo.
// Em "Verify JWT" deixe DESLIGADO (o webhook do banco não tem login; o código valida tudo).
//
// Ações (POST JSON):
//   { acao: "emitir",  titulo_id }        -> registra boleto+Pix no banco (exige login)
//   { acao: "consultar", titulo_id }      -> atualiza situação (exige login)
//   { acao: "pdf", titulo_id }            -> devolve PDF base64 (exige login)
//   { acao: "cancelar", titulo_id, motivo } (exige login)
//   { acao: "webhook_registrar", conta_id } (exige login)
//   { acao: "saldo", conta_id }            -> saldo em tempo real (exige login)
//   { acao: "extrato", conta_id, inicio, fim } -> movimentações do período (exige login)
//   { acao: "dda_sincronizar", conta_id? }   -> busca boletos DDA no banco e grava em financeiro_dda
//        (o Inter não publica consulta de DDA na integração: responde com orientação para importar o arquivo CNAB 240;
//         só funciona se api_config.dda_path apontar para um caminho que o banco venha a oferecer)
//   { acao: "pix_enviar", titulo_id, conta_id, pedido_id, valor? } -> paga um título a pagar por Pix, na chave do fornecedor (exige login)
//        Requer conectcon-pix-envio.sql e o escopo "Pagamento Pix" na aplicação do Inter. Nunca repete um envio sem confirmação.
//   { acao: "boleto_pagar", titulo_id, conta_id, pedido_id, valor? } -> paga um título a pagar pela linha digitável gravada nele (exige login)
//        Requer conectcon-pix-envio.sql (versão com boleto) e a permissão de pagamento de boletos na aplicação do Inter.
//        O banco não tem chave de idempotência para boleto: um envio sem resposta nunca é repetido.
//   { acao: "pix_consultar", envio_id }   -> atualiza a situação do Pix ou do boleto enviado e baixa o título quando o banco confirma (exige login)
// Webhook do banco: POST ?webhook=<conta_id>&token=<webhook_token>
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

type Cred = { api_client_id: string; api_client_secret: string; api_certificado_crt: string; api_chave_privada_key: string };
type Conta = Record<string, any>;
type Titulo = Record<string, any>;
type Resultado = { id_externo: string; nosso_numero?: string; linha_digitavel?: string; codigo_barras?: string; pix_copia_cola?: string; status: string; pago_em?: string; valor_pago?: number };

// Situações do Pix enviado — espelho de src/lib/pix-envio.ts (testado). Só "PAGO" baixa o título.
type PixStatus = "processando" | "aguardando_aprovacao" | "agendado" | "pago" | "falhou" | "incerto";
type PixRes = { status: PixStatus; codigo?: string; status_banco?: string; end_to_end?: string; erro?: string };
function statusDoRetorno(t: unknown): PixStatus {
  switch (String(t ?? "").toUpperCase()) {
    case "APROVACAO": return "aguardando_aprovacao";
    case "AGENDADO": return "agendado";
    case "PROCESSADO": return "processando";
    default: return "incerto";
  }
}
function statusDoBanco(s: unknown): PixStatus {
  switch (String(s ?? "").toUpperCase()) {
    case "PAGO": return "pago";
    case "AGUARDANDO_APROVACAO": return "aguardando_aprovacao";
    case "AGENDADO": return "agendado";
    case "CRIADO": case "APROVADO": case "ENVIADO": case "DEBITADO": return "processando";
    case "REPROVADO": case "EXPIRADO": case "CANCELADO": case "FALHA": case "CANCELADO_SEM_SALDO":
    case "NAO_DEBITADO": case "AGENDAMENTO_CANCELADO": return "falhou";
    default: return "incerto";
  }
}
function desfechoEnvio(http: number | null): "aceito" | "recusado" | "incerto" {
  if (http === null) return "incerto";
  if (http >= 200 && http < 300) return "aceito";
  return http >= 400 && http < 500 && http !== 408 ? "recusado" : "incerto";
}
const CONFIRA = "Confira o extrato da conta antes de qualquer nova tentativa.";
// Situações do pagamento de boleto (statusPagamento do Inter) — espelho de statusDoBoleto em src/lib/pix-envio.ts.
function statusDoBoleto(s: unknown): PixStatus {
  switch (String(s ?? "").toUpperCase()) {
    case "REALIZADO": case "PAGO": case "AGENDADO_REALIZADO": return "pago";
    case "AGUARDANDO_APROVACAO": return "aguardando_aprovacao";
    case "AGENDADO": case "PAGAMENTO_AGENDADO": case "PAGAMENTO_COBRANCA_AGENDADO": return "agendado";
    case "EMPROCESSAMENTO": case "APROVADO": case "APROVADO_NOVO_PAGAMENTO": case "APROVADO_AGUARDO_RETENTATIVA": return "processando";
    case "CANCELADO": case "AGENDADO_CANCELADO": case "REPROVADO": case "ERRO": case "ERRO_PAGAMENTO":
    case "APROVACAO_EXPIRADA": case "AGENDADO_NAO_REALIZADO": return "falhou";
    default: return "incerto";
  }
}
// Vencimento impresso no boleto (fator) — espelho de vencimentoDoFator em src/lib/conta-importacao.ts. Sem fator, vale o da conta a pagar.
function vencimentoDoBoleto(linha: string, padrao: string): string {
  const d = linha.replace(/\D/g, "");
  const hoje = new Date().toISOString().slice(0, 10);
  const fator = d.length === 47 ? Number(d.slice(33, 37)) : d.length === 44 && d[0] !== "8" ? Number(d.slice(5, 9)) : 0;
  if (!fator) return /^\d{4}-\d{2}-\d{2}$/.test(padrao) ? padrao : hoje;
  const antigo = Date.UTC(1997, 9, 7) + fator * 86400000;
  const novo = Date.UTC(2025, 1, 22) + (fator - 1000) * 86400000;
  return new Date(fator >= 1000 && Math.abs(novo - Date.now()) <= Math.abs(antigo - Date.now()) ? novo : antigo).toISOString().slice(0, 10);
}
const DDA_SEM_API = "O Banco Inter não oferece a consulta de DDA pela integração. Exporte o arquivo DDA (CNAB 240) no Internet Banking e use \"Importar arquivo DDA\".";

interface Provedor {
  emitir(t: Titulo, pagador: Record<string, any>): Promise<Resultado>;
  consultar(idExterno: string): Promise<Resultado>;
  pdf(idExterno: string): Promise<string>;
  cancelar(idExterno: string, motivo: string): Promise<void>;
  registrarWebhook(url: string): Promise<void>;
  saldo(): Promise<{ disponivel: number; limite: number; bloqueado: number; detalhes: unknown }>;
  extrato(inicio: string, fim: string): Promise<Array<{ data: string; tipo: string; operacao: "C" | "D"; valor: number; descricao: string; titulo: string }>>;
  pixEnviar?(p: { id: string; valor: number; chave: string; descricao: string }): Promise<PixRes>;
  pixConsultar?(codigo: string): Promise<PixRes>;
  boletoPagar?(p: { linha: string; valor: number; vencimento: string }): Promise<PixRes>;
  boletoConsultar?(p: { codigo: string; linha: string; desde: string }): Promise<PixRes>;
  dda?(inicio: string, fim: string): Promise<Array<{ codigo_barras: string; linha_digitavel: string; cedente_documento: string; cedente_nome: string; vencimento: string; valor: number }>>;
}

// ------------------------------- Banco Inter -------------------------------
function inter(conta: Conta, cred: Cred): Provedor {
  const base = conta.api_ambiente === "homologacao" ? "https://cdpj-sandbox.partners.uatinter.co" : "https://cdpj.partners.bancointer.com.br";
  const client = Deno.createHttpClient({ cert: cred.api_certificado_crt, key: cred.api_chave_privada_key });
  const tokens: Record<string, string> = {};
  const COBRANCA = "boleto-cobranca.read boleto-cobranca.write";
  const auth = async (scope: string) => {
    if (tokens[scope]) return tokens[scope];
    const r = await fetch(`${base}/oauth/v2/token`, {
      method: "POST", client,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cred.api_client_id, client_secret: cred.api_client_secret, grant_type: "client_credentials", scope }),
    } as RequestInit);
    if (!r.ok && scope.startsWith("pagamento-pix")) throw new Error(`Inter recusou o acesso ao Pix (${r.status}). Habilite o escopo "Pagamento Pix" na aplicação do Inter e gere novas credenciais se necessário.`);
    if (!r.ok && scope.startsWith("pagamento")) throw new Error(`Inter recusou o acesso a pagamento de boletos (${r.status}). Habilite a permissão de pagamento de boletos na aplicação do Inter e gere novas credenciais se necessário.`);
    if (!r.ok) throw new Error(scope.startsWith("extrato")
      ? `Inter recusou a consulta de saldo/extrato (${r.status}). Habilite "Conferir saldo e movimentações" na aplicação do Inter.`
      : `Inter recusou as credenciais (${r.status}). Confira Client ID, Secret e certificado.`);
    tokens[scope] = (await r.json()).access_token; return tokens[scope];
  };
  const contaCorrente = String(conta.api_config?.conta_corrente ?? `${conta.conta ?? ""}${conta.digito ?? ""}`).replace(/\D/g, "");
  const call = async (path: string, init: RequestInit = {}, scope = COBRANCA) => {
    const r = await fetch(`${base}${path}`, { ...init, client, headers: { Authorization: `Bearer ${await auth(scope)}`, "Content-Type": "application/json", ...(contaCorrente ? { "x-conta-corrente": contaCorrente } : {}), ...(init.headers ?? {}) } } as RequestInit);
    const txt = await r.text();
    if (!r.ok) { let m = txt; try { const j = JSON.parse(txt); m = j.detail ?? j.title ?? j.message ?? txt; if (j.violacoes) m += " — " + j.violacoes.map((v: any) => `${v.propriedade}: ${v.razao}`).join("; "); } catch { /* */ } throw new Error(`Inter: ${m}`); }
    return txt ? JSON.parse(txt) : {};
  };
  const mapa = (d: any): Resultado => ({
    id_externo: d.cobranca?.codigoSolicitacao, nosso_numero: d.boleto?.nossoNumero, linha_digitavel: d.boleto?.linhaDigitavel,
    codigo_barras: d.boleto?.codigoBarras, pix_copia_cola: d.pix?.pixCopiaECola, status: statusInter(d.cobranca?.situacao),
    pago_em: d.cobranca?.dataSituacao ? String(d.cobranca.dataSituacao).slice(0, 10) : undefined,
    valor_pago: d.cobranca?.valorTotalRecebido ? Number(d.cobranca.valorTotalRecebido) : undefined,
  });
  return {
    async emitir(t, p) {
      const doc = String(p.documento ?? "").replace(/\D/g, "");
      const body: any = {
        seuNumero: String(t.id).replace(/-/g, "").slice(0, 15),
        valorNominal: Number(t.valor), dataVencimento: String(t.vencimento).slice(0, 10), numDiasAgenda: 60,
        pagador: {
          cpfCnpj: doc, tipoPessoa: doc.length > 11 ? "JURIDICA" : "FISICA", nome: String(p.razao_social || p.nome || "").slice(0, 100),
          endereco: String(p.endereco ?? "").slice(0, 90), numero: String(p.numero ?? ""), bairro: String(p.bairro ?? "").slice(0, 60),
          cidade: String(p.cidade ?? "").slice(0, 60), uf: String(p.uf ?? "").toUpperCase(), cep: String(p.cep ?? "").replace(/\D/g, ""),
          email: p.email ?? undefined,
        },
      };
      if (Number(conta.multa_percentual) > 0) body.multa = { codigo: "PERCENTUAL", taxa: Number(conta.multa_percentual) };
      if (Number(conta.juros_mensal_percentual) > 0) body.mora = { codigo: "TAXAMENSAL", taxa: Number(conta.juros_mensal_percentual) };
      const { codigoSolicitacao } = await call("/cobranca/v3/cobrancas", { method: "POST", body: JSON.stringify(body) });
      // O Inter processa em segundos; consulta para trazer linha digitável e Pix.
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const r = mapa(await call(`/cobranca/v3/cobrancas/${codigoSolicitacao}`));
        if (r.linha_digitavel || r.pix_copia_cola) return r;
      }
      return { id_externo: codigoSolicitacao, status: "processando" };
    },
    async consultar(id) { return mapa(await call(`/cobranca/v3/cobrancas/${id}`)); },
    async pdf(id) { return (await call(`/cobranca/v3/cobrancas/${id}/pdf`)).pdf; },
    async cancelar(id, motivo) { await call(`/cobranca/v3/cobrancas/${id}/cancelar`, { method: "POST", body: JSON.stringify({ motivoCancelamento: motivo.slice(0, 50) || "Cancelado" }) }); },
    async registrarWebhook(url) { await call("/cobranca/v3/cobrancas/webhook", { method: "PUT", body: JSON.stringify({ webhookUrl: url }) }); },
    async saldo() {
      const d = await call("/banking/v2/saldo", {}, "extrato.read");
      const bloqueado = Number(d.bloqueadoCheque ?? 0) + Number(d.bloqueadoJudicialmente ?? d.bloqueadoJudicial ?? 0) + Number(d.bloqueadoAdministrativo ?? 0);
      return { disponivel: Number(d.disponivel ?? 0), limite: Number(d.limite ?? 0), bloqueado, detalhes: d };
    },
    async extrato(inicio, fim) {
      const d = await call(`/banking/v2/extrato?dataInicio=${inicio}&dataFim=${fim}`, {}, "extrato.read");
      return (d.transacoes ?? []).map((t: any) => ({
        data: String(t.dataEntrada ?? t.dataInclusao ?? "").slice(0, 10), tipo: String(t.tipoTransacao ?? ""),
        operacao: String(t.tipoOperacao ?? "").toUpperCase() === "D" ? "D" : "C", valor: Number(t.valor ?? 0),
        descricao: String(t.descricao ?? ""), titulo: String(t.titulo ?? ""),
      }));
    },
    async pixEnviar(p) {
      // Falha ao obter o acesso acontece antes do envio: nada saiu da conta.
      let token: string;
      try { token = await auth("pagamento-pix.write"); } catch (e) { return { status: "falhou", erro: (e as Error).message }; }
      let r: Response;
      try {
        r = await fetch(`${base}/banking/v2/pix`, {
          method: "POST", client, signal: AbortSignal.timeout(25000),
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-id-idempotente": p.id, ...(contaCorrente ? { "x-conta-corrente": contaCorrente } : {}) },
          body: JSON.stringify({ valor: Number(p.valor.toFixed(2)), descricao: p.descricao.slice(0, 140), destinatario: { tipo: "CHAVE", chave: p.chave } }),
        } as RequestInit);
      } catch { return { status: "incerto", erro: `O banco não respondeu ao envio do Pix. ${CONFIRA}` }; }
      const txt = await r.text().catch(() => "");
      let j: any = {}; try { j = JSON.parse(txt); } catch { /* */ }
      const d = desfechoEnvio(r.status);
      if (d === "recusado") {
        let m = j.detail ?? j.title ?? j.message ?? txt.slice(0, 200);
        if (j.violacoes) m += " — " + j.violacoes.map((v: any) => `${v.propriedade}: ${v.razao}`).join("; ");
        return { status: "falhou", erro: `Inter recusou o Pix: ${m || r.status}` };
      }
      if (d === "incerto" || !j.codigoSolicitacao) return { status: "incerto", erro: `O Inter respondeu sem confirmar o Pix (${r.status}). ${CONFIRA}` };
      return { status: statusDoRetorno(j.tipoRetorno), codigo: String(j.codigoSolicitacao), status_banco: String(j.tipoRetorno ?? "") };
    },
    async pixConsultar(codigo) {
      const d = await call(`/banking/v2/pix/${codigo}`, {}, "pagamento-pix.read");
      const tx = d.transacaoPix ?? d;
      const status = statusDoBanco(tx.status);
      const erros = Array.isArray(tx.erros) ? tx.erros.map((e: any) => e.descricaoErro ?? e.codigoErro).filter(Boolean).join("; ") : "";
      return { status, codigo, status_banco: String(tx.status ?? ""), end_to_end: tx.endToEnd ? String(tx.endToEnd) : undefined,
        erro: status === "falhou" ? `O banco não concluiu o Pix${erros ? `: ${erros}` : ` (${tx.status}).`}` : status === "incerto" ? `Situação no banco: ${tx.status ?? "desconhecida"}. ${CONFIRA}` : undefined };
    },
    async boletoPagar(p) {
      // Falha ao obter o acesso acontece antes do envio: nada saiu da conta.
      let token: string;
      try { token = await auth("pagamento-boleto.write"); } catch (e) { return { status: "falhou", erro: (e as Error).message }; }
      let r: Response;
      try {
        r = await fetch(`${base}/banking/v2/pagamento`, {
          method: "POST", client, signal: AbortSignal.timeout(25000),
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(contaCorrente ? { "x-conta-corrente": contaCorrente } : {}) },
          body: JSON.stringify({ codBarraLinhaDigitavel: p.linha, valorPagar: p.valor.toFixed(2), dataVencimento: p.vencimento }),
        } as RequestInit);
      } catch { return { status: "incerto", erro: `O banco não respondeu ao pagamento do boleto. ${CONFIRA}` }; }
      const txt = await r.text().catch(() => "");
      let j: any = {}; try { j = JSON.parse(txt); } catch { /* */ }
      const d = desfechoEnvio(r.status);
      if (d === "recusado") {
        let m = j.detail ?? j.title ?? j.message ?? txt.slice(0, 200);
        if (j.violacoes) m += " — " + j.violacoes.map((v: any) => `${v.propriedade}: ${v.razao}`).join("; ");
        return { status: "falhou", erro: `Inter recusou o boleto: ${m || r.status}` };
      }
      if (d === "incerto" || !j.codigoTransacao) return { status: "incerto", erro: `O Inter respondeu sem confirmar o pagamento do boleto (${r.status}). ${CONFIRA}` };
      // A resposta da inclusão nunca baixa a conta sozinha: "pago" só vem da consulta.
      const st = statusDoBoleto(j.statusPagamento);
      return { status: st === "pago" ? "processando" : st, codigo: String(j.codigoTransacao), status_banco: String(j.statusPagamento ?? ""),
        erro: st === "falhou" ? `O banco não concluiu o pagamento do boleto (${j.statusPagamento}).` : st === "incerto" ? `Situação no banco: ${j.statusPagamento ?? "desconhecida"}. ${CONFIRA}` : undefined };
    },
    async boletoConsultar(p) {
      const dia = (x: number) => new Date(x).toISOString().slice(0, 10);
      const desde = Date.parse(p.desde) || Date.now();
      const q = new URLSearchParams({ dataInicio: dia(Math.max(desde - 86400000, Date.now() - 89 * 86400000)), dataFim: dia(Date.now()), filtrarDataPor: "INCLUSAO" });
      if (p.codigo) q.set("codigoTransacao", p.codigo); else q.set("codBarraLinhaDigitavel", p.linha);
      const d = await call(`/banking/v2/pagamento?${q}`, {}, "pagamento-boleto.read");
      const lista: any[] = Array.isArray(d) ? d : (d.pagamentos ?? d.content ?? []);
      let item: any;
      if (p.codigo) item = lista.find((x) => String(x.codigoTransacao) === p.codigo);
      else {
        // Envio que ficou sem resposta: só assume o pagamento se o banco mostrar um único, incluído depois do pedido.
        const depois = lista.filter((x) => { const t = Date.parse(String(x.dataInclusao ?? "").replace(" ", "T") + "-03:00"); return Number.isFinite(t) && t >= desde - 120000; });
        if (depois.length !== 1) return { status: "incerto", erro: depois.length ? `O banco mostra mais de um pagamento deste boleto. ${CONFIRA}` : `O banco não mostra pagamento deste boleto desde o envio. ${CONFIRA}` };
        item = depois[0];
      }
      if (!item?.codigoTransacao) return { status: "incerto", codigo: p.codigo || undefined, erro: `O banco não devolveu este pagamento. ${CONFIRA}` };
      const status = statusDoBoleto(item.statusPagamento);
      return { status, codigo: String(item.codigoTransacao), status_banco: String(item.statusPagamento ?? ""),
        erro: status === "falhou" ? `O banco não concluiu o pagamento do boleto (${item.statusPagamento}).` : status === "incerto" ? `Situação no banco: ${item.statusPagamento ?? "desconhecida"}. ${CONFIRA}` : undefined };
    },
    async dda(inicio, fim) {
      // Caminho configurável em api_config.dda_path (o Inter muda versões); padrão abaixo.
      const path = String(conta.api_config?.dda_path ?? "/banking/v2/pagamento/dda");
      const out: any[] = [];
      for (let pagina = 0; pagina < 20; pagina++) {
        let d: any;
        try { d = await call(`${path}?dataInicial=${inicio}&dataFinal=${fim}&pagina=${pagina}&tamanhoPagina=100`, {}, "pagamento-boleto.read"); }
        catch (e) { if (/40[45]|method not allowed|not found/i.test((e as Error).message)) throw new Error(DDA_SEM_API); throw e; }
        const itens = Array.isArray(d) ? d : (d.boletos ?? d.content ?? d.itens ?? d.titulos ?? []);
        out.push(...itens);
        if (Array.isArray(d) || d.ultimaPagina !== false || !itens.length) break;
      }
      const so = (x: unknown) => String(x ?? "").replace(/\D/g, "");
      return out.map((b: any) => {
        const ced = b.beneficiario ?? b.cedente ?? {};
        return {
          codigo_barras: so(b.codigoBarras ?? b.codigoDeBarras),
          linha_digitavel: so(b.linhaDigitavel),
          cedente_documento: so(ced.cpfCnpj ?? ced.documento ?? b.cpfCnpjBeneficiario ?? b.documentoBeneficiario),
          cedente_nome: String(ced.nome ?? ced.razaoSocial ?? b.nomeBeneficiario ?? "").trim(),
          vencimento: String(b.dataVencimento ?? b.vencimento ?? "").slice(0, 10),
          valor: Number(b.valorNominal ?? b.valor ?? 0),
        };
      }).filter((b) => b.codigo_barras.length === 44 || b.linha_digitavel.length >= 47);
    },
  };
}
function statusInter(s?: string) {
  switch ((s ?? "").toUpperCase()) {
    case "RECEBIDO": case "MARCADO_RECEBIDO": return "pago";
    case "CANCELADO": return "cancelado";
    case "EXPIRADO": return "baixado";
    case "ATRASADO": return "vencido";
    case "A_RECEBER": case "EM_PROCESSAMENTO": return "registrado";
    default: return (s ?? "registrado").toLowerCase();
  }
}

// --------------------- Registro de provedores (adicione aqui) ---------------------
const PROVEDORES: Record<string, (c: Conta, k: Cred) => Provedor> = {
  inter,
  // santander: (c, k) => ...  — mesma interface; basta implementar e registrar.
};

// ------------------------------------ Handler ------------------------------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const url = new URL(req.url);

  try {
    // ----- Webhook vindo do banco -----
    const wConta = url.searchParams.get("webhook");
    if (wConta) {
      const tk = url.searchParams.get("token") ?? "";
      const { data: conta } = await admin.from("financeiro_contas_bancarias").select("id, webhook_token, provedor_api").eq("id", wConta).maybeSingle();
      if (!conta || !conta.webhook_token || conta.webhook_token !== tk) return json({ erro: "não autorizado" }, 401);
      const eventos = await req.json().catch(() => []);
      for (const ev of Array.isArray(eventos) ? eventos : [eventos]) {
        const id = ev?.codigoSolicitacao; if (!id) continue;
        const st = statusInter(ev?.situacao);
        const upd: Record<string, unknown> = { cobranca_status: st };
        if (st === "pago") {
          upd.status = "pago";
          upd.pago_em = String(ev?.dataHoraSituacao ?? new Date().toISOString()).slice(0, 10);
          if (ev?.valorTotalRecebido) upd.valor_pago = Number(ev.valorTotalRecebido);
          if (ev?.tipoRecebimento) upd.forma_pagamento = String(ev.tipoRecebimento).toUpperCase() === "PIX" ? "Pix" : "Boleto";
        }
        const { error } = await admin.from("financeiro_titulos").update(upd).eq("cobranca_provedor", conta.provedor_api).eq("cobranca_id_externo", id);
        if (error) console.error("webhook baixa", id, error.message);
      }
      return json({ ok: true });
    }

    // ----- Chamadas do sistema: exigem login -----
    // Chamada interna do motor da régua de cobrança (mesmo projeto, chave de serviço)
    const interno = req.headers.get("x-motor-interno") === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!interno) {
      const { data: u } = await admin.auth.getUser(jwt);
      if (!u?.user) return json({ erro: "Faça login novamente." }, 401);
    }
    // cliente com o login do usuário: RLS garante que ele só vê títulos/contas da própria empresa
    const user = interno ? admin : createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });

    const body = await req.json();
    const acao = String(body.acao ?? "");

    const carregarConta = async (contaId: string) => {
      const { data: conta } = await user.from("financeiro_contas_bancarias").select("*").eq("id", contaId).maybeSingle();
      if (!conta) throw new Error("Conta bancária não encontrada.");
      if (!conta.provedor_api || !conta.api_ativo) throw new Error("Esta conta não tem integração bancária ativa.");
      const fab = PROVEDORES[conta.provedor_api];
      if (!fab) throw new Error(`Integração com "${conta.provedor_api}" ainda não disponível.`);
      const { data: cred } = await admin.from("financeiro_bancos_credenciais").select("*").eq("conta_bancaria_id", contaId).maybeSingle();
      if (!cred?.api_client_id || !cred?.api_certificado_crt) throw new Error("Credenciais da API incompletas nesta conta.");
      return { conta, prov: fab(conta, cred as Cred) };
    };

    if (acao === "webhook_registrar") {
      const { conta, prov } = await carregarConta(String(body.conta_id));
      const hook = `${Deno.env.get("SUPABASE_URL")}/functions/v1/banco-cobranca?webhook=${conta.id}&token=${conta.webhook_token}`;
      await prov.registrarWebhook(hook);
      return json({ ok: true });
    }
    if (acao === "saldo") {
      const { conta, prov } = await carregarConta(String(body.conta_id));
      const r = await prov.saldo();
      const upd = { saldo_atual: r.disponivel, saldo_limite: r.limite, saldo_bloqueado: r.bloqueado, saldo_consultado_em: new Date().toISOString(), saldo_detalhes: r.detalhes };
      const { error } = await user.from("financeiro_contas_bancarias").update(upd).eq("id", conta.id);
      if (error) console.error("gravar saldo", error.message);
      return json({ ok: true, ...upd });
    }
    if (acao === "dda_sincronizar") {
      const hoje = new Date(); const ini = new Date(hoje.getTime() - 5 * 86400000); const fimD = new Date(hoje.getTime() + 60 * 86400000);
      const d = (x: Date) => x.toISOString().slice(0, 10);
      let q = user.from("financeiro_contas_bancarias").select("id, empresa_id").eq("provedor_api", "inter").eq("api_ativo", true);
      if (body.conta_id) q = q.eq("id", String(body.conta_id));
      const { data: contas } = await q;
      if (!contas?.length) return json({ erro: "Nenhuma conta Inter com integração ativa." }, 400);
      let novos = 0, lidos = 0, vinculados = 0; const erros: string[] = [];
      for (const c of contas) {
        try {
          const { prov } = await carregarConta(c.id);
          if (!prov.dda) continue;
          const bols = (await prov.dda(d(ini), d(fimD))).map((b) => ({
            ...b, codigo_barras: b.codigo_barras || b.linha_digitavel, empresa_id: c.empresa_id, vencimento: b.vencimento || null, arquivo: "API Inter",
          }));
          lidos += bols.length;
          if (!bols.length) continue;
          const { data: ins, error } = await admin.from("financeiro_dda").upsert(bols, { onConflict: "empresa_id,codigo_barras", ignoreDuplicates: true }).select("id, cedente_documento, valor, vencimento, linha_digitavel");
          if (error) throw new Error(error.message);
          novos += ins?.length ?? 0;
          // Cruzamento automático: fornecedor pelo CNPJ + título a pagar aberto com mesmo valor e vencimento ±5 dias
          for (const b of ins ?? []) {
            const { data: ps } = await admin.from("parceiros").select("id, documento").eq("empresa_id", c.empresa_id);
            const p = (ps ?? []).find((x: any) => String(x.documento ?? "").replace(/\D/g, "") === b.cedente_documento);
            if (!p) continue;
            const { data: ts } = await admin.from("financeiro_titulos").select("id, valor, vencimento")
              .eq("empresa_id", c.empresa_id).eq("tipo", "pagar").eq("status", "aberto").eq("parceiro_id", p.id);
            const t = (ts ?? []).find((x: any) => Math.abs(Number(x.valor) - Number(b.valor)) < 0.01
              && (!b.vencimento || Math.abs(Date.parse(x.vencimento) - Date.parse(b.vencimento)) <= 5 * 86400000));
            if (!t) continue;
            await admin.from("financeiro_titulos").update({ linha_digitavel: b.linha_digitavel }).eq("id", t.id);
            await admin.from("financeiro_dda").update({ status: "conciliado", titulo_id: t.id }).eq("id", b.id);
            vinculados++;
          }
        } catch (e) { erros.push((e as Error).message); }
      }
      if (erros.length && !lidos) return json({ erro: erros[0] }, 400);
      return json({ ok: true, lidos, novos, vinculados, erros });
    }
    if (acao === "extrato") {
      const re = /^\d{4}-\d{2}-\d{2}$/;
      const inicio = String(body.inicio ?? ""), fim = String(body.fim ?? "");
      if (!re.test(inicio) || !re.test(fim) || inicio > fim) return json({ erro: "Período inválido." }, 400);
      if ((Date.parse(fim) - Date.parse(inicio)) / 86400000 > 90) return json({ erro: "O Inter permite no máximo 90 dias por consulta." }, 400);
      const { prov } = await carregarConta(String(body.conta_id));
      return json({ ok: true, transacoes: await prov.extrato(inicio, fim) });
    }

    // Pré-verificação sem movimentação: clientes antigos jamais ignoram silenciosamente um valor parcial.
    if (acao === "pagamento_capacidades") {
      if (interno) return json({ erro: "Faça login para consultar." }, 403);
      return json({ ok: true, pix_parcial: true, boleto_valor: true, versao: 6 });
    }

    // ----- Pagamentos de saída (Contas a Pagar): Pix na chave do fornecedor e boleto pela linha digitável -----
    if (acao === "pix_enviar" || acao === "pix_consultar" || acao === "boleto_pagar") {
      if (interno) return json({ erro: "O pagamento pelo banco exige um usuário logado." }, 403);
      const boleto = acao === "boleto_pagar";
      // Grava a resposta do banco; insiste porque perder este registro esconderia um Pix já aceito.
      const concluir = async (id: string, r: PixRes) => {
        let ultimo = "";
        for (let i = 0; i < 3; i++) {
          const { data, error } = await admin.rpc("fn_pix_envio_concluir", { p_envio_id: id, p_status: r.status, p_codigo: r.codigo ?? null, p_status_banco: r.status_banco ?? null, p_end_to_end: r.end_to_end ?? null, p_erro: r.erro ?? null });
          if (!error) return data;
          ultimo = error.message; await new Promise((x) => setTimeout(x, 400));
        }
        console.error("pix concluir", id, r.status, r.codigo, ultimo);
        throw new Error(`O banco respondeu "${r.status_banco || r.status}"${r.codigo ? ` (protocolo ${r.codigo})` : ""}, mas a situação não foi gravada: ${ultimo}. ${CONFIRA}`);
      };
      if (acao === "pix_consultar") {
        const { data: e, error } = await user.rpc("fn_pix_envio_ler", { p_envio_id: String(body.envio_id ?? "") });
        if (error || !e) return json({ erro: error?.message ?? "Pagamento não encontrado." }, 400);
        if (["pago", "falhou"].includes(e.status)) return json({ ok: true, envio: e });
        if (e.meio === "boleto") {
          const { prov } = await carregarConta(String(e.conta_bancaria_id));
          if (!prov.boletoConsultar) return json({ erro: "Esta integração ainda não consulta boleto pago." }, 400);
          return json({ ok: true, envio: await concluir(e.id, await prov.boletoConsultar({ codigo: String(e.codigo_solicitacao ?? ""), linha: String(e.linha_digitavel ?? ""), desde: String(e.criado_em ?? "") })) });
        }
        if (!e.codigo_solicitacao) return json({ ok: true, envio: e });
        const { prov } = await carregarConta(String(e.conta_bancaria_id));
        if (!prov.pixConsultar) return json({ erro: "Esta integração ainda não consulta Pix." }, 400);
        return json({ ok: true, envio: await concluir(e.id, await prov.pixConsultar(e.codigo_solicitacao)) });
      }
      const pedido = String(body.pedido_id ?? "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(pedido)) return json({ erro: "Pedido inválido." }, 400);
      // Valor informado: Pix parcial ou boleto com juros, multa ou desconto. O banco de dados valida e grava; nunca vale o do navegador sem reserva.
      const comValor = body.valor !== undefined;
      if (comValor && (typeof body.valor !== "number" || !Number.isFinite(body.valor) || body.valor <= 0)) return json({ erro: boleto ? "Valor do boleto inválido." : "Valor do Pix inválido." }, 400);
      const { data: res, error } = await user.rpc(boleto ? (comValor ? "fn_boleto_pagamento_reservar_valor" : "fn_boleto_pagamento_reservar") : comValor ? "fn_pix_envio_reservar_valor" : "fn_pix_envio_reservar", {
        p_titulo_id: String(body.titulo_id ?? ""), p_conta_id: String(body.conta_id ?? ""), p_pedido_id: pedido,
        ...(comValor ? { p_valor: body.valor } : {}),
      });
      if (error || !res?.envio) return json({ erro: error?.message ?? "Não foi possível reservar o envio." }, 400);
      // Pedido repetido (duplo clique, nova tentativa): devolve a situação, sem enviar de novo.
      if (!res.assumido) return json({ ok: true, repetido: true, envio: res.envio });
      const envio = res.envio;
      let prov: Provedor;
      try {
        ({ prov } = await carregarConta(String(envio.conta_bancaria_id)));
        if (boleto ? !prov.boletoPagar : !prov.pixEnviar) throw new Error(boleto ? "Esta integração ainda não paga boleto." : "Esta integração ainda não envia Pix.");
      } catch (e) {
        return json({ ok: true, envio: await concluir(envio.id, { status: "falhou", erro: (e as Error).message }) });
      }
      let r = boleto
        ? await prov.boletoPagar!({ linha: String(envio.linha_digitavel), valor: Number(envio.valor), vencimento: vencimentoDoBoleto(String(envio.linha_digitavel), String(res.vencimento ?? "")) })
        : await prov.pixEnviar!({ id: envio.id, valor: Number(envio.valor), chave: String(envio.pix_chave), descricao: String(res.descricao ?? "Pagamento") });
      const gravado = await concluir(envio.id, r);
      const consultar = boleto
        ? (prov.boletoConsultar ? (c: string) => prov.boletoConsultar!({ codigo: c, linha: String(envio.linha_digitavel), desde: String(envio.criado_em ?? "") }) : null)
        : (prov.pixConsultar ? (c: string) => prov.pixConsultar!(c) : null);
      // O Inter conclui em segundos: consulta para já trazer "pago" quando não há aprovação pendente.
      if (r.status === "processando" && r.codigo && consultar) {
        for (let i = 0; i < 3; i++) {
          await new Promise((x) => setTimeout(x, 1500));
          try { r = await consultar(r.codigo!); } catch { break; }
          if (r.status !== "processando") return json({ ok: true, envio: await concluir(envio.id, r) });
        }
      }
      return json({ ok: true, envio: gravado });
    }

    const { data: t } = await user.from("financeiro_titulos").select("*").eq("id", String(body.titulo_id)).maybeSingle();
    if (!t) return json({ erro: "Título não encontrado." }, 404);
    if (!t.conta_bancaria_id) return json({ erro: "Escolha a conta que recebe antes de emitir." }, 400);
    const { prov, conta } = await carregarConta(t.conta_bancaria_id);

    if (acao === "emitir") {
      if (t.cobranca_id_externo && !["cancelado", "baixado"].includes(t.cobranca_status)) return json({ erro: "Este título já tem boleto emitido." }, 409);
      const { data: p } = await user.from("parceiros").select("*").eq("id", t.parceiro_id).maybeSingle();
      if (!p?.documento) return json({ erro: "Cliente sem CPF/CNPJ cadastrado." }, 400);
      if (!p.cep || !p.cidade || !p.uf || !p.endereco) return json({ erro: "Complete o endereço do cliente (endereço, cidade, UF e CEP)." }, 400);
      try {
        const r = await prov.emitir(t, p);
        const upd = { cobranca_provedor: conta.provedor_api, cobranca_id_externo: r.id_externo, nosso_numero: r.nosso_numero ?? null, linha_digitavel: r.linha_digitavel ?? null, codigo_barras: r.codigo_barras ?? null, pix_copia_cola: r.pix_copia_cola ?? t.pix_copia_cola, cobranca_status: r.status, cobranca_emitida_em: new Date().toISOString(), cobranca_erro: null };
        await user.from("financeiro_titulos").update(upd).eq("id", t.id);
        return json({ ok: true, ...upd });
      } catch (e) {
        await user.from("financeiro_titulos").update({ cobranca_erro: String((e as Error).message).slice(0, 500) }).eq("id", t.id);
        throw e;
      }
    }
    if (!t.cobranca_id_externo) return json({ erro: "Título sem boleto emitido." }, 400);
    if (acao === "consultar") {
      const r = await prov.consultar(t.cobranca_id_externo);
      const upd: Record<string, unknown> = { cobranca_status: r.status, linha_digitavel: r.linha_digitavel ?? t.linha_digitavel, codigo_barras: r.codigo_barras ?? t.codigo_barras, nosso_numero: r.nosso_numero ?? t.nosso_numero, pix_copia_cola: r.pix_copia_cola ?? t.pix_copia_cola };
      if (r.status === "pago" && t.status !== "pago") {
        upd.status = "pago";
        upd.pago_em = r.pago_em ?? new Date().toISOString().slice(0, 10);
        upd.valor_pago = r.valor_pago ?? Number(t.valor);
      }
      const { error } = await admin.from("financeiro_titulos").update(upd).eq("id", t.id);
      if (error) throw new Error(`Banco confirmou, mas a baixa não gravou: ${error.message}`);
      return json({ ok: true, ...upd });
    }
    if (acao === "pdf") return json({ ok: true, pdf: await prov.pdf(t.cobranca_id_externo) });
    if (acao === "cancelar") {
      await prov.cancelar(t.cobranca_id_externo, String(body.motivo ?? ""));
      await user.from("financeiro_titulos").update({ cobranca_status: "cancelado" }).eq("id", t.id);
      return json({ ok: true });
    }
    return json({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    console.error(e);
    return json({ erro: (e as Error).message }, 400);
  }
});
