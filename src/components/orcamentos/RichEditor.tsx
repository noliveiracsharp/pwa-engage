import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Braces,
  Code2,
  Eraser,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Loader2,
  Table2,
  Italic,
  List,
  ListOrdered,
  Palette,
  Pilcrow,
  SquareDashed,
  Underline,
  ArrowUpDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "sonner";
import { paraHtml, TAGS } from "@/lib/propostas";
import { supabase } from "@/integrations/supabase/client";
import { comprimirImagem } from "@/lib/image-compress";

type ModoImagem = "total" | "metade" | "sangria";
const IMAGENS: { modo: ModoImagem; label: string }[] = [
  { modo: "total", label: "Imagem na largura do texto" },
  { modo: "metade", label: "Imagem média centralizada" },
  { modo: "sangria", label: "Imagem de borda a borda (sem margens)" },
];

const QUADRO_COMPARATIVO =
  '<table class="prop-comparativo"><thead><tr><th>Recurso</th><th>Nossa solução</th><th>Alternativa</th></tr></thead><tbody>' +
  '<tr><td>Descreva o recurso</td><td>✔ Incluído</td><td>✘ Não incluído</td></tr>' +
  '<tr><td>Descreva o recurso</td><td>✔ Incluído</td><td>Parcial</td></tr>' +
  '<tr><td>Suporte</td><td>24h por dia</td><td>Horário comercial</td></tr></tbody></table><p></p>';

/** Envia a imagem otimizada e devolve a URL pública. */
async function enviarImagemProposta(f: File): Promise<string> {
  const c = await comprimirImagem(f, "laudo");
  const ext = c.name.split(".").pop() || "webp";
  const path = `propostas/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("chat_media").upload(path, c, { contentType: c.type, upsert: false });
  if (error) throw new Error(error.message);
  return supabase.storage.from("chat_media").getPublicUrl(path).data.publicUrl;
}

/* Cores neutras/da marca: ficam no HTML salvo e precisam ser fixas para sair iguais no PDF. */
const CORES = ["#0b2545", "#13426f", "#0ea5e9", "#0e7490", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#13263f", "#64748b"];
const REALCES = ["#e0f2fe", "#dcfce7", "#fef3c7", "#fee2e2", "#ede9fe", "#f1f5f9"];

const CAIXAS: { label: string; html: string }[] = [
  {
    label: "Destaque (garantia)",
    html: '<div class="prop-box prop-box-info"><strong>Garantia total</strong><p>Se algo não entregar o prometido, ajustamos sem custo.</p></div><p></p>',
  },
  {
    label: "Sucesso / benefício",
    html: '<div class="prop-box prop-box-ok"><strong>Resultado</strong><p>Descreva o benefício principal.</p></div><p></p>',
  },
  {
    label: "Aviso importante",
    html: '<div class="prop-box prop-box-alerta"><strong>Importante</strong><p>Descreva a condição.</p></div><p></p>',
  },
];

const ENTRELINHAS: { v: string; label: string }[] = [
  { v: "1", label: "Simples (1,0)" },
  { v: "1.15", label: "1,15" },
  { v: "1.35", label: "Compacto (1,35)" },
  { v: "1.5", label: "1,5" },
  { v: "1.75", label: "Padrão (1,75)" },
  { v: "2", label: "Duplo (2,0)" },
];
const BLOCOS = "p,h2,h3,li,div,small,td,th,blockquote";

type Props = { value: string; onChange: (html: string) => void; minHeight?: number };

/** Editor visual (contentEditable) com alternância para código HTML. */
export function RichEditor({ value, onChange, minHeight = 160 }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [modo, setModo] = useState<"visual" | "html">("visual");
  const ultimo = useRef<string>("");
  const arquivo = useRef<HTMLInputElement>(null);
  const modoImg = useRef<ModoImagem>("total");
  const faixa = useRef<Range | null>(null);
  const [subindo, setSubindo] = useState(false);

  const guardarCursor = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ref.current?.contains(sel.anchorNode)) faixa.current = sel.getRangeAt(0).cloneRange();
  };

  const inserirImagens = async (files: File[], modo: ModoImagem) => {
    const imgs = files.filter((f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type));
    if (!imgs.length) return;
    if (imgs.some((f) => f.size > 15 * 1024 * 1024)) return void toast.error("Imagem maior que 15 MB.");
    setSubindo(true);
    try {
      for (const f of imgs) {
        const url = (await enviarImagemProposta(f)).replace(/"/g, "%22");
        const el = ref.current;
        if (!el) return;
        el.focus();
        const sel = window.getSelection();
        if (sel && faixa.current) { sel.removeAllRanges(); sel.addRange(faixa.current); }
        document.execCommand("insertHTML", false, `<img src="${url}" alt="" class="prop-img prop-img-${modo}"><p></p>`);
        guardarCursor();
        emitir();
      }
    } catch (x) {
      toast.error(x instanceof Error ? x.message : "Não foi possível enviar a imagem.");
    } finally { setSubindo(false); }
  };

  // Sincroniza conteúdo externo (carregar modelo, troca de orçamento) sem perder o cursor ao digitar.
  useEffect(() => {
    if (modo !== "visual" || !ref.current) return;
    const html = paraHtml(value);
    if (html !== ultimo.current) {
      ref.current.innerHTML = html;
      ultimo.current = html;
    }
  }, [value, modo]);

  const emitir = () => {
    const html = ref.current?.innerHTML ?? "";
    ultimo.current = html;
    onChange(html);
  };

  const cmd = (c: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand("styleWithCSS", false, "true");
    document.execCommand(c, false, arg);
    emitir();
  };

  /** Aplica line-height aos blocos da seleção (inline style: sai igual na prévia, PDF e link público). */
  const entrelinha = (v: string) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && faixa.current && !(sel.rangeCount && el.contains(sel.anchorNode))) { sel.removeAllRanges(); sel.addRange(faixa.current); }
    const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    const alvos = new Set<HTMLElement>();
    const bloco = (n: Node | null) => {
      const e = (n instanceof HTMLElement ? n : n?.parentElement)?.closest(BLOCOS) as HTMLElement | null;
      return e && e !== el && el.contains(e) ? e : null;
    };
    if (r && el.contains(r.commonAncestorContainer)) {
      const a = bloco(r.startContainer); if (a) alvos.add(a);
      const b = bloco(r.endContainer); if (b) alvos.add(b);
      el.querySelectorAll<HTMLElement>(BLOCOS).forEach((n) => { if (r.intersectsNode(n) && !n.querySelector(BLOCOS)) alvos.add(n); });
    }
    if (!alvos.size) {
      if (r && el.contains(r.startContainer)) { document.execCommand("formatBlock", false, "p"); const p = bloco(sel!.anchorNode); if (p) alvos.add(p); }
      else return void toast.info("Posicione o cursor no texto ou selecione os parágrafos.");
    }
    alvos.forEach((n) => { n.style.lineHeight = v === "1.75" ? "" : v; if (!n.getAttribute("style")) n.removeAttribute("style"); });
    emitir();
  };

  const B = ({ t, on, children }: { t: string; on: () => void; children: React.ReactNode }) => (
    <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title={t} aria-label={t}
      onMouseDown={(e) => e.preventDefault()} onClick={on}>
      {children}
    </Button>
  );

  return (
    <div className="rounded-md border bg-background">
      <div className="flex flex-wrap items-center gap-0.5 border-b p-1">
        {modo === "visual" && (
          <>
            <B t="Negrito" on={() => cmd("bold")}><Bold className="h-3.5 w-3.5" /></B>
            <B t="Itálico" on={() => cmd("italic")}><Italic className="h-3.5 w-3.5" /></B>
            <B t="Sublinhado" on={() => cmd("underline")}><Underline className="h-3.5 w-3.5" /></B>
            <B t="Título" on={() => cmd("formatBlock", "h2")}><Heading2 className="h-3.5 w-3.5" /></B>
            <B t="Subtítulo" on={() => cmd("formatBlock", "h3")}><Heading3 className="h-3.5 w-3.5" /></B>
            <B t="Parágrafo" on={() => cmd("formatBlock", "p")}><Pilcrow className="h-3.5 w-3.5" /></B>
            <B t="Lista" on={() => cmd("insertUnorderedList")}><List className="h-3.5 w-3.5" /></B>
            <B t="Lista numerada" on={() => cmd("insertOrderedList")}><ListOrdered className="h-3.5 w-3.5" /></B>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title="Espaçamento entre linhas" aria-label="Espaçamento entre linhas"
                  onMouseDown={(e) => { e.preventDefault(); guardarCursor(); }}>
                  <ArrowUpDown className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
                {ENTRELINHAS.map((o) => (
                  <DropdownMenuItem key={o.v} onSelect={() => entrelinha(o.v)}>{o.label}</DropdownMenuItem>
                ))}
                <p className="px-2 pb-1 pt-2 text-[11px] text-muted-foreground">Aplica aos parágrafos selecionados ou onde está o cursor.</p>
              </DropdownMenuContent>
            </DropdownMenu>
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title="Cor do texto" onMouseDown={(e) => e.preventDefault()}>
                  <Palette className="h-3.5 w-3.5" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
                <p className="mb-1 text-xs text-muted-foreground">Cor do texto</p>
                <div className="grid grid-cols-5 gap-1">
                  {CORES.map((c) => (
                    <button key={c} type="button" className="h-6 w-6 rounded border" style={{ background: c }}
                      onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("foreColor", c)} aria-label={c} />
                  ))}
                </div>
                <label className="mt-2 flex items-center gap-2 text-xs">
                  Personalizada
                  <input type="color" onChange={(e) => cmd("foreColor", e.target.value)} />
                </label>
              </PopoverContent>
            </Popover>
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title="Realce" onMouseDown={(e) => e.preventDefault()}>
                  <Highlighter className="h-3.5 w-3.5" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
                <div className="grid grid-cols-6 gap-1">
                  {REALCES.map((c) => (
                    <button key={c} type="button" className="h-6 w-6 rounded border" style={{ background: c }}
                      onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("hiliteColor", c)} aria-label={c} />
                  ))}
                </div>
              </PopoverContent>
            </Popover>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title="Inserir caixa" onMouseDown={(e) => e.preventDefault()}>
                  <SquareDashed className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
                {CAIXAS.map((c) => (
                  <DropdownMenuItem key={c.label} onSelect={() => cmd("insertHTML", c.html)}>{c.label}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title="Inserir variável" onMouseDown={(e) => e.preventDefault()}>
                  <Braces className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
                {TAGS.map((t) => (
                  <DropdownMenuItem key={t} onSelect={() => cmd("insertText", t)}>{t}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title="Inserir imagem" aria-label="Inserir imagem"
                  disabled={subindo} onMouseDown={(e) => { e.preventDefault(); guardarCursor(); }}>
                  {subindo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
                {IMAGENS.map((m) => (
                  <DropdownMenuItem key={m.modo} onSelect={() => { modoImg.current = m.modo; arquivo.current?.click(); }}>{m.label}</DropdownMenuItem>
                ))}
                <p className="px-2 pb-1 pt-2 text-[11px] text-muted-foreground">Também dá para colar (Ctrl+V) ou arrastar. A imagem é otimizada antes do envio.</p>
              </DropdownMenuContent>
            </DropdownMenu>
            <B t="Inserir quadro comparativo" on={() => cmd("insertHTML", QUADRO_COMPARATIVO)}><Table2 className="h-3.5 w-3.5" /></B>
            <B t="Limpar formatação" on={() => cmd("removeFormat")}><Eraser className="h-3.5 w-3.5" /></B>
          </>
        )}
        <Button type="button" variant={modo === "html" ? "secondary" : "ghost"} size="sm" className="ml-auto h-7 text-xs"
          onClick={() => {
            if (modo === "visual") onChange(paraHtml(value));
            ultimo.current = "";
            setModo(modo === "visual" ? "html" : "visual");
          }}>
          <Code2 className="mr-1 h-3.5 w-3.5" /> {modo === "visual" ? "HTML" : "Visual"}
        </Button>
      </div>
      <input ref={arquivo} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
        onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; void inserirImagens(fs, modoImg.current); }} />
      {modo === "visual" ? (
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          onInput={emitir}
          onKeyUp={guardarCursor}
          onMouseUp={guardarCursor}
          onPaste={(e) => {
            const fs = Array.from(e.clipboardData.files);
            if (fs.some((f) => f.type.startsWith("image/"))) { e.preventDefault(); guardarCursor(); void inserirImagens(fs, "total"); }
          }}
          onDrop={(e) => {
            const fs = Array.from(e.dataTransfer.files);
            if (fs.some((f) => f.type.startsWith("image/"))) { e.preventDefault(); guardarCursor(); void inserirImagens(fs, "total"); }
          }}
          className="prop-rich max-h-[420px] overflow-y-auto p-3 text-sm outline-none"
          style={{ minHeight }}
        />
      ) : (
        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="min-h-[200px] rounded-none border-0 font-mono text-xs focus-visible:ring-0"
        />
      )}
    </div>
  );
}
