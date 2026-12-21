import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { Ban, Copy, FileDown, Landmark, Loader2, Mail, MessageCircle, RefreshCw } from "lucide-react";
import { abrirPdfBase64, chamarBanco, STATUS_COBRANCA } from "@/lib/banco-api";
import { confirmar } from "@/components/layout/DialogoGlobal";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { rowId, text, useTableRows } from "@/lib/crud";
import { erroFinanceiro } from "@/lib/financeiro-db";
import { formatBRL, formatDate, num } from "@/lib/orcamentos";
import { gerarPixCopiaECola, nomeBanco } from "@/lib/pix";
import { enviarCobrancaDireta, type CanalCobranca } from "@/lib/cobranca-envio";
import { SeletorCanalEmail } from "@/components/email/SeletorCanalEmail";
import { pick, type Row } from "@/lib/row";
import { encargosCobranca, hojeCobranca, pixDinamico, statusCobrancaAtual } from "@/lib/cobranca-atraso";

/** Cobrança de um título a receber: Pix copia e cola + QR, linha digitável/PDF do boleto e envio por WhatsApp. */
export function CobrancaDialog({ titulo, parceiro, onClose, onSaved }: { titulo: Row; parceiro: Row | undefined; onClose: () => void; onSaved: () => void }) {
  const { empresa } = useAuth();
  const { data: contas = [] } = useTableRows("financeiro_contas_bancarias");
  const ativas = useMemo(() => contas.filter((c) => c["ativo"] !== false), [contas]);
  const [contaId, setContaId] = useState(text(titulo["conta_bancaria_id"]));
  const [linha, setLinha] = useState(text(titulo["linha_digitavel"]));
  const [boletoUrl, setBoletoUrl] = useState(text(titulo["boleto_url"]));
  const [qr, setQr] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [enviando, setEnviando] = useState<CanalCobranca | null>(null);
  const [canalEmail, setCanalEmail] = useState("");
  const [ultimoEnvio, setUltimoEnvio] = useState(text(titulo["cobranca_enviada_em"]));
  const travaEnvio = useRef(false);
  const pedidos = useRef<Partial<Record<CanalCobranca, string>>>({});
  const [hoje, setHoje] = useState("");
  const [dadosBanco, setDadosBanco] = useState<Row>({});
  const [avisoBanco, setAvisoBanco] = useState("");
  const consultas = useRef(new Map<string, Promise<Record<string, unknown>>>());
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    const atualizarDia = () => setHoje(hojeCobranca());
    atualizarDia();
    window.addEventListener("focus", atualizarDia);
    document.addEventListener("visibilitychange", atualizarDia);
    return () => { window.removeEventListener("focus", atualizarDia); document.removeEventListener("visibilitychange", atualizarDia); };
  }, []);

  useEffect(() => {
    const padrao = ativas.find((c) => c["padrao"]) ?? ativas[0];
    if (!contaId && padrao) setContaId(text(rowId(padrao)));
  }, [ativas, contaId]);
  const conta = ativas.find((c) => text(rowId(c)) === contaId);
  const tituloAtual = { ...titulo, ...dadosBanco };
  const encargos = encargosCobranca(tituloAtual, conta, hoje);
  const pixSalvo = text(tituloAtual["pix_copia_cola"]);
  const oficial = !["cancelado", "baixado"].includes(text(tituloAtual["cobranca_status"])) && contaId === text(titulo["conta_bancaria_id"]) && pixDinamico(pixSalvo) ? pixSalvo : "";

  const pix = useMemo(() => {
    if (!hoje || encargos.total <= 0) return "";
    if (oficial) return oficial;
    if (!conta?.["chave_pix"]) return "";
    try {
      return gerarPixCopiaECola({
        chave: text(conta["chave_pix"]), nome: text(conta["titular_nome"] || pick(empresa ?? {}, ["razao_social", "nome_fantasia"])),
        cidade: text(conta["cidade"] || pick(empresa ?? {}, ["cidade"])), valor: encargos.total, txid: text(rowId(titulo)).replace(/-/g, "").slice(0, 25),
      });
    } catch { return ""; }
  }, [conta, titulo, empresa, encargos.total, hoje, oficial]);
  useEffect(() => {
    let ativo = true;
    setQr("");
    if (pix) void QRCode.toDataURL(pix, { margin: 1, width: 220 }).then((imagem) => { if (ativo) setQr(imagem); }).catch(() => { if (ativo) setQr(""); });
    return () => { ativo = false; };
  }, [pix]);

  const copiar = (v: string) => { void navigator.clipboard.writeText(v); toast.success("Copiado."); };
  const [statusBanco, setStCob] = useState(text(titulo["cobranca_status"]));
  const stCob = statusCobrancaAtual(statusBanco, tituloAtual, hoje);
  const [banco, setBanco] = useState<string | null>(null);
  const contaRegistrada = contas.find((c) => text(rowId(c)) === text(titulo["conta_bancaria_id"]));
  const idTitulo = text(rowId(titulo));
  const idExterno = text(titulo["cobranca_id_externo"]);
  const apiRegistrada = contaRegistrada?.["api_ativo"] === true;
  useEffect(() => {
    if (!idExterno || !apiRegistrada) return;
    let ativo = true;
    const chave = `${idTitulo}:${idExterno}`;
    let pedido = consultas.current.get(chave);
    if (!pedido) { pedido = chamarBanco<Record<string, unknown>>("consultar", { titulo_id: idTitulo }); consultas.current.set(chave, pedido); }
    setBanco("consultar");
    void pedido.then((r) => {
      if (!ativo) return;
      setDadosBanco(r);
      if (r["linha_digitavel"]) setLinha(text(r["linha_digitavel"]));
      if (r["cobranca_status"]) setStCob(text(r["cobranca_status"]));
      setAvisoBanco("");
      onSavedRef.current();
    }).catch(() => {
      if (ativo) setAvisoBanco("Não foi possível confirmar a situação no banco. O atraso abaixo é calculado pelo vencimento; tente Atualizar situação.");
    }).finally(() => { if (ativo) setBanco(null); });
    return () => { ativo = false; };
  }, [idTitulo, idExterno, apiRegistrada]);
  const acaoBanco = async (acao: "emitir" | "consultar" | "pdf" | "cancelar") => {
    let motivo = "";
    if (acao === "cancelar") { if (!(await confirmar("Cancelar este boleto no banco?"))) return; motivo = "Cancelado pelo emissor"; }
    if (acao === "emitir" && contaId !== text(titulo["conta_bancaria_id"])) { if (!(await salvar())) return; }
    setBanco(acao);
    try {
      const r = await chamarBanco<Record<string, unknown>>(acao, { titulo_id: text(rowId(titulo)), motivo });
      if (acao === "pdf") abrirPdfBase64(text(r["pdf"]));
      else {
        setDadosBanco((anterior) => ({ ...anterior, ...r, ...(acao === "cancelar" ? { cobranca_status: "cancelado" } : {}) }));
        setAvisoBanco("");
        if (r["linha_digitavel"]) setLinha(text(r["linha_digitavel"]));
        setStCob(acao === "cancelar" ? "cancelado" : text(r["cobranca_status"]));
        toast.success(acao === "emitir" ? "Boleto registrado no banco." : acao === "cancelar" ? "Boleto cancelado." : r["status"] === "pago" ? "Boleto pago! Título baixado no financeiro." : "Situação atualizada.");
        onSaved();
      }
    } catch (e) { toast.error((e as Error).message); }
    setBanco(null);
  };
  const salvar = async () => {
    setSalvando(true);
    const upd: Record<string, unknown> = { conta_bancaria_id: contaId || null, linha_digitavel: linha.trim() || null, boleto_url: boletoUrl.trim() || null, pix_copia_cola: pix || null };
    const { error } = await supabase.from("financeiro_titulos").update(upd as never).eq("id", text(rowId(titulo))).eq("empresa_id", text(titulo["empresa_id"]));
    setSalvando(false);
    if (error) { toast.error(erroFinanceiro(error)); return false; }
    onSaved(); return true;
  };
  const enviar = async (canal: CanalCobranca) => {
    if (travaEnvio.current) return;
    if (!pix && !linha.trim()) return void toast.error("Informe a chave Pix da conta ou a linha digitável do boleto.");
    travaEnvio.current = true;
    setEnviando(canal);
    try {
      if (!(await salvar())) return;
      const pedidoId = pedidos.current[canal] ?? crypto.randomUUID();
      pedidos.current[canal] = pedidoId;
      await enviarCobrancaDireta(text(rowId(titulo)), canal, pedidoId, canalEmail);
      setUltimoEnvio(new Date().toISOString());
      toast.success(canal === "email" ? "Cobrança enviada por e-mail." : "Cobrança enviada pelo WhatsApp da empresa.");
      onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível enviar a cobrança."); }
    finally { travaEnvio.current = false; setEnviando(null); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !enviando && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto [&>*]:min-w-0 max-sm:[&_button]:min-h-11">
        <DialogHeader><DialogTitle>Cobrança — Boleto + Pix</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="bg-muted/40 rounded-lg p-3 text-sm">
            <p className="font-medium">{text(titulo["descricao"])}</p>
            <p className="text-muted-foreground">{formatBRL(titulo["valor"])} • vence {formatDate(titulo["vencimento"])}</p>
          </div>
          {hoje && <div className="rounded-lg border p-3 text-sm" aria-live="polite">
            <dl className="space-y-1">
              <div className="flex justify-between gap-3"><dt>Saldo original em aberto</dt><dd>{formatBRL(encargos.saldo)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Multa ({num(conta?.["multa_percentual"])}%)</dt><dd>{formatBRL(encargos.multa)}</dd></div>
              <div className="flex justify-between gap-3"><dt>Juros ({num(conta?.["juros_mensal_percentual"])}% ao mês • {encargos.dias} dias de atraso)</dt><dd className="shrink-0">{formatBRL(encargos.juros)}</dd></div>
              <div className="flex justify-between gap-3 border-t pt-2 font-semibold"><dt>Total para hoje ({formatDate(hoje)})</dt><dd className="shrink-0">{formatBRL(encargos.total)}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">{oficial ? "Pix oficial do banco preservado. O total acima é uma estimativa pelas taxas atuais da conta; confirme os encargos na cobrança do banco." : "Pix estático com o saldo e os encargos para hoje. Se pagar em outro dia, gere um novo código. O boleto segue as condições registradas no banco."} O valor original do título não é alterado.</p>
          </div>}
          {!ativas.length ? (
            <p className="text-warning text-sm">Cadastre uma conta bancária na aba "Contas Bancárias" para gerar o Pix.</p>
          ) : (
            <div className="space-y-1">
              <Label>Conta que recebe</Label>
              <Select value={contaId} onValueChange={setContaId} disabled={!!banco || salvando || !!enviando}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{ativas.map((c) => <SelectItem key={text(rowId(c))} value={text(rowId(c))}>{text(c["descricao"])} — {nomeBanco(c["banco"])}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {conta && !conta["chave_pix"] && !oficial && <p className="text-warning text-sm">Esta conta não tem chave Pix cadastrada.</p>}
          {pix && (
            <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
              {qr && <img src={qr} width={220} height={220} alt="QR Code Pix" className="max-w-full rounded border bg-background" data-zoom />}
              <div className="min-w-0 space-y-1">
                <Label>Pix copia e cola (com valor)</Label>
                <Textarea readOnly value={pix} className="h-28 font-mono text-xs" />
                <Button variant="outline" size="sm" disabled={!!banco} onClick={() => copiar(pix)}><Copy className="mr-1 h-4 w-4" />Copiar Pix</Button>
              </div>
            </div>
          )}
          {conta?.["api_ativo"] === true && (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Landmark className="text-primary h-4 w-4" />
                <span className="text-sm font-medium">Boleto + Pix pelo banco ({text(conta["provedor_api"])})</span>
                {stCob && <span className={`rounded px-2 py-0.5 text-xs ${STATUS_COBRANCA[stCob]?.cls ?? "bg-muted"}`}>{STATUS_COBRANCA[stCob]?.label ?? stCob}</span>}
              </div>
              {banco === "consultar" && <p role="status" className="text-muted-foreground text-xs">Consultando a situação no banco…</p>}
              {avisoBanco && <p role="status" className="text-warning text-xs">{avisoBanco}</p>}
              {text(titulo["cobranca_erro"]) && !stCob && <p className="text-destructive text-xs">Última tentativa: {text(titulo["cobranca_erro"])}</p>}
              <div className="flex flex-wrap gap-2">
                {(!stCob || stCob === "cancelado" || stCob === "baixado") ? (
                  <Button size="sm" disabled={!!banco} onClick={() => acaoBanco("emitir")}>{banco === "emitir" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Landmark className="mr-1 h-4 w-4" />}Emitir boleto pelo banco</Button>
                ) : (
                  <>
                    <Button size="sm" variant="outline" disabled={!!banco} onClick={() => acaoBanco("pdf")}><FileDown className="mr-1 h-4 w-4" />PDF oficial</Button>
                    <Button size="sm" variant="outline" disabled={!!banco} onClick={() => acaoBanco("consultar")}><RefreshCw className="mr-1 h-4 w-4" />Atualizar situação</Button>
                    {stCob !== "pago" && <Button size="sm" variant="outline" disabled={!!banco} onClick={() => acaoBanco("cancelar")}><Ban className="text-destructive mr-1 h-4 w-4" />Cancelar boleto</Button>}
                  </>
                )}
              </div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2"><Label>Linha digitável do boleto</Label><Input value={linha} onChange={(e) => setLinha(e.target.value)} placeholder="Cole aqui a linha gerada no Inter/Santander" /></div>
            <div className="space-y-1 sm:col-span-2"><Label>Link do PDF do boleto (opcional)</Label><Input value={boletoUrl} onChange={(e) => setBoletoUrl(e.target.value)} placeholder="https://..." /></div>
          </div>
          <SeletorCanalEmail empresaId={text(titulo["empresa_id"])} finalidade="financeiro" value={canalEmail} onChange={setCanalEmail} />
          {ultimoEnvio ? <p className="text-muted-foreground text-xs">Última cobrança enviada em {new Date(ultimoEnvio).toLocaleString("pt-BR")}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={!!enviando} onClick={onClose}>Cancelar</Button>
          <Button variant="outline" disabled={salvando || !!enviando || !!banco} onClick={async () => { if (await salvar()) { toast.success("Cobrança salva."); onClose(); } }}>Salvar</Button>
          <Button variant="outline" disabled={encargos.saldo <= 0 || salvando || !!enviando || !!banco} onClick={() => enviar("email")}>{enviando === "email" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Mail className="mr-1 h-4 w-4" />}Enviar por e-mail</Button>
          <Button disabled={encargos.saldo <= 0 || salvando || !!enviando || !!banco} onClick={() => enviar("whatsapp")}>{enviando === "whatsapp" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-1 h-4 w-4" />}Enviar no WhatsApp</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
