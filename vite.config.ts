// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

/** Commit do build: variável COMMIT_HASH, o git, ou os ponteiros de .git (a imagem Docker não tem o git instalado). */
function commitAtual(): string {
  const curto = (v: string) => (/^[0-9a-f]{7,40}$/i.test(v.trim()) ? v.trim().slice(0, 8).toLowerCase() : "");
  const informado = curto(process.env["COMMIT_HASH"] ?? "");
  if (informado) return informado;
  try {
    const v = curto(execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString());
    if (v) return v;
  } catch { /* sem git: lê os ponteiros abaixo */ }
  try {
    const head = readFileSync(".git/HEAD", "utf8").trim();
    if (!head.startsWith("ref:")) return curto(head);
    const ref = head.slice(4).trim();
    if (existsSync(`.git/${ref}`)) return curto(readFileSync(`.git/${ref}`, "utf8"));
    const linha = readFileSync(".git/packed-refs", "utf8").split("\n").find((l) => l.endsWith(` ${ref}`));
    return curto(linha?.split(" ")[0] ?? "");
  } catch {
    return "";
  }
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    define: { __BUILD_ID__: JSON.stringify(String(Date.now())), __COMMIT_HASH__: JSON.stringify(commitAtual()) },
    optimizeDeps: { include: ["@radix-ui/react-alert-dialog", "@radix-ui/react-accordion"] },
  },
});
