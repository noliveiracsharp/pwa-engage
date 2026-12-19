import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client",()=>({supabase:{rpc:vi.fn()}}));
import { agendasNoEscopo } from "./planner-escopo";
describe("Agendas do Planner",()=>{
  it("colaborador ignora agenda alheia e sobreposições antigas",()=>expect(agendasNoEscopo("ana",false,"beto",["beto","clara"])).toEqual(["ana"]));
  it("gestor mantém principal e sobreposição sem repetir",()=>expect(agendasNoEscopo("ana",true,"beto",["ana","beto"])).toEqual(["beto","ana"]));
  it("limita o conjunto ao limite aceito pelo banco",()=>expect(agendasNoEscopo("ana",true,"ana",Array.from({length:60},(_,n)=>String(n)))).toHaveLength(50));
});
