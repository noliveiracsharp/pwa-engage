import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { formatBRL, formatDate } from "@/lib/orcamentos";
import { AREAS_FALHA, CARGOS, MOTIVOS, NOTAS_PILAR, PILARES, alternarArea, type CalculoRescisao, type Diagnostico } from "@/lib/rescisao";

/** Transparência contratual: vigência, taxa, aviso prévio e total do acerto. */
export function ResumoCustos({ c, publico }: { c: CalculoRescisao; publico?: boolean }) {
  return (
    <div className="space-y-3">
      {!c.completo ? (
        <div className="flex gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <p>{publico ? "As condições do seu contrato serão confirmadas pela nossa equipe após o envio." : "Contrato sem data de início ou vigência: preencha os dados do contrato para calcular a taxa de ativação."}</p>
        </div>
      ) : c.dentroVigencia ? (
        <div className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <p><b>Rescisão antes do fim da vigência</b> ({c.mesesCumpridos} meses cumpridos; vigência até {formatDate(c.vigenciaFim)}). Conforme contrato, haverá a cobrança da taxa de ativação de <b>{formatBRL(c.taxa)}</b>.</p>
        </div>
      ) : (
        <div className="flex gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <p><b>{c.vigenciaFim ? `Vigência contratual concluída em ${formatDate(c.vigenciaFim)}` : "Contrato por prazo indeterminado"}</b>. Não há cobrança de taxa de ativação.</p>
        </div>
      )}
      <div className="rounded-lg border border-border p-3 text-sm">
        <p><b>Aviso prévio de {c.avisoDias} dias:</b> serviços e faturamento seguem até <b>{formatDate(c.dataCorte)}</b>
          {c.mensalidadesAviso > 0 && <> ({c.mensalidadesAviso} mensalidade{c.mensalidadesAviso > 1 ? "s" : ""} referente{c.mensalidadesAviso > 1 ? "s" : ""} ao período)</>}.</p>
        {c.novos.length > 0 && (
          <ul className="mt-2 space-y-1">
            {c.novos.map((n, i) => (
              <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <span className="min-w-0">{n.descricao.replace("Rescisão contratual — ", "")} · venc. {formatDate(n.vencimento)}</span>
                <span className="shrink-0 font-medium">{formatBRL(n.valor)}</span>
              </li>
            ))}
            <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-border pt-1 font-semibold">
              <span>Total previsto do acerto</span><span>{formatBRL(c.totalAcerto)}</span>
            </li>
          </ul>
        )}
        <p className="mt-2 text-muted-foreground">A rescisão se aplica somente à recorrência selecionada. Parcelas de produtos e serviços pontuais permanecem devidas até a quitação. Equipamentos em comodato devem ser disponibilizados para retirada após a data de término.</p>
      </div>
    </div>
  );
}

const Bloco = ({ titulo, children }: { titulo: string; children: React.ReactNode }) => (
  <section className="space-y-4 rounded-lg border border-border bg-card p-4">
    <h2 className="text-base font-semibold">{titulo}</h2>
    {children}
  </section>
);
const Obr = () => <span className="text-destructive"> *</span>;

/** Diagnóstico de Encerramento (roteiro oficial). Mesmo formulário para o síndico e para a equipe. */
export function DiagnosticoForm({ d, set, condominio, disabled }: {
  d: Diagnostico; set: (d: Diagnostico) => void; condominio: string; disabled?: boolean;
}) {
  const up = <K extends keyof Diagnostico>(k: K, v: Diagnostico[K]) => set({ ...d, [k]: v });
  return (
    <fieldset disabled={disabled} className="space-y-4">
      <Bloco titulo="Bloco 1 — Identificação">
        <div className="space-y-1.5">
          <Label htmlFor="dg-cond">Nome do condomínio</Label>
          <Input id="dg-cond" value={condominio} readOnly className="bg-muted/40" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dg-nome">Seu nome<Obr /></Label>
          <Input id="dg-nome" value={d.respondente_nome} onChange={(e) => up("respondente_nome", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Cargo<Obr /></Label>
          <RadioGroup value={d.respondente_cargo} onValueChange={(v) => up("respondente_cargo", v)} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {CARGOS.map((c) => (
              <Label key={c} htmlFor={`dg-cargo-${c}`} className="flex cursor-pointer items-center gap-2 rounded-md border border-border p-2 font-normal">
                <RadioGroupItem id={`dg-cargo-${c}`} value={c} />{c}
              </Label>
            ))}
          </RadioGroup>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dg-contato">E-mail ou WhatsApp para contato<Obr /></Label>
          <Input id="dg-contato" value={d.contato} onChange={(e) => up("contato", e.target.value)} />
        </div>
      </Bloco>

      <Bloco titulo="Bloco 2 — Causa raiz">
        <div className="space-y-1.5">
          <Label>Qual foi o motivo principal que levou à decisão de rescisão?<Obr /></Label>
          <RadioGroup value={d.motivo} onValueChange={(v) => up("motivo", v)} className="space-y-1">
            {MOTIVOS.map((m) => (
              <Label key={m.value} htmlFor={`dg-mot-${m.value}`} className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 font-normal">
                <RadioGroupItem id={`dg-mot-${m.value}`} value={m.value} className="mt-0.5" />{m.label}
              </Label>
            ))}
          </RadioGroup>
          {d.motivo === "outro" && (
            <Input aria-label="Especifique o motivo" placeholder="Especifique o motivo" value={d.motivo_outro} onChange={(e) => up("motivo_outro", e.target.value)} />
          )}
        </div>
        <div className="space-y-1.5">
          <Label>Se houve alguma insatisfação, em qual(is) área(s) falhamos?</Label>
          <div className="space-y-1">
            {AREAS_FALHA.map((a) => (
              <Label key={a.value} htmlFor={`dg-area-${a.value}`} className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 font-normal">
                <Checkbox id={`dg-area-${a.value}`} className="mt-0.5" checked={d.areas_falha.includes(a.value)} onCheckedChange={() => up("areas_falha", alternarArea(d.areas_falha, a.value))} />
                {a.label}
              </Label>
            ))}
          </div>
        </div>
      </Bloco>

      <Bloco titulo="Bloco 3 — Avaliação, reversão e recomendação">
        <div className="space-y-2">
          <Label>Avalie os pilares durante o período de contrato<Obr /></Label>
          {PILARES.map((p) => (
            <div key={p.value} className="space-y-1.5 rounded-md border border-border p-2">
              <p className="text-sm font-medium">{p.label}</p>
              <RadioGroup aria-label={p.label} value={d.pilares[p.value] ?? ""} onValueChange={(v) => up("pilares", { ...d.pilares, [p.value]: v })} className="grid grid-cols-2 gap-1 sm:grid-cols-5">
                {NOTAS_PILAR.map((n) => (
                  <Label key={n} htmlFor={`dg-${p.value}-${n}`} className="flex cursor-pointer items-center gap-1.5 text-sm font-normal">
                    <RadioGroupItem id={`dg-${p.value}-${n}`} value={n} />{n}
                  </Label>
                ))}
              </RadioGroup>
            </div>
          ))}
        </div>
        <div className="space-y-1.5">
          <Label>A decisão de rescisão já é definitiva ou há espaço para revertermos?<Obr /></Label>
          <RadioGroup value={d.decisao} onValueChange={(v) => up("decisao", v as Diagnostico["decisao"])} className="space-y-1">
            <Label htmlFor="dg-dec-def" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 font-normal">
              <RadioGroupItem id="dg-dec-def" value="definitiva" className="mt-0.5" />Decisão definitiva (já aprovada em assembleia/conselho ou contrato assinado com outro fornecedor)
            </Label>
            <Label htmlFor="dg-dec-av" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 font-normal">
              <RadioGroupItem id="dg-dec-av" value="avaliando" className="mt-0.5" />Ainda estamos avaliando — há espaço para uma proposta de ajuste ou reversão
            </Label>
          </RadioGroup>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dg-sug">O que poderíamos ter feito diferente (ou o que precisaria mudar hoje) para manter a parceria?</Label>
          <Textarea id="dg-sug" rows={4} value={d.sugestao} onChange={(e) => up("sugestao", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>De 0 a 10, o quanto você recomendaria a ConectCon® para outro condomínio?<Obr /></Label>
          <div role="radiogroup" aria-label="Nota de 0 a 10" className="grid grid-cols-6 gap-1 sm:grid-cols-11">
            {Array.from({ length: 11 }, (_, n) => (
              <button key={n} type="button" role="radio" aria-checked={d.nps === n} onClick={() => up("nps", n)}
                className={cn("h-10 rounded-md border border-border text-sm font-medium transition-colors",
                  d.nps === n ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>{n}</button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">0 = Não recomendaria · 10 = Recomendaria com certeza</p>
        </div>
      </Bloco>
    </fieldset>
  );
}
