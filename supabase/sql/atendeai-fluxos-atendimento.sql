-- Atende.ai — Construtor Visual de Fluxos de Atendimento
-- Execute no SQL Editor. Cada fluxo guarda seus blocos e ligações (formato do canvas) em jsonb.
BEGIN;

create table if not exists public.fluxos_atendimento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid references public.empresas(id) on delete cascade,
  nome text not null,
  descricao text,
  ativo boolean not null default false,
  gatilho text not null default 'mensagem_recebida', -- mensagem_recebida | palavra_chave | novo_contato
  palavras_chave text,
  instancia_id uuid,
  nos jsonb not null default '[]'::jsonb,
  conexoes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fluxos_atendimento_empresa_idx on public.fluxos_atendimento (empresa_id);

-- Em que ponto do fluxo cada atendimento está (usado pelo motor de execução)
create table if not exists public.fluxos_execucoes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid references public.empresas(id) on delete cascade,
  fluxo_id uuid not null references public.fluxos_atendimento(id) on delete cascade,
  atendimento_id uuid,
  pessoa_id uuid,
  no_atual text,
  variaveis jsonb not null default '{}'::jsonb,
  status text not null default 'ativo', -- ativo | aguardando | finalizado | transbordo
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fluxos_execucoes_atend_idx on public.fluxos_execucoes (atendimento_id, status);

grant select, insert, update, delete on public.fluxos_atendimento, public.fluxos_execucoes to authenticated;
grant all on public.fluxos_atendimento, public.fluxos_execucoes to service_role;

alter table public.fluxos_atendimento enable row level security;
alter table public.fluxos_execucoes enable row level security;

drop policy if exists fluxos_empresa on public.fluxos_atendimento;
create policy fluxos_empresa on public.fluxos_atendimento for all to authenticated
  using (public.app_is_master() or empresa_id = public.app_usuario_empresa_id())
  with check (public.app_is_master() or empresa_id = public.app_usuario_empresa_id());

drop policy if exists fluxos_exec_empresa on public.fluxos_execucoes;
create policy fluxos_exec_empresa on public.fluxos_execucoes for all to authenticated
  using (public.app_is_master() or empresa_id = public.app_usuario_empresa_id())
  with check (public.app_is_master() or empresa_id = public.app_usuario_empresa_id());

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Depois: cadastre em /funcoes a função "Fluxos de Atendimento" com caminho /fluxos
-- (como menu ou como aba de Atendimentos) e libere nos perfis desejados.
