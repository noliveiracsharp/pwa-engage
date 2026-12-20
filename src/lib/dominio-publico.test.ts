import { describe, expect, it } from "vitest";
import { ambienteDoHost, origemPublica } from "./dominio-publico";

describe("origem dos links públicos", () => {
  it("mantém produção e homologação como estão", () => {
    expect(origemPublica("https://conectcon.app")).toBe("https://conectcon.app");
    expect(origemPublica("https://homolog.conectcon.app")).toBe("https://homolog.conectcon.app");
  });
  it("troca prévia, endereço lovable e máquina local pelo oficial", () => {
    expect(origemPublica("https://id-preview--abc.lovable.app")).toBe("https://conectcon.app");
    expect(origemPublica("https://pwa-engage.lovable.app")).toBe("https://conectcon.app");
    expect(origemPublica("http://localhost:8080")).toBe("https://conectcon.app");
    expect(origemPublica("")).toBe("https://conectcon.app");
  });
  it("identifica o ambiente pelo endereço", () => {
    expect(ambienteDoHost("conectcon.app")).toBe("Produção");
    expect(ambienteDoHost("homolog.conectcon.app")).toBe("Homologação");
    expect(ambienteDoHost("localhost")).toBe("Prévia");
  });
});
