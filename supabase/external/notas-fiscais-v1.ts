// Supabase Edge Function: notas-fiscais
// Emite, consulta e cancela NF-e (produtos) e NFS-e (serviços) pelo Focus NFe.
// Usa o mesmo token e ambiente cadastrados na Régua de cobrança (cobranca_segredos / cobranca_regua).
//
// Deploy: Supabase → Edge Functions → Create function "notas-fiscais" → cole este arquivo.
// Pode manter "Verify JWT" ligado: só usuários logados chamam esta função.
//
// POST {acao:"emitir",    id}            envia a nota para autorização
// POST {acao:"consultar", id}            atualiza status, número, PDF e XML
// POST {acao:"cancelar",  id, motivo}    cancela nota autorizada (mín. 15 caracteres)
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
type Any = Record<string, any>;
const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");

async function empresaDoUsuario(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return null;
  const { data } = await admin.from("usuarios").select("empresa_id").or(`id.eq.${u.user.id},email.eq.${u.user.email}`).limit(1).maybeSingle();
  return data?.empresa_id as string | null;
}

function endereco(p: Any) {
  return { logradouro: p.endereco, numero: p.numero || "S/N", bairro: p.bairro, codigo_municipio: p.codigo_municipio ?? p.ibge ?? undefined, municipio: p.cidade, uf: p.uf, cep: so(p.cep) };
}

function corpoNfse(n: Any, emp: Any, p: Any, fc: Any) {
  const doc = so(p.documento ?? p.cnpj ?? p.cpf);
  return {
    data_emissao: new Date().toISOString(),
    prestador: { cnpj: so(emp.cnpj ?? emp.documento), inscricao_municipal: fc.inscricao_municipal, codigo_municipio: fc.codigo_municipio },
    tomador: { ...(doc.length > 11 ? { cnpj: doc } : { cpf: doc }), razao_social: p.razao_social || p.nome_fantasia, email: p.email, endereco: endereco(p) },
    servico: {
      valor_servicos: Number(n.valor),
      discriminacao: n.discriminacao || (n.itens ?? []).map((i: Any) => `${i.quantidade} x ${i.descricao}`).join("; ") || "Serviços prestados",
      aliquota: Number(fc.aliquota ?? 0), iss_retido: false,
      item_lista_servico: (n.itens ?? []).find((i: Any) => i.lc116)?.lc116 || fc.item_lista_servico,
      codigo_tributario_municipio: fc.codigo_tributario_municipio || undefined,
    },
  };
}

function corpoNfe(n: Any, emp: Any, p: Any, nc: Any) {
  const doc = so(p.documento ?? p.cnpj ?? p.cpf);
  const e = endereco(p);
  return {
    natureza_operacao: n.natureza_operacao || "Venda de mercadoria",
    data_emissao: new Date().toISOString(), tipo_documento: 1, finalidade_emissao: 1, consumidor_final: doc.length === 11 ? 1 : 0, presenca_comprador: 9,
    cnpj_emitente: so(emp.cnpj ?? emp.documento),
    nome_destinatario: p.razao_social || p.nome_fantasia, ...(doc.length > 11 ? { cnpj_destinatario: doc } : { cpf_destinatario: doc }),
    inscricao_estadual_destinatario: p.inscricao_estadual || undefined, indicador_inscricao_estadual_destinatario: p.inscricao_estadual ? 1 : 9,
    logradouro_destinatario: e.logradouro, numero_destinatario: e.numero, bairro_destinatario: e.bairro, municipio_destinatario: e.municipio, uf_destinatario: e.uf, cep_destinatario: e.cep,
    email_destinatario: p.email || undefined,
    modalidade_frete: 9, informacoes_adicionais_contribuinte: n.observacoes || undefined,
    items: (n.itens ?? []).map((i: Any, k: number) => ({
      numero_item: k + 1, codigo_produto: String(i.item_id ?? k + 1).slice(0, 60), descricao: i.descricao,
      codigo_ncm: i.ncm, cfop: i.cfop || nc.cfop_padrao || "5102", unidade_comercial: "UN", quantidade_comercial: i.quantidade,
      valor_unitario_comercial: i.valor_unitario, valor_bruto: i.total, unidade_tributavel: "UN", quantidade_tributavel: i.quantidade, valor_unitario_tributavel: i.valor_unitario,
      icms_origem: Number(nc.origem ?? 0), icms_situacao_tributaria: nc.csosn || "102", pis_situacao_tributaria: nc.pis_cst || "07", cofins_situacao_tributaria: nc.cofins_cst || "07",
    })),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const empresaId = await empresaDoUsuario(req);
    if (!empresaId) return json({ erro: "Faça login novamente." }, 401);
    const body = await req.json().catch(() => ({}));
    const { data: n } = await admin.from("notas_fiscais").select("*").eq("id", body.id).eq("empresa_id", empresaId).maybeSingle();
    if (!n) return json({ erro: "Nota não encontrada." }, 404);
    const { data: regua } = await admin.from("cobranca_regua").select("*").eq("empresa_id", empresaId).maybeSingle();
    const { data: seg } = await admin.from("cobranca_segredos").select("fiscal_token").eq("empresa_id", empresaId).maybeSingle();
    if (!seg?.fiscal_token) return json({ erro: "Cadastre o token do Focus NFe em Financeiro → Régua de cobrança." }, 400);
    const base = regua?.fiscal_ambiente === "producao" ? "https://api.focusnfe.com.br" : "https://homologacao.focusnfe.com.br";
    const auth = { Authorization: "Basic " + btoa(`${seg.fiscal_token}:`), "Content-Type": "application/json" };
    const rota = n.tipo === "nfe" ? "nfe" : "nfse";

    if (body.acao === "emitir") {
      if (n.status === "autorizada" || n.status === "processando") return json({ erro: "Nota já enviada." }, 400);
      const { data: emp } = await admin.from("empresas").select("*").eq("id", empresaId).maybeSingle();
      const { data: p } = await admin.from("parceiros").select("*").eq("id", n.parceiro_id).maybeSingle();
      if (!p) return json({ erro: "Cliente da nota não encontrado." }, 400);
      const ref = n.ref ?? `nf${String(n.id).replace(/-/g, "").slice(0, 20)}${Date.now().toString(36)}`;
      const corpo = n.tipo === "nfe" ? corpoNfe(n, emp ?? {}, p, regua?.nfe_config ?? {}) : corpoNfse(n, emp ?? {}, p, regua?.fiscal_config ?? {});
      const r = await fetch(`${base}/v2/${rota}?ref=${ref}`, { method: "POST", headers: auth, body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok && r.status !== 422) {
        await admin.from("notas_fiscais").update({ status: "erro", erro: j.mensagem ?? `Erro ${r.status}`, ref }).eq("id", n.id);
        return json({ erro: j.mensagem ?? `Focus NFe: ${r.status}` }, 400);
      }
      await admin.from("notas_fiscais").update({ status: "processando", ref, erro: null, emitida_em: new Date().toISOString() }).eq("id", n.id);
      return json({ ok: true, status: "processando" });
    }

    if (body.acao === "consultar") {
      if (!n.ref) return json({ erro: "Nota ainda não enviada." }, 400);
      const r = await fetch(`${base}/v2/${rota}/${n.ref}?completa=0`, { headers: auth });
      const j = await r.json().catch(() => ({}));
      const up: Any = {};
      if (j.status === "autorizado") {
        Object.assign(up, {
          status: "autorizada", erro: null, numero: j.numero ?? null, serie: j.serie ?? null, chave: j.chave_nfe ?? null,
          pdf_url: j.caminho_danfe ? `${base}${j.caminho_danfe}` : (j.url_danfse ?? j.url ?? null),
          xml_url: j.caminho_xml_nota_fiscal ? `${base}${j.caminho_xml_nota_fiscal}` : null,
        });
      } else if (j.status === "cancelado") up.status = "cancelada";
      else if (String(j.status ?? "").startsWith("erro") || j.status === "denegado") {
        up.status = "erro"; up.erro = j.mensagem_sefaz ?? (j.erros ?? []).map((e: Any) => e.mensagem).join("; ") ?? j.mensagem ?? "Erro na autorização";
      }
      if (Object.keys(up).length) await admin.from("notas_fiscais").update(up).eq("id", n.id);
      if (up.status === "autorizada" && n.titulo_id) {
        const campos = n.tipo === "nfe" ? { nfe_numero: up.numero, nfe_serie: up.serie, nfe_valor: n.valor } : { nfse_numero: up.numero, nfse_valor: n.valor };
        await admin.from("financeiro_titulos").update(campos).eq("id", n.titulo_id);
      }
      return json({ ok: true, status: up.status ?? n.status, mensagem: j.mensagem ?? null });
    }

    if (body.acao === "cancelar") {
      const motivo = String(body.motivo ?? "").trim();
      if (motivo.length < 15) return json({ erro: "Justificativa precisa ter ao menos 15 caracteres." }, 400);
      const r = await fetch(`${base}/v2/${rota}/${n.ref}`, { method: "DELETE", headers: auth, body: JSON.stringify({ justificativa: motivo }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || String(j.status ?? "").startsWith("erro")) return json({ erro: j.mensagem_sefaz ?? j.mensagem ?? "Não foi possível cancelar." }, 400);
      await admin.from("notas_fiscais").update({ status: "cancelada", cancelada_em: new Date().toISOString(), observacoes: `${n.observacoes ?? ""}\nCancelada: ${motivo}`.trim() }).eq("id", n.id);
      return json({ ok: true });
    }
    return json({ erro: "Ação desconhecida." }, 400);
  } catch (err) {
    return json({ erro: (err as Error).message }, 500);
  }
});
