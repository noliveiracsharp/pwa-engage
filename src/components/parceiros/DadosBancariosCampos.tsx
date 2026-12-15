import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DocumentInput } from "@/components/data-table/DocumentInput";
import {
  BANCOS_BR, SCRIPT_BANCARIO, TIPOS_CONTA, TIPOS_PIX, chavePixNormalizada, erroChavePix,
  type DadosBancarios, type TipoPix,
} from "@/lib/dados-bancarios";

export type EstadoBancario = "carregando" | "ok" | "indisponivel";

const DICA: Record<TipoPix, string> = {
  cpf: "Somente os 11 números do CPF.",
  cnpj: "Somente os 14 caracteres do CNPJ.",
  email: "O e-mail cadastrado no banco do favorecido.",
  telefone: "Celular com DDD. O +55 é colocado automaticamente.",
  aleatoria: "A chave de 32 letras e números gerada pelo banco.",
};

/** Campos de Pix e conta bancária do fornecedor. Gravados junto com o Salvar do cadastro. */
export function DadosBancariosCampos({ valor, onChange, estado, readOnly }: {
  valor: DadosBancarios; onChange: (d: DadosBancarios) => void; estado: EstadoBancario; readOnly: boolean;
}) {
  const set = <K extends keyof DadosBancarios>(k: K, v: DadosBancarios[K]) => onChange({ ...valor, [k]: v });
  if (estado === "carregando") return <p className="text-muted-foreground flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Carregando dados bancários...</p>;
  if (estado === "indisponivel") return (
    <p className="border-warning/40 bg-warning/10 rounded-md border p-3 text-sm">
      Os dados bancários ainda não foram instalados no banco. Rode o script <strong>{SCRIPT_BANCARIO}</strong> no SQL Editor e abra este cadastro de novo.
    </p>
  );
  const erroPix = erroChavePix(valor.pix_tipo, valor.pix_chave);
  const chave = erroPix ? "" : chavePixNormalizada(valor.pix_tipo, valor.pix_chave);
  const titulo = (t: string) => <h3 className="text-muted-foreground mb-3 text-sm font-semibold uppercase tracking-wide">{t}</h3>;
  return (
    <div className="space-y-6">
      <p className="text-muted-foreground text-sm">Usados em Contas a Pagar para pagar este fornecedor. Ficam guardados só para a sua empresa.</p>
      <section>
        {titulo("Chave Pix")}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <div>
            <Label htmlFor="pb-pix-tipo" className="mb-1.5 block text-sm font-medium">Tipo da chave</Label>
            <Select value={valor.pix_tipo || "nao"} disabled={readOnly} onValueChange={(v) => set("pix_tipo", v === "nao" ? "" : (v as TipoPix))}>
              <SelectTrigger id="pb-pix-tipo"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="nao">Não informado</SelectItem>
                {TIPOS_PIX.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <Label htmlFor="pb-pix-chave" className="mb-1.5 block text-sm font-medium">Chave Pix</Label>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <Input id="pb-pix-chave" value={valor.pix_chave} disabled={readOnly} maxLength={140} autoComplete="off"
                inputMode={valor.pix_tipo === "cpf" || valor.pix_tipo === "telefone" ? "numeric" : valor.pix_tipo === "email" ? "email" : "text"}
                aria-invalid={Boolean(erroPix)} aria-describedby="pb-pix-ajuda"
                onChange={(e) => set("pix_chave", e.target.value)}
                onBlur={() => { if (!erroPix && chave) set("pix_chave", chave); }} />
              <Button type="button" variant="outline" size="icon" className="shrink-0" disabled={!chave} title="Copiar chave Pix" aria-label="Copiar chave Pix"
                onClick={() => { void navigator.clipboard.writeText(chave); toast.success("Chave Pix copiada."); }}>
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <p id="pb-pix-ajuda" className={`mt-1 text-xs ${erroPix ? "text-destructive" : "text-muted-foreground"}`}>
              {erroPix ?? (valor.pix_tipo ? DICA[valor.pix_tipo] : "Escolha o tipo e informe a chave.")}
            </p>
          </div>
        </div>
      </section>

      <section>
        {titulo("Conta bancária (opcional)")}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="pb-banco" className="mb-1.5 block text-sm font-medium">Banco</Label>
            <Select value={valor.banco_codigo || "nao"} disabled={readOnly} onValueChange={(v) => set("banco_codigo", v === "nao" ? "" : v)}>
              <SelectTrigger id="pb-banco"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="nao">Não informado</SelectItem>
                {BANCOS_BR.map((b) => <SelectItem key={b.codigo} value={b.codigo}>{b.codigo === "000" ? b.nome : `${b.nome} (${b.codigo})`}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {valor.banco_codigo === "000" ? (
            <div>
              <Label htmlFor="pb-banco-nome" className="mb-1.5 block text-sm font-medium">Nome do banco</Label>
              <Input id="pb-banco-nome" value={valor.banco_nome} disabled={readOnly} maxLength={80} onChange={(e) => set("banco_nome", e.target.value)} />
            </div>
          ) : (
            <div>
              <Label htmlFor="pb-conta-tipo" className="mb-1.5 block text-sm font-medium">Tipo de conta</Label>
              <Select value={valor.conta_tipo || "nao"} disabled={readOnly} onValueChange={(v) => set("conta_tipo", v === "nao" ? "" : v)}>
                <SelectTrigger id="pb-conta-tipo"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="nao">Não informado</SelectItem>
                  {TIPOS_CONTA.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label htmlFor="pb-agencia" className="mb-1.5 block text-sm font-medium">Agência</Label>
            <Input id="pb-agencia" value={valor.agencia} disabled={readOnly} maxLength={20} inputMode="numeric" onChange={(e) => set("agencia", e.target.value)} />
          </div>
          <div>
            <Label htmlFor="pb-conta" className="mb-1.5 block text-sm font-medium">Conta com dígito</Label>
            <Input id="pb-conta" value={valor.conta} disabled={readOnly} maxLength={30} inputMode="numeric" onChange={(e) => set("conta", e.target.value)} />
          </div>
          {valor.banco_codigo === "000" && (
            <div>
              <Label htmlFor="pb-conta-tipo" className="mb-1.5 block text-sm font-medium">Tipo de conta</Label>
              <Select value={valor.conta_tipo || "nao"} disabled={readOnly} onValueChange={(v) => set("conta_tipo", v === "nao" ? "" : v)}>
                <SelectTrigger id="pb-conta-tipo"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="nao">Não informado</SelectItem>
                  {TIPOS_CONTA.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </section>

      <section>
        {titulo("Favorecido (se a conta for de outra pessoa)")}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="pb-fav-nome" className="mb-1.5 block text-sm font-medium">Nome do titular</Label>
            <Input id="pb-fav-nome" value={valor.favorecido_nome} disabled={readOnly} maxLength={120} onChange={(e) => set("favorecido_nome", e.target.value)} />
          </div>
          <div>
            <Label htmlFor="pb-fav-doc" className="mb-1.5 block text-sm font-medium">CPF/CNPJ do titular</Label>
            <DocumentInput id="pb-fav-doc" value={valor.favorecido_documento} onChange={(v) => set("favorecido_documento", v)} />
          </div>
        </div>
        <p className="text-muted-foreground mt-2 text-xs">Deixe em branco quando a conta estiver no nome do próprio fornecedor.</p>
      </section>
    </div>
  );
}
