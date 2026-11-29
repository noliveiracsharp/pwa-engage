import { useEffect, useState } from "react";
import { BellRing, MapPin, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ativarPush, desativarPush, estadoPush, testarPushServidor, type EstadoPush } from "@/lib/push";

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

function Linha({ icone, titulo, status, ok, children, interruptor }: { icone: React.ReactNode; titulo: string; status: string; ok: boolean; children?: React.ReactNode; interruptor?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">{icone}</span>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium">{titulo}</p>
          <p className={`text-xs ${ok ? "text-emerald-600" : "text-muted-foreground"}`}>{status}</p>
        </div>
        <div className="shrink-0">{interruptor}</div>
      </div>
      {children && <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

const AJUSTES_PUSH = "No iPhone: Ajustes → Notificações → ConectCon HUB → Permitir Notificações. No Android: segure o ícone do app → Informações do app → Notificações.";
const AJUSTES_LOC = "No iPhone: Ajustes → Privacidade e Segurança → Serviços de Localização → Sites do Safari → Durante o Uso. No Android: segure o ícone do app → Informações do app → Permissões → Localização.";

/** Notificações e localização deste aparelho (PWA), ligadas/desligadas por interruptor. */
export function AparelhoConfig() {
  const [push, setPush] = useState<EstadoPush | null>(null);
  const [loc, setLoc] = useState<EstadoLoc | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [contagem, setContagem] = useState(0);
  const instalado = typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);

  useEffect(() => {
    void estadoPush().then(setPush).catch(() => setPush("indisponivel"));
    void lerLocalizacao().then(setLoc);
  }, []);

  useEffect(() => {
    if (contagem <= 0) return;
    const t = setTimeout(() => setContagem((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [contagem]);

  const alternarPush = async (ligar: boolean) => {
    setOcupado(true);
    try {
      if (!ligar) {
        await desativarPush();
        setPush("pendente");
        toast.success("Notificações desligadas neste aparelho.");
        return;
      }
      const e = await ativarPush();
      setPush(e);
      if (e === "ativo") toast.success("Notificações ligadas neste aparelho.");
      else if (e === "negado") toast.error("Notificações bloqueadas. Libere nos ajustes do aparelho.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível alterar as notificações.");
    } finally { setOcupado(false); }
  };

  const testarAberto = async () => {
    try {
      const reg = await navigator.serviceWorker.getRegistration("/push-sw.js");
      if (!reg) throw new Error();
      await reg.showNotification("ConectCon HUB", { body: "Teste: as notificações estão funcionando neste aparelho.", icon: "/icon-192.png" });
    } catch { toast.error("Não foi possível mostrar o teste. Ligue as notificações primeiro."); }
  };

  const testarFechado = async () => {
    try {
      await testarPushServidor(20);
      setContagem(20);
      toast.success("Feche o app agora. A notificação chega em cerca de 20 segundos.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível agendar o teste.");
    }
  };

  const alternarLoc = (ligar: boolean) => {
    if (!ligar) {
      localStorage.removeItem(CHAVE_LOCALIZACAO);
      void lerLocalizacao().then((e) => {
        setLoc(e);
        if (e === "liberada") toast.info("Para bloquear de vez, desligue nos ajustes do aparelho.");
        else toast.success("Localização desligada neste aparelho.");
      });
      return;
    }
    setOcupado(true);
    navigator.geolocation.getCurrentPosition(
      () => { localStorage.setItem(CHAVE_LOCALIZACAO, "1"); setLoc("liberada"); setOcupado(false); toast.success("Localização liberada neste aparelho."); },
      (e) => { setOcupado(false); if (e.code === 1) { setLoc("bloqueada"); toast.error("Localização bloqueada. Libere nos ajustes do aparelho."); } else toast.error("Não foi possível obter a localização agora."); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const pushPodeAlternar = push === "ativo" || push === "pendente" || push === "negado";
  const locPodeAlternar = loc === "liberada" || loc === "pendente" || loc === "bloqueada";

  return (
    <section className="space-y-3">
      <Linha
        icone={<BellRing className="size-4" aria-hidden />}
        titulo="Notificações"
        status={push ? ROTULO_PUSH[push] : "Verificando…"}
        ok={push === "ativo"}
        interruptor={pushPodeAlternar && (
          <Switch aria-label="Notificações neste aparelho" checked={push === "ativo"} disabled={ocupado}
            onCheckedChange={(v) => { if (push === "negado") { toast.info(AJUSTES_PUSH); return; } void alternarPush(v); }} />
        )}
      >
        {push === "ativo" && (
          <>
            <Button size="sm" variant="outline" className="min-h-10" onClick={() => void testarAberto()}>Testar agora</Button>
            <Button size="sm" className="min-h-10" disabled={contagem > 0} onClick={() => void testarFechado()}>
              {contagem > 0 ? `Feche o app… ${contagem}s` : "Testar com o app fechado"}
            </Button>
          </>
        )}
        {push === "negado" && <p className="text-xs text-muted-foreground">{AJUSTES_PUSH}</p>}
        {push === "instalar_ios" && <p className="text-xs text-muted-foreground">Toque em Compartilhar → Adicionar à Tela de Início, abra pelo ícone e volte aqui.</p>}
      </Linha>
      <Linha
        icone={<MapPin className="size-4" aria-hidden />}
        titulo="Localização (interfone e portaria)"
        status={loc ? ROTULO_LOC[loc] : "Verificando…"}
        ok={loc === "liberada"}
        interruptor={locPodeAlternar && (
          <Switch aria-label="Localização neste aparelho" checked={loc === "liberada"} disabled={ocupado}
            onCheckedChange={(v) => { if (loc === "bloqueada") { toast.info(AJUSTES_LOC); return; } alternarLoc(v); }} />
        )}
      >
        {loc === "bloqueada" && <p className="text-xs text-muted-foreground">{AJUSTES_LOC}</p>}
      </Linha>
      <Linha icone={<Smartphone className="size-4" aria-hidden />} titulo="Aplicativo" status={instalado ? "Instalado na Tela de Início" : "Aberto pelo navegador"} ok={instalado} />
    </section>
  );
}
