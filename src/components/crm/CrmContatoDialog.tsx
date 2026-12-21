import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { PhoneInput } from "@/components/data-table/PhoneInput";
import { CampoData } from "@/components/condominios/CampoData";
import { digitsOnly, isCompletePhone, normalizePhone } from "@/lib/input-masks";
import {
  CARGO_OUTRO, DIAS_RELACIONAMENTO_MAX, DIAS_RELACIONAMENTO_MIN, MENSAGEM_MAX, VARIAVEIS_MENSAGEM, canalEfetivo, dataBr, erroContato,
  formDoContato, formVazio, montarMensagem, opcoesCargo, proximoAniversario, proximoRelacionamento,
  type CanalContato, type ContatoCrm, type FormContato, type ReguaCrm,
} from "@/lib/crm-contatos";

const OUTRO = "__outro__";
const CANAIS: { value: CanalContato; label: string }[] = [
  { value: "email", label: "Somente e-mail" },
  { value: "whatsapp", label: "Somente WhatsApp" },
  { value: "auto", label: "WhatsApp (ou e-mail, se não houver telefone)" },
];

type Props = {
  clienteId: string; nomeCliente: string; empresaId: string | null; contato: ContatoCrm | null;
  regua: ReguaCrm; hoje: string; onClose: () => void; onSalvo: () => void;
};

/** Cadastro de uma pessoa do cliente: dados, aniversário e relacionamento periódico. */
export function CrmContatoDialog({ clienteId, nomeCliente, empresaId, contato, regua, hoje, onClose, onSalvo }: Props) {
  const uid = useId();
  const [f, setF] = useState<FormContato>(() => {
    const base = contato ? formDoContato(contato) : formVazio(regua);
    // O texto padrão da empresa já vem preenchido; só é gravado no contato se for alterado.
    return { ...base, telefone: normalizePhone(base.telefone), aniversario_mensagem: base.aniversario_mensagem || regua.aniversario_mensagem, relacionamento_mensagem: base.relacionamento_mensagem || regua.relacionamento_mensagem };
  });
  const set = <K extends keyof FormContato>(k: K, v: FormContato[K]) => setF((p) => ({ ...p, [k]: v }));
  const cargos = useQuery({
    queryKey: ["crm_cargos", empresaId], retry: false, staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_crm_cargos" as never, { p_empresa_id: empresaId } as never);
      if (error) return [] as string[];
      return ((data ?? []) as unknown as { cargo: string }[]).map((x) => x.cargo);
    },
  });
  const opcoes = opcoesCargo(cargos.data ?? [], contato?.cargo);
  const [cargoLivre, setCargoLivre] = useState(false);
  const cargoNaLista = opcoes.includes(f.cargo);

  const vars = { nome: f.nome || "Nome", cliente: nomeCliente, empresa: regua.empresa_nome || "sua empresa" };
  const canal = canalEfetivo({ canal: f.canal, telefone: digitsOnly(f.telefone), email: f.email });
  const proxAniv = proximoAniversario(f.data_nascimento, hoje);
  const religando = f.relacionamento_ativo && !(contato?.relacionamento_ativo);
  const proxRel = f.relacionamento_ativo
    ? proximoRelacionamento(religando ? hoje : contato?.relacionamento_desde ?? hoje, religando ? null : contato?.relacionamento_ultimo_em ?? null, f.relacionamento_dias)
    : null;

  const salvar = useMutation({
    mutationFn: async () => {
      const proprio = (texto: string, padrao: string) => (texto.trim() && texto.trim() !== padrao.trim() ? texto.trim() : null);
      const dados = {
        ...f, nome: f.nome.trim(), cargo: f.cargo.trim() || CARGO_OUTRO,
        telefone: digitsOnly(f.telefone).length >= 10 ? normalizePhone(f.telefone) : "",
        email: f.email.trim().toLowerCase(), data_nascimento: f.data_nascimento || null,
        aniversario_mensagem: proprio(f.aniversario_mensagem, regua.aniversario_mensagem),
        relacionamento_mensagem: proprio(f.relacionamento_mensagem, regua.relacionamento_mensagem),
        observacao: f.observacao.trim(),
      };
      const { error } = await supabase.rpc("fn_crm_contato_salvar" as never, {
        p_empresa_id: empresaId, p_cliente_id: clienteId, p_id: contato?.id ?? null, p_dados: dados,
      } as never);
      if (error) throw new Error(/row-level security|42501/.test(`${error.message} ${error.code}`) && !/Contato|Empresa/.test(error.message)
        ? "Seu acesso não permite gravar contatos deste cliente." : error.message);
    },
    onSuccess: () => { toast.success(contato ? "Contato atualizado." : "Contato adicionado."); onSalvo(); },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Não foi possível salvar o contato."),
  });
  const enviar = () => {
    const erro = (!isCompletePhone(f.telefone) ? "Telefone incompleto." : null) ?? erroContato({ ...f, telefone: digitsOnly(f.telefone) }, hoje);
    if (erro) return void toast.error(erro);
    salvar.mutate();
  };

  const variaveis = (
    <p className="text-xs text-muted-foreground">
      Você pode usar: {VARIAVEIS_MENSAGEM.map((v, i) => <span key={v.chave}>{i > 0 ? ", " : ""}<code className="rounded bg-muted px-1">{v.chave}</code> ({v.descricao})</span>)}.
    </p>
  );
  const previa = (texto: string, padrao: string) => (
    <div className="rounded-md border bg-muted/40 p-2 text-xs">
      <p className="mb-1 font-medium text-muted-foreground">Como o contato vai receber</p>
      <p className="whitespace-pre-wrap break-words">{montarMensagem([texto, padrao], vars)}</p>
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !salvar.isPending) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100%-1rem)] max-w-2xl flex-col gap-0 p-0 [&>*]:min-w-0">
        <DialogHeader className="border-b p-4 pr-12 sm:p-6 sm:pr-12">
          <DialogTitle>{contato ? "Editar contato" : "Novo contato"}</DialogTitle>
          <DialogDescription className="break-words">Pessoa de {nomeCliente || "este cliente"} para o relacionamento. Não é usada em cobranças nem notas fiscais.</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`${uid}-nome`}>Nome</Label>
              <Input id={`${uid}-nome`} value={f.nome} maxLength={120} autoComplete="off" onChange={(e) => set("nome", e.target.value)} placeholder="Ex.: Magno Silva" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-cargo`}>Cargo / função</Label>
              <SearchSelect id={`${uid}-cargo`} value={cargoLivre || (f.cargo && !cargoNaLista) ? OUTRO : f.cargo} allowClear={false} placeholder="Selecione"
                onChange={(v) => { if (v === OUTRO) { setCargoLivre(true); set("cargo", ""); } else { setCargoLivre(false); set("cargo", v); } }}
                options={[...opcoes.map((c) => ({ value: c, label: c })), { value: OUTRO, label: "Outro (digitar)" }]} />
              {(cargoLivre || (f.cargo && !cargoNaLista)) && (
                <Input aria-label="Qual cargo?" value={f.cargo} maxLength={60} placeholder="Digite o cargo" onChange={(e) => { setCargoLivre(true); set("cargo", e.target.value); }} />
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-fone`}>Telefone / WhatsApp</Label>
              <PhoneInput id={`${uid}-fone`} value={f.telefone} onChange={(v) => set("telefone", v)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-email`}>E-mail</Label>
              <Input id={`${uid}-email`} type="email" value={f.email} maxLength={200} autoComplete="off" onChange={(e) => set("email", e.target.value)} placeholder="nome@empresa.com.br" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-nasc`}>Data de nascimento</Label>
              <CampoData id={`${uid}-nasc`} value={f.data_nascimento} onChange={(v) => set("data_nascimento", v)} nascimento />
              {proxAniv && <p className="text-xs text-muted-foreground">Próximo aniversário: {dataBr(proxAniv)}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-canal`}>Enviar mensagens por</Label>
              <SearchSelect id={`${uid}-canal`} value={f.canal} allowClear={false} onChange={(v) => set("canal", (v || "auto") as CanalContato)} options={CANAIS} />
            </div>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2">
              <span className="text-sm">Contato principal</span>
              <Switch checked={f.principal} onCheckedChange={(v) => set("principal", v)} />
            </label>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2">
              <span className="text-sm">{f.ativo ? "Ativo" : "Inativo (não recebe mensagens)"}</span>
              <Switch checked={f.ativo} onCheckedChange={(v) => set("ativo", v)} />
            </label>
          </div>

          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Aniversário</legend>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
              <span className="text-sm">Enviar mensagem automática no dia do aniversário</span>
              <Switch checked={f.aniversario_ativo} onCheckedChange={(v) => set("aniversario_ativo", v)} />
            </label>
            {f.aniversario_ativo && !f.data_nascimento && <p role="status" className="text-xs text-destructive">Informe a data de nascimento para a mensagem sair.</p>}
            <div className="space-y-1">
              <Label htmlFor={`${uid}-aniv-msg`}>Mensagem de aniversário</Label>
              <Textarea id={`${uid}-aniv-msg`} rows={3} maxLength={MENSAGEM_MAX} value={f.aniversario_mensagem} onChange={(e) => set("aniversario_mensagem", e.target.value)} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Em branco, vale a mensagem padrão da empresa.</span>
                {f.aniversario_mensagem.trim() !== regua.aniversario_mensagem.trim() && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => set("aniversario_mensagem", regua.aniversario_mensagem)}>Usar a padrão</Button>
                )}
              </div>
            </div>
            {previa(f.aniversario_mensagem, regua.aniversario_mensagem)}
          </fieldset>

          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Relacionamento</legend>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
              <span className="text-sm">Enviar mensagem periódica de relacionamento</span>
              <Switch checked={f.relacionamento_ativo} onCheckedChange={(v) => set("relacionamento_ativo", v)} />
            </label>
            <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-end">
              <div className="space-y-1">
                <Label htmlFor={`${uid}-dias`}>Frequência (a cada X dias)</Label>
                <Input id={`${uid}-dias`} type="number" inputMode="numeric" min={DIAS_RELACIONAMENTO_MIN} max={DIAS_RELACIONAMENTO_MAX} value={Number.isFinite(f.relacionamento_dias) ? f.relacionamento_dias : ""}
                  onChange={(e) => set("relacionamento_dias", e.target.value === "" ? Number.NaN : Math.trunc(Number(e.target.value)))} />
              </div>
              <p className="text-xs text-muted-foreground sm:pb-2">
                {proxRel ? `Próximo envio previsto: ${dataBr(proxRel)} (de segunda a sexta).` : "Ligue a chave para agendar. O padrão é a cada 90 dias."}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-rel-msg`}>Mensagem de relacionamento</Label>
              <Textarea id={`${uid}-rel-msg`} rows={3} maxLength={MENSAGEM_MAX} value={f.relacionamento_mensagem} onChange={(e) => set("relacionamento_mensagem", e.target.value)} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Em branco, vale a mensagem padrão da empresa.</span>
                {f.relacionamento_mensagem.trim() !== regua.relacionamento_mensagem.trim() && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => set("relacionamento_mensagem", regua.relacionamento_mensagem)}>Usar a padrão</Button>
                )}
              </div>
            </div>
            {previa(f.relacionamento_mensagem, regua.relacionamento_mensagem)}
          </fieldset>

          {variaveis}
          {(f.aniversario_ativo || f.relacionamento_ativo) && (
            <p role="status" className={`text-xs ${canal ? "text-muted-foreground" : "text-destructive"}`}>
              {canal ? `As mensagens deste contato sairão por ${canal === "whatsapp" ? "WhatsApp" : "e-mail"}, a partir das ${regua.hora_envio}h.` : "Informe telefone ou e-mail para o canal escolhido."}
            </p>
          )}

          <div className="space-y-1">
            <Label htmlFor={`${uid}-obs`}>Observação</Label>
            <Textarea id={`${uid}-obs`} rows={2} maxLength={500} value={f.observacao} onChange={(e) => set("observacao", e.target.value)} placeholder="Ex.: prefere contato à tarde" />
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t bg-background p-4 sm:px-6">
          <Button type="button" variant="outline" className="min-h-11" disabled={salvar.isPending} onClick={onClose}>Cancelar</Button>
          <Button type="button" className="min-h-11" disabled={salvar.isPending} onClick={enviar}>{salvar.isPending ? "Salvando..." : "Salvar"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
