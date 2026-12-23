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

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
type Any = Record<string, any>;
const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");

async function empresaDoUsuario(req: Request, body: Any) {
 const jwt=(req.headers.get("Authorization")??"").replace(/^Bearer\s+/i,"");
 const {data:u}=await admin.auth.getUser(jwt);
 if(!u?.user) return null;
 const cliente=createClient(Deno.env.get("SUPABASE_URL")??"",Deno.env.get("SUPABASE_ANON_KEY")??"",{global:{headers:{Authorization:`Bearer ${jwt}`}},auth:{persistSession:false}});
 const acao=body.acao==='consultar'?'ler':'alterar';
 const {data,error}=await cliente.rpc('fiscal_autorizar',{p_empresa:body.empresa_id??null,p_acao:acao});
 if(error) throw new Error('Perfil sem autorização fiscal nesta empresa.');
 return data;
}

function endereco(p: Any) {
  return { logradouro: p.endereco, numero: p.numero || "S/N", bairro: p.bairro, codigo_municipio: p.codigo_municipio ?? p.ibge ?? p.codigo_ibge ?? undefined, municipio: p.cidade, uf: p.uf, cep: so(p.cep) };
}

function corpoNfse(n: Any, emp: Any, p: Any, fc: Any) {
  const doc = so(p.documento ?? p.cnpj ?? p.cpf);
  return {
    data_emissao: new Date().toISOString(),
    prestador: { cnpj: so(emp.cnpj_cpf ?? emp.cnpj ?? emp.documento), inscricao_municipal: fc.inscricao_municipal, codigo_municipio: fc.codigo_municipio },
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

async function ibgeDoCep(cep: string) {
  if (cep.length !== 8) return undefined;
  try { const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`); const d = await r.json(); return /^\d{7}$/.test(String(d?.ibge ?? "")) ? Number(d.ibge) : undefined; } catch { return undefined; }
}

// E0008: dhEmi nunca pode estar no futuro em relação ao dhProc do Sistema Nacional.
// Horário de Brasília (-03:00) com recuo de 5 min para absorver diferença de relógio.
function dataEmissaoDps(recuoMin = 5): string {
  const d = new Date(Date.now() - recuoMin * 60 * 1000);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}-03:00`;
}

// NFS-e Nacional (/v2/nfsen): layout DPS do Ambiente Nacional — Simples Nacional obrigatório desde 11/2026.
async function corpoNfsen(n: Any, emp: Any, p: Any, fc: Any) {
  const doc = so(p.documento ?? p.cnpj ?? p.cpf);
  const cep = so(p.cep);
  const munTomador = Number(so(p.codigo_municipio ?? p.ibge ?? p.codigo_ibge)) || await ibgeDoCep(cep);
  if (!munTomador) throw new Error("Não foi possível identificar o município (IBGE) do cliente. Confira o CEP no cadastro do cliente.");
  const mun = Number(so(fc.codigo_municipio));
  const lc = so((n.itens ?? []).find((i: Any) => i.lc116)?.lc116 || fc.item_lista_servico);
  const hoje = dataEmissaoDps();
  return {
    data_emissao: hoje,
    data_competencia: String(n.competencia ?? hoje).slice(0, 10),
    codigo_municipio_emissora: mun,
    cnpj_prestador: so(emp.cnpj_cpf ?? emp.cnpj ?? emp.documento),
    // E0120: IM só vai na DPS se o município tiver cadastro complementar no CNC; prestador é identificado pelo CNPJ.
    inscricao_municipal_prestador: fc.enviar_im_nfsen ? (fc.inscricao_municipal || undefined) : undefined,
    codigo_opcao_simples_nacional: Number(fc.codigo_opcao_simples_nacional ?? 3),
    regime_especial_tributacao: Number(fc.regime_especial_tributacao ?? 0),
    ...(doc.length > 11 ? { cnpj_tomador: doc } : { cpf_tomador: doc }),
    razao_social_tomador: p.razao_social || p.nome_fantasia || p.nome,
    codigo_municipio_tomador: munTomador,
    cep_tomador: cep || undefined,
    logradouro_tomador: p.endereco || undefined,
    numero_tomador: p.numero || "S/N",
    complemento_tomador: p.complemento || undefined,
    bairro_tomador: p.bairro || undefined,
    email_tomador: p.email || undefined,
    // NT 009 (SEFIN): <indDest> obrigatório antes de <serv>; 0 = destinatário é o próprio tomador.
    indicador_destinatario: 0,
    // SPED exige <totTrib>; ME/EPP: regApTribSN=1 e pTotTribSN (percentual aproximado).
    regime_tributario_simples_nacional: 1,
    percentual_total_tributos_simples_nacional: Number(fc.percentual_tributos_sn ?? fc.aliquota ?? 0) || 2,
    codigo_municipio_prestacao: mun,
    codigo_tributacao_nacional_iss: lc,
    descricao_servico: n.discriminacao || (n.itens ?? []).map((i: Any) => `${i.quantidade} x ${i.descricao}`).join("; ") || "Serviços prestados",
    valor_servico: Number(n.valor),
    tributacao_iss: 1,
    tipo_retencao_iss: 1,
  };
}

function corpoNfe(n: Any, emp: Any, p: Any, nc: Any) {
  const doc = so(p.documento ?? p.cnpj ?? p.cpf);
  const e = endereco(p);
  return {
    natureza_operacao: n.natureza_operacao || "Venda de mercadoria",
    data_emissao: new Date().toISOString(), tipo_documento: 1, finalidade_emissao: 1, consumidor_final: (doc.length === 11 || !p.inscricao_estadual) ? 1 : 0, presenca_comprador: 9,
    cnpj_emitente: so(emp.cnpj_cpf ?? emp.cnpj ?? emp.documento),
    nome_destinatario: p.razao_social || p.nome_fantasia, ...(doc.length > 11 ? { cnpj_destinatario: doc } : { cpf_destinatario: doc }),
    inscricao_estadual_destinatario: p.inscricao_estadual || undefined, indicador_inscricao_estadual_destinatario: p.inscricao_estadual ? 1 : 9,
    logradouro_destinatario: e.logradouro, numero_destinatario: e.numero, bairro_destinatario: e.bairro, municipio_destinatario: e.municipio, uf_destinatario: e.uf, cep_destinatario: e.cep,
    email_destinatario: p.email || undefined,
    modalidade_frete: 9, informacoes_adicionais_contribuinte: n.observacoes || undefined,
    items: (n.itens ?? []).map((i: Any, k: number) => ({
      numero_item: k + 1, codigo_produto: (String(i.codigo_produto ?? "").trim() || String(i.item_id ?? k + 1)).slice(0, 60), descricao: i.descricao,
      codigo_ncm: i.ncm, cfop: i.cfop || nc.cfop_padrao, unidade_comercial: "UN", quantidade_comercial: i.quantidade,
      valor_unitario_comercial: i.valor_unitario, valor_bruto: i.total, unidade_tributavel: "UN", quantidade_tributavel: i.quantidade, valor_unitario_tributavel: i.valor_unitario,
      icms_origem: Number(nc.origem ?? 0), icms_situacao_tributaria: nc.csosn || "102", pis_situacao_tributaria: nc.pis_cst || "07", cofins_situacao_tributaria: nc.cofins_cst || "07",
    })),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const empresaId = await empresaDoUsuario(req,body);
    if (!empresaId) return json({ erro: "Faça login novamente." }, 401);
    const {data:ctx,error:ctxError}=await admin.rpc('fiscal_motor_contexto',{p_id:body.id});
    if(ctxError) throw ctxError;
    const n=ctx?.nota, regua=ctx?.regua, emp=ctx?.empresa, p=ctx?.cliente;
    // parceiros é view de empresas e não expõe codigo_ibge/inscricao_municipal: busca direto no cadastro.
    if (p?.id && !p.codigo_ibge) { const {data:fx}=await admin.from('empresas').select('codigo_ibge,inscricao_municipal').eq('id',p.id).maybeSingle(); if (fx) Object.assign(p, {codigo_ibge: fx.codigo_ibge, inscricao_municipal: p.inscricao_municipal ?? fx.inscricao_municipal}); }
    if(!n || n.empresa_id!==empresaId) return json({erro:'Nota não encontrada.'},404);
    const seg={fiscal_token:ctx?.token};
    if (!seg.fiscal_token) return json({ erro: "Cadastre o token do Focus NFe em Financeiro → Régua de cobrança." }, 400);
    const base = regua?.fiscal_ambiente === "producao" ? "https://api.focusnfe.com.br" : "https://homologacao.focusnfe.com.br";
    const auth = { Authorization: "Basic " + btoa(`${seg.fiscal_token}:`), "Content-Type": "application/json" };
    const fcfg = regua?.fiscal_config ?? {};
    // NFS-e usa o padrão Nacional por padrão; "municipal" mantém o endpoint antigo da prefeitura.
    const rota = n.tipo === "nfe" ? "nfe" : (fcfg.padrao_nfse === "municipal" ? "nfse" : "nfsen");

    if (body.acao === "emitir") {
      if (n.status === "autorizada" || n.status === "processando") return json({ erro: "Nota já enviada." }, 400);
      if(!p) return json({erro:'Cliente da nota não encontrado nesta empresa.'},400);
      if(![11,14].includes(so(p.documento??p.cnpj??p.cpf).length)) return json({erro:'Cliente sem CPF/CNPJ válido.'},400);
      if(Number(n.valor)<=0 || !Array.isArray(n.itens) || !n.itens.length) return json({erro:'Nota sem itens ou valor válido.'},400);
      if(n.tipo==='nfe' && n.itens.some((i:Any)=>!/^\d{8}$/.test(i.ncm??'') || !/^\d{4}$/.test(i.cfop??regua?.nfe_config?.cfop_padrao??''))) return json({erro:'Informe NCM e CFOP válidos para todos os produtos.'},400);
      if(n.tipo==='nfe' && (!p.endereco || !p.bairro || !p.cidade || !p.uf || so(p.cep).length!==8)) return json({erro:'Complete o endereço do destinatário.'},400);
      const fc=regua?.fiscal_config??{};
      if(n.tipo==='nfse' && (!fc.inscricao_municipal || !fc.codigo_municipio || !(n.itens.some((i:Any)=>i.lc116)||fc.item_lista_servico) || fc.aliquota===undefined || fc.aliquota==='')) return json({erro:'Complete inscrição municipal, município, LC 116 e alíquota ISS na configuração fiscal.'},400);
      if(rota==='nfsen' && !/^\d{6}$/.test(so((n.itens.find((i:Any)=>i.lc116)?.lc116)||fc.item_lista_servico))) return json({erro:'No padrão Nacional o código do serviço precisa ter 6 dígitos (ex.: 010801).'},400);
      let corpo: Any;
      try { corpo = n.tipo === 'nfe' ? corpoNfe(n, emp ?? {}, p, regua?.nfe_config ?? {}) : rota === 'nfsen' ? await corpoNfsen(n, emp ?? {}, p, fc) : corpoNfse(n, emp ?? {}, p, fc); }
      catch (e) { return json({ erro: (e as Error).message }, 400); }
      const {data:ref,error:reservaError}=await admin.rpc('fiscal_motor_reservar',{p_id:n.id,p_ambiente:regua?.fiscal_ambiente??'homologacao'});
      if(reservaError) return json({erro:reservaError.message},409);
      let r: Response;
      try { r = await fetch(`${base}/v2/${rota}?ref=${ref}`, { method: "POST", headers: auth, body: JSON.stringify(corpo) }); }
      catch { return json({erro:'Resposta fiscal indisponível. A nota permanece em processamento; consulte antes de tentar novamente.'},502); }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const detalhe = [j.mensagem, ...(Array.isArray(j.erros) ? j.erros.map((e: Any) => [e.codigo, e.mensagem, e.correcao].filter(Boolean).join(" - ")) : [])].filter(Boolean).join(" | ");
        const msg = `Focus NFe (${r.status}): ${detalhe || j.codigo || "rejeição sem detalhes"}`;
        await admin.from("notas_fiscais").update({ status: "erro", erro: msg, ref }).eq("id", n.id);
        return json({ erro: msg }, 400);
      }
      await admin.from("notas_fiscais").update({ status: "processando", ref, erro: null, emitida_em: null }).eq("id", n.id);
      return json({ ok: true, status: "processando" });
    }

    if (body.acao === "consultar") {
      if(n.ambiente && n.ambiente !== regua?.fiscal_ambiente) return json({erro:"Consulte esta nota no ambiente em que foi emitida."},400);
      if (!n.ref) return json({ erro: "Nota ainda não enviada." }, 400);
      const r = await fetch(`${base}/v2/${rota}/${n.ref}?completa=0`, { headers: auth });
      const j = await r.json().catch(() => ({}));
      if(!r.ok) return json({erro:j.mensagem??"Não foi possível consultar a nota."},400);
      const up: Any = {};
      if (j.status === "autorizado") {
        Object.assign(up, {
          status: "autorizada", erro: null, emitida_em: new Date().toISOString(), numero: j.numero ?? null, serie: j.serie ?? null, chave: j.chave_nfe ?? null,
          pdf_url: j.caminho_danfe ? `${base}${j.caminho_danfe}` : (j.url_danfse ?? j.url ?? null),
          xml_url: j.caminho_xml_nota_fiscal ? `${base}${j.caminho_xml_nota_fiscal}` : null,
        });
      } else if (j.status === "cancelado") up.status = "cancelada";
      else if (String(j.status ?? "").startsWith("erro") || j.status === "denegado") {
        up.status = "erro"; up.erro = j.mensagem_sefaz ?? (j.erros ?? []).map((e: Any) => e.mensagem).join("; ") ?? j.mensagem ?? "Erro na autorização";
      }
      if (Object.keys(up).length) await admin.from("notas_fiscais").update(up).eq("id", n.id);
      return json({ ok: true, status: up.status ?? n.status, mensagem: j.mensagem ?? null });
    }

    if (body.acao === "cancelar") {
      if(n.status!=="autorizada") return json({erro:"Somente uma nota autorizada pode ser cancelada."},400);
      if(n.ambiente && n.ambiente!==regua?.fiscal_ambiente) return json({erro:"O ambiente da nota não pode mudar."},400);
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
