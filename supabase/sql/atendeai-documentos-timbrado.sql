-- Folha timbrada na página pública de assinatura: devolve logo, telefone e endereço da empresa.
create or replace function public.obter_documento_publico(_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.documentos; e jsonb;
begin
  select * into d from public.documentos
   where token_publico = _token and exige_assinatura_digital and status <> 'cancelado';
  if not found then return jsonb_build_object('encontrado', false); end if;
  select to_jsonb(x) into e from (select * from public.empresas where id = d.empresa_id) x;
  return jsonb_build_object(
    'encontrado', true,
    'documento', jsonb_build_object(
      'id', d.id, 'titulo', d.titulo, 'conteudo', d.conteudo, 'status', d.status,
      'dt_emissao', d.dt_emissao, 'dt_vencimento', d.dt_vencimento,
      'entidade_tipo', d.entidade_tipo, 'entidade_nome', d.entidade_nome,
      'assinado_nome', d.assinado_nome, 'assinado_documento', d.assinado_documento,
      'assinado_ip', d.assinado_ip, 'assinado_hash', d.assinado_hash, 'assinado_em', d.assinado_em),
    'empresa', jsonb_build_object(
      'razao_social', coalesce(e->>'razao_social', e->>'nome', e->>'descricao'),
      'cnpj', coalesce(e->>'cnpj', e->>'documento'),
      'logo', coalesce(e->>'logo_claro', e->>'logo', e->>'logo_url', e->>'logotipo'),
      'telefone', coalesce(e->>'telefone', e->>'fone', e->>'celular', e->>'whatsapp'),
      'endereco', coalesce(e->>'endereco', e->>'logradouro'),
      'numero_endereco', coalesce(e->>'numero_endereco', e->>'numero'),
      'bairro', e->>'bairro', 'cidade', coalesce(e->>'cidade', e->>'municipio'),
      'uf', coalesce(e->>'uf', e->>'estado'), 'cep', e->>'cep'));
end $$;
grant execute on function public.obter_documento_publico(text) to anon, authenticated;
