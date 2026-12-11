// Supabase Edge Function: focus-empresas
// Cadastra e atualiza empresas no Focus NFe pela API de Revenda, sem usar o painel deles.
//
// Deploy: Supabase → Edge Functions → Create function "focus-empresas" → cole este arquivo.
// Secret obrigatório (Edge Functions → Secrets): FOCUS_TOKEN_CONTA = token principal da conta Focus NFe
// (painel Focus → Minha conta / API de Revenda). Ele nunca vai para o navegador.
//
// POST {acao:"consultar",   empresa_id}                        situação da empresa no Focus
// POST {acao:"sincronizar", empresa_id, certificado?, senha?}  cria (se não existir) ou atualiza
//   Sincronizar envia dados cadastrais, regime, IE/IM, série e próximo número da NF-e/NFS-e.
//   Na criação, os tokens de emissão devolvidos pelo Focus são gravados em cobranca_segredos.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_SB = Deno.env.get("SUPABASE_URL") ?? "";
const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
type Any = Record<string, any>;
const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const txt = (v: unknown) => { const s = String(v ?? "").trim(); return s || undefined; };
const BASE = "https://api.focusnfe.com.br"; // API de Revenda só existe em produção; serve aos dois ambientes.

async function autorizar(req: Request, empresa: string, acao: string) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return null;
  const cli = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY") ?? "", { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data, error } = await cli.rpc("fiscal_autorizar", { p_empresa: empresa, p_acao: acao });
  if (error || !data) throw new Error("Seu perfil não tem permissão fiscal nesta empresa.");
  return String(data);
}

function regime(crt: unknown) { const c = so(crt); return c === "3" ? 3 : c === "2" ? 2 : 1; }

function corpo(e: Any, body: Any) {
  const doc = so(e.cnpj_cpf);
  const serieNfe = so(e.serie_nfe) || undefined;
  const proxNfe = e.numero_nfe_atual != null && e.numero_nfe_atual !== "" ? Number(e.numero_nfe_atual) + 1 : undefined;
  const serieNfse = so(e.serie_nfse) || undefined;
  const proxNfse = e.numero_nfse_atual != null && e.numero_nfse_atual !== "" ? Number(e.numero_nfse_atual) + 1 : undefined;
  const prod = e.ambiente_fiscal === "producao";
  const c: Any = {
    nome: txt(e.nome), nome_fantasia: txt(e.titulo) ?? txt(e.nome),
    ...(doc.length === 11 ? { cpf: doc } : { cnpj: doc }),
    inscricao_estadual: so(e.inscricao_estadual) || undefined,
    inscricao_municipal: so(e.inscricao_municipal) || undefined,
    regime_tributario: regime(e.crt),
    email: txt(e.email), telefone: so(e.telefone1) || undefined,
    logradouro: txt(e.endereco), numero: txt(e.numero) ?? "S/N", complemento: txt(e.complemento),
    bairro: txt(e.bairro), cep: so(e.cep) || undefined, municipio: txt(e.cidade), uf: txt(e.uf),
    codigo_municipio: so(e.codigo_ibge) || undefined,
    habilita_nfe: true, habilita_nfse: true,
  };
  // Série/número só vão para o ambiente escolhido na empresa, para não mexer no outro.
  const amb = prod ? "producao" : "homologacao";
  if (serieNfe) c[`serie_nfe_${amb}`] = serieNfe;
  if (proxNfe && Number.isFinite(proxNfe)) c[`proximo_numero_nfe_${amb}`] = proxNfe;
  if (serieNfse) c[`serie_nfse_${amb}`] = serieNfse;
  if (proxNfse && Number.isFinite(proxNfse)) c[`proximo_numero_nfse_${amb}`] = proxNfse;
  if (body.certificado && body.senha) { c.arquivo_certificado_base64 = String(body.certificado); c.senha_certificado = String(body.senha); }
  for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k];
  return c;
}

const resumo = (j: Any) => ({
  id: j.id ?? null, nome: j.nome ?? null, cnpj: j.cnpj ?? j.cpf ?? null,
  certificado_valido_ate: j.certificado_valido_ate ?? null,
  serie_nfe_producao: j.serie_nfe_producao ?? null, proximo_numero_nfe_producao: j.proximo_numero_nfe_producao ?? null,
  serie_nfe_homologacao: j.serie_nfe_homologacao ?? null, proximo_numero_nfe_homologacao: j.proximo_numero_nfe_homologacao ?? null,
  habilita_nfe: j.habilita_nfe ?? null, habilita_nfse: j.habilita_nfse ?? null,
});

function erroFocus(j: Any, status: number) {
  const lista = Array.isArray(j?.erros) ? j.erros.map((x: Any) => x.mensagem ?? x.campo).filter(Boolean).join("; ") : "";
  const m = lista || j?.mensagem || j?.message || `Focus NFe respondeu ${status}.`;
  if (status === 401 || status === 403) return "Token da conta Focus NFe inválido ou sem acesso à API de Revenda. Confira o secret FOCUS_TOKEN_CONTA.";
  return String(m);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    if (!body.empresa_id) return json({ erro: "Empresa não informada." }, 400);
    const empresaId = await autorizar(req, body.empresa_id, body.acao === "consultar" ? "ler" : "alterar");
    if (!empresaId) return json({ erro: "Faça login novamente." }, 401);
    const token = Deno.env.get("FOCUS_TOKEN_CONTA");
    if (!token) return json({ erro: "Cadastre o secret FOCUS_TOKEN_CONTA (token principal da conta Focus NFe) nas Edge Functions do Supabase." }, 400);
    const auth = { Authorization: "Basic " + btoa(`${token}:`), "Content-Type": "application/json" };

    const { data: e } = await admin.from("empresas").select("id,nome,titulo,cnpj_cpf,inscricao_estadual,inscricao_municipal,crt,email,telefone1,endereco,numero,complemento,bairro,cep,cidade,uf,codigo_ibge,ambiente_fiscal,serie_nfe,numero_nfe_atual,serie_nfse,numero_nfse_atual,focus_empresa_id").eq("id", empresaId).maybeSingle();
    if (!e) return json({ erro: "Empresa não encontrada." }, 404);
    const doc = so(e.cnpj_cpf);
    if (doc.length !== 14 && doc.length !== 11) return json({ erro: "Preencha o CNPJ/CPF da empresa antes de sincronizar." }, 400);

    // Localiza no Focus pelo id salvo ou pelo CNPJ.
    let atual: Any | null = null;
    if (e.focus_empresa_id) {
      const r = await fetch(`${BASE}/v2/empresas/${e.focus_empresa_id}`, { headers: auth });
      if (r.ok) atual = await r.json();
    }
    if (!atual) {
      const r = await fetch(`${BASE}/v2/empresas?cnpj=${doc}`, { headers: auth });
      const j = await r.json().catch(() => null);
      if (!r.ok && r.status !== 404) return json({ erro: erroFocus(j ?? {}, r.status) }, 400);
      atual = Array.isArray(j) ? (j[0] ?? null) : null;
    }

    if (body.acao === "consultar") return json({ existe: !!atual, empresa: atual ? resumo(atual) : null });
    if (body.acao !== "sincronizar") return json({ erro: "Ação inválida." }, 400);
    if (body.certificado && !body.senha) return json({ erro: "Informe a senha do certificado digital." }, 400);

    const c = corpo(e, body);
    const r = atual
      ? await fetch(`${BASE}/v2/empresas/${atual.id}`, { method: "PUT", headers: auth, body: JSON.stringify(c) })
      : await fetch(`${BASE}/v2/empresas`, { method: "POST", headers: auth, body: JSON.stringify(c) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json({ erro: erroFocus(j, r.status) }, 400);

    await admin.from("empresas").update({ focus_empresa_id: String(j.id ?? atual?.id ?? "") || null, focus_sincronizado_em: new Date().toISOString() }).eq("id", empresaId);

    // Tokens de emissão: só preenche os que ainda não existem, para nunca trocar um token em uso.
    const th = j.token_homologacao, tp = j.token_producao;
    if (th || tp) {
      const { data: s } = await admin.from("cobranca_segredos").select("empresa_id,fiscal_token_homologacao,fiscal_token_producao").eq("empresa_id", empresaId).maybeSingle();
      if (!s) await admin.from("cobranca_segredos").insert({ empresa_id: empresaId });
      const upd: Any = {};
      if (th && !s?.fiscal_token_homologacao) upd.fiscal_token_homologacao = th;
      if (tp && !s?.fiscal_token_producao) upd.fiscal_token_producao = tp;
      if (Object.keys(upd).length) { await admin.from("cobranca_segredos").update(upd).eq("empresa_id", empresaId); await admin.rpc("fiscal_token_sincronizar", { p_empresa: empresaId }); }
    }
    return json({ criada: !atual, empresa: resumo(j) });
  } catch (err) {
    return json({ erro: err instanceof Error ? err.message : String(err) }, 400);
  }
});
