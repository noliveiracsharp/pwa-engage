import { useState } from "react";
import { CloudUpload, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

type EmpresaFocus = { id?: string | number | null; nome?: string | null; certificado_valido_ate?: string | null; serie_nfe_producao?: string | null; proximo_numero_nfe_producao?: number | null; serie_nfe_homologacao?: string | null; proximo_numero_nfe_homologacao?: number | null };
type Resposta = { erro?: string; existe?: boolean; criada?: boolean; empresa?: EmpresaFocus | null };

async function chamar(body: Record<string, unknown>): Promise<Resposta> {
  const { data, error } = await supabase.functions.invoke("focus-empresas", { body });
  const d = data as Resposta | null;
  if (d?.erro) throw new Error(d.erro);
  if (error) {
    let msg = "";
    try {
      const res = (error as { context?: Response }).context;
      if (res) { const t = await res.text(); try { const j = JSON.parse(t) as Record<string, unknown>; msg = String(j["erro"] ?? j["message"] ?? ""); } catch { msg = t.slice(0, 300); } }
    } catch { /* mensagem padrão */ }
    if (!msg && /FunctionsFetchError|Failed to send/i.test(String(error.message))) msg = "O serviço do Focus NFe não respondeu. Confira se a função focus-empresas está publicada no Supabase.";
    throw new Error(msg || error.message);
  }
  return d ?? {};
}

function paraBase64(f: File) {
  return new Promise<string>((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => falha(new Error("Não foi possível ler o certificado."));
    r.readAsDataURL(f);
  });
}

/** Cadastra/atualiza a empresa no Focus NFe com os dados salvos na aba Fiscal. */
export function FocusNfeSync({ empresaId }: { empresaId: string }) {
  const [carregando, setCarregando] = useState<"" | "consultar" | "sincronizar">("");
  const [info, setInfo] = useState<Resposta | null>(null);
  const [cert, setCert] = useState<File | null>(null);
  const [senha, setSenha] = useState("");

  const rodar = async (acao: "consultar" | "sincronizar") => {
    if (acao === "sincronizar" && cert && !senha) { toast.error("Informe a senha do certificado digital."); return; }
    setCarregando(acao);
    try {
      const body: Record<string, unknown> = { acao, empresa_id: empresaId };
      if (acao === "sincronizar" && cert) { body["certificado"] = await paraBase64(cert); body["senha"] = senha; }
      const r = await chamar(body);
      setInfo(acao === "consultar" ? r : { ...r, existe: true });
      if (acao === "sincronizar") { toast.success(r.criada ? "Empresa cadastrada no Focus NFe." : "Dados atualizados no Focus NFe."); setCert(null); setSenha(""); }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally { setCarregando(""); }
  };

  const emp = info?.empresa;
  return (
    <div className="mt-4 space-y-4 rounded-lg border p-4">
      <div>
        <div className="text-sm font-semibold">Focus NFe</div>
        <p className="text-muted-foreground text-xs">Salve a empresa primeiro. A sincronização envia razão social, endereço, IE/IM, regime, e a série e o próximo número (último número + 1) do ambiente escolhido. Se a empresa não existir no Focus, ela é criada e os tokens de emissão são preenchidos automaticamente.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="focus-cert">Certificado digital A1 (.pfx) — opcional</Label>
          <Input id="focus-cert" type="file" accept=".pfx,.p12" onChange={(ev) => setCert(ev.target.files?.[0] ?? null)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="focus-senha">Senha do certificado</Label>
          <Input id="focus-senha" type="password" autoComplete="new-password" value={senha} onChange={(ev) => setSenha(ev.target.value)} disabled={!cert} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => rodar("consultar")} disabled={!!carregando}>
          {carregando === "consultar" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}Verificar no Focus
        </Button>
        <Button type="button" onClick={() => rodar("sincronizar")} disabled={!!carregando}>
          {carregando === "sincronizar" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CloudUpload className="mr-2 h-4 w-4" />}Sincronizar com Focus NFe
        </Button>
      </div>
      {info && (
        <div className="bg-muted/40 rounded-md p-3 text-sm" aria-live="polite">
          {!info.existe ? <span>Empresa ainda não cadastrada no Focus NFe. Clique em Sincronizar para criar.</span> : (
            <ul className="space-y-1">
              <li><span className="text-muted-foreground">Cadastro no Focus:</span> {emp?.nome ?? "—"}</li>
              <li><span className="text-muted-foreground">NF-e Produção:</span> série {emp?.serie_nfe_producao ?? "—"}, próximo nº {emp?.proximo_numero_nfe_producao ?? "—"}</li>
              <li><span className="text-muted-foreground">NF-e Homologação:</span> série {emp?.serie_nfe_homologacao ?? "—"}, próximo nº {emp?.proximo_numero_nfe_homologacao ?? "—"}</li>
              <li><span className="text-muted-foreground">Certificado válido até:</span> {emp?.certificado_valido_ate ? new Date(emp.certificado_valido_ate).toLocaleDateString("pt-BR") : "não enviado"}</li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
