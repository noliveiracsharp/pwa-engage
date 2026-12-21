// Supabase Edge Function: cobranca-regua — v27 (base v26 preservada; mensagens automáticas do CRM: aniversário e relacionamento)
// Requer conectcon-crm-consolidado.sql para os contatos do CRM e a reserva única dos disparos.
// Requer conectcon-cobranca-pix-encargos.sql para a consulta exclusiva do serviço.
// Requer conectcon-carteira-avisos.sql para notificações de demandas.
// v23: canais de envio do condomínio (conectcon-condominios-canais-envio.sql). E-mail e WhatsApp do próprio
//      condomínio têm preferência; em branco, vale o da administradora e depois o da empresa acima.
//      Nova ação cond_link_acesso: a gestão envia o link de criar/trocar senha por WhatsApp (ou e-mail).
// Motor da régua de cobrança: emite boleto (via "banco-cobranca"), nota fiscal (Focus NFe),
// envia por WhatsApp (Z-API) e/ou e-mail (SMTP próprio ou e-mail do sistema) e audita leituras.
//
// Deploy: Supabase → Edge Functions → Create function "cobranca-regua" → cole este arquivo.
// Settings → desligue "Verify JWT" (o cliente abre links sem login; o código valida tudo).
// Secrets da função (Edge Functions → Secrets):
//   COBRANCA_CRON_TOKEN  = uma senha forte (a mesma do script SQL do agendamento)
//   RESEND_API_KEY       = (opcional) chave do e-mail do sistema
//   EMAIL_SISTEMA_FROM   = (opcional) ex.: "Atende.ai <cobranca@seudominio.com.br>"
//
// Rotas:
//   GET  ?p=<token>                 pixel de abertura do e-mail
//   GET  ?r=<token>&doc=fatura      redireciona para a página da fatura (registra leitura)
//   POST {acao:"ver", token}        dados públicos da fatura (registra leitura)
//   POST {acao:"doc", token, doc}   PDF do boleto (base64) ou link da nota (registra leitura)
//   POST {acao:"crm_disparo", token}  acionado pelo banco — mensagem automática do CRM (aniversário/relacionamento)
//   POST {acao:"sdr_cron"}          header x-cron-token — abordagem automática do SDR (seg–sex)
//   POST {acao:"cron"}              header x-cron-token — roda todas as empresas no horário delas
//   POST {acao:"executar"}          com login — roda agora para a empresa do usuário
//   POST {acao:"proposta_email", orcamento_id, para, assunto, mensagem, link} com login — envia a Oferta por e-mail
//   POST {acao:"testar_email", para} com login — envia um e-mail de teste
//   POST {acao:"email_testar", empresa_id, para} com login — teste do SMTP da aba Empresas → E-mail
//   POST {acao:"recuperar_senha", email, redirect, slug?} público — envia o link de nova senha pelo SMTP da empresa
//   POST {acao:"cond_link_acesso", usuario_id, condominio_id, canal, redirect, novo?} com login de gestão — link de senha por WhatsApp/e-mail
//
// v14: todo e-mail (senha, reunião, SDR, teste) usa emailPadrao — layout idêntico ao da Oferta.
// v9: canais de disparo (empresas_email_canais). Body aceita canal_id; sem ele usa o canal padrão da finalidade
//     (sistema = login/testes/cobrança, comercial = Ofertas/SDR) e, por fim, a configuração geral da empresa.
// v8: o SMTP vem de Empresas → E-mail (tabelas empresas_email_config / empresas_email_segredos).
//   POST {acao:"reajuste_aviso", itens:[{id,valor_anterior}], percentual, referencia, canais} com login — comunica reajuste aos clientes
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.14";

const URL_BASE = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FN = `${URL_BASE}/functions/v1/cobranca-regua`;
// v20: domínio público das faturas — nunca envia o cliente a domínio legado/preview.
const DOMINIO_PADRAO = "https://conectcon.app";
// v25: endereços aceitos na página de nova senha (produção, homologação, subdomínios e o endereço anterior).
const DOMINIOS_ACEITOS = ["conectcon.app", "atendeai.co"];
function baseValida(v: unknown): string | null {
  const t = String(v ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(t)) return null;
  if (/lovable\.app|lovableproject\.com|localhost|127\.0\.0\.1|id-preview--/i.test(t)) return null;
  return t;
}
const linkBase = (cfg: Any) => baseValida(cfg?.link_base) ?? DOMINIO_PADRAO;

// O schema do banco próprio não acompanha este arquivo; os retornos são validados por ação.
const admin: any = createClient(URL_BASE, SERVICE, { auth: { persistSession: false } });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));
const BRL = (v: unknown) => Number(v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const DATA = (iso: unknown) => { const s = String(iso ?? "").slice(0, 10); return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : ""; };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

type Etapa = { dias: number; canais: string[]; ativo: boolean };
type Any = Record<string, any>;

// ---------------- regras (espelho de src/lib/regua-cobranca.ts) ----------------
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const diasDoVenc = (venc: string, hoje: string) => Math.round((utc(hoje) - utc(venc)) / 86_400_000);
function canaisEfetivos(e: Etapa, emp: string[], pref: string | null) {
  const cli = pref === "nenhum" ? [] : pref === "whatsapp" ? ["whatsapp"] : pref === "email" ? ["email"] : pref === "ambos" ? ["whatsapp", "email"] : null;
  return e.canais.filter((c) => emp.includes(c) && (!cli || cli.includes(c)));
}
function deveEmitirBoleto(venc: string, hoje: string, r: Any, ja: boolean) {
  if (ja || r.boleto_modo === "nao") return false;
  const d = diasDoVenc(venc, hoje);
  if (d > 0) return false;
  if (r.boleto_modo === "dias_antes") return -d <= Math.max(0, r.boleto_dias_antes ?? 0);
  return +hoje.slice(8, 10) === (r.boleto_dia_mes ?? 1) && -d <= 31;
}
const aviso = (d: number) => d < 0 ? `Lembrete: sua fatura vence em ${-d} dia(s).` : d === 0 ? "Sua fatura vence hoje." : `Identificamos que a fatura está em aberto há ${d} dia(s). Se já pagou, desconsidere.`;
const preencher = (m: string, v: Record<string, string>) => m.replace(/\{(\w+)\}/g, (x, k) => (k in v ? v[k] : x));
const MODELO_WPP = "Olá, {cliente}! Aqui é da {empresa}.\n{aviso}\n\n{descricao}\nValor: {valor}\nVencimento: {vencimento}\n\nBoleto, Pix e nota fiscal: {link}";
const MODELO_ASSUNTO = "{empresa} — cobrança {descricao} (vence {vencimento})";

function agoraSP() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  const dias = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return { hoje: `${g("year")}-${g("month")}-${g("day")}`, hora: Number(g("hour")), semana: dias.indexOf(g("weekday")) };
}

// ---------------- auditoria ----------------
async function registrarLeitura(token: string, doc: string, req: Request) {
  const { data: e } = await admin.rpc("fn_motor_cobranca_envios").select("id, empresa_id, titulo_id, aberto_em, aberturas").eq("token", token).maybeSingle();
  if (!e) return null;
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
  await admin.from("cobranca_leituras").insert({ envio_id: e.id, empresa_id: e.empresa_id, documento: doc, ip, agente: (req.headers.get("user-agent") ?? "").slice(0, 300) });
  await admin.from("cobranca_envios").update({ status: "aberto", aberto_em: e.aberto_em ?? new Date().toISOString(), aberturas: (e.aberturas ?? 0) + 1 }).eq("id", e.id);
  return e;
}

// ---------------- canais ----------------
async function enviarWhatsApp(empresaId: string, fone: string, msg: string) {
  const { data: insts } = await admin.rpc("fn_motor_instancias").eq("empresa_id", empresaId);
  const inst = (insts ?? []).find((i: Any) => i.ativo !== false && i.instance_id && i.token);
  if (!inst) throw new Error("Nenhuma instância de WhatsApp ativa.");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const ct = inst.client_token ?? inst.security_token;
  if (ct) headers["Client-Token"] = String(ct);
  const r = await fetch(`https://api.z-api.io/instances/${inst.instance_id}/token/${inst.token}/send-text`, { method: "POST", headers, body: JSON.stringify({ phone: fone, message: msg }) });
  if (!r.ok) throw new Error(`WhatsApp respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// v23: ordem de envio do condomínio (próprio → administradora → empresa acima), definida no banco.
// Lista vazia = script conectcon-condominios-canais-envio.sql ainda não rodado: vale a regra anterior de cada ação.
async function cadeiaDoCondominio(condId: string): Promise<Any[]> {
  const { data, error } = await admin.rpc("cond_envio_cadeia", { p_condominio: condId });
  return !error && Array.isArray(data) ? data : [];
}
/** Envia pela primeira empresa da lista com WhatsApp conectado (Notificações > Ambos > Atendimento). */
async function enviarWhatsPrimeira(empresas: string[], fone: string, msg: string): Promise<string> {
  const peso = (i: Any) => (i.finalidade === "notificacoes" ? 0 : i.finalidade === "atendimento" ? 2 : 1);
  for (const empresaId of empresas) {
    const { data: insts, error } = await admin.rpc("fn_motor_empresas_instancias").eq("empresa_id", empresaId);
    if (error) throw new Error("Não foi possível consultar o WhatsApp conectado.");
    const inst = (insts ?? []).filter((i: Any) => i.status !== false && i.ativo !== false && String(i.tipo ?? "") !== "chat" && i.instance_id && i.token)
      .sort((a: Any, b: Any) => peso(a) - peso(b))[0];
    if (!inst) continue;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (inst.client_token || inst.security_token) headers["Client-Token"] = String(inst.client_token || inst.security_token);
    // Depois de um disparo, nunca tenta outra empresa: evita mensagem duplicada.
    const r = await fetch(`https://api.z-api.io/instances/${inst.instance_id}/token/${inst.token}/send-text`, {
      method: "POST", headers, body: JSON.stringify({ phone: fone, message: msg }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`O WhatsApp recusou o envio (${r.status}). Confira se o número está conectado.`);
    return empresaId;
  }
  throw new Error("Nenhum WhatsApp conectado no condomínio, na administradora ou na empresa responsável.");
}
/** Página de nova senha: só os domínios aceitos e seus subdomínios; qualquer outro endereço cai no padrão. */
function paginaNovaSenha(v: unknown): string {
  try {
    const u = new URL(String(v ?? ""));
    const host = u.hostname.toLowerCase();
    if (u.protocol === "https:" && u.pathname === "/reset-password" && DOMINIOS_ACEITOS.some((d) => host === d || host.endsWith(`.${d}`))) return `${u.origin}/reset-password`;
  } catch { /* endereço inválido */ }
  return `${DOMINIO_PADRAO}/reset-password`;
}

// ---------------- site e banner de upsell (espelho de src/lib/regua-cobranca.ts) ----------------
function urlSite(v: unknown): string {
  const t = String(v ?? "").trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}
function escolherBanner(banners: Any[], contexto: "cobranca" | "oferta"): Any | null {
  return [...banners]
    .filter((b) => b.ativo !== false && b.url_destino && b.titulo && (!b.tipo || b.tipo === "todos" || b.tipo === contexto))
    .sort((a, b) => Number(a.prioridade ?? 0) - Number(b.prioridade ?? 0))[0] ?? null;
}
function bannerEmailHtml(b: Any | null | undefined, cor: string): string {
  if (!b) return "";
  const url = esc(urlSite(b.url_destino));
  if (b.imagem_url) return `<tr><td style="padding:0 24px 20px"><a href="${url}" target="_blank" rel="noopener noreferrer"><img src="${esc(b.imagem_url)}" alt="${esc(b.titulo)}" width="512" style="display:block;width:100%;max-width:512px;border-radius:10px;border:0"></a></td></tr>`;
  const fundo = b.cor_fundo || cor;
  return `<tr><td style="padding:0 24px 20px"><table width="100%" cellpadding="0" cellspacing="0" style="background:${esc(fundo)};border-radius:10px"><tr><td style="padding:18px 20px;color:#fff">
<div style="font-size:17px;font-weight:bold;line-height:1.3">${esc(b.titulo)}</div>${b.descricao ? `<div style="font-size:13px;line-height:1.5;margin-top:6px;opacity:.95">${esc(b.descricao)}</div>` : ""}
<div style="margin-top:12px"><a href="${url}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#fff;color:${esc(fundo)};padding:9px 18px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:13px">${esc(b.texto_botao || "Falar com o comercial")}</a></div>
</td></tr></table></td></tr>`;
}
/** Troca a marca <!--BANNER:contexto:cor--> pelo banner ativo da empresa (tabela email_banners). */
async function aplicarBanner(empresaId: string | null | undefined, html: string): Promise<string> {
  const m = html.match(/<!--BANNER:(cobranca|oferta):([^>]*?)-->/);
  if (!m) return html;
  let banner: Any | null = null;
  if (empresaId) {
    const { data, error } = await admin.rpc("fn_motor_email_banners").eq("empresa_id", empresaId);
    if (!error) banner = escolherBanner(data ?? [], m[1] as "cobranca" | "oferta");
  }
  return html.replace(m[0], bannerEmailHtml(banner, m[2] || "#2563eb"));
}

/** SMTP da empresa (Empresas → E-mail). Sobrepõe o que existia na régua de cobrança. */
async function canalDaEmpresa(empresaId: string, canal?: string | null): Promise<{ cfg: Any; senha: string | null } | null> {
  if (!canal) return null;
  const uuid = /^[0-9a-f-]{36}$/i.test(canal);
  let q = admin.rpc("fn_motor_empresas_email_canais").eq("empresa_id", empresaId).eq("ativo", true);
  q = uuid ? q.eq("id", canal) : q.contains("finalidades", [canal]);
  const { data, error } = await q.order("padrao", { ascending: false }).limit(1);
  const c = !error && data?.[0];
  if (!c) return null;
  const { data: s } = await admin.rpc("fn_motor_empresas_email_canais_segredos").select("smtp_senha").eq("canal_id", c.id).maybeSingle();
  return { cfg: c, senha: s?.smtp_senha ?? null };
}

async function smtpDaEmpresa(empresaId: string | null | undefined, regua: Any, seg: Any, canal?: string | null): Promise<{ regua: Any; seg: Any }> {
  if (!empresaId) return { regua, seg };
  const ch = (await canalDaEmpresa(empresaId, canal)) ?? (canal && canal !== "sistema" ? await canalDaEmpresa(empresaId, "sistema") : null);
  if (ch) return {
    regua: { ...(regua ?? {}), empresa_id: empresaId, email_modo: ch.cfg.email_modo, smtp_host: ch.cfg.smtp_host, smtp_porta: ch.cfg.smtp_porta, smtp_usuario: ch.cfg.smtp_usuario,
      remetente_nome: ch.cfg.remetente_nome, remetente_email: ch.cfg.remetente_email, responder_para: ch.cfg.responder_para },
    seg: { ...(seg ?? {}), smtp_senha: ch.senha },
  };
  const { data: cfg } = await admin.rpc("fn_motor_empresas_email_config").eq("empresa_id", empresaId).maybeSingle();
  if (!cfg) return { regua, seg };
  const { data: s } = await admin.rpc("fn_motor_empresas_email_segredos").select("smtp_senha").eq("empresa_id", empresaId).maybeSingle();
  return {
    regua: { ...(regua ?? {}), empresa_id: empresaId, email_modo: cfg.email_modo, smtp_host: cfg.smtp_host, smtp_porta: cfg.smtp_porta, smtp_usuario: cfg.smtp_usuario,
      remetente_nome: cfg.remetente_nome, remetente_email: cfg.remetente_email, responder_para: cfg.responder_para },
    seg: { ...(seg ?? {}), smtp_senha: s?.smtp_senha ?? null },
  };
}

async function enviarEmail(reguaIn: Any, segIn: Any, para: string, assunto: string, html: string, canal: string | null = "sistema") {
  const { regua, seg } = await smtpDaEmpresa(reguaIn?.empresa_id, reguaIn, segIn, canal);
  html = await aplicarBanner(regua?.empresa_id, html);
  if (regua.email_modo === "proprio") {
    if (!regua.smtp_host || !regua.smtp_usuario || !seg?.smtp_senha) throw new Error("SMTP próprio incompleto (servidor, usuário e senha).");
    const porta = Number(regua.smtp_porta ?? 465);
    const t = nodemailer.createTransport({ host: regua.smtp_host, port: porta, secure: porta === 465, auth: { user: regua.smtp_usuario, pass: seg.smtp_senha } });
    await t.sendMail({ from: `"${regua.remetente_nome ?? ""}" <${regua.remetente_email || regua.smtp_usuario}>`, to: para, replyTo: regua.responder_para || undefined, subject: assunto, html });
    return;
  }
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("E-mail do sistema não habilitado. Contrate o módulo ou use SMTP próprio.");
  const from = Deno.env.get("EMAIL_SISTEMA_FROM") ?? "Cobrança <onboarding@resend.dev>";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: regua.remetente_nome ? from.replace(/^[^<]*</, `${regua.remetente_nome} <`) : from, to: [para], reply_to: regua.responder_para || regua.remetente_email || undefined, subject: assunto, html }),
  });
  if (!r.ok) throw new Error(`E-mail recusado (${r.status}): ${(await r.text()).slice(0, 200)}`);
}

function fmtDoc(v: unknown) {
  const n = String(v ?? "").replace(/\D/g, "");
  if (n.length === 14) return n.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (n.length === 11) return n.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return String(v ?? "");
}

// Layout espelhado de montarEmailCobrancaHtml (src/lib/regua-cobranca.ts) — manter iguais.
function htmlEmail(emp: Any, t: Any, cli: string, d: number, token: string, cor: string, regua: Any = {}) {
 const html = montarEmailCobrancaHtml({empresaNome:emp.nome_fantasia || emp.nome || emp.razao_social || "",logo:emp.logo ?? emp.logo_url,cor,documento:emp.cnpj_cpf ?? emp.cnpj,endereco:emp.endereco,telefone:emp.telefone1,emailContato:regua.remetente_email || regua.responder_para,site:emp.site_url,cliente:cli,dias:d,descricao:t.descricao,valor:t.valor,vencimento:t.vencimento,link:`${FN}?r=${token}&doc=fatura`,linhaDigitavel:t.linha_digitavel});
 return html.replace('</body>',`<img src="${FN}?p=${token}" width="1" height="1" alt=""></body>`);
}

// ---------------- nota fiscal (Focus NFe) ----------------
async function emitirNota(regua: Any, seg: Any, emp: Any, t: Any, p: Any) {
  if (!seg?.fiscal_token) throw new Error("Token do Focus NFe não cadastrado.");
  const base = regua.fiscal_ambiente === "producao" ? "https://api.focusnfe.com.br" : "https://homologacao.focusnfe.com.br";
  const auth = "Basic " + btoa(`${seg.fiscal_token}:`);
  const {data:notaId,error:criarErro}=await admin.rpc('fiscal_motor_automatico',{p_titulo_id:t.id});
  if(criarErro) throw new Error(criarErro.message);
  if(!notaId) return;
  const {data:contexto,error:contextoErro}=await admin.rpc('fiscal_motor_contexto',{p_id:notaId});
  if(contextoErro) throw new Error(contextoErro.message);
  const nota=contexto?.nota;
  if(!nota || ['processando','autorizada','cancelada'].includes(nota.status)) return;
  const {data:ref,error:reservaErro}=await admin.rpc('fiscal_motor_reservar',{p_id:notaId,p_ambiente:regua.fiscal_ambiente??'homologacao'});
  if(reservaErro) throw new Error(reservaErro.message);
  const fc = regua.fiscal_config ?? {};
  const doc = String(p.documento ?? "").replace(/\D/g, "");
  // parceiros é view de empresas sem codigo_ibge: lê do cadastro e, se vazio, do CEP (ViaCEP).
  let ibgeTomador: string | undefined = p.codigo_municipio ?? p.ibge ?? p.codigo_ibge ?? undefined;
  if (!ibgeTomador && p.id) { const { data: fx } = await admin.from("empresas").select("codigo_ibge").eq("id", p.id).maybeSingle(); ibgeTomador = fx?.codigo_ibge ?? undefined; }
  const cepTomador = String(p.cep ?? "").replace(/\D/g, "");
  if (!ibgeTomador && cepTomador.length === 8) { try { const r = await fetch(`https://viacep.com.br/ws/${cepTomador}/json/`); const d = await r.json(); if (/^\d{7}$/.test(String(d?.ibge ?? ""))) ibgeTomador = String(d.ibge); } catch { /* sem IBGE */ } }
  const body = {
    data_emissao: new Date().toISOString(),
    prestador: { cnpj: String(emp.cnpj_cpf ?? emp.cnpj ?? emp.documento ?? "").replace(/\D/g, ""), inscricao_municipal: fc.inscricao_municipal, codigo_municipio: fc.codigo_municipio },
    tomador: {
      ...(doc.length > 11 ? { cnpj: doc } : { cpf: doc }), razao_social: p.razao_social || p.nome_fantasia, email: p.email,
      endereco: { logradouro: p.endereco, numero: p.numero, bairro: p.bairro, codigo_municipio: ibgeTomador, uf: p.uf, cep: String(p.cep ?? "").replace(/\D/g, "") },
    },
    servico: {
      valor_servicos: Number(nota.valor), discriminacao: (nota.itens??[]).map((i:Any)=>i.descricao).join("; ") || String(t.descricao ?? "Serviços prestados"), aliquota: Number(fc.aliquota ?? 0),
      iss_retido: false, item_lista_servico: (nota.itens??[]).find((i:Any)=>i.lc116)?.lc116 || fc.item_lista_servico, codigo_tributario_municipio: fc.codigo_tributario_municipio || undefined,
    },
  };
  const r = await fetch(`${base}/v2/nfse?ref=${ref}`, { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    await admin.from('notas_fiscais').update({status:'erro',erro:j.mensagem??`Focus NFe: ${r.status}`}).eq('id',notaId);
    throw new Error(`Focus NFe: ${j.mensagem ?? r.status}`);
  }
  await admin.from('notas_fiscais').update({status:'processando',erro:null}).eq('id',notaId);
}

async function consultarNota(regua: Any, seg: Any, t: Any) {
  const base = regua.fiscal_ambiente === "producao" ? "https://api.focusnfe.com.br" : "https://homologacao.focusnfe.com.br";
  const r = await fetch(`${base}/v2/nfse/${t.nota_ref}`, { headers: { Authorization: "Basic " + btoa(`${seg.fiscal_token}:`) } });
  const j = await r.json().catch(() => ({}));
  if (j.status === "autorizado") {
    await admin.from("financeiro_titulos").update({ nota_status: "autorizada", nota_numero: j.numero ?? null, nota_pdf_url: j.url ?? j.url_danfse ?? null, nota_xml_url: j.caminho_xml_nota_fiscal ? `${base}${j.caminho_xml_nota_fiscal}` : null }).eq("id", t.id);
  } else if (j.status === "erro_autorizacao") {
    await admin.from("financeiro_titulos").update({ nota_status: "erro", nota_erro: (j.erros ?? []).map((e: Any) => e.mensagem).join("; ") || "Recusada pela prefeitura" }).eq("id", t.id);
  }
}

// ---------------- motor por empresa ----------------
async function processarEmpresa(regua: Any, hoje: string) {
  const empresaId = regua.empresa_id;
  const log: string[] = [];
  const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle();
  const { data: seg } = await admin.rpc("fn_motor_cobranca_segredos").eq("empresa_id", empresaId).maybeSingle();
  const cor = emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb";
  const etapas: Etapa[] = Array.isArray(regua.etapas) ? regua.etapas : [];
  const minDias = Math.min(0, ...etapas.map((e) => e.dias)) - 31, maxDias = Math.max(0, ...etapas.map((e) => e.dias));
  const de = new Date(utc(hoje) - maxDias * 86_400_000).toISOString().slice(0, 10);
  const ate = new Date(utc(hoje) - minDias * 86_400_000).toISOString().slice(0, 10);

  const { data: titulos } = await admin.rpc("fn_motor_financeiro_titulos").eq("empresa_id", empresaId).eq("tipo", "receber").gte("vencimento", de).lte("vencimento", ate);
  const parcIds = [...new Set((titulos ?? []).map((t: Any) => t.parceiro_id).filter(Boolean))];
  const { data: parceiros } = parcIds.length ? await admin.rpc("fn_motor_parceiros").in("id", parcIds) : { data: [] };
  const parcById = new Map((parceiros ?? []).map((p: Any) => [p.id, p]));

  for (const t0 of titulos ?? []) {
    let t: Any = t0;
    if (t.cancelado || t.situacao === "cancelado") continue;
    const p: Any = parcById.get(t.parceiro_id) ?? {};
    const pago = !!t.pago_em;
    try {
      // nota fiscal
      if (seg?.fiscal_token && regua.nota_modo !== "nao") {
        if (t.nota_status === "processando") await consultarNota(regua, seg, t);
        else if (!t.nota_ref && ((regua.nota_modo === "emissao" && !pago && t.cobranca_id_externo) || (regua.nota_modo === "pagamento" && pago))) {
          await emitirNota(regua, seg, emp ?? {}, t, p); log.push(`Nota solicitada: ${t.descricao}`);
        }
      }
      if (pago) continue;
      // boleto
      if (deveEmitirBoleto(String(t.vencimento).slice(0, 10), hoje, regua, !!t.cobranca_id_externo && !["cancelado", "baixado"].includes(t.cobranca_status))) {
        const r = await fetch(`${URL_BASE}/functions/v1/banco-cobranca`, { method: "POST", headers: { "Content-Type": "application/json", "x-motor-interno": SERVICE, Authorization: `Bearer ${SERVICE}` }, body: JSON.stringify({ acao: "emitir", titulo_id: t.id }) });
        const j = await r.json().catch(() => ({}));
        if (j.erro) log.push(`Boleto não emitido (${t.descricao}): ${j.erro}`); else log.push(`Boleto emitido: ${t.descricao}`);
        const { data: novo } = await admin.rpc("fn_motor_financeiro_titulos").eq("id", t.id).maybeSingle();
        if (novo) t = novo;
        if (regua.nota_modo === "emissao" && seg?.fiscal_token && !t.nota_ref && t.cobranca_id_externo) await emitirNota(regua, seg, emp ?? {}, t, p);
      }
      // régua
      const d = diasDoVenc(String(t.vencimento).slice(0, 10), hoje);
      for (const e of etapas.filter((x) => x.ativo && x.dias === d)) {
        for (const canal of canaisEfetivos(e, regua.canais ?? [], p.cobranca_canais ?? null)) {
          const destino = canal === "email" ? String(p.email ?? "").trim() : String(p.whatsapp ?? p.celular ?? p.telefone ?? p.telefone2 ?? "").replace(/\D/g, "");
          const { data: env, error } = await admin.from("cobranca_envios").insert({ empresa_id: empresaId, titulo_id: t.id, etapa_dias: d, canal, destino: destino || null }).select().maybeSingle();
          if (error || !env) continue; // já enviado nessa etapa/canal
          try {
            if (!destino) throw new Error(canal === "email" ? "Cliente sem e-mail." : "Cliente sem telefone.");
            const cli = p.nome_fantasia || p.razao_social || "cliente";
            const vars = { cliente: cli, empresa: emp?.nome_fantasia || emp?.razao_social || "", descricao: t.descricao ?? "", valor: BRL(t.valor), vencimento: DATA(t.vencimento), aviso: aviso(d), link: `${FN}?r=${env.token}&doc=fatura` };
            if (canal === "whatsapp") await enviarWhatsApp(empresaId, destino.length <= 11 ? `55${destino}` : destino, preencher(regua.modelo_whatsapp || MODELO_WPP, vars));
            else await enviarEmail(regua, seg, destino, preencher(regua.modelo_email_assunto || MODELO_ASSUNTO, vars), htmlEmail(emp ?? {}, t, cli, d, env.token, cor, regua));
            log.push(`${canal} enviado: ${t.descricao}`);
          } catch (err) {
            await admin.from("cobranca_envios").update({ status: "falhou", erro: String((err as Error).message).slice(0, 500) }).eq("id", env.id);
          }
        }
      }
    } catch (err) {
      log.push(`Erro em ${t.descricao}: ${(err as Error).message}`);
    }
  }
  await admin.from("cobranca_regua").update({ ultima_execucao: hoje }).eq("empresa_id", empresaId);
  return log;
}

// v18: Agente Comercial no WhatsApp — autoriza pelo token da instância + telefone do colaborador.
async function empresaDoAgente(body: Record<string, unknown>) {
  const { data } = await admin.rpc("crm_agente_identificar", { p_token: String(body.token ?? ""), p_telefone: String(body.telefone ?? "") });
  return (data as { empresa_id?: string } | null)?.empresa_id ?? null;
}

async function empresaDoUsuario(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return null;
  const { data } = await admin.rpc("fn_motor_usuarios").select("empresa_id").or(`id.eq.${u.user.id},email.eq.${u.user.email}`).limit(1).maybeSingle();
  return data?.empresa_id as string | null;
}

// Espelho de sanitizarHtmlEmail / mensagemEmailHtml (src/lib/regua-cobranca.ts) — manter iguais.
function sanitizarHtmlEmail(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed|form)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(script|style|iframe|object|embed|form|input|button|link|meta)\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*("|')\s*(javascript|data|vbscript):[^"']*\2/gi, '$1="#"');
}
function mensagemEmailHtml(m: string): string {
  if (/<[a-z][\s\S]*>/i.test(m)) return sanitizarHtmlEmail(m);
  return `<p>${esc(m).replace(/\n/g, "<br>")}</p>`;
}

/** Quebra a detecção automática de telefone/endereço/e-mail (Gmail, iOS) com caracteres invisíveis. */
const semLink = (h: string) => h.replace(/([-\/.@ ])/g, "$1&#8203;");

// v14: layout institucional ÚNICO (igual ao e-mail da Oferta) para todo e-mail que não é cobrança/Oferta.
function emailPadrao(emp: Any, o: { saudacao: string; mensagem: string; resumo: string; botao?: string; link?: string; dica: string; nota?: string; duvidas: string; motivo: string; contexto: string; contato?: string }): string {
  const cor = emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb";
  const nome = emp?.titulo || emp?.nome_fantasia || emp?.nome || emp?.razao_social || "Atende.ai";
  const doc = fmtDoc(emp?.cnpj_cpf ?? emp?.cnpj ?? emp?.documento);
  const end = emp?.endereco || [emp?.logradouro, emp?.numero, emp?.bairro, emp?.cidade, emp?.uf].filter(Boolean).join(", ");
  const site = urlSite(emp?.site_url);
  const siteTxt = site ? esc(site.replace(/^https?:\/\//, "").replace(/\/$/, "")) : "";
  const siteLink = site ? `<a href="${esc(site)}" target="_blank" rel="noopener noreferrer" style="color:${cor}">${siteTxt}</a>` : "";
  const logo = emp?.logo ?? emp?.logo_url;
  const marca = logo ? `<img src="${esc(String(logo))}" height="44" alt="${esc(nome)}" style="display:block;border:0">` : `<span style="font-size:20px;font-weight:bold;color:${cor}">${esc(nome)}</span>`;
  const mail = o.contato || emp?.email;
  const contatos = [mail && `E-mail: <span style="color:#3f3f46">${semLink(esc(String(mail)))}</span>`, site && `Website: ${siteLink}`].filter(Boolean).join(" &nbsp;·&nbsp; ");
  return `<!doctype html><html><head><meta name="format-detection" content="telephone=no,address=no,email=no,date=no"></head><body style="margin:0;background:#f4f4f5;font-family:Arial,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;max-width:100%;border-top:6px solid ${cor}">
<tr><td style="padding:22px 24px 16px;border-bottom:1px solid #e4e4e7"><table width="100%" cellpadding="0" cellspacing="0"><tr>
<td>${site ? `<a href="${esc(site)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">${marca}</a>` : marca}</td>
<td align="right" style="font-size:11px;color:#71717a;line-height:1.4">${doc ? `CNPJ ${semLink(esc(doc))}<br>` : ""}${end ? `${semLink(esc(end))}<br>` : ""}${siteLink}</td></tr></table></td></tr>
<tr><td style="padding:24px;color:#18181b;font-size:15px;line-height:1.5">
<p>${o.saudacao}</p><div>${o.mensagem}</div>
<table width="100%" style="background:#f4f4f5;border-left:4px solid ${cor};border-radius:8px;padding:12px;margin:16px 0">${o.resumo}</table>
${o.botao && o.link ? `<p style="text-align:center"><a href="${esc(o.link)}" target="_blank" rel="noopener noreferrer" style="background:${cor};color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold">${esc(o.botao)}</a></p>` : ""}
<table width="100%" style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px;margin:16px 0;font-size:12px;color:#78350f"><tr><td><b>Dica de segurança:</b> ${o.dica}</td></tr></table>
${o.nota ? `<p style="font-size:12px;color:#71717a">${o.nota}</p>` : ""}
</td></tr>
<!--BANNER:${o.contexto}:${cor}-->
<tr><td style="background:#fafafa;border-top:1px solid #e4e4e7;padding:16px 24px;font-size:11px;color:#71717a;line-height:1.5">
<div style="font-size:12px;color:#3f3f46"><b>${esc(nome)}</b>${doc ? ` &nbsp;·&nbsp; CNPJ ${semLink(esc(doc))}` : ""}</div>
${end ? `<div style="margin-top:2px">${semLink(esc(end))}</div>` : ""}
${contatos ? `<div style="margin-top:8px">${esc(o.duvidas)} ${contatos}</div>` : ""}
<div style="margin-top:10px;color:#a1a1aa;font-size:10px">Você recebe este e-mail porque ${o.motivo} ${esc(nome)}. Seus dados são tratados conforme a LGPD.</div>
</td></tr></table></td></tr></table></body></html>`;
}
function montarEmailCobrancaHtml(d: Any, oferta?: { mensagem: string; titulo: string; botao: string; validade: boolean }): string {
  const cor = d.cor || "#2563eb";
  const doc = fmtDoc(d.documento);
  const benef = `${esc(d.empresaNome)}${doc ? ` — CNPJ/CPF ${esc(doc)}` : ""}`;
  const site = urlSite(d.site);
  const siteLink = site ? `<a href="${esc(site)}" target="_blank" rel="noopener noreferrer" style="color:${cor}">${esc(site.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>` : "";
  const contatos = [d.emailContato && `E-mail: <span style="color:#3f3f46">${semLink(esc(d.emailContato))}</span>`, site && `Website: <a href="${esc(site)}" target="_blank" rel="noopener noreferrer" style="color:${cor}">${esc(site.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>`].filter(Boolean).join(" &nbsp;·&nbsp; ");
  const marca = d.logo ? `<img src="${esc(d.logo)}" height="44" alt="${esc(d.empresaNome)}" style="display:block;border:0">` : `<span style="font-size:20px;font-weight:bold;color:${cor}">${esc(d.empresaNome)}</span>`;
  return `<!doctype html><html><head><meta name="format-detection" content="telephone=no,address=no,email=no,date=no"></head><body style="margin:0;background:#f4f4f5;font-family:Arial,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;max-width:100%;border-top:6px solid ${cor}">
<tr><td style="padding:22px 24px 16px;border-bottom:1px solid #e4e4e7"><table width="100%" cellpadding="0" cellspacing="0"><tr>
<td>${site ? `<a href="${esc(site)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">${marca}</a>` : marca}</td>
<td align="right" style="font-size:11px;color:#71717a;line-height:1.4">${doc ? `CNPJ ${semLink(esc(doc))}<br>` : ""}${d.endereco ? `${semLink(esc(d.endereco))}<br>` : ""}${siteLink}</td></tr></table></td></tr>
<tr><td style="padding:24px;color:#18181b;font-size:15px;line-height:1.5">
<p>Olá, ${esc(d.cliente)}!</p><div>${mensagemEmailHtml(oferta?.mensagem ?? aviso(d.dias))}</div>
<table width="100%" style="background:#f4f4f5;border-left:4px solid ${cor};border-radius:8px;padding:12px;margin:16px 0">
<tr><td>${oferta ? `${esc(oferta.titulo)}<br>` : ""}${esc(d.descricao)}</td></tr><tr><td style="font-size:22px;font-weight:bold">${BRL(d.valor)}</td></tr><tr><td>${oferta ? "Validade" : "Vencimento"}: ${DATA(d.vencimento)}</td></tr></table>
<p style="text-align:center"><a href="${esc(d.link)}" style="background:${cor};color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold">${oferta?.botao ?? "Ver boleto, Pix e nota fiscal"}</a></p>
${d.linhaDigitavel ? `<p style="font-size:12px;color:#52525b">Linha digitável:<br><b>${esc(d.linhaDigitavel)}</b></p>` : ""}
<table width="100%" style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px;margin:16px 0;font-size:12px;color:#78350f"><tr><td>
${oferta ? `<b>Dica de segurança:</b> confira se esta Oferta foi enviada por <b>${benef}</b>. Em caso de dúvida, entre em contato pelos canais oficiais.` : `<b>Dica de segurança:</b> antes de confirmar o Pix ou o boleto, confira no seu banco se o beneficiário é <b>${benef}</b>. Se for diferente, não pague e fale com a gente.`}</td></tr></table>
<p style="font-size:12px;color:#71717a">${oferta ? "Se já respondeu sobre esta Oferta, desconsidere esta mensagem." : "Se já realizou o pagamento, desconsidere esta mensagem."}</p>
</td></tr>
${d.banner ? bannerEmailHtml(d.banner, cor) : `<!--BANNER:${oferta ? "oferta" : "cobranca"}:${cor}-->`}
<tr><td style="background:#fafafa;border-top:1px solid #e4e4e7;padding:16px 24px;font-size:11px;color:#71717a;line-height:1.5">
<div style="font-size:12px;color:#3f3f46"><b>${esc(d.empresaNome)}</b>${doc ? ` &nbsp;·&nbsp; CNPJ ${semLink(esc(doc))}` : ""}</div>
${d.endereco ? `<div style="margin-top:2px">${semLink(esc(d.endereco))}</div>` : ""}
${contatos ? `<div style="margin-top:8px">Dúvidas sobre esta ${oferta ? "Oferta" : "fatura"}? ${contatos}</div>` : ""}
<div style="margin-top:10px;color:#a1a1aa;font-size:10px">Você recebe este e-mail porque ${oferta ? "solicitou uma Oferta de" : "possui serviços ativos com"} ${esc(d.empresaNome)}. Seus dados são tratados conforme a LGPD.</div>
</td></tr></table></td></tr></table>${d.pixel ? `<img src="${esc(d.pixel)}" width="1" height="1" alt="">` : ""}</body></html>`;
}



// Oferta jobs are claimed atomically by a private database-issued token.
async function processarOfertaJob(token: string) {
  const { data: job, error } = await admin.rpc("oferta_job_assumir", { p_token: token });
  if (error) throw new Error("Não foi possível assumir a tarefa de Oferta.");
  if (!job) return;
  const { oferta: o, cliente: p, empresa: emp, etapa: e, envio: env } = job;
  try {
    const { data: mailCfg, error: mailError } = await admin.rpc("fn_motor_cobranca_regua").eq("empresa_id",env.empresa_id).maybeSingle();
    const { data: seg, error: segError } = await admin.rpc("fn_motor_cobranca_segredos").eq("empresa_id",env.empresa_id).maybeSingle();
    if (mailError || segError) throw new Error("Configuração de envio indisponível.");
    const nome = emp.nome_fantasia || emp.razao_social || emp.nome || "Empresa";
    const base = linkBase(mailCfg);
    if (!/^https:\/\//.test(base) || !o.token_publico) throw new Error("Link público da Oferta indisponível.");
    const link = `${base.replace(/\/$/,"")}/proposta/${o.token_publico}`;
    const vars = { cliente: p.nome_fantasia || p.razao_social || p.nome || "Cliente", empresa: nome, numero: String(o.numero ?? ""), descricao: String(o.descricao ?? ""), valor: BRL(o.total_liquido), validade: DATA(o.validade_orcamento), link };
    let providerId: string | null = null;
    if (env.canal === "email") {
      if (!p.email || !mailCfg) throw new Error("Cliente sem e-mail ou remetente não configurado na régua de cobrança.");
      const html = montarEmailCobrancaHtml({empresaNome:nome,logo:emp.logo || emp.logo_url,cor: /^#[0-9a-f]{6}$/i.test(emp.cor_primaria_claro || "") ? emp.cor_primaria_claro : "#2563eb",cliente:vars.cliente,dias:0,descricao:vars.descricao,valor:o.total_liquido,vencimento:o.validade_orcamento,link,documento:emp.cnpj_cpf,endereco:emp.endereco,telefone:emp.telefone1,emailContato:mailCfg.remetente_email || mailCfg.responder_para,site:emp.site_url}, {mensagem:preencher(e.mensagem,vars),titulo:`Oferta ${vars.numero}`,botao:"Ver Oferta",validade:true});
      await enviarEmail(mailCfg,seg,p.email,preencher(e.assunto,vars),html,"comercial");
    } else {
      const { data: insts, error: instError } = await admin.rpc("fn_motor_empresas_instancias").eq("empresa_id",env.empresa_id);
      if (instError) throw new Error("Instância indisponível.");
      const inst = insts?.find((i:Any)=>i.ativo!==false && i.status!==false && i.tipo!=="chat" && i.instance_id && i.token);
      if (!inst) throw new Error("Nenhuma instância Z-API ativa.");
      let fone = String(p.whatsapp || p.celular || p.telefone || p.telefone2 || "").replace(/\D/g,"");
      if (fone.length===10 || fone.length===11) fone=`55${fone}`;
      if (!/^[0-9]{8,15}$/.test(fone)) throw new Error("Cliente sem telefone válido.");
      const h: Record<string,string> = {"Content-Type":"application/json"};
      if (inst.client_token || inst.security_token) h["Client-Token"]=inst.client_token || inst.security_token;
      const zbase = `https://api.z-api.io/instances/${encodeURIComponent(inst.instance_id)}/token/${encodeURIComponent(inst.token)}`;
      const check = await fetch(`${zbase}/phone-exists/${fone}`,{headers:h,signal:AbortSignal.timeout(10000)});
      if (!check.ok) throw new Error(`Consulta Z-API recusada (${check.status}).`);
      const c = await check.json();
      if (c.exists!==true) throw new Error(c.exists===false?"Telefone não possui WhatsApp.":"Não foi possível confirmar WhatsApp.");
      const r = await fetch(`${zbase}/send-text`,{method:"POST",headers:h,body:JSON.stringify({phone:fone,message:preencher(e.whatsapp,vars)}),signal:AbortSignal.timeout(15000)});
      if (!r.ok) throw new Error(`Envio Z-API recusado (${r.status}).`);
      const result = await r.json();
      providerId = result.messageId || result.zaapId || result.id || null;
      if (!providerId) throw new Error("Z-API não confirmou a aceitação da mensagem.");
    }
    const { error: writeError } = await admin.from("oferta_envios").update({status:"aceito",enviado_em:new Date().toISOString(),provider_id:providerId}).eq("id",env.id);
    if (writeError) throw new Error("Envio realizado sem confirmação de gravação; revise no provedor.");
  } catch (err) {
    // No automatic resend after entering this phase: network timeouts may conceal acceptance.
    const { error: writeError } = await admin.from("oferta_envios").update({status:"incerto",erro:(err as Error).message.slice(0,500)}).eq("id",env.id);
    if (writeError) throw new Error("Não foi possível registrar a falha de envio.");
  }
}

// ---------------- SDR: abordagem automática (espelho de src/lib/sdr-cadencia.ts) ----------------
const SDR_ENCERRA = new Set(["qualificado", "convertido", "descartado"]);
const sdrDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
function sdrTexto(t: string, v: Any) { return String(t ?? "").replace(/\{\{\s*(empresa|segmento|cidade|minha_empresa)\s*\}\}/g, (_: string, k: string) => String(v[k] ?? "").trim()); }
function sdrTemCanal(l: Any, canal: string) { return canal === "email" ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(l.email ?? "").trim()) : sdrDig(l.whatsapp || l.telefone).length >= 10; }
function sdrDevido(l: Any, passos: Any[], hoje: string) {
  if (l.cadencia_ativa !== true || SDR_ENCERRA.has(String(l.status ?? ""))) return null;
  const indice = Number(l.cadencia_passo ?? 0) || 0, passo = passos[indice];
  if (!passo) return null;
  const prox = String(l.cadencia_proxima ?? "").slice(0, 10);
  if (prox && prox > hoje) return null;
  return { indice, passo };
}
function sdrProxima(passos: Any[], i: number, hoje: string) {
  const a = passos[i], p = passos[i + 1];
  if (!a || !p) return null;
  const d = new Date(`${hoje}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + Math.max(1, Number(p.dia) - Number(a.dia)));
  return d.toISOString().slice(0, 10);
}
function sdrEmailHtml(emp: Any, mensagem: string) {
  const nome = emp?.titulo || emp?.nome_fantasia || emp?.razao_social || "";
  return emailPadrao(emp, { saudacao: "Olá!", mensagem: mensagemEmailHtml(mensagem.slice(0, 6000)),
    resumo: `<tr><td>Apresentação</td></tr><tr><td style="font-size:18px;font-weight:bold">${esc(nome)}</td></tr>`,
    botao: emp?.site_url ? "Conhecer a empresa" : undefined, link: emp?.site_url ? urlSite(emp.site_url) : undefined,
    dica: `confira se este contato foi enviado por <b>${esc(nome)}</b>. Em caso de dúvida, entre em contato pelos canais oficiais.`,
    nota: 'Se não quiser mais receber nossos contatos, responda este e-mail com "remover".',
    duvidas: "Dúvidas?", motivo: "seu contato comercial é público e pode interessar a", contexto: "oferta" });
}
async function processarSdr(cfg: Any, hoje: string) {
  const empresaId = cfg.empresa_id;
  // trava do dia: só uma execução por empresa por dia
  const { data: trava } = await admin.from("sdr_cadencia_config").update({ ultima_execucao: hoje }).eq("empresa_id", empresaId).or(`ultima_execucao.is.null,ultima_execucao.lt.${hoje}`).select("empresa_id");
  if (!trava?.length) return { pulado: "já executado hoje" };
  const passos: Any[] = Array.isArray(cfg.passos) ? cfg.passos : [];
  if (!passos.length) return { pulado: "sem passos" };
  const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle();
  const { data: regua } = await admin.rpc("fn_motor_cobranca_regua").eq("empresa_id", empresaId).maybeSingle();
  const { data: seg } = await admin.rpc("fn_motor_cobranca_segredos").eq("empresa_id", empresaId).maybeSingle();
  const { data: insts } = await admin.rpc("fn_motor_empresas_instancias").eq("empresa_id", empresaId);
  const ativas = (insts ?? []).filter((i: Any) => i.ativo !== false && i.status !== false && i.tipo !== "chat" && i.instance_id && i.token);
  const inst = ativas.find((i: Any) => String(i.id) === String(cfg.instancia_id)) ?? ativas[0];
  const { data: leads } = await admin.rpc("fn_motor_sdr_leads").eq("empresa_id", empresaId).eq("cadencia_ativa", true).limit(1000);
  const lote = (leads ?? []).filter((l: Any) => sdrDevido(l, passos, hoje)).slice(0, Math.max(1, Math.min(200, Number(cfg.limite_diario ?? 30))));
  const minha = emp?.titulo || emp?.nome_fantasia || emp?.razao_social || "";
  let ok = 0, falhas = 0, pulados = 0;
  for (const l of lote) {
    const d = sdrDevido(l, passos, hoje)!;
    const vars = { empresa: l.nome, segmento: l.segmento, cidade: l.cidade, minha_empresa: minha };
    const prox = sdrProxima(passos, d.indice, hoje);
    const avancar = { cadencia_passo: d.indice + 1, cadencia_proxima: prox, cadencia_ativa: prox !== null, updated_at: new Date().toISOString() };
    if (!sdrTemCanal(l, d.passo.canal)) { pulados++; await admin.from("sdr_leads").update(avancar).eq("id", l.id); continue; }
    try {
      const texto = sdrTexto(d.passo.texto, vars);
      if (d.passo.canal === "email") {
        if (!regua) throw new Error("Remetente de e-mail não configurado.");
        await enviarEmail(regua, seg, String(l.email).trim(), sdrTexto(d.passo.assunto || "{{minha_empresa}}", vars).slice(0, 300), sdrEmailHtml(emp, texto), "comercial");
      } else {
        if (!inst) throw new Error("Nenhum WhatsApp conectado.");
        let fone = sdrDig(l.whatsapp || l.telefone); if (fone.length === 10 || fone.length === 11) fone = `55${fone}`;
        const h: Record<string, string> = { "Content-Type": "application/json" };
        if (inst.client_token || inst.security_token) h["Client-Token"] = inst.client_token || inst.security_token;
        const r = await fetch(`https://api.z-api.io/instances/${encodeURIComponent(inst.instance_id)}/token/${encodeURIComponent(inst.token)}/send-text`, { method: "POST", headers: h, body: JSON.stringify({ phone: fone, message: texto }), signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error(`WhatsApp recusou (${r.status}).`);
      }
      await admin.from("sdr_leads").update({ ...avancar, ultimo_contato_em: new Date().toISOString(), ultimo_envio: `Passo ${d.indice + 1} (${d.passo.canal === "email" ? "e-mail" : "WhatsApp"}) · automático`, status: l.status === "novo" ? "contatado" : l.status }).eq("id", l.id);
      ok++;
    } catch (e) { falhas++; console.error("sdr", l.id, e); }
    await new Promise((r) => setTimeout(r, 1500)); // espaçamento para não parecer spam
  }
  await admin.from("sdr_cadencia_config").update({ ultimo_resultado: { ok, falhas, pulados, em: new Date().toISOString() } }).eq("empresa_id", empresaId);
  return { ok, falhas, pulados };
}

// v19: envio manual reaproveita SMTP/layout do motor e preserva a régua automática.
// v26: encargos do Pix estático recalculados a cada envio/leitura; nunca altera o título nem o Pix dinâmico.
function camposPix(payload: string): { id: string; valor: string }[] {
  const campos: { id: string; valor: string }[] = [];
  let i = 0;
  while (i + 4 <= payload.length) {
    const id = payload.slice(i, i + 2), texto = payload.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(texto)) throw new Error("Pix salvo inválido. Abra a cobrança e gere novamente.");
    const n = Number(texto), valor = payload.slice(i + 4, i + 4 + n);
    if (valor.length !== n) throw new Error("Pix salvo incompleto. Abra a cobrança e gere novamente.");
    campos.push({ id, valor }); i += 4 + n;
  }
  if (i !== payload.length) throw new Error("Pix salvo inválido.");
  return campos;
}
function crcPix(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function atualizarValorPix(payload: string, valor: number): string {
  const campos = camposPix(payload);
  if (campos.find(c => c.id === "01")?.valor === "12") return payload;
  if (campos.find(c => c.id === "63")?.valor !== crcPix(payload.slice(0, -4))) throw new Error("Pix salvo com verificação inválida. Gere novamente na cobrança.");
  const restantes = campos.filter(c => c.id !== "54" && c.id !== "63");
  const antes = restantes.findIndex(c => Number(c.id) > 54);
  restantes.splice(antes < 0 ? restantes.length : antes, 0, { id: "54", valor: valor.toFixed(2) });
  const novo = restantes.map(c => c.id + String(c.valor.length).padStart(2, "0") + c.valor).join("") + "6304";
  return novo + crcPix(novo);
}
async function tituloPixAtualizado(t: Any): Promise<Any> {
  if (["pago", "cancelado"].includes(t.status) || t.cobranca_status === "pago") return { ...t, pix_copia_cola: null };
  if (!t.pix_copia_cola) return t;
  const campos = camposPix(String(t.pix_copia_cola));
  if (campos.find(c => c.id === "01")?.valor === "12") return ["cancelado", "baixado"].includes(t.cobranca_status) ? { ...t, pix_copia_cola: null } : t;
  if (!t.conta_bancaria_id || !t.empresa_id) throw new Error("Cobrança Pix sem conta de recebimento. Abra a cobrança e salve a conta.");
  const { data: conta, error } = await admin.rpc("cobranca_pix_conta", { p_titulo_id: t.id, p_empresa_id: t.empresa_id });
  if (error || !conta) throw new Error("Não foi possível confirmar as taxas da conta. Reabra a cobrança e confira a configuração.");
  const arredondar = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
  const saldo = arredondar(Math.max(0, Number(t.valor || 0) - Number(t.valor_pago || 0)));
  const hoje = agoraSP().hoje;
  const diferenca = Date.parse(hoje + "T00:00:00Z") - Date.parse(String(t.vencimento).slice(0, 10) + "T00:00:00Z");
  const dias = saldo > 0 && Number.isFinite(diferenca) ? Math.max(0, Math.floor(diferenca / 86400000)) : 0;
  const multa = dias ? arredondar(saldo * Math.max(0, Number(conta.multa_percentual || 0)) / 100) : 0;
  const juros = dias ? arredondar(saldo * Math.max(0, Number(conta.juros_mensal_percentual || 0)) / 100 * dias / 30) : 0;
  const total = arredondar(saldo + multa + juros);
  const detalhes = dias || Number(t.valor_pago) > 0 ? ` — Pix para ${DATA(hoje)}: saldo ${BRL(saldo)}, multa ${BRL(multa)}, juros ${BRL(juros)} (${dias} dias)` : "";
  return { ...t, valor: total, descricao: String(t.descricao || "Cobrança") + detalhes, pix_copia_cola: total > 0 ? atualizarValorPix(String(t.pix_copia_cola), total) : null };
}

async function enviarCobrancaManual(req: Request, body: Any) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ erro: "Faça login novamente." }, 401);
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!key) return json({ erro: "Motor sem configuração de autenticação." }, 503);
  const uc: any = createClient(URL_BASE, key, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data: claim, error } = await uc.rpc("cobranca_envio_manual_assumir", {
    p_titulo_id: body.titulo_id, p_canal: body.canal, p_pedido_id: body.pedido_id,
  });
  if (error || !claim?.envio) return json({ erro: error?.message || "Envio indisponível. Instale o SQL do envio direto." }, 400);
  if (!claim.assumido) {
    const ok = ["enviado", "aberto"].includes(claim.envio.status);
    return json(ok ? { ok: true, reutilizado: true } : { erro: "Envio anterior ainda sem confirmação. Confira a auditoria antes de reenviar." }, ok ? 200 : 409);
  }
  const token = claim.envio.token;
  let iniciou = false;
  let aceito = false;
  try {
    const { data: ctx, error: ctxError } = await admin.rpc("cobranca_envio_manual_contexto", { p_token: token });
    if (ctxError || !ctx) throw new Error("Não foi possível carregar a cobrança.");
    const { envio: e, titulo: tituloSalvo, empresa: emp, cliente: p, regua, instancia: inst } = ctx;
    const t = await tituloPixAtualizado(tituloSalvo);
    // Auto-cura: grava o domínio de onde o operador enviou quando o salvo é legado/ausente.
    const origem = baseValida(body.origem);
    if (origem && !baseValida(regua?.link_base)) await admin.from("cobranca_regua").update({ link_base: origem }).eq("empresa_id", e.empresa_id);
    const cli = p?.nome_fantasia || p?.razao_social || p?.nome || "Cliente";
    const vars = { cliente: cli, empresa: emp.nome_fantasia || emp.razao_social || emp.nome || "Empresa", descricao: t.descricao || "Cobrança", valor: BRL(t.valor), vencimento: DATA(t.vencimento), aviso: aviso(diasDoVenc(String(t.vencimento).slice(0, 10), agoraSP().hoje)), link: `${FN}?r=${token}&doc=fatura` };
    let providerId: string | null = null;
    if (e.canal === "whatsapp") {
      if (!inst?.instance_id || !inst?.token) throw new Error("Nenhuma instância de WhatsApp ativa nesta empresa.");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (inst.client_token || inst.security_token) headers["Client-Token"] = inst.client_token || inst.security_token;
      const message = [preencher(regua.modelo_whatsapp || MODELO_WPP, vars), t.pix_copia_cola ? `Pix copia e cola:\n${t.pix_copia_cola}` : "", t.linha_digitavel ? `Linha digitável:\n${t.linha_digitavel}` : ""].filter(Boolean).join("\n\n");
      iniciou = true;
      const response = await fetch(`https://api.z-api.io/instances/${encodeURIComponent(inst.instance_id)}/token/${encodeURIComponent(inst.token)}/send-text`, { method: "POST", headers, body: JSON.stringify({ phone: e.destino, message }), signal: AbortSignal.timeout(20000) });
      if (!response.ok) { iniciou = false; throw new Error(`WhatsApp recusou o envio (${response.status}).`); }
      const result = await response.json();
      providerId = result.messageId || result.zaapId || result.id || null;
      if (!providerId) throw new Error("WhatsApp não confirmou o envio. Confira no provedor antes de reenviar.");
    } else {
      const days = diasDoVenc(String(t.vencimento).slice(0, 10), agoraSP().hoje);
      const html = htmlEmail(emp, t, cli, days, token, emp.cor_primaria_claro || emp.cor_hex || "#2563eb", regua);
      iniciou = true;
      await enviarEmail(regua, {}, e.destino, preencher(regua.modelo_email_assunto || MODELO_ASSUNTO, vars), html, body.canal_id || "financeiro");
    }
    aceito = true;
    const { error: finishError } = await admin.rpc("cobranca_envio_manual_finalizar", { p_token: token, p_status: "enviado", p_provider_id: providerId, p_erro: null });
    if (finishError) throw new Error("Envio aceito pelo provedor, mas não registrado. Não reenvie antes de conferir a auditoria.");
    return json({ ok: true });
  } catch (err) {
    const erro = (err as Error).message;
    const { error: finishError } = await admin.rpc("cobranca_envio_manual_finalizar", { p_token: token, p_status: iniciou || aceito ? "incerto" : "falhou", p_provider_id: null, p_erro: erro });
    return json({ erro: finishError ? `${erro} Não foi possível atualizar a auditoria.` : erro }, 502);
  }
}

// v22: avisos de demandas, por canal/destinatário, com reserva única no banco.
// Destinatários, conteúdo e remetente vêm exclusivamente do contexto salvo da demanda.
async function processarCarteiraAviso(token: string) {
  const { data: c, error } = await admin.rpc("carteira_aviso_reservar", { p_token: token });
  if (error) throw new Error(error.message);
  if (!c) return; // já reservado, cancelado ou concluído
  let status = "falhou", erro: string | null = null, provedorId: string | null = null;
  let iniciado = false;
  try {
    const link = `${DOMINIO_PADRAO}/parceiros?aba=parceiros/carteira&visao=demandas`;
    const titulo = `Nova demanda: ${c.servico}`;
    const texto = [`Cliente: ${c.cliente}`, `Serviço: ${c.servico}`, `Solicitante: ${c.solicitante || "Não informado"}`,
      c.observacao ? `Observação: ${c.observacao}` : "", "A equipe comercial pode gerar a Oferta na aba Demandas.", `Acesse: ${link}`].filter(Boolean).join("\n");
    if (c.canal === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.destino ?? ""))) throw new Error("Gestor sem e-mail válido.");
      const html = emailPadrao(c.empresa, { saudacao: `Olá, ${esc(String(c.nome || "gestor").split(" ")[0])}!`,
        mensagem: `<p>Uma nova demanda foi registrada para a equipe comercial.</p><p style="white-space:pre-line">${esc(texto)}</p>`,
        resumo: `<tr><td>Nova demanda</td></tr><tr><td style="font-size:18px;font-weight:bold">${esc(c.cliente)}</td></tr><tr><td>${esc(c.servico)}</td></tr>`,
        botao: "Acompanhar demandas", link, dica: "Confira os dados no sistema antes de elaborar a Oferta.",
        duvidas: "Dúvidas sobre esta demanda?", motivo: "é gestor comercial de", contexto: "sistema" });
      iniciado = true;
      await enviarEmail({ empresa_id: c.empresa_id }, {}, c.destino, titulo, html, "comercial");
      status = "aceito";
    } else {
      let telefone = String(c.destino ?? "").replace(/\D/g, "");
      if (telefone.length === 10 || telefone.length === 11) telefone = `55${telefone}`;
      if (!/^\d{12,15}$/.test(telefone)) throw new Error("Gestor sem telefone válido.");
      const { data: insts, error: ie } = await admin.rpc("fn_motor_empresas_instancias").eq("empresa_id", c.empresa_id);
      if (ie) throw new Error(ie.message);
      const ativas = (insts ?? []).filter((i: Any) => i.status !== false && i.ativo !== false && i.instance_id && i.token);
      const inst = ativas.find((i: Any) => i.finalidade === "notificacoes") ?? ativas.find((i: Any) => !i.finalidade || i.finalidade === "ambos");
      if (!inst) throw new Error("Configure uma instância de WhatsApp para notificações nesta empresa.");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (inst.client_token || inst.security_token) headers["Client-Token"] = String(inst.client_token || inst.security_token);
      iniciado = true;
      const r = await fetch(`https://api.z-api.io/instances/${inst.instance_id}/token/${inst.token}/send-text`, {
        method: "POST", headers, body: JSON.stringify({ phone: telefone, message: `Olá, ${c.nome || "gestor"}! *${titulo}*\n\n${texto}` }), signal: AbortSignal.timeout(15000) });
      const body = await r.json().catch(() => null);
      if (!r.ok) { iniciado = false; throw new Error(`WhatsApp recusou o aviso (${r.status}).`); }
      provedorId = body?.messageId ?? body?.zapiMessageId ?? body?.zaapId ?? null;
      if (!provedorId) throw new Error("WhatsApp respondeu sem identificação do envio.");
      status = "aceito";
    }
  } catch (e) { status = iniciado ? "incerto" : "falhou"; erro = (e as Error).message; }
  const { error: fe } = await admin.rpc("carteira_aviso_finalizar", { p_token: token, p_status: status, p_erro: erro, p_provedor_id: provedorId });
  if (fe) throw new Error(fe.message); // reserva fica incerta, nunca reenviada automaticamente
}

// v27: mensagens automáticas do CRM (aniversário e relacionamento periódico), com reserva única no banco.
// Destinatário, canal e texto vêm só do contato salvo; envio sem confirmação nunca é repetido.
async function processarCrmDisparo(token: string) {
  const { data: c, error } = await admin.rpc("crm_disparo_reservar", { p_token: token });
  if (error) throw new Error(error.message);
  if (!c) return; // já reservado, cancelado, sem destino ou concluído
  let status = "falhou", erro: string | null = null, provedorId: string | null = null;
  let iniciado = false;
  try {
    const texto = String(c.mensagem ?? "").trim();
    if (!texto) throw new Error("Mensagem vazia.");
    const aniversario = c.tipo === "aniversario";
    if (c.canal === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.destino ?? ""))) throw new Error("Contato sem e-mail válido.");
      const nomeEmp = c.empresa?.titulo || c.empresa?.nome_fantasia || c.empresa?.nome || c.empresa?.razao_social || "";
      const html = emailPadrao(c.empresa, { saudacao: `Olá, ${esc(String(c.nome || ""))}!`,
        mensagem: `<p style="white-space:pre-line">${esc(texto)}</p>`,
        resumo: `<tr><td>${aniversario ? "Feliz aniversário" : "Estamos à disposição"}</td></tr><tr><td style="font-size:18px;font-weight:bold">${esc(String(c.cliente || nomeEmp))}</td></tr>`,
        dica: "Nunca pedimos senhas ou códigos por e-mail. Em caso de dúvida, fale com a nossa equipe pelos canais oficiais.",
        duvidas: "Quer falar com a gente?", motivo: "é contato de um cliente de", contexto: "sistema" });
      iniciado = true;
      await enviarEmail({ empresa_id: c.empresa_id }, {}, c.destino, aniversario ? `Feliz aniversário, ${String(c.nome || "").trim()}!` : `${nomeEmp}: como podemos ajudar?`, html, "comercial");
      status = "aceito";
    } else {
      let telefone = String(c.destino ?? "").replace(/\D/g, "");
      if (telefone.length === 10 || telefone.length === 11) telefone = `55${telefone}`;
      if (!/^\d{12,15}$/.test(telefone)) throw new Error("Contato sem telefone válido.");
      const { data: insts, error: ie } = await admin.rpc("fn_motor_empresas_instancias").eq("empresa_id", c.empresa_id);
      if (ie) throw new Error(ie.message);
      const ativas = (insts ?? []).filter((i: Any) => i.status !== false && i.ativo !== false && i.instance_id && i.token);
      // Preferência pela linha de atendimento: a resposta do cliente cai em Atendimentos.
      const inst = ativas.find((i: Any) => !i.finalidade || i.finalidade === "ambos" || i.finalidade === "atendimento") ?? ativas[0];
      if (!inst) throw new Error("Nenhuma linha de WhatsApp ativa nesta empresa.");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (inst.client_token || inst.security_token) headers["Client-Token"] = String(inst.client_token || inst.security_token);
      iniciado = true;
      const r = await fetch(`https://api.z-api.io/instances/${inst.instance_id}/token/${inst.token}/send-text`, {
        method: "POST", headers, body: JSON.stringify({ phone: telefone, message: texto }), signal: AbortSignal.timeout(15000) });
      const body = await r.json().catch(() => null);
      if (!r.ok) { iniciado = false; throw new Error(`WhatsApp recusou a mensagem (${r.status}).`); }
      provedorId = body?.messageId ?? body?.zapiMessageId ?? body?.zaapId ?? null;
      if (!provedorId) throw new Error("WhatsApp respondeu sem identificação do envio.");
      status = "aceito";
    }
  } catch (e) { status = iniciado ? "incerto" : "falhou"; erro = (e as Error).message; }
  const { error: fe } = await admin.rpc("crm_disparo_finalizar", { p_token: token, p_status: status, p_erro: erro, p_provedor_id: provedorId });
  if (fe) throw new Error(fe.message); // reserva fica incerta, nunca reenviada automaticamente
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  try {
    if (req.method === "GET") {
      const pix = url.searchParams.get("p");
      if (pix) { await registrarLeitura(pix, "email", req).catch(() => null); return new Response(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store" } }); }
      const r = url.searchParams.get("r");
      if (r) {
        const { data: e } = await admin.rpc("fn_motor_cobranca_envios").select("empresa_id").eq("token", r).maybeSingle();
        const { data: reg } = e ? await admin.rpc("fn_motor_cobranca_regua").select("link_base").eq("empresa_id", e.empresa_id).maybeSingle() : { data: null };
        return Response.redirect(`${linkBase(reg)}/cobranca/${r}`, 302);
      }
      return new Response("ok");
    }

    const body = await req.json().catch(() => ({}));
    const acao = String(body.acao ?? "");
    if (acao === "carteira_aviso") {
      if (typeof body.token !== "string" || !/^[0-9a-f-]{36}$/i.test(body.token)) return json({ erro: "Aviso inválido." }, 401);
      await processarCarteiraAviso(body.token);
      return json({ ok: true });
    }
    if (acao === "crm_disparo") {
      if (typeof body.token !== "string" || !/^[0-9a-f-]{36}$/i.test(body.token)) return json({ erro: "Disparo inválido." }, 401);
      await processarCrmDisparo(body.token);
      return json({ ok: true });
    }
    if (acao === "cobranca_enviar") return await enviarCobrancaManual(req, body);
    if (acao === "oferta_job") {
      if (typeof body.token !== "string" || !/^[0-9a-f-]{36}$/i.test(body.token)) return json({erro:"Tarefa inválida"},401);
      await processarOfertaJob(body.token);
      return json({ok:true});
    }

    if (acao === "ver" || acao === "doc") {
      const token = String(body.token ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(token)) return json({ erro: "Link inválido." }, 400);
      const doc = acao === "ver" ? "fatura" : body.doc === "nota" ? "nota" : "boleto";
      const e = await registrarLeitura(token, doc, req);
      if (!e) return json({ erro: "Link inválido ou expirado." }, 404);
      const { data: t } = await admin.rpc("fn_motor_financeiro_titulos").eq("id", e.titulo_id).maybeSingle();
      if (!t) return json({ erro: "Cobrança não encontrada." }, 404);
      if (acao === "doc") {
        if (doc === "nota") return json({ url: t.nota_pdf_url ?? null });
        if (t.cobranca_id_externo) {
          const r = await fetch(`${URL_BASE}/functions/v1/banco-cobranca`, { method: "POST", headers: { "Content-Type": "application/json", "x-motor-interno": SERVICE, Authorization: `Bearer ${SERVICE}` }, body: JSON.stringify({ acao: "pdf", titulo_id: t.id }) });
          const j = await r.json().catch(() => ({}));
          if (j.pdf) return json({ pdf: j.pdf });
        }
        return json({ url: t.boleto_url ?? t.cobranca_pdf_url ?? null });
      }
      const atualizado = await tituloPixAtualizado(t);
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", e.empresa_id).maybeSingle();
      return json({
        empresa: { nome: emp?.nome_fantasia || emp?.razao_social || "", logo: emp?.logo ?? emp?.logo_url ?? null, cor: emp?.cor_primaria_claro ?? emp?.cor_hex ?? null },
        titulo: { descricao: atualizado.descricao, valor: atualizado.valor, vencimento: t.vencimento, pago: t.status === "pago", linha_digitavel: t.linha_digitavel, pix: atualizado.pix_copia_cola, tem_boleto: !!(t.cobranca_id_externo || t.boleto_url || t.cobranca_pdf_url), tem_nota: !!t.nota_pdf_url, nota_numero: t.nota_numero },
      });
    }

    if (acao === "sdr_cron") {
      if (!Deno.env.get("COBRANCA_CRON_TOKEN") || req.headers.get("x-cron-token") !== Deno.env.get("COBRANCA_CRON_TOKEN")) return json({ erro: "não autorizado" }, 401);
      const { hoje, semana } = agoraSP();
      if (semana < 1 || semana > 5) return json({ ok: true, pulado: "fim de semana" });
      const { data: cfgs } = await admin.rpc("fn_motor_sdr_cadencia_config").eq("auto_ativo", true);
      const res: Any = {};
      for (const c of cfgs ?? []) res[c.empresa_id] = await processarSdr(c, hoje).catch((e) => ({ erro: String(e) }));
      return json({ ok: true, res });
    }
    if (acao === "cron") {
      if (!Deno.env.get("COBRANCA_CRON_TOKEN") || req.headers.get("x-cron-token") !== Deno.env.get("COBRANCA_CRON_TOKEN")) return json({ erro: "não autorizado" }, 401);
      const { hoje, hora, semana } = agoraSP();
      const { data: reguas } = await admin.rpc("fn_motor_cobranca_regua").eq("ativo", true);
      const res: Any = {};
      for (const r of reguas ?? []) {
        if (r.hora_disparo !== hora || !(r.dias_semana ?? []).includes(semana) || r.ultima_execucao === hoje) continue;
        res[r.empresa_id] = await processarEmpresa(r, hoje);
      }
      return json({ ok: true, res });
    }

    if (acao === "recuperar_senha") {
      // v13: e-mail no layout institucional (aviso de boleto/Oferta) e marca do condomínio/empresa informada.
      const email = String(body.email ?? "").trim().toLowerCase().slice(0, 200);
      const redirect = String(body.redirect ?? "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ erro: "E-mail inválido." }, 400);
      if (!/^https?:\/\/[^\s?#]+\/reset-password$/.test(redirect)) return json({ erro: "Endereço de retorno inválido." }, 400);
      const desde = new Date(Date.now() - 15 * 60000).toISOString();
      const { count } = await admin.rpc("fn_motor_auth_recuperacao_log").select("id", { count: "exact", head: true }).eq("email", email).gte("criado_em", desde);
      if ((count ?? 0) >= 3) return json({ ok: true });
      await admin.from("auth_recuperacao_log").insert({ email });
      const { data: usu } = await admin.rpc("fn_motor_usuarios").select("nome, empresa_id").ilike("email", email).limit(1).maybeSingle();
      if (!usu) return json({ ok: true });
      let empresaId: string | null = null;
      const pedida = body.empresa_id ? String(body.empresa_id) : "";
      if (/^[0-9a-f-]{36}$/i.test(pedida)) empresaId = pedida; // só define a marca; o link continua indo apenas ao dono do e-mail
      if (!empresaId && body.slug) {
        const { data: e } = await admin.rpc("fn_motor_empresas").select("id").ilike("slug", String(body.slug)).maybeSingle();
        empresaId = e?.id ?? null;
      }
      if (!empresaId) empresaId = usu.empresa_id ?? null;
      const { data: emp } = empresaId ? await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle() : { data: null };
      // condomínio sem SMTP próprio usa o da empresa-mãe (tenant)
      // v23: usa o e-mail próprio; em branco, o da administradora e depois o da empresa acima.
      const elo = emp && emp.is_tenant === false && empresaId ? (await cadeiaDoCondominio(empresaId)).find((c: Any) => c.tem_email) : null;
      const empEnvio = elo ? String(elo.id) : emp && emp.is_tenant === false && emp.empresa_pai_id ? emp.empresa_pai_id : empresaId;
      // Sem canal utilizável no elo escolhido, vale a configuração geral dele (null), nunca um canal "sistema" incompleto.
      const canalEnvio: string | null = elo ? (elo.email_canal_id ? String(elo.email_canal_id) : null) : "sistema";
      const slugMarca = emp?.slug ? String(emp.slug) : (body.slug ? String(body.slug) : "");
      // v25: a página de nova senha só abre nos domínios aceitos; qualquer outro endereço cai no oficial.
      const pagina = paginaNovaSenha(redirect);
      const destino = slugMarca ? `${pagina}?e=${encodeURIComponent(slugMarca)}` : pagina;
      const { data: link, error: lerr } = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: destino } });
      if (lerr || !link?.properties?.action_link) return json({ ok: true });
      const e2 = (x: unknown) => esc(String(x ?? ""));
      const nomeEmp = emp?.titulo || emp?.nome_fantasia || emp?.nome || emp?.razao_social || "Atende.ai";
      const cor = esc(emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb");
      const logo = emp?.logo || emp?.logo_url || "";
      const doc = emp?.cnpj || emp?.cpf_cnpj || emp?.documento || "";
      const endereco = [emp?.logradouro || emp?.endereco, emp?.numero, emp?.bairro, emp?.cidade, emp?.uf].filter(Boolean).join(", ");
      const contatos = [emp?.telefone1, emp?.email].filter(Boolean).map((x: unknown) => e2(x)).join(" &nbsp;·&nbsp; ");
      const acesso = esc(link.properties.action_link);
      const primeiro = usu.nome ? e2(String(usu.nome).split(" ")[0]) : "";
      const nomeB = e2(nomeEmp);
      const html = emailPadrao(emp ?? {}, { saudacao: `Olá${primeiro ? ", " + primeiro : ""}!`,
        mensagem: `<p>Recebemos um pedido para criar ou redefinir a sua senha de acesso em <b>${nomeB}</b>. Clique no botão abaixo para cadastrar a nova senha.</p>`,
        resumo: `<tr><td>Redefinição de senha</td></tr><tr><td style="font-size:18px;font-weight:bold">${semLink(e2(email))}</td></tr><tr><td>Validade: link de uso único, por tempo limitado</td></tr>`,
        botao: "Criar nova senha", link: link.properties.action_link,
        dica: `<b>${nomeB}</b> nunca pede sua senha por e-mail, telefone ou WhatsApp. Em caso de dúvida, entre em contato pelos canais oficiais.`,
        nota: "Se você não fez este pedido, desconsidere esta mensagem — sua senha continua a mesma.",
        duvidas: "Dúvidas sobre o seu acesso?", motivo: "possui cadastro em", contexto: "sistema" });
      try { await enviarEmail({ empresa_id: empEnvio }, {}, email, `${nomeEmp} — redefinição de senha`, html, canalEnvio); }
      catch (e) {
        if (empEnvio !== usu.empresa_id && usu.empresa_id) {
          try { await enviarEmail({ empresa_id: usu.empresa_id }, {}, email, `${nomeEmp} — redefinição de senha`, html); return json({ ok: true }); } catch { /* cai no erro abaixo */ }
        }
        console.error("recuperar_senha", (e as Error).message);
        return json({ erro: "Não foi possível enviar o e-mail agora. Avise o administrador para conferir o SMTP da empresa." }, 502);
      }
      return json({ ok: true });
    }

    const empresaId = acao === "agente_reuniao_convite" ? await empresaDoAgente(body) : await empresaDoUsuario(req);
    if (!empresaId) return json({ erro: "Faça login novamente." }, 401);
    if (acao === "email_testar") {
      const alvo = String(body.empresa_id ?? empresaId);
      {
        // v23: mesma regra de quem configura o e-mail (canal_envio_pode_gerir); sem o script, vale a regra anterior.
        const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
        const uc: any = createClient(URL_BASE, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
        const { data: pode, error: pe } = await uc.rpc("canal_envio_pode_gerir", { p_empresa: alvo });
        if (pe) {
          if (alvo !== String(empresaId)) {
            const { data: master } = await uc.rpc("app_is_master");
            if (master !== true) return json({ erro: "Sem permissão para esta empresa." }, 403);
          }
        } else if (pode !== true) return json({ erro: "Sem permissão para esta empresa." }, 403);
      }
      const para = String(body.para ?? "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return json({ erro: "Informe um e-mail válido para o teste." }, 400);
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", alvo).maybeSingle();
      const nomeEmp = emp?.titulo || emp?.nome_fantasia || emp?.nome || "Empresa";
      await enviarEmail({ empresa_id: alvo }, {}, para, `[TESTE] ${nomeEmp} — e-mail configurado`, emailPadrao(emp ?? {}, { saudacao: "Olá!", mensagem: `<p>Tudo certo! Este é um e-mail de teste enviado pelo SMTP configurado em <b>${esc(nomeEmp)}</b>.</p>`, resumo: `<tr><td>Teste de envio</td></tr><tr><td style="font-size:18px;font-weight:bold">E-mail configurado</td></tr><tr><td>Destino: ${semLink(esc(para))}</td></tr>`, dica: `confira se esta mensagem foi enviada por <b>${esc(nomeEmp)}</b>.`, duvidas: "Dúvidas?", motivo: "solicitou um teste de e-mail em", contexto: "sistema" }), body.canal_id ? String(body.canal_id) : null);
      return json({ ok: true });
    }
    if (acao === "cond_link_acesso") {
      // v23: a gestão do condomínio envia o link de criar/trocar senha — WhatsApp (padrão) ou e-mail.
      // Permissão e contato vêm do banco (cond_link_acesso_contexto); o navegador só indica a pessoa.
      const condId = String(body.condominio_id ?? ""), usuarioId = String(body.usuario_id ?? "");
      const viaEmail = body.canal === "email";
      if (!/^[0-9a-f-]{36}$/i.test(condId) || !/^[0-9a-f-]{36}$/i.test(usuarioId)) return json({ erro: "Pessoa ou condomínio inválido." }, 400);
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const uc: any = createClient(URL_BASE, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
      const { data: ctx, error: ce } = await uc.rpc("cond_link_acesso_contexto", { p_usuario: usuarioId, p_condominio: condId });
      if (ce || !ctx) return json({ erro: !ce ? "Pessoa não encontrada." : /schema cache|does not exist|could not find/i.test(ce.message)
        ? "Rode o script conectcon-condominios-canais-envio.sql no banco para liberar este envio." : ce.message }, 403);
      const email = String(ctx.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ erro: "Esta pessoa não tem um e-mail de login válido no cadastro." }, 400);
      let fone = String(ctx.celular ?? "").replace(/\D/g, "");
      if (fone.length === 10 || fone.length === 11) fone = `55${fone}`;
      if (!viaEmail && !/^\d{12,15}$/.test(fone)) return json({ erro: "Esta pessoa não tem um celular válido no cadastro.", sem_celular: true }, 400);
      const desde = new Date(Date.now() - 15 * 60000).toISOString();
      const { count } = await admin.rpc("fn_motor_auth_recuperacao_log").select("id", { count: "exact", head: true }).eq("email", email).gte("criado_em", desde);
      if ((count ?? 0) >= 3) return json({ erro: "Já foram enviados 3 links para esta pessoa nos últimos 15 minutos. Aguarde para enviar outro." }, 429);
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", condId).maybeSingle();
      if (!emp) return json({ erro: "Condomínio não encontrado." }, 404);
      const cadeia = await cadeiaDoCondominio(condId);
      const gestoraId = String(emp.empresa_pai_id ?? "");
      const { data: gest } = gestoraId && gestoraId !== condId ? await admin.rpc("fn_motor_empresas").eq("id", gestoraId).maybeSingle() : { data: null };
      const { data: link, error: lerr } = await admin.auth.admin.generateLink({ type: "recovery", email });
      const hash = link?.properties?.hashed_token;
      if (lerr || !hash) return json({ erro: "Não foi possível gerar o link. Confira se o acesso desta pessoa está liberado." }, 400);
      await admin.from("auth_recuperacao_log").insert({ email });
      // O link abre a página de nova senha do sistema, que só valida o código quando a pessoa entra nela:
      // pré-visualizações do WhatsApp e antivírus de e-mail não gastam o link de uso único.
      const slugMarca = String(emp.slug || gest?.slug || "");
      const acesso = `${paginaNovaSenha(body.redirect)}?token_hash=${encodeURIComponent(String(hash))}&type=recovery${slugMarca ? `&e=${encodeURIComponent(slugMarca)}` : ""}`;
      const nomeCond = String(emp.titulo || emp.nome_fantasia || emp.nome || "Condomínio");
      const primeiro = String(ctx.nome ?? "").trim().split(" ")[0];
      const criar = body.novo === true;
      const nomeElo = (id: unknown) => String(cadeia.find((c: Any) => String(c.id) === String(id))?.nome ?? nomeCond);
      if (!viaEmail) {
        const msg = [`Olá${primeiro ? `, ${primeiro}` : ""}! 👋`, "", `Este é o seu link para *${criar ? "criar" : "trocar"} a senha* de acesso ao portal do *${nomeCond}*:`,
          acesso, "", `Seu login é o e-mail ${email}.`, "🔒 O link é pessoal, vale por tempo limitado e só funciona uma vez. Não encaminhe esta mensagem.",
          "Se você não esperava este link, desconsidere."].join("\n");
        try {
          const de = await enviarWhatsPrimeira(cadeia.filter((c: Any) => c.tem_whatsapp).map((c: Any) => String(c.id)), fone, msg);
          return json({ ok: true, canal: "whatsapp", remetente: nomeElo(de) });
        } catch (e) { return json({ erro: (e as Error).message, sem_whatsapp: /Nenhum WhatsApp/.test((e as Error).message) }, 502); }
      }
      const eloEmail = cadeia.find((c: Any) => c.tem_email);
      if (!eloEmail) return json({ erro: "Nenhum e-mail de envio configurado no condomínio, na administradora ou na empresa responsável." }, 400);
      const marca = (emp.logo || emp.logo_url) ? emp : (gest ?? emp);
      const html = emailPadrao(marca, { saudacao: `Olá${primeiro ? ", " + esc(primeiro) : ""}!`,
        mensagem: `<p>A administração de <b>${esc(nomeCond)}</b> enviou o link para você ${criar ? "criar" : "trocar"} a sua senha de acesso ao portal. Clique no botão abaixo para cadastrar a senha.</p>`,
        resumo: `<tr><td>${criar ? "Primeiro acesso" : "Redefinição de senha"} · ${esc(nomeCond)}</td></tr><tr><td style="font-size:18px;font-weight:bold">${semLink(esc(email))}</td></tr><tr><td>Validade: link de uso único, por tempo limitado</td></tr>`,
        botao: criar ? "Criar minha senha" : "Criar nova senha", link: acesso,
        dica: `<b>${esc(nomeCond)}</b> nunca pede sua senha por e-mail, telefone ou WhatsApp. Em caso de dúvida, fale com a administração.`,
        nota: "Se você não esperava este e-mail, desconsidere esta mensagem — nada muda no seu acesso.",
        duvidas: "Dúvidas sobre o seu acesso?", motivo: "é morador ou responsável por unidade em", contexto: "sistema" });
      try { await enviarEmail({ empresa_id: String(eloEmail.id) }, {}, email, `${nomeCond} — ${criar ? "crie a sua senha de acesso" : "redefinição de senha"}`, html, eloEmail.email_canal_id ? String(eloEmail.email_canal_id) : null); }
      catch (e) {
        console.error("cond_link_acesso", (e as Error).message);
        return json({ erro: `O e-mail não foi enviado. Confira a configuração de e-mail de ${nomeElo(eloEmail.id)}.` }, 502);
      }
      return json({ ok: true, canal: "email", remetente: nomeElo(eloEmail.id) });
    }
    if (acao === "cond_aviso_email") {
      // v15/v16: aviso do condomínio no modelo padrão da Oferta, com a marca do condomínio.
      const condId = String(body.condominio_id ?? "");
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const uc: any = createClient(URL_BASE, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
      const { data: master } = await uc.rpc("app_is_master");
      if (master !== true) {
        const { data: vis } = await uc.rpc("cond_empresas_visiveis");
        const ids = ((vis ?? []) as Any[]).map((x) => String(typeof x === "object" && x ? Object.values(x)[0] : x));
        if (!ids.includes(condId)) return json({ erro: "Sem permissão para este condomínio." }, 403);
      }
      const para = String(body.para ?? "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return json({ erro: "E-mail inválido." }, 400);
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", condId).maybeSingle();
      if (!emp) return json({ erro: "Condomínio não encontrado." }, 404);
      // v17: marca (logo, cor, CNPJ, endereço, site) herdada da empresa gestora quando o condomínio não tem identidade própria.
      const gestoraId = String(emp.empresa_pai_id ?? empresaId ?? "");
      const { data: gest } = gestoraId && gestoraId !== condId ? await admin.rpc("fn_motor_empresas").eq("id", gestoraId).maybeSingle() : { data: null };
      const marca = (emp.logo || emp.logo_url) ? emp : (gest ?? emp);
      const nomeCond = emp.titulo || emp.nome_fantasia || emp.nome || "Condomínio";
      const nomeEmp = marca.razao_social || marca.nome_fantasia || marca.nome || nomeCond;
      const titulo = String(body.titulo ?? "Aviso").slice(0, 150);
      const tipo = String(body.tipo_label ?? "Comunicado").slice(0, 60);
      // v16: anexo do aviso (imagem em destaque; vídeo/PDF como botão).
      const mUrl = /^https:\/\//.test(String(body.midia_url ?? "")) ? String(body.midia_url) : "";
      const mTipo = String(body.midia_tipo ?? "");
      const mNome = esc(String(body.midia_nome ?? "Anexo").slice(0, 120));
      const blocoMidia = !mUrl ? "" : mTipo === "imagem"
        ? `<p style="margin:16px 0 0"><a href="${esc(mUrl)}" target="_blank"><img src="${esc(mUrl)}" alt="${mNome}" style="max-width:100%;height:auto;border-radius:8px;border:1px solid #e5e7eb;display:block"></a></p>`
        : `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0 0;width:100%;border:1px solid #e5e7eb;border-radius:8px"><tr><td style="padding:12px 14px;font-size:14px">${mTipo === "video" ? "🎬 Vídeo" : "📄 Documento"}: <b>${mNome}</b></td><td style="padding:12px 14px;text-align:right"><a href="${esc(mUrl)}" target="_blank" style="color:${esc(String(marca.cor_primaria_claro ?? marca.cor_hex ?? "#2563eb"))};font-weight:bold;text-decoration:none">${mTipo === "video" ? "Assistir" : "Abrir PDF"} →</a></td></tr></table>`;
      const html = emailPadrao(marca, { saudacao: `Olá, ${esc(String(body.nome ?? "").split(" ")[0] || "morador")}!`, mensagem: mensagemEmailHtml(String(body.mensagem ?? "").slice(0, 8000)) + blocoMidia,
        resumo: `<tr><td>${esc(tipo)} · ${esc(nomeCond)}</td></tr><tr><td style="font-size:18px;font-weight:bold">${esc(titulo)}</td></tr>${body.unidades ? `<tr><td>Unidade: ${esc(String(body.unidades))}</td></tr>` : ""}`,
        dica: `comunicados oficiais de <b>${esc(nomeEmp)}</b> nunca pedem senhas ou pagamentos por link desconhecido.`, duvidas: "Dúvidas sobre este aviso?", motivo: "é morador ou responsável por unidade em", contexto: "sistema" });
      // Condomínio sem SMTP próprio usa o da empresa gestora.
      let alvo = condId;
      let canalAviso: string | null = body.canal_id ? String(body.canal_id) : null;
      // v23: e-mail próprio do condomínio; em branco, o da administradora e depois o da empresa acima.
      const eloAviso = (await cadeiaDoCondominio(condId)).find((c: Any) => c.tem_email);
      if (eloAviso) {
        alvo = String(eloAviso.id);
        canalAviso = canalAviso ?? (eloAviso.email_canal_id ? String(eloAviso.email_canal_id) : null);
      } else {
        const { data: cfg } = await admin.rpc("fn_motor_empresas_email_config").select("empresa_id").eq("empresa_id", condId).maybeSingle();
        if (!cfg && emp.empresa_pai_id) alvo = String(emp.empresa_pai_id);
        if (!cfg && !emp.empresa_pai_id) alvo = String(empresaId);
      }
      await enviarEmail({ empresa_id: alvo }, {}, para, `${nomeCond} — ${titulo}`, html, canalAviso);
      return json({ ok: true });
    }
    if (acao === "reuniao_convite" || acao === "agente_reuniao_convite") {
      const { data: r } = await admin.rpc("fn_motor_reunioes").eq("id", String(body.reuniao_id ?? "")).eq("empresa_id", empresaId).maybeSingle();
      if (!r) return json({ erro: "Reunião não encontrada nesta empresa." }, 404);
      const lista: string[] = (Array.isArray(body.para) ? body.para : [body.para]).map((x: unknown) => String(x ?? "").trim()).filter((x: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)).slice(0, 50);
      if (!lista.length) return json({ erro: "Nenhum e-mail válido." }, 400);
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle();
      const cor = emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb";
      const nomeEmp = emp?.nome_fantasia || emp?.nome || emp?.razao_social || "";
      const e2 = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const quando = new Date(r.inicio).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "full", timeStyle: "short" });
      const link = String(body.link ?? "");
      const logo = emp?.logo ?? emp?.logo_url;
      const doc = emp?.cnpj || emp?.cpf_cnpj || emp?.documento || "";
      const endereco = [emp?.logradouro || emp?.endereco, emp?.numero, emp?.bairro, emp?.cidade, emp?.uf].filter(Boolean).join(", ");
      const contatos = [emp?.telefone1, emp?.email].filter(Boolean).map((x: unknown) => e2(String(x))).join(" &nbsp;·&nbsp; ");
      const pres = r.modalidade === "presencial";
      const html = emailPadrao(emp ?? {}, { saudacao: "Olá!",
        mensagem: `<p>Você foi convidado(a) para uma reunião com <b>${e2(nomeEmp)}</b>.${pres ? "" : " A reunião acontece pelo navegador, sem instalar nada."}</p>`,
        resumo: `<tr><td>Convite de reunião</td></tr><tr><td style="font-size:18px;font-weight:bold">${e2(String(r.titulo))}</td></tr><tr><td>Quando: ${e2(quando)} (${Number(r.duracao_min)} min)</td></tr><tr><td>${pres ? "Local: " + e2(String(r.local ?? "a definir")) : "Formato: " + (r.video ? "Online por vídeo" : "Online por áudio")}</td></tr>${r.pauta ? `<tr><td style="padding-top:8px;white-space:pre-line">Pauta:<br>${e2(String(r.pauta))}</td></tr>` : ""}`,
        botao: pres ? undefined : "Entrar na reunião", link: pres ? undefined : link,
        dica: `confira se este convite foi enviado por <b>${e2(nomeEmp)}</b>. Em caso de dúvida, entre em contato pelos canais oficiais.`,
        duvidas: "Dúvidas sobre esta reunião?", motivo: "foi convidado(a) para uma reunião de", contexto: "oferta" });
      for (const para of lista) await enviarEmail({ empresa_id: empresaId }, {}, para, `Convite: ${String(r.titulo).slice(0, 200)} — ${quando}`, html, body.canal_id ? String(body.canal_id) : null);
      return json({ ok: true, enviados: lista.length });
    }
    if (acao === "sdr_email") {
      const empresaSdr = body.empresa_id ? String(body.empresa_id) : empresaId;
      if (!/^[0-9a-f-]{36}$/i.test(empresaSdr)) return json({ erro: "Empresa inválida." }, 400);
      // Usa a sessão real para autorizar o lead; service-role só envia após essa confirmação.
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const uc: any = createClient(URL_BASE, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
      const { data: l, error: escopoErro } = await uc.rpc("sdr_email_contexto", { p_lead: String(body.lead_id ?? ""), p_empresa: empresaSdr });
      if (escopoErro || !l) return json({ erro: /PGRST202|42883/.test(String(escopoErro?.code ?? "")) ? "Atualize o script de autorização do SDR antes de enviar." : "Lead não encontrado ou sem permissão para enviar." }, 403);
      const { data: regua } = await admin.rpc("fn_motor_cobranca_regua").eq("empresa_id", empresaSdr).maybeSingle();
      if (!regua) return json({ erro: "Salve a configuração da régua desta empresa primeiro." }, 400);
      const para = String(l.email ?? "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return json({ erro: "Lead sem e-mail válido." }, 400);
      const { data: seg } = await admin.rpc("fn_motor_cobranca_segredos").eq("empresa_id", empresaSdr).maybeSingle();
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle();
      const cor = emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb";
      const nomeEmp = emp?.nome_fantasia || emp?.nome || emp?.razao_social || "";
      const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const msg = mensagemEmailHtml(String(body.mensagem ?? "").slice(0, 6000));
      const logo = emp?.logo ?? emp?.logo_url;
      const html = `<div style="background:#f4f6f8;padding:24px;font-family:Arial,sans-serif"><div style="max-width:600px;margin:auto;background:#fff;border-radius:8px;overflow:hidden"><div style="background:${cor};padding:16px 24px">${logo ? `<img src="${logo}" alt="${esc(nomeEmp)}" style="max-height:48px">` : `<b style="color:#fff;font-size:18px">${esc(nomeEmp)}</b>`}</div><div style="padding:24px;color:#222;font-size:15px;line-height:1.6">${msg}</div><div style="padding:16px 24px;border-top:1px solid #eee;color:#777;font-size:12px">${esc(nomeEmp)}${emp?.telefone1 ? " · " + esc(String(emp.telefone1)) : ""}${emp?.site_url ? ` · <a href="${emp.site_url}" target="_blank">${esc(String(emp.site_url))}</a>` : ""}<br>Se não quiser mais receber nossos contatos, responda este e-mail com "remover".</div></div><!--BANNER:oferta:${cor}--></div>`;
      await enviarEmail(regua, seg, para, String(body.assunto ?? nomeEmp).slice(0, 300), html, String(body.canal_id || "comercial"));
      return json({ ok: true });
    }

    const { data: regua } = await admin.rpc("fn_motor_cobranca_regua").eq("empresa_id", empresaId).maybeSingle();
    if (!regua) return json({ erro: "Salve a configuração da régua primeiro." }, 400);

    if (acao === "executar") return json({ ok: true, log: await processarEmpresa(regua, agoraSP().hoje) });
    if (acao === "testar_email") {
      const { data: seg } = await admin.rpc("fn_motor_cobranca_segredos").eq("empresa_id", empresaId).maybeSingle();
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle();
      const cor = emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb";
      const venc = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
      const exemplo = { id: "teste", descricao: "Mensalidade — exemplo", valor: 299.9, vencimento: venc, linha_digitavel: "00190.00009 01234.567890 12345.678901 1 23450000029990" };
      await enviarEmail(regua, seg, String(body.para ?? ""), "[TESTE] " + (emp?.nome_fantasia || emp?.razao_social || "Cobrança") + " — modelo de cobrança", htmlEmail(emp ?? {}, exemplo, "Cliente Exemplo", -5, "teste", cor, regua));
      return json({ ok: true });
    }
    if (acao === "proposta_email") {
      const para = String(body.para ?? "").trim().slice(0, 200);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return json({ erro: "E-mail do destinatário inválido." }, 400);
      const { data: o } = await admin.rpc("fn_motor_orcamentos").eq("id", String(body.orcamento_id ?? "")).eq("empresa_id", empresaId).maybeSingle();
      if (!o) return json({ erro: "Oferta não encontrada nesta empresa." }, 404);
      const { data: seg } = await admin.rpc("fn_motor_cobranca_segredos").eq("empresa_id", empresaId).maybeSingle();
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle();
      const { data: p } = o.parceiro_id ? await admin.rpc("fn_motor_parceiros").eq("id", o.parceiro_id).maybeSingle() : { data: null };
      const cor = emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb";
      const nomeEmp = emp?.nome_fantasia || emp?.nome || emp?.razao_social || "";
      const imp = Number(o.total_liquido ?? 0), rec = Number(o.total_recorrente ?? 0);
      const html = montarEmailCobrancaHtml({ empresaNome: nomeEmp, logo: emp?.logo ?? emp?.logo_url, cor, documento: emp?.cnpj_cpf ?? emp?.cnpj, endereco: emp?.endereco, telefone: emp?.telefone1, emailContato: regua.remetente_email || regua.responder_para, site: emp?.site_url, cliente: String(body.contato_nome || p?.nome_fantasia || p?.razao_social || p?.nome || "cliente"), dias: 0, descricao: rec > 0 ? (imp > 0 ? `Implantação + mensalidade de ${BRL(rec)}` : "Mensalidade") : String(o.descricao ?? "Oferta comercial"), valor: imp > 0 ? imp : rec, vencimento: o.validade_orcamento ?? "", link: String(body.link ?? "") },
        { mensagem: String(body.mensagem ?? "").slice(0, 6000) || "Segue a sua Oferta para conferência e assinatura eletrônica.", titulo: `Oferta ${o.numero ?? ""}`, botao: "Conferir e assinar a Oferta", validade: true });
      await enviarEmail(regua, seg, para, String(body.assunto ?? `${nomeEmp} — Oferta ${o.numero ?? ""}`).slice(0, 300), html, String(body.canal_id || "comercial"));
      return json({ ok: true });
    }
    if (acao === "reajuste_aviso") {
      const itens = Array.isArray(body.itens) ? body.itens.slice(0, 500) : [];
      const canais: string[] = Array.isArray(body.canais) ? body.canais.filter((c: string) => c === "whatsapp" || c === "email") : [];
      const pct = Number(body.percentual ?? 0);
      const ref = String(body.referencia ?? "").slice(0, 120);
      if (!itens.length || !canais.length) return json({ erro: "Nada para enviar." }, 400);
      const anterior = new Map<string, number>(itens.map((i: Any) => [String(i.id), Number(i.valor_anterior ?? 0)]));
      const { data: tits } = await admin.rpc("fn_motor_financeiro_titulos").in("id", [...anterior.keys()]).eq("empresa_id", empresaId);
      const { data: seg } = await admin.rpc("fn_motor_cobranca_segredos").eq("empresa_id", empresaId).maybeSingle();
      const { data: emp } = await admin.rpc("fn_motor_empresas").eq("id", empresaId).maybeSingle();
      const cor = emp?.cor_primaria_claro ?? emp?.cor_hex ?? "#2563eb";
      const nomeEmp = emp?.nome_fantasia || emp?.razao_social || "";
      const porCli = new Map<string, Any[]>();
      for (const t of tits ?? []) { if (!t.parceiro_id) continue; porCli.set(t.parceiro_id, [...(porCli.get(t.parceiro_id) ?? []), t]); }
      const log: Any[] = [];
      for (const [pid, lista] of porCli) {
        const { data: p } = await admin.rpc("fn_motor_parceiros").eq("id", pid).maybeSingle();
        if (!p) continue;
        const { data: contatos } = await admin.rpc("fn_motor_cadastro_contatos").eq("entidade", "parceiro").eq("entidade_id", pid).eq("ativo", true);
        const cs = (contatos ?? []) as Any[];
        const prefer = (tipo: string) => cs.filter((c) => c.tipo === tipo).sort((a, b) => Number(b.finalidade === "financeiro") - Number(a.finalidade === "financeiro") || Number(b.principal) - Number(a.principal))[0]?.valor;
        const fone = String(prefer("telefone") ?? p.whatsapp ?? p.celular ?? p.telefone ?? "").replace(/\D/g, "");
        const email = String(prefer("email") ?? p.email ?? "").trim();
        const cli = p.nome_fantasia || p.razao_social || "cliente";
        lista.sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)));
        const prim = lista[0];
        const antes = anterior.get(String(prim.id)) ?? 0;
        const linhas = lista.map((t) => `• ${t.descricao} — venc. ${DATA(t.vencimento)}: ${BRL(anterior.get(String(t.id)))} → ${BRL(t.valor)}`).join("\n");
        const pctTxt = pct.toFixed(2).replace(".", ",");
        const msg = `Conforme previsto em contrato, no aniversário anual aplicamos o reajuste de ${pctTxt}%${ref ? ` (${ref})` : ""}.\n\nValor anterior: ${BRL(antes)}\nNovo valor: ${BRL(prim.valor)}\nA partir do vencimento de ${DATA(prim.vencimento)}.`;
        if (canais.includes("whatsapp") && fone) {
          try { await enviarWhatsApp(empresaId, fone.startsWith("55") ? fone : `55${fone}`, `Olá, ${cli}! Aqui é da ${nomeEmp}.\n\n${msg}\n\nParcelas reajustadas:\n${linhas}\n\nQualquer dúvida, estamos à disposição.`); log.push({ cliente: cli, canal: "whatsapp", ok: true }); }
          catch (e) { log.push({ cliente: cli, canal: "whatsapp", ok: false, erro: (e as Error).message }); }
        }
        if (canais.includes("email") && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
          let html = montarEmailCobrancaHtml({ empresaNome: nomeEmp, logo: emp?.logo ?? emp?.logo_url, cor, documento: emp?.cnpj_cpf ?? emp?.cnpj, endereco: emp?.endereco, telefone: emp?.telefone1, emailContato: regua.remetente_email || regua.responder_para, site: emp?.site_url, cliente: cli, dias: 0, descricao: `${prim.descricao} — de ${BRL(antes)} para`, valor: prim.valor, vencimento: prim.vencimento, link: emp?.site_url || "#" },
            { mensagem: msg + (lista.length > 1 ? `\n\nParcelas reajustadas:\n${linhas}` : ""), titulo: `Reajuste anual de ${pctTxt}%`, botao: "Falar com a gente", validade: false });
          html = html.replace("Validade:", "A partir do vencimento:").replace(/esta Oferta foi enviada/g, "esta comunicação foi enviada").replace("Se já respondeu sobre esta Oferta, desconsidere esta mensagem.", "Esta é uma comunicação informativa sobre o seu contrato.").replace("solicitou uma Oferta de", "possui serviços ativos com").replace("sobre esta Oferta?", "sobre este reajuste?");
          try { await enviarEmail(regua, seg, email, `${nomeEmp} — reajuste anual do contrato (${pctTxt}%)`, html); log.push({ cliente: cli, canal: "email", ok: true }); }
          catch (e) { log.push({ cliente: cli, canal: "email", ok: false, erro: (e as Error).message }); }
        }
        if (!fone && !email) log.push({ cliente: cli, canal: "-", ok: false, erro: "Sem telefone ou e-mail" });
      }
      return json({ ok: true, log });
    }
    return json({ erro: "Ação desconhecida." }, 400);
  } catch (err) {
    return json({ erro: (err as Error).message }, 500);
  }
});
