-- Atende.ai — CNPJ/CPF únicos
-- Rode em partes no SQL Editor. Passo 1 só lista; passo 2 resolve; passo 3 cria as travas.

-- ============ PASSO 1: conferir duplicados ============
select empresa_id, regexp_replace(documento, '\D', '', 'g') as doc,
       count(*) as qtd, array_agg(id order by created_at nulls last, id) as ids,
       array_agg(razao_social) as nomes
from public.parceiros
where coalesce(regexp_replace(documento, '\D', '', 'g'), '') <> ''
group by 1, 2 having count(*) > 1;

-- ============ PASSO 2: unificar duplicados ============
-- Mantém o registro MAIS ANTIGO e repassa as referências dos demais para ele.
do $$
declare r record; t record;
begin
  create temp table _dup on commit drop as
  select id as dup_id,
         first_value(id) over (partition by empresa_id, regexp_replace(documento, '\D', '', 'g')
                               order by created_at nulls last, id) as keep_id
  from public.parceiros
  where coalesce(regexp_replace(documento, '\D', '', 'g'), '') <> '';
  delete from _dup where dup_id = keep_id;

  -- Repassa toda FK que aponta para parceiros(id)
  for t in
    select cl.relname as tabela, a.attname as coluna
    from pg_constraint c
    join pg_class cl on cl.oid = c.conrelid
    join pg_namespace n on n.oid = cl.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.parceiros'::regclass
  loop
    execute format('update public.%I x set %I = d.keep_id from _dup d where x.%I = d.dup_id',
                   t.tabela, t.coluna, t.coluna);
  end loop;

  delete from public.parceiros p using _dup d where p.id = d.dup_id;
end $$;

-- ============ PASSO 3: travas no banco ============
-- Parceiros: único por empresa (mesmo fornecedor pode existir em empresas diferentes)
create unique index if not exists parceiros_empresa_documento_unico
  on public.parceiros (empresa_id, (regexp_replace(documento, '\D', '', 'g')))
  where documento is not null and regexp_replace(documento, '\D', '', 'g') <> '';

-- Empresas: CNPJ/CPF único no sistema
create unique index if not exists empresas_documento_unico
  on public.empresas ((regexp_replace(cnpj_cpf, '\D', '', 'g')))
  where cnpj_cpf is not null and regexp_replace(cnpj_cpf, '\D', '', 'g') <> '';

-- Usuários: CPF único no sistema
create unique index if not exists usuarios_cpf_unico
  on public.usuarios ((regexp_replace(cpf, '\D', '', 'g')))
  where cpf is not null and regexp_replace(cpf, '\D', '', 'g') <> '';

-- Pessoas/contatos: CPF único por empresa
create unique index if not exists pessoas_empresa_cpf_unico
  on public.pessoas (empresa_id, (regexp_replace(cpf, '\D', '', 'g')))
  where cpf is not null and regexp_replace(cpf, '\D', '', 'g') <> '';
-- Se algum índice do passo 3 falhar com "duplicate key", há duplicados nessa tabela: me avise que gero a limpeza dela.
