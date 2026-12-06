import { describe, expect, it } from "vitest";
import { clientePorTelefone } from "@/lib/lead-cliente";

const parceiros = [
  { id: "f", is_cliente: false, telefone1: "(12) 99111-2222" },
  { id: "c", is_cliente: true, celular: "12 99111-2222" },
];

describe("clientePorTelefone", () => {
  it("reconhece o mesmo número com DDI e formatação diferente", () => {
    expect(clientePorTelefone(parceiros, "5512991112222")?.["id"]).toBe("c");
  });
  it("ignora quem não é cliente e telefones curtos", () => {
    expect(clientePorTelefone([parceiros[0]!], "5512991112222")).toBeNull();
    expect(clientePorTelefone(parceiros, "1234")).toBeNull();
  });
});
