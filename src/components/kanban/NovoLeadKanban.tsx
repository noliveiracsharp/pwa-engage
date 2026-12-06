import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAudit } from "@/lib/audit";
import { useTableRows } from "@/lib/crud";
import type { Row } from "@/lib/row";
import { ParceiroSheet } from "@/components/parceiros/ParceiroSheet";

/**
 * Entrada de lead pelo Kanban: cadastra o contato em Clientes (fonte única dos dados
 * e campos personalizados) sem criar Oferta. A Oferta só nasce quando o vendedor decide.
 */
export function NovoLeadKanban({ onCriarOferta }: { onCriarOferta: (clienteId: string) => void }) {
  const qc = useQueryClient();
  const { stamp } = useAudit();
  const { data: parceiros = [] } = useTableRows("parceiros");
  const [aberto, setAberto] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const salvar = async (values: Row) => {
    setSalvando(true);
    const { data, error } = await supabase.from("parceiros")
      .insert(stamp({ ...values, is_cliente: true }, true) as never).select("id").maybeSingle();
    setSalvando(false);
    if (error) return void toast.error(error.code === "23505" ? "Já existe um cadastro com este CPF/CNPJ." : error.message);
    await qc.refetchQueries({ queryKey: ["table", "parceiros"], type: "active" });
    setAberto(false);
    const id = data ? String((data as Row)["id"]) : "";
    toast.success("Lead cadastrado em Clientes.", id ? {
      description: "Crie a Oferta quando o negócio estiver pronto.",
      action: { label: "Criar Oferta", onClick: () => onCriarOferta(id) },
      duration: 10000,
    } : undefined);
  };

  return (
    <>
      <Button variant="outline" onClick={() => setAberto(true)}>
        <UserPlus className="mr-1 h-4 w-4" /> Novo lead
      </Button>
      {aberto && (
        <ParceiroSheet open={aberto} onOpenChange={setAberto} record={null} parceiros={parceiros}
          readOnly={false} saving={salvando} onSave={(v) => void salvar(v)} />
      )}
    </>
  );
}
