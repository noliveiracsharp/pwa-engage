import { Languages, Moon, Sun } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTheme } from "@/components/theme-provider";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useState } from "react";
import { IDIOMAS, useIdioma, type Idioma } from "@/lib/i18n";

/** Tema e idioma do usuário (os mesmos do menu do avatar). */
export function PreferenciasConfig() {
  const { theme, toggleTheme } = useTheme();
  const { idioma, setIdioma } = useIdioma();
  const { user, refreshUsuario } = useAuth();
  const [salvando, setSalvando] = useState(false);

  const trocarIdioma = async (v: Idioma) => {
    setSalvando(true);
    try {
      const { error } = await (supabase as any).rpc("meu_idioma_salvar", { p_idioma: v });
      if (error) { toast.error("Não foi possível salvar o idioma. Verifique a atualização do script de assembleias."); return; }
      if (user) localStorage.setItem(`atendeai-idioma.${user.id}`, v);
      setIdioma(v);
      refreshUsuario();
    } finally { setSalvando(false); }
  };

  return (
    <section className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="pref-tema" className="flex items-center gap-2">
          {theme === "dark" ? <Moon className="size-4" aria-hidden /> : <Sun className="size-4" aria-hidden />} Tema
        </Label>
        <Select value={theme} onValueChange={(v) => { if (v !== theme) toggleTheme(); }}>
          <SelectTrigger id="pref-tema"><SelectValue /></SelectTrigger>
          <SelectContent searchable>
            <SelectItem value="dark">Escuro</SelectItem>
            <SelectItem value="light">Claro</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pref-idioma" className="flex items-center gap-2"><Languages className="size-4" aria-hidden /> Idioma</Label>
        <Select disabled={salvando} value={idioma} onValueChange={(v) => void trocarIdioma(v as Idioma)}>
          <SelectTrigger id="pref-idioma"><SelectValue /></SelectTrigger>
          <SelectContent searchable>
            {[...IDIOMAS].sort((a, b) => a.nome.localeCompare(b.nome)).map((i) => (
              <SelectItem key={i.id} value={i.id}>{i.nome}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}
