import { DOMINIO_OFICIAL } from "@/lib/dominio-publico";
import { useEffect, useMemo, useState } from "react";
import { Eye, Loader2, Play, Plus, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { lerTabela } from "@/lib/procedures-lista";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEmpresaAtiva } from "@/hooks/useEmpresaAtiva";
import { EXEMPLO_EMAIL, montarEmailCobrancaHtml, ETAPAS_PADRAO, MODELO_EMAIL_ASSUNTO_PADRAO, MODELO_WHATSAPP_PADRAO, rotuloEtapa, type Canal, type Etapa } from "@/lib/regua-cobranca";
import { useAuth } from "@/hooks/useAuth";
import { BannersEmailButton, useBannersEmail } from "@/components/layout/BannersEmail";
import { escolherBanner } from "@/lib/regua-cobranca";
import { text } from "@/lib/crud";
import { AuditoriaCobranca } from "./AuditoriaCobranca";

const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const PADRAO = {
  ativo: false, canais: ["whatsapp", "email"] as Canal[], hora_disparo: 9, dias_semana: [1, 2, 3, 4, 5] as number[], etapas: ETAPAS_PADRAO as Etapa[],
  boleto_modo: "nao", boleto_dias_antes: 5, boleto_dia_mes: 1, nota_modo: "nao",
  modelo_whatsapp: MODELO_WHATSAPP_PADRAO, modelo_email_assunto: MODELO_EMAIL_ASSUNTO_PADRAO, link_base: DOMINIO_OFICIAL,
  email_modo: "sistema", smtp_host: "", smtp_porta: 465, smtp_usuario: "", remetente_nome: "", remetente_email: "", responder_para: "",
  fiscal_ambiente: "homologacao", fiscal_tipo: "nfse", fiscal_config: {} as any,
};
type Cfg = typeof PADRAO & { atualizado_em?: string; ultima_execucao?: string };

async function chamar(acao: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke("cobranca-regua", { body: { acao, ...extra } });
  if (error) {
    let msg = error.message;
    try { const ctx = (error as { context?: Response }).context; if (ctx) msg = ((await ctx.json()) as { erro?: string }).erro ?? msg; } catch { /* */ }
    if (/Failed to send|404/i.test(msg)) msg = 'Motor da régua não instalado. Publique a função "cobranca-regua".';
    throw new Error(msg);
  }
  if ((data as { erro?: string })?.erro) throw new Error((data as { erro: string }).erro);
  return data as { log?: string[] };
}

export function ReguaCobranca({ canEdit }: { canEdit: boolean }) {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [empresaId, setEmpresaId] = useState<string | null>(null);
  const [segredos, setSegredos] = useState({ tem_smtp: false, tem_fiscal: false });
  const [senha, setSenha] = useState("");
  const [tokenHom, setTokenHom] = useState("");
  const [tokenProd, setTokenProd] = useState("");
  const [tokens, setTokens] = useState({ homologacao: false, producao: false });
  const [salvando, setSalvando] = useState(false);
  const [rodando, setRodando] = useState(false);
  const [semScript, setSemScript] = useState(false);
  const empresaAtiva = useEmpresaAtiva();
  const [previa, setPrevia] = useState(false);
  const { empresa: empresaRow } = useAuth();
  const banners = useBannersEmail(empresaId);
  const htmlPrevia = useMemo(() => {
    const e = (empresaRow ?? {}) as Record<string, unknown>;
    const s = (k: string) => (e[k] ? String(e[k]) : null);
    return montarEmailCobrancaHtml({
      ...EXEMPLO_EMAIL, empresaNome: empresaAtiva.nome ?? "", logo: empresaAtiva.logo, cor: empresaAtiva.claro ?? "",
      vencimento: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), link: "#",
      documento: s("cnpj_cpf"), endereco: s("endereco"), telefone: s("telefone1"),
      emailContato: cfg?.remetente_email || cfg?.responder_para || null, site: empresaAtiva.site || null,
      banner: escolherBanner(banners.data?.rows ?? [], "cobranca"),
    });
  }, [banners.data, empresaAtiva.nome, empresaAtiva.logo, empresaAtiva.claro, empresaAtiva.site, empresaRow, cfg?.responder_para, cfg?.remetente_email]);

  useEffect(() => {
    void (async () => {
      const { data: emp, error } = await supabase.rpc("cobranca_minha_empresa" as never);
      if (error) { setSemScript(true); return; }
      setEmpresaId(emp as unknown as string);
      const { data } = await lerTabela("cobranca_regua", (q) => q.maybeSingle());
      setCfg({ ...PADRAO, ...((data as unknown as Partial<Cfg>) ?? {}) });
      const { data: s } = await supabase.rpc("cobranca_segredos_resumo" as never);
      if (s) setSegredos(s as never);
      const { data: tk } = await supabase.rpc("cobranca_tokens_fiscais_resumo" as never);
      if (tk) setTokens(tk as never);
    })();
  }, []);

  if (semScript) return <p className="text-muted-foreground text-sm">Rode o script da régua de cobrança no banco para liberar esta tela.</p>;
  if (!cfg) return <Loader2 className="mx-auto h-5 w-5 animate-spin" />;

  const set = (k: keyof Cfg, v: unknown) => setCfg((c) => ({ ...c!, [k]: v }));
  const setFc = (k: string, v: unknown) => setCfg((c) => ({ ...c!, fiscal_config: { ...(c!.fiscal_config ?? {}), [k]: v } }));
  const etapas: Etapa[] = cfg.etapas ?? [];
  const setEtapa = (i: number, p: Partial<Etapa>) => set("etapas", etapas.map((e, j) => (j === i ? { ...e, ...p } : e)));
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  const salvar = async () => {
    if (!empresaId) return;
    setSalvando(true);
    const { atualizado_em: _a, ultima_execucao: _u, ...resto } = cfg;
    const etapasOrd = [...etapas].sort((a, b) => a.dias - b.dias);
    const { error } = await supabase.from("cobranca_regua" as never).upsert({ ...resto, etapas: etapasOrd, empresa_id: empresaId, atualizado_em: new Date().toISOString() } as never);
    if (!error && (tokenHom || tokenProd)) {
      const r = await supabase.rpc("cobranca_salvar_tokens_fiscais" as never, { p_homologacao: tokenHom, p_producao: tokenProd } as never);
      if (r.error) { setSalvando(false); toast.error("Configuração salva, mas os tokens não foram gravados. Rode o script de tokens fiscais no banco."); return; }
      setTokens((t) => ({ homologacao: t.homologacao || !!tokenHom, producao: t.producao || !!tokenProd })); setTokenHom(""); setTokenProd("");
    }
    setSalvando(false);
    if (error) { toast.error("Não foi possível salvar a régua."); return; }
    set("etapas", etapasOrd);
    toast.success("Régua de cobrança salva.");
  };

  const executar = async () => {
    setRodando(true);
    try { const r = await chamar("executar"); toast.success(r.log?.length ? `Pronto: ${r.log.length} ação(ões).` : "Nada a enviar hoje."); }
    catch (e) { toast.error((e as Error).message); }
    setRodando(false);
  };
  const testarEmail = async () => {
    const { data: me } = await supabase.auth.getUser();
    const para = me.user?.email ?? "";
    if (!para) return void toast.error("Não encontramos o seu e-mail para receber o teste.");
    try { await chamar("testar_email", { para }); toast.success(`E-mail de teste enviado para ${para}.`); } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <Tabs defaultValue="regua" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList>
          <TabsTrigger value="regua">Régua</TabsTrigger>
          <TabsTrigger value="emissao">Boleto e nota</TabsTrigger>
          <TabsTrigger value="email">E-mail</TabsTrigger>
          <TabsTrigger value="auditoria">Auditoria de leitura</TabsTrigger>
        </TabsList>
        <div className="flex gap-2 max-sm:w-full max-sm:flex-wrap max-sm:*:min-h-10 max-sm:*:shrink-0 max-sm:*:grow">
          <BannersEmailButton empresaId={empresaId} cor={empresaAtiva.claro ?? ""} canEdit={canEdit} />
          <Button variant="outline" disabled={rodando} onClick={executar}>{rodando ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Play className="mr-1 h-4 w-4" />}Executar agora</Button>
          {canEdit && <Button disabled={salvando} onClick={salvar}>{salvando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Salvar</Button>}
        </div>
      </div>

      <TabsContent value="regua" className="space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-base">Disparo automático</CardTitle><CardDescription>O sistema confere os títulos a receber todos os dias no horário escolhido.</CardDescription></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-center gap-3 sm:col-span-2"><Switch checked={cfg.ativo} onCheckedChange={(v) => set("ativo", v)} /><Label>Régua ligada</Label></div>
            <div className="space-y-2">
              <Label>Canais da empresa</Label>
              <div className="flex gap-4">
                {(["whatsapp", "email"] as Canal[]).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-sm"><Checkbox checked={cfg.canais.includes(c)} onCheckedChange={() => set("canais", toggle(cfg.canais, c))} />{c === "whatsapp" ? "WhatsApp" : "E-mail"}</label>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">Cada cliente pode ter a própria preferência no cadastro dele.</p>
            </div>
            <div className="space-y-1">
              <Label>Horário do disparo</Label>
              <Select value={String(cfg.hora_disparo)} onValueChange={(v) => set("hora_disparo", Number(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Array.from({ length: 24 }, (_, h) => <SelectItem key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Dias da semana</Label>
              <div className="flex flex-wrap gap-3">
                {SEMANA.map((d, i) => <label key={d} className="flex items-center gap-1.5 text-sm"><Checkbox checked={cfg.dias_semana.includes(i)} onCheckedChange={() => set("dias_semana", toggle(cfg.dias_semana, i))} />{d}</label>)}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div><CardTitle className="text-base">Etapas da régua</CardTitle><CardDescription>Negativo = antes de vencer, 0 = no dia, positivo = em atraso.</CardDescription></div>
            <Button size="sm" variant="outline" onClick={() => set("etapas", [...etapas, { dias: 1, canais: ["whatsapp"], ativo: true }])}><Plus className="mr-1 h-4 w-4" />Etapa</Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {etapas.map((e, i) => (
              <div key={i} className="flex flex-wrap items-center gap-3 rounded-lg border p-2">
                <Switch checked={e.ativo} onCheckedChange={(v) => setEtapa(i, { ativo: v })} />
                <Input type="number" className="w-20" value={e.dias} onChange={(ev) => setEtapa(i, { dias: Number(ev.target.value) })} />
                <span className="text-muted-foreground w-44 text-sm">{rotuloEtapa(e.dias)}</span>
                {(["whatsapp", "email"] as Canal[]).map((c) => (
                  <label key={c} className="flex items-center gap-1.5 text-sm"><Checkbox checked={e.canais.includes(c)} onCheckedChange={() => setEtapa(i, { canais: toggle(e.canais, c) })} />{c === "whatsapp" ? "WhatsApp" : "E-mail"}</label>
                ))}
                <Button size="icon" variant="ghost" className="ml-auto" onClick={() => set("etapas", etapas.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Mensagens</CardTitle><CardDescription>Variáveis: {"{cliente} {empresa} {descricao} {valor} {vencimento} {aviso} {link}"}</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1"><Label>WhatsApp</Label><Textarea rows={6} value={cfg.modelo_whatsapp ?? ""} onChange={(e) => set("modelo_whatsapp", e.target.value)} /></div>
            <div className="space-y-1"><Label>Assunto do e-mail</Label><Input value={cfg.modelo_email_assunto ?? ""} onChange={(e) => set("modelo_email_assunto", e.target.value)} /></div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="emissao" className="space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-base">Boleto automático</CardTitle><CardDescription>Usa a conta bancária com integração escolhida em cada título.</CardDescription></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Quando emitir</Label>
              <Select value={cfg.boleto_modo} onValueChange={(v) => set("boleto_modo", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="nao">Não emitir automaticamente</SelectItem>
                  <SelectItem value="dias_antes">Alguns dias antes do vencimento</SelectItem>
                  <SelectItem value="dia_mes">Em um dia fixo do mês</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {cfg.boleto_modo === "dias_antes" && <div className="space-y-1"><Label>Dias antes do vencimento</Label><Input type="number" min={0} value={cfg.boleto_dias_antes} onChange={(e) => set("boleto_dias_antes", Number(e.target.value))} /></div>}
            {cfg.boleto_modo === "dia_mes" && <div className="space-y-1"><Label>Dia do mês (emite o que vence nos próximos 31 dias)</Label><Input type="number" min={1} max={28} value={cfg.boleto_dia_mes} onChange={(e) => set("boleto_dia_mes", Number(e.target.value))} /></div>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Nota fiscal de serviço (Focus NFe)</CardTitle><CardDescription>A nota vai junto no link da fatura enviado ao cliente.</CardDescription></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Quando emitir</Label>
              <Select value={cfg.nota_modo} onValueChange={(v) => set("nota_modo", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="nao">Não emitir automaticamente</SelectItem>
                  <SelectItem value="emissao">Junto com o boleto</SelectItem>
                  <SelectItem value="pagamento">Quando o cliente pagar</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Ambiente ativo</Label>
              <div className="flex items-center gap-3 rounded-md border px-3 py-2">
                <Switch id="amb-prod" checked={cfg.fiscal_ambiente === "producao"} onCheckedChange={(v) => set("fiscal_ambiente", v ? "producao" : "homologacao")} />
                <label htmlFor="amb-prod" className="text-sm">{cfg.fiscal_ambiente === "producao" ? "Produção — notas reais" : "Homologação — notas de teste"}</label>
              </div>
              {cfg.fiscal_ambiente === "producao" ? !tokens.producao && !tokenProd && <p className="text-destructive text-xs">Cadastre o token de Produção.</p> : !tokens.homologacao && !tokenHom && <p className="text-destructive text-xs">Cadastre o token de Homologação.</p>}
            </div>
            <div className="space-y-1"><Label>Token de Homologação {tokens.homologacao && <Badge variant="secondary" className="ml-1">cadastrado</Badge>}{cfg.fiscal_ambiente !== "producao" && <Badge className="ml-1">ativo</Badge>}</Label><Input type="password" autoComplete="off" placeholder={tokens.homologacao ? "•••••• (deixe em branco para manter)" : "Cole o token de homologação"} value={tokenHom} onChange={(e) => setTokenHom(e.target.value)} /></div>
            <div className="space-y-1"><Label>Token de Produção {tokens.producao && <Badge variant="secondary" className="ml-1">cadastrado</Badge>}{cfg.fiscal_ambiente === "producao" && <Badge className="ml-1">ativo</Badge>}</Label><Input type="password" autoComplete="off" placeholder={tokens.producao ? "•••••• (deixe em branco para manter)" : "Cole o token de produção"} value={tokenProd} onChange={(e) => setTokenProd(e.target.value)} /></div>
            <div className="space-y-1"><Label>Inscrição municipal</Label><Input value={text(cfg.fiscal_config?.inscricao_municipal)} onChange={(e) => setFc("inscricao_municipal", e.target.value)} /></div>
            <div className="space-y-1"><Label>Código IBGE do município</Label><Input value={text(cfg.fiscal_config?.codigo_municipio)} onChange={(e) => setFc("codigo_municipio", e.target.value)} /></div>
            <div className="space-y-1"><Label>Item da lista de serviço (LC 116)</Label><Input placeholder="ex.: 01.07" value={text(cfg.fiscal_config?.item_lista_servico)} onChange={(e) => setFc("item_lista_servico", e.target.value)} /></div>
            <div className="space-y-1"><Label>Alíquota ISS (%)</Label><Input type="number" step="0.01" value={text(cfg.fiscal_config?.aliquota)} onChange={(e) => setFc("aliquota", e.target.value)} /></div>
            <div className="space-y-1 sm:col-span-2"><Label>Código tributário do município (se a prefeitura exigir)</Label><Input value={text(cfg.fiscal_config?.codigo_tributario_municipio)} onChange={(e) => setFc("codigo_tributario_municipio", e.target.value)} /></div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="email" className="space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-base">Endereço dos links de cobrança</CardTitle><CardDescription>Domínio que abre a fatura (boleto, Pix e nota) quando o cliente clica no link do e-mail ou WhatsApp.</CardDescription></CardHeader>
          <CardContent className="space-y-2">
            <Label htmlFor="link-base">Endereço público do sistema</Label>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <Input id="link-base" value={cfg.link_base ?? ""} disabled={!canEdit} placeholder={DOMINIO_OFICIAL} onChange={(e) => set("link_base", e.target.value.trim())} />
              {canEdit && typeof window !== "undefined" && !/lovable\.app|lovableproject|localhost|id-preview--/.test(window.location.host) && (
                <Button type="button" variant="outline" onClick={() => set("link_base", window.location.origin)}>Usar endereço atual</Button>
              )}
            </div>
            {!/^https:\/\/[^/]+$/.test(String(cfg.link_base ?? "").replace(/\/+$/, "")) || /lovable\.app|localhost|id-preview--/.test(String(cfg.link_base ?? "")) ? (
              <p role="alert" className="text-sm text-destructive">Endereço inválido ou provisório — os links usarão {DOMINIO_OFICIAL}. Informe o domínio oficial começando com https://.</p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">E-mail de envio</CardTitle><CardDescription>O servidor de e-mail (SMTP) agora fica no cadastro da empresa.</CardDescription></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>Para trocar o servidor, a senha ou o remetente, abra <b>Empresas</b>, edite a empresa e use a aba <b>E-mail</b>. A régua de cobrança, as Ofertas e a recuperação de senha usam essa mesma configuração.</p>
            <div><Button variant="outline" onClick={testarEmail}><Send className="mr-1 h-4 w-4" />Enviar e-mail de teste</Button><Button variant="outline" className="ml-2" onClick={() => setPrevia(true)}><Eye className="mr-1 h-4 w-4" />Visualizar modelo</Button>
              <Dialog open={previa} onOpenChange={setPrevia}>
                <DialogContent className="max-w-2xl">
                  <DialogHeader><DialogTitle>Prévia do e-mail de cobrança</DialogTitle></DialogHeader>
                  <p className="text-muted-foreground text-xs">Exemplo com dados fictícios (lembrete 5 dias antes). Os dados reais do cliente e do título entram no envio.</p>
                  <iframe title="Prévia do e-mail" srcDoc={htmlPrevia} sandbox="" className="h-[70vh] w-full rounded-md border" />
                </DialogContent>
              </Dialog></div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="auditoria"><AuditoriaCobranca /></TabsContent>
    </Tabs>
  );
}
