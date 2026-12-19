import { projecaoColunas } from "@/lib/consulta-rpc";
import { useMemo, useState } from "react";
import { etiquetasDoQuadro } from "@/lib/etiquetas";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { rowId, text } from "@/lib/crud";
import { pick, type Row } from "@/lib/row";
import { filterPayload, useCols } from "@/lib/projetos";
import { useAudit } from "@/lib/audit";
import { etapaHumano, etapaPayload, nomePessoa, telefonePessoa } from "@/lib/atendimentos";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { corEtiqueta } from "@/lib/atendimentos";
import { X } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchSelect } from "@/components/data-table/SearchSelect";
import { PhoneInput } from "@/components/data-table/PhoneInput";
import { confirmar as confirmarDialogo } from "@/components/layout/DialogoGlobal";
import { procedureAusente } from "@/lib/procedures-lista";

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  instancias: Row[];
  kanbans: Row[];
  etapas: Row[];
  pessoas: Row[];
  etiquetas: Row[];
  onCriado: (id: string) => void;
};

const digitos = (v: unknown) => text(v).replace(/\D/g, "");

export function NovoAtendimentoDialog({ open, onOpenChange, instancias, kanbans, etapas, pessoas, etiquetas, onCriado }: Props) {
  const qc = useQueryClient();
  const { usuarioId, empresaId } = useAudit();
  const { data: colsAt } = useCols("atendimentos");
  const { data: colsMsg } = useCols("atendimentos_mensagem");
  const { data: colsPes } = useCols("pessoas");

  const [inst, setInst] = useState("");
  const [kanban, setKanban] = useState("");
  const [pessoaId, setPessoaId] = useState("");
  const [novo, setNovo] = useState(false);
  const [nome, setNome] = useState("");
  const [fone, setFone] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [salvando, setSalvando] = useState(false);

  const opcoes = useMemo(
    () =>
      pessoas.map((p) => ({
        value: text(rowId(p)),
        label: nomePessoa(p),
        hint: telefonePessoa(p),
        keywords: [telefonePessoa(p), digitos(telefonePessoa(p)), text(pick(p, ["cpf", "cpf_cnpj", "documento", "cnpj"]))],
      })),
    [pessoas],
  );

  function reset() {
    setInst(""); setKanban(""); setPessoaId(""); setNovo(false); setNome(""); setFone(""); setTags([]);
  }

  async function confirmar() {
    if (!inst || !kanban) { toast.error("Escolha a instância e o departamento."); return; }
    if (!novo && !pessoaId) { toast.error("Selecione ou cadastre o contato."); return; }
    if (novo && (!nome.trim() || digitos(fone).length < 10)) { toast.error("Informe nome e telefone com DDD."); return; }
    if (!colsAt?.length) { toast.error("Aguarde o carregamento dos campos do atendimento."); return; }
    setSalvando(true);
    try {
      // 1. Pessoa
      let pid = pessoaId;
      if (novo) {
        const existente = pessoas.find((p) => digitos(telefonePessoa(p)).endsWith(digitos(fone).slice(-10)));
        if (existente) {
          pid = text(rowId(existente));
        } else {
          const { data, error } = await supabase
            .from("pessoas")
            .insert(filterPayload({ nome: nome.trim(), telefone: fone, empresa_id: empresaId, status: true }, colsPes))
            .select("id")
            .single();
          if (error) throw error;
          pid = text(rowId(data as Row));
        }
      }
      // 2. Evita chamado duplicado: se o contato já tem atendimento aberto, abre o existente.
      const foneBusca = novo ? fone : telefonePessoa(pessoas.find((p) => text(rowId(p)) === pid) ?? {});
      const { data: abertos, error: eAb } = await supabase.rpc("fn_atendimento_aberto_contato" as never, {
        p_empresa_id: empresaId ?? null, p_telefone: foneBusca || null, p_pessoa_id: pid || null,
      } as never);
      if (eAb && !procedureAusente("fn_atendimento_aberto_contato", eAb)) console.warn("fn_atendimento_aberto_contato", eAb.message);
      const aberto = (Array.isArray(abertos) ? abertos : [])[0] as { id: string; protocolo?: string; departamento?: string; modo?: string } | undefined;
      if (aberto?.id) {
        const onde = aberto.departamento || (aberto.modo === "IA" ? "Triagem" : "sem departamento");
        const abrirExistente = await confirmarDialogo({
          title: "Contato já tem atendimento em andamento",
          description: `Este contato já está no chamado #${aberto.protocolo ?? ""} (${onde}). Para não duplicar a conversa, abra o chamado existente e transfira se precisar.`,
          confirmText: "Abrir chamado existente",
          cancelText: "Voltar",
        });
        if (abrirExistente) { reset(); onOpenChange(false); onCriado(aberto.id); }
        return;
      }
      // 3. Atendimento
      const primeira = etapaHumano(etapas, kanban);
      const at: Row = {
        pessoas_id: pid,
        pessoa_id: pid,
        instancia_id: inst,
        kanban_nome_id: kanban,
        ...etapaPayload(primeira ? rowId(primeira) : null, etapas),
        modo_atendimento: "Humano",
        usuario_responsavel_id: usuarioId,
        empresa_id: empresaId,
      };
      const { data: novoAt, error: eAt } = await supabase.from("atendimentos").insert(filterPayload(at, colsAt)).select(projecaoColunas(colsAt)).returns<Row[]>().single();
      if (eAt) throw eAt;
      const aid = text(rowId(novoAt as Row));
      // 3. Etiquetas iniciais
      if (tags.length) {
        const { error: eEt } = await supabase
          .from("atendimentos_etiqueta")
          .insert(tags.map((t) => ({ atendimento_id: aid, etiqueta_id: t })) as never);
        if (eEt) toast.warning(`Atendimento criado, mas as etiquetas falharam: ${eEt.message}`);
      }
      qc.invalidateQueries({ queryKey: ["table"] });
      toast.success("Atendimento iniciado.");
      reset();
      onOpenChange(false);
      onCriado(aid);
    } catch (e) {
      console.error(e);
      toast.error((e as Error).message ?? "Erro ao iniciar atendimento.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) reset(); onOpenChange(v); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Iniciar atendimento</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Instância (canal)</Label>
            <Select value={inst} onValueChange={setInst}>
              <SelectTrigger><SelectValue placeholder="Selecione a instância" /></SelectTrigger>
              <SelectContent>
                {instancias.map((i) => (
                  <SelectItem key={text(rowId(i))} value={text(rowId(i))}>
                    {text(pick(i, ["nome", "descricao"]))}
                    {pick(i, ["telefone", "numero"]) ? ` · ${text(pick(i, ["telefone", "numero"]))}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Departamento</Label>
            <Select value={kanban} onValueChange={setKanban}>
              <SelectTrigger><SelectValue placeholder="Selecione o departamento" /></SelectTrigger>
              <SelectContent>
                {kanbans.map((k) => (
                  <SelectItem key={text(rowId(k))} value={text(rowId(k))}>{text(pick(k, ["nome", "descricao"]))}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label>Contato</Label>
              <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => { setNovo((v) => !v); setPessoaId(""); }}>
                {novo ? "Buscar existente" : "+ Cadastrar novo"}
              </Button>
            </div>
            {novo ? (
              <div className="space-y-2">
                <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome" />
                <PhoneInput value={fone} onChange={setFone} />
              </div>
            ) : (
              <SearchSelect
                value={pessoaId}
                onChange={setPessoaId}
                options={opcoes}
                placeholder="Buscar por nome, telefone ou CPF"
                searchPlaceholder="Nome, telefone ou CPF…"
                emptyText="Não encontrado. Use “+ Cadastrar novo”."
              />
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Etiquetas iniciais (opcional)</Label>
            <SearchSelect
              value=""
              onChange={(v) => v && setTags((t) => (t.includes(v) ? t : [...t, v]))}
              options={etiquetasDoQuadro(etiquetas, kanban)
                .filter((e) => e["status"] !== false && !tags.includes(text(rowId(e))))
                .sort((a, b) => text(pick(a, ["descricao", "nome"])).localeCompare(text(pick(b, ["descricao", "nome"])), "pt-BR"))
                .map((e) => ({ value: text(rowId(e)), label: text(pick(e, ["descricao", "nome"])) }))}
              placeholder="Adicionar etiqueta"
              searchPlaceholder="Buscar etiqueta…"
              emptyText="Nenhuma etiqueta."
            />
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {tags.map((t) => {
                  const e = etiquetas.find((x) => text(rowId(x)) === t);
                  return (
                    <Badge key={t} className="gap-1 border-0 text-white" style={{ backgroundColor: corEtiqueta(e) }}>
                      {text(pick(e, ["descricao", "nome"]))}
                      <button type="button" aria-label="Remover" onClick={() => setTags((l) => l.filter((x) => x !== t))}>
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={confirmar} disabled={salvando}>{salvando ? "Criando…" : "Iniciar atendimento"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
