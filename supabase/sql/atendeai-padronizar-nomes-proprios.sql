-- Atende.ai — Padroniza nomes já gravados ("A CASA DO MICRO LTDA" -> "A Casa do Micro LTDA")
-- Mesmas regras de src/lib/nome-proprio.ts. Rode no SQL Editor.

create or replace function public.formatar_nome_proprio(texto text)
returns text language plpgsql immutable as $$
declare
  minus text[] := array['de','da','do','das','dos','e','em','na','no','nas','nos','para','com','por','a','o','as','os','à','ao','aos'];
  siglas text[] := array['LTDA','ME','EPP','EIRELI','SA','S.A.','S/A','S.A','SS','MEI','SLU','CIA','EI','ONG','CNPJ','CPF','TI','RH','II','III','IV','VI','VII','VIII','IX','XI','XII'];
  s text; palavra text; parte text; res text := ''; pal text; i int := 0;
begin
  s := btrim(regexp_replace(coalesce(texto,''), '\s+', ' ', 'g'));
  if s = '' then return texto; end if;
  foreach palavra in array string_to_array(s, ' ') loop
    i := i + 1;
    if upper(regexp_replace(palavra, '[,;]$', '')) = any(siglas) then
      pal := upper(palavra);
    elsif i > 1 and lower(palavra) = any(minus) then
      pal := lower(palavra);
    else
      pal := '';
      for parte in select m[1] from regexp_matches(lower(palavra), '([^-''’]+|[-''’])', 'g') as m loop
        pal := pal || upper(left(parte,1)) || substr(parte,2);
      end loop;
    end if;
    res := res || case when i > 1 then ' ' else '' end || pal;
  end loop;
  return res;
end $$;

-- 1) PRÉVIA (confira antes de atualizar)
select 'parceiros' tabela, razao_social antes, public.formatar_nome_proprio(razao_social) depois from public.parceiros
 where razao_social is distinct from public.formatar_nome_proprio(razao_social) limit 50;

-- 2) ATUALIZAÇÃO
update public.parceiros set
  razao_social  = public.formatar_nome_proprio(razao_social),
  nome_fantasia = public.formatar_nome_proprio(nome_fantasia)
 where razao_social is distinct from public.formatar_nome_proprio(razao_social)
    or nome_fantasia is distinct from public.formatar_nome_proprio(nome_fantasia);

update public.empresas set
  nome   = public.formatar_nome_proprio(nome),
  titulo = public.formatar_nome_proprio(titulo)
 where nome is distinct from public.formatar_nome_proprio(nome)
    or titulo is distinct from public.formatar_nome_proprio(titulo);

update public.usuarios set nome = public.formatar_nome_proprio(nome)
 where nome is distinct from public.formatar_nome_proprio(nome);

update public.pessoas set nome = public.formatar_nome_proprio(nome)
 where nome is distinct from public.formatar_nome_proprio(nome);
