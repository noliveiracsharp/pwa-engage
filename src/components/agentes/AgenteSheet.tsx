import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Copy, FlaskConical, KeyRound, Loader2, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CampoInfo } from "@/components/ui/campo-info";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { DiagnosticoConteudo, SeloDiagnostico } from "@/components/agentes/DiagnosticoConteudo";
import { ManutencaoSheet, type OsInicial } from "@/components/manutencoes/ManutencaoSheet";
import type { Perms } from "@/hooks/usePagePermissions";
import { supabase } from "@/integrations/supabase/client";
import { despacharComandoAgente } from "@/lib/agentes.functions";
import {
  ajustarChaves, comandosInstalacao, lerPortas, mensagemFalhaDespacho, normalizarEquipamentos, normalizarServicos, ROTULO_SAUDE,
  ROTULO_SISTEMA, statusAgente, validarAgente, type EquipamentoEsperado, type ServicoMonitorado, type SistemaAgente,
} from "@/lib/agentes";
import { rpcAgente, useAtualizarAgentes, useDiagnosticos } from "@/lib/agentes-painel";
import { useAudit } from "@/lib/audit";
import { rowId } from "@/lib/crud";
import { origemPublica } from "@/lib/dominio-publico";
import type { Row } from "@/lib/row";

type EquipForm = Omit<EquipamentoEsperado, "portas"> & { portas: string };
const quando = (v: unknown) => (v ? new Date(String(v)).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const SISTEMAS = (Object.keys(ROTULO_SISTEMA) as SistemaAgente[]).map((value) => ({ value, label: ROTULO_SISTEMA[value] }));

function Copiavel({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="space-y-1.5">
      <Label>{rotulo}</Label>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <code className="overflow-x-auto rounded-md border bg-muted/50 px-3 py-2 text-xs whitespace-nowrap">{valor}</code>
        <Button type="button" variant="outline" size="icon" aria-label={`Copiar ${rotulo}`} onClick={() => void navigator.clipboard.writeText(valor).then(() => toast.success("Copiado"))}><Copy className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

/** Cadastro e acompanhamento de um agente: dados, serviços com as duas chaves de auto-cura, equipamentos, instalação e diagnósticos. */
export function AgenteSheet({ open, onOpenChange, record, perms, clientes, onCreated }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  record: Row | null;
  perms: Perms;
  clientes: Row[];
  onCreated: (id: string) => void;
}) {
  const qc = useQueryClient();
  const { empresaId } = useAudit();
  const despachar = useServerFn(despacharComandoAgente);
  const atualizar = useAtualizarAgentes();
  const id = record ? String(rowId(record) ?? "") : "";
  const podeSalvar = record ? perms.canUpdate : perms.canCreate;

  const [aba, setAba] = useState("dados");
  const [f, setF] = useState({ nome: "", condominio_id: "", sistema_operacional: "windows", ativo: true });
  const [servicos, setServicos] = useState<ServicoMonitorado[]>([]);
  const [equipamentos, setEquipamentos] = useState<EquipForm[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [chave, setChave] = useState("");
  const [ocupado, setOcupado] = useState("");
  const [vendo, setVendo] = useState("");
  const [os, setOs] = useState<OsInicial | null>(null);
  const anterior = useRef({ open: false, id: "" });

  // Carrega o cadastro ao abrir ou trocar de agente; atualizações em segundo plano não apagam o que está sendo digitado.
  useEffect(() => {
    const antes = anterior.current;
    anterior.current = { open, id };
    if (!open) { setChave(""); setVendo(""); return; }
    // Agente recém-cadastrado: segue direto para a instalação, onde a chave é gerada.
    setAba(antes.open && !antes.id && id ? "instalacao" : "dados");
    setF({
      nome: String(record?.["nome"] ?? ""), condominio_id: String(record?.["condominio_id"] ?? ""),
      sistema_operacional: String(record?.["sistema_operacional"] ?? "windows"), ativo: record ? record["ativo"] !== false : true,
    });
    setServicos(normalizarServicos(record?.["servicos_monitorados"]));
    setEquipamentos(normalizarEquipamentos(record?.["equipamentos_esperados"]).map((e) => ({ ...e, portas: e.portas.join(", ") })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  const { data: diagnosticos = [], isLoading: lendoDiag } = useDiagnosticos({ dispositivo: id }, open && !!id);
  const vendoDiag = diagnosticos.find((d) => d.id === vendo);
  const situacao = record ? statusAgente({ ativo: record["ativo"] !== false, temToken: !!record["token_prefix"], ultimoHeartbeat: (record["ultimo_heartbeat"] as string | null) ?? null }) : "pendente";
  const opcoesClientes = useMemo(() => clientes.map((c) => ({
    value: String(rowId(c)), label: String(c["nome_fantasia"] || c["nome"] || c["razao_social"] || "Sem nome"), keywords: [String(c["cnpj_cpf"] ?? "")],
  })), [clientes]);
  const instalacao = chave ? comandosInstalacao(origemPublica(), chave) : null;

  async function salvar() {
    const equip: EquipamentoEsperado[] = equipamentos.map((e) => ({ nome: e.nome.trim() || e.ip.trim(), ip: e.ip.trim(), mac: e.mac.trim(), portas: lerPortas(e.portas) }));
    const svc = servicos.map((s) => ({ ...s, nome_tecnico: s.nome_tecnico.trim(), apelido: s.apelido.trim() || s.nome_tecnico.trim() }));
    const pendencia = validarAgente({ nome: f.nome, condominio_id: f.condominio_id, servicos: svc, equipamentos: equip });
    if (pendencia) { toast.error(pendencia); return; }
    const valores = {
      nome: f.nome.trim(), condominio_id: f.condominio_id, sistema_operacional: f.sistema_operacional, ativo: f.ativo,
      servicos_monitorados: svc, equipamentos_esperados: equip,
    };
    setSalvando(true);
    try {
      if (record) {
        const { error } = await supabase.from("agente_dispositivos").update(valores as never).eq("id", id as never);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("agente_dispositivos").insert({ ...valores, empresa_id: empresaId } as never).select("id").single();
        if (error) throw error;
        onCreated(String((data as { id?: string } | null)?.id ?? ""));
      }
      toast.success(record ? "Agente salvo." : "Agente cadastrado. Gere a chave para instalar no servidor.");
      await qc.invalidateQueries({ queryKey: ["table", "agente_dispositivos"] });
    } catch (e) {
      toast.error((e as { message?: string })?.message || "Não foi possível salvar o agente.");
    } finally {
      setSalvando(false);
    }
  }

  async function gerarChave() {
    if (record?.["token_prefix"] && !(await confirmar({
      title: "Trocar a chave do agente?", confirmText: "Trocar chave", destructive: true,
      description: "A chave atual deixa de valer na hora: o agente instalado para de se comunicar até ser reinstalado com a nova chave.",
    }))) return;
    setOcupado("chave");
    const { data, error } = await rpcAgente("agente_token_gerar", { p_dispositivo: id });
    setOcupado("");
    if (error) { toast.error(error.message); return; }
    setChave(String(data ?? ""));
    await atualizar();
  }

  async function executar(simulado: boolean) {
    if (ocupado) return;
    setOcupado(simulado ? "simular" : "executar");
    try {
      const { data, error } = await rpcAgente("agente_diagnostico_criar", { p_dispositivo: id, p_origem: "painel", p_atendimento: null, p_simulado: simulado, p_iniciar: true });
      if (error) { toast.error(error.message); return; }
      const r = (data ?? {}) as { diagnostico_id?: string; comando_id?: string | null };
      const envio = await despachar({ data: { comandoId: String(r.comando_id ?? "") } });
      if (!envio.ok) toast.error(mensagemFalhaDespacho(envio.erro));
      await atualizar();
      if (r.diagnostico_id) setVendo(r.diagnostico_id);
    } catch {
      toast.error("Não foi possível iniciar o diagnóstico. Nada foi repetido automaticamente.");
      await atualizar();
    } finally {
      setOcupado("");
    }
  }

  const mudaServico = (i: number, novo: ServicoMonitorado) => setServicos((l) => l.map((s, j) => (j === i ? novo : s)));
  const mudaEquip = (i: number, novo: Partial<EquipForm>) => setEquipamentos((l) => l.map((e, j) => (j === i ? { ...e, ...novo } : e)));

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="flex w-full flex-col gap-0 p-0">
          <SheetHeader className="border-b p-4">
            <SheetTitle>{record ? String(record["nome"] ?? "Agente") : "Novo agente"}</SheetTitle>
            <SheetDescription>Programa instalado no servidor do condomínio para diagnosticar e restaurar serviços sem acesso remoto.</SheetDescription>
          </SheetHeader>
          <Tabs value={aba} onValueChange={setAba} className="flex min-h-0 flex-1 flex-col">
            <div className="overflow-x-auto border-b px-4 py-2">
              <TabsList>
                <TabsTrigger value="dados">Dados</TabsTrigger>
                <TabsTrigger value="servicos">Serviços ({servicos.length})</TabsTrigger>
                <TabsTrigger value="equipamentos">Equipamentos ({equipamentos.length})</TabsTrigger>
                {record && <TabsTrigger value="instalacao">Instalação</TabsTrigger>}
                {record && <TabsTrigger value="diagnosticos">Diagnósticos</TabsTrigger>}
              </TabsList>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <TabsContent value="dados" className="mt-0 grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="ag-nome">Nome do agente *</Label>
                  <Input id="ag-nome" value={f.nome} maxLength={120} placeholder="Ex.: Servidor da portaria" onChange={(e) => setF({ ...f, nome: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ag-cond">Condomínio atendido *</Label>
                  <SearchSelect id="ag-cond" value={f.condominio_id} onChange={(v) => setF({ ...f, condominio_id: v })} options={opcoesClientes} allowClear={false} placeholder="Escolha o cliente" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ag-so">Sistema do servidor</Label>
                  <SearchSelect id="ag-so" value={f.sistema_operacional} onChange={(v) => setF({ ...f, sistema_operacional: v || "windows" })} options={SISTEMAS} allowClear={false} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-lg border p-3 sm:col-span-2">
                  <div className="flex min-w-0 items-center gap-1">
                    <Label htmlFor="ag-ativo">Agente ativo</Label>
                    <CampoInfo rotulo="Agente ativo">Desligado, o agente deixa de aceitar diagnósticos e reinícios, e os links já enviados param de funcionar. O histórico é mantido.</CampoInfo>
                  </div>
                  <Switch id="ag-ativo" checked={f.ativo} onCheckedChange={(ativo) => setF({ ...f, ativo })} />
                </div>
              </TabsContent>

              <TabsContent value="servicos" className="mt-0 space-y-3">
                <p className="text-sm text-muted-foreground">Serviços do servidor que o diagnóstico confere. Cada um tem duas chaves: se a equipe pode reiniciar pelo painel e se o cliente pode reiniciar pelo link. Serviços sensíveis, como o banco de dados, devem ficar só com a equipe.</p>
                {servicos.map((s, i) => (
                  <div key={i} className="space-y-3 rounded-lg border p-3">
                    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                      <div className="space-y-1.5">
                        <Label htmlFor={`sv-nome-${i}`}>Nome técnico *</Label>
                        <Input id={`sv-nome-${i}`} value={s.nome_tecnico} maxLength={200} placeholder="Ex.: W3SVC" onChange={(e) => mudaServico(i, { ...s, nome_tecnico: e.target.value })} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`sv-apelido-${i}`}>Nome exibido</Label>
                        <Input id={`sv-apelido-${i}`} value={s.apelido === s.nome_tecnico ? "" : s.apelido} maxLength={200} placeholder="Ex.: Leitor facial" onChange={(e) => mudaServico(i, { ...s, apelido: e.target.value })} />
                      </div>
                      <Button type="button" variant="ghost" size="icon" className="self-end text-destructive" aria-label={`Remover serviço ${s.apelido || s.nome_tecnico || i + 1}`} onClick={() => setServicos((l) => l.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2 text-sm">
                        Equipe pode reiniciar pelo painel
                        <Switch checked={s.permitir_autocura_painel} onCheckedChange={(v) => mudaServico(i, ajustarChaves(s, "painel", v))} />
                      </label>
                      <label className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2 text-sm">
                        Cliente pode reiniciar pelo link
                        <Switch checked={s.permitir_autocura_publica} onCheckedChange={(v) => mudaServico(i, ajustarChaves(s, "publica", v))} />
                      </label>
                    </div>
                  </div>
                ))}
                <Button type="button" variant="outline" onClick={() => setServicos((l) => [...l, { nome_tecnico: "", apelido: "", permitir_autocura_painel: false, permitir_autocura_publica: false }])}><Plus className="mr-1 h-4 w-4" /> Adicionar serviço</Button>
              </TabsContent>

              <TabsContent value="equipamentos" className="mt-0 space-y-3">
                <p className="text-sm text-muted-foreground">Equipamentos da rede local que devem responder (leitores faciais, câmeras, controladoras). O diagnóstico avisa quando algum estiver sem comunicação.</p>
                {equipamentos.map((e, i) => (
                  <div key={i} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
                    <div className="space-y-1.5"><Label htmlFor={`eq-nome-${i}`}>Nome</Label><Input id={`eq-nome-${i}`} value={e.nome === e.ip ? "" : e.nome} maxLength={200} placeholder="Ex.: Facial Portão 1" onChange={(ev) => mudaEquip(i, { nome: ev.target.value })} /></div>
                    <div className="space-y-1.5"><Label htmlFor={`eq-ip-${i}`}>IP *</Label><Input id={`eq-ip-${i}`} value={e.ip} inputMode="decimal" maxLength={15} placeholder="192.168.1.50" onChange={(ev) => mudaEquip(i, { ip: ev.target.value })} /></div>
                    <div className="space-y-1.5"><Label htmlFor={`eq-mac-${i}`}>MAC</Label><Input id={`eq-mac-${i}`} value={e.mac} maxLength={17} placeholder="AA:BB:CC:11:22:33" onChange={(ev) => mudaEquip(i, { mac: ev.target.value })} /></div>
                    <div className="space-y-1.5"><Label htmlFor={`eq-portas-${i}`}>Portas</Label><Input id={`eq-portas-${i}`} value={e.portas} maxLength={120} placeholder="80, 443" onChange={(ev) => mudaEquip(i, { portas: ev.target.value })} /></div>
                    <Button type="button" variant="ghost" size="icon" className="self-end text-destructive" aria-label={`Remover equipamento ${e.nome || e.ip || i + 1}`} onClick={() => setEquipamentos((l) => l.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                ))}
                <Button type="button" variant="outline" onClick={() => setEquipamentos((l) => [...l, { nome: "", ip: "", mac: "", portas: "" }])}><Plus className="mr-1 h-4 w-4" /> Adicionar equipamento</Button>
              </TabsContent>

              {record && (
                <TabsContent value="instalacao" className="mt-0 space-y-4">
                  <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                    <div><dt className="text-xs text-muted-foreground">Chave</dt><dd className="font-medium">{record["token_prefix"] ? `${String(record["token_prefix"])}…` : "Não gerada"}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Gerada em</dt><dd className="font-medium">{quando(record["token_gerado_em"])}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Último sinal</dt><dd className="font-medium">{quando(record["ultimo_heartbeat"])}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Versão</dt><dd className="font-medium">{String(record["versao_agente"] ?? "—")}</dd></div>
                  </dl>
                  {perms.canUpdate ? (
                    <Button type="button" variant="outline" disabled={ocupado === "chave"} onClick={() => void gerarChave()}>
                      {ocupado === "chave" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <KeyRound className="mr-2 h-4 w-4" />} {record["token_prefix"] ? "Trocar chave" : "Gerar chave de instalação"}
                    </Button>
                  ) : <p className="text-sm text-muted-foreground">Seu perfil não pode gerar a chave deste agente.</p>}
                  {instalacao && (
                    <div className="space-y-3 rounded-lg border border-warning/50 bg-warning/10 p-3">
                      <p className="text-sm font-medium text-warning-foreground">Copie agora: a chave completa aparece só desta vez e não fica guardada no sistema.</p>
                      <Copiavel rotulo="Chave do agente" valor={chave} />
                      <Copiavel rotulo="Instalar no Windows" valor={instalacao.windows} />
                      <Copiavel rotulo="Instalar no Linux" valor={instalacao.linux} />
                    </div>
                  )}
                </TabsContent>
              )}

              {record && (
                <TabsContent value="diagnosticos" className="mt-0 space-y-4">
                  <div className="grid gap-2 sm:flex sm:flex-wrap">
                    <Button type="button" disabled={!!ocupado || situacao !== "online"} onClick={() => void executar(false)}>
                      {ocupado === "executar" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />} Executar diagnóstico
                    </Button>
                    <Button type="button" variant="outline" disabled={!!ocupado || record["ativo"] === false} onClick={() => void executar(true)}>
                      {ocupado === "simular" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FlaskConical className="mr-2 h-4 w-4" />} Executar simulação
                    </Button>
                  </div>
                  {situacao !== "online" && <p className="text-xs text-muted-foreground">O diagnóstico de verdade só pode ser executado com o agente online. A simulação usa dados de exemplo e fica sempre identificada.</p>}
                  {lendoDiag ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
                    : diagnosticos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum diagnóstico registrado para este agente.</p> : (
                      <ul className="divide-y rounded-lg border bg-card">
                        {diagnosticos.map((d) => (
                          <li key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2"><SeloDiagnostico d={d} />{d.resumo_saude && <span className="text-xs font-medium">{ROTULO_SAUDE[d.resumo_saude]}</span>}</div>
                              <p className="truncate text-xs text-muted-foreground">{quando(d.created_at)} · {d.origem === "painel" ? "Pela equipe" : d.origem === "link_cliente" ? (d.atendimento_id ? "Link enviado pelo atendimento" : "Link do cliente") : "Automático"}</p>
                            </div>
                            <Button type="button" size="sm" variant="outline" onClick={() => setVendo(d.id)}>Ver</Button>
                          </li>
                        ))}
                      </ul>
                    )}
                </TabsContent>
              )}
            </div>
          </Tabs>
          <div className="flex justify-end gap-2 border-t p-4">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button onClick={() => void salvar()} disabled={salvando || !podeSalvar}>{salvando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Salvar</Button>
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={!!vendoDiag} onOpenChange={(o) => !o && setVendo("")}>
        <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 p-0">
          <DialogHeader className="border-b p-4 pr-12">
            <DialogTitle>Diagnóstico</DialogTitle>
            <DialogDescription>{String(record?.["nome"] ?? "Agente")}</DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-4">
            {vendoDiag && <DiagnosticoConteudo diagnostico={vendoDiag} agente={record ?? undefined} podeReiniciar={perms.canUpdate} onAbrirOs={(inicial) => { setVendo(""); setOs(inicial); }} />}
          </div>
        </DialogContent>
      </Dialog>

      <ManutencaoSheet open={!!os} onOpenChange={(o) => !o && setOs(null)} record={null} inicial={os ?? undefined} />
    </>
  );
}
