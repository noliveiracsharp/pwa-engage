-- Atende.ai — IA por empresa (chave da plataforma por plano ou chave própria da empresa)
-- Rode no SQL Editor. Pode rodar mais de uma vez.

-- 1) Direito de IA por plano
alter table public.planos_base add column if not exists ia_inclusa boolean not null default false;
alter table public.planos_base add column if not exists ia_cota_mensal integer; -- null = ilimitado

update public.planos_base set ia_inclusa = false, ia_cota_mensal = 3   where lower(nome) like '%start%';
update public.planos_base set ia_inclusa = true,  ia_cota_mensal = 30  where lower(nome) like '%pro%';
update public.planos_base set ia_inclusa = true,  ia_cota_mensal = null where lower(nome) like '%enterprise%';

-- 2) Módulo adicional que libera a IA para qualquer plano
insert into public.modulos_adicionais (nome, descricao, valor_mensal_fixo, status)
select 'Controller Financeiro com IA',
       'Parecer financeiro com inteligência artificial: diagnóstico, plano de ação de despesas e de cobrança.',
       99, true
where not exists (select 1 from public.modulos_adicionais where lower(nome) = lower('Controller Financeiro com IA'));

-- 3) Configuração de IA da empresa (chave guardada fora da tabela empresas)
create table if not exists public.empresas_ia_config (
  empresa_id   text primary key,
  modo         text not null default 'plataforma' check (modo in ('plataforma','propria')),
  provedor     text not null default 'openai' check (provedor in ('openai','gemini','anthropic')),
  modelo       text,
  chave        text,
  atualizado_em timestamptz not null default now()
);
alter table public.empresas_ia_config enable row level security;
-- Sem policies: ninguém lê a tabela direto; só pelas funções abaixo.
revoke all on public.empresas_ia_config from anon, authenticated;

create table if not exists public.ia_uso (
  id         bigserial primary key,
  empresa_id text not null,
  recurso    text not null,
  origem     text not null,
  usuario_id uuid default auth.uid(),
  criado_em  timestamptz not null default now()
);
create index if not exists ia_uso_empresa_mes on public.ia_uso (empresa_id, criado_em);
alter table public.ia_uso enable row level security;
drop policy if exists ia_uso_leitura on public.ia_uso;
create policy ia_uso_leitura on public.ia_uso for select to authenticated
  using (empresa_id = public.app_usuario_empresa_id()::text);
grant select on public.ia_uso to authenticated;

-- 4) Tela: lê a configuração sem expor a chave
create or replace function public.ia_config_resumo()
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object(
    'modo', coalesce(c.modo, 'plataforma'),
    'provedor', coalesce(c.provedor, 'openai'),
    'modelo', c.modelo,
    'tem_chave', c.chave is not null and length(c.chave) > 0,
    'final_chave', case when c.chave is null then null else right(c.chave, 4) end
  )
  from (select public.app_usuario_empresa_id()::text as eid) e
  left join public.empresas_ia_config c on c.empresa_id = e.eid;
$$;

-- 5) Tela: salva modo/provedor/chave (chave vazia = mantém a atual)
create or replace function public.ia_config_salvar(_modo text, _provedor text, _modelo text, _chave text)
returns void language plpgsql security definer set search_path = public as $$
declare eid text := public.app_usuario_empresa_id()::text;
begin
  if eid is null then raise exception 'Empresa não identificada'; end if;
  insert into public.empresas_ia_config (empresa_id, modo, provedor, modelo, chave)
  values (eid, _modo, _provedor, nullif(_modelo, ''), nullif(_chave, ''))
  on conflict (empresa_id) do update set
    modo = excluded.modo, provedor = excluded.provedor, modelo = excluded.modelo,
    chave = coalesce(nullif(_chave, ''), public.empresas_ia_config.chave),
    atualizado_em = now();
end $$;

create or replace function public.ia_config_remover_chave()
returns void language sql security definer set search_path = public as $$
  update public.empresas_ia_config set chave = null, modo = 'plataforma', atualizado_em = now()
  where empresa_id = public.app_usuario_empresa_id()::text;
$$;

-- 6) Servidor: decide qual IA usar e registra o consumo (uma chamada só)
create or replace function public.ia_autorizar(_recurso text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  eid text := public.app_usuario_empresa_id()::text;
  cfg public.empresas_ia_config;
  inclusa boolean := false;
  cota integer;
  addon boolean := false;
  usado integer;
begin
  if eid is null then return jsonb_build_object('permitido', false, 'motivo', 'sem_empresa'); end if;
  select * into cfg from public.empresas_ia_config where empresa_id = eid;

  if cfg.modo = 'propria' and coalesce(cfg.chave, '') <> '' then
    insert into public.ia_uso (empresa_id, recurso, origem) values (eid, _recurso, 'propria');
    return jsonb_build_object('permitido', true, 'origem', 'propria',
      'provedor', cfg.provedor, 'modelo', cfg.modelo, 'chave', cfg.chave);
  end if;

  select coalesce(p.ia_inclusa, false), p.ia_cota_mensal into inclusa, cota
  from public.empresas_assinaturas a join public.planos_base p on p.id = a.plano_base_id
  where a.empresa_id::text = eid limit 1;

  select exists (
    select 1 from public.empresas_assinaturas a
    join public.empresas_assinaturas_modulos am on am.assinatura_id = a.id
    join public.modulos_adicionais m on m.id = am.modulo_id
    where a.empresa_id::text = eid and lower(m.nome) like '%controller%ia%'
  ) into addon;
  if addon then inclusa := true; cota := null; end if;

  select count(*) into usado from public.ia_uso
  where empresa_id = eid and origem = 'plataforma' and criado_em >= date_trunc('month', now());

  if cota is not null and usado >= cota then
    return jsonb_build_object('permitido', false, 'motivo', case when inclusa then 'cota' else 'plano' end,
      'cota', cota, 'usado', usado);
  end if;

  insert into public.ia_uso (empresa_id, recurso, origem) values (eid, _recurso, 'plataforma');
  return jsonb_build_object('permitido', true, 'origem', 'plataforma', 'cota', cota, 'usado', usado + 1);
end $$;

revoke all on function public.ia_config_resumo(), public.ia_config_salvar(text,text,text,text),
  public.ia_config_remover_chave(), public.ia_autorizar(text) from public, anon;
grant execute on function public.ia_config_resumo(), public.ia_config_salvar(text,text,text,text),
  public.ia_config_remover_chave(), public.ia_autorizar(text) to authenticated;
