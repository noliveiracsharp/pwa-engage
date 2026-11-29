import { useEffect, useState } from "react";
import { BellRing, MapPin, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ativarPush, estadoPush, type EstadoPush } from "@/lib/push";

export const CHAVE_LOCALIZACAO = "conectcon-localizacao-ok";
type EstadoLoc = "indisponivel" | "liberada" | "bloqueada" | "pendente";

const ROTULO_PUSH: Record<EstadoPush, string> = {
  ativo: "Ligadas neste aparelho",
  pendente: "Ainda não ligadas",
  negado: "Bloqueadas nos ajustes",
  instalar_ios: "Instale o app na Tela de Início",
  indisponivel: "Este navegador não suporta",
};
const ROTULO_LOC: Record<EstadoLoc, string> = {
  liberada: "Liberada neste aparelho",
  pendente: "Ainda não liberada",
  bloqueada: "Bloqueada nos ajustes",
  indisponivel: "Este aparelho não suporta",
};

async function lerLocalizacao(): Promise<EstadoLoc> {
  if (!("geolocation" in navigator)) return "indisponivel";
  try {
    const s = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    if (s?.state === "granted") return "liberada";
    if (s?.state === "denied") return "bloqueada";
  } catch { /* iPhone não informa */ }
  return localStorage.getItem(CHAVE_LOCALIZACAO) ? "liberada" : "pendente";
}

function Linha({ icone, titulo, status, ok, children }: { icone: React.ReactNode; titulo: string; status: string; ok: boolean; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">{icone}</span>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium">{titulo}</p>
          <p className={`text-xs ${ok ? "text-emerald-600" : "text-muted-foreground"}`}>{status}</p>
        </div>
      </div>
      {children && <div className="mt-3 flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

/** Notificações e localização deste aparelho (PWA), ativadas por toque do usuário. */
export function AparelhoConfig() {
  const [push, setPush] = useState<EstadoPush | null>(null);
  const [loc, setLoc] = useState<EstadoLoc | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const instalado = typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);

  useEffect(() => {
    void estadoPush().then(setPush).catch(() => setPush("indisponivel"));
    void lerLocalizacao().then(setLoc);
  }, []);

  const ligarPush = async () => {
    setOcupado(true);
    try {
      const e = await ativarPush();
      setPush(e);
      if (e === "ativo") toast.success("Notificações ligadas neste aparelho.");
      else if (e === "negado") toast.error("Notificações bloqueadas. Libere em Ajustes do aparelho.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível ligar as notificações.");
    } finally { setOcupado(false); }
  };

  const testarPush = async () => {
    try {
      const reg = await navigator.serviceWorker.getRegistration("/push-sw.js");
      if (!reg) throw new Error();
      await reg.showNotification("ConectCon HUB", { body: "Teste: as notificações estão funcionando neste aparelho.", icon: "/icon-192.png" });
    } catch { toast.error("Não foi possível mostrar o teste. Ligue as notificações primeiro."); }
  };

  const liberarLoc = () => {
    setOcupado(true);
    navigator.geolocation.getCurrentPosition(
      () => { localStorage.setItem(CHAVE_LOCALIZACAO, "1"); setLoc("liberada"); setOcupado(false); toast.success("Localização liberada neste aparelho."); },
      (e) => { setOcupado(false); if (e.code === 1) { setLoc("bloqueada"); toast.error("Localização bloqueada. Libere em Ajustes do aparelho."); } else toast.error("Não foi possível obter a localização agora."); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground">Este aparelho</h3>
      <Linha icone={<BellRing className="size-4" aria-hidden />} titulo="Notificações" status={push ? ROTULO_PUSH[push] : "Verificando…"} ok={push === "ativo"}>
        {push === "pendente" && <Button size="sm" className="min-h-10" disabled={ocupado} onClick={() => void ligarPush()}>Ligar notificações</Button>}
        {push === "ativo" && <Button size="sm" variant="outline" className="min-h-10" onClick={() => void testarPush()}>Enviar teste</Button>}
        {push === "negado" && <p className="text-xs text-muted-foreground">No iPhone: Ajustes → Notificações → ConectCon HUB → Permitir.</p>}
        {push === "instalar_ios" && <p className="text-xs text-muted-foreground">Toque em Compartilhar → Adicionar à Tela de Início, abra pelo ícone e volte aqui.</p>}
      </Linha>
      <Linha icone={<MapPin className="size-4" aria-hidden />} titulo="Localização (interfone e portaria)" status={loc ? ROTULO_LOC[loc] : "Verificando…"} ok={loc === "liberada"}>
        {loc === "pendente" && <Button size="sm" className="min-h-10" disabled={ocupado} onClick={liberarLoc}>Liberar localização</Button>}
        {loc === "bloqueada" && <p className="text-xs text-muted-foreground">No iPhone: Ajustes → Privacidade → Serviços de Localização → Safari/ConectCon.</p>}
      </Linha>
      <Linha icone={<Smartphone className="size-4" aria-hidden />} titulo="Aplicativo" status={instalado ? "Instalado na Tela de Início" : "Aberto pelo navegador"} ok={instalado} />
    </section>
  );
}
