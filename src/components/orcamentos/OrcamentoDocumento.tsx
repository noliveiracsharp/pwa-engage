import { rowId } from "@/lib/crud";
import { formatCpfCnpj, formatPhoneDisplay } from "@/lib/input-masks";
import { textoDetalhe, agruparPorBloco, formatBRL, formatDate, formatQtd, modalidadeLabel, modalidadeOf, naturezaOf, num, parcelasFromValue, situacaoOf } from "@/lib/orcamentos";
import { pick, type Row } from "@/lib/row";
import { agruparServicos, type ParcelaServico } from "@/lib/oferta-cronogramas";
import { numeroComVersao } from "@/lib/oferta-versoes";
import { ehHtml, htmlSeguro } from "@/lib/propostas";

export type OrcamentoDocumentoProps = {
  id?: string;
  orcamento: Row;
  linhas: Row[];
  empresa: Row | null | undefined;
  cliente: Row | undefined;
  vendedor: Row | undefined;
  itens: Row[];
  unidades: Row[];
  marcas: Row[];
  /** Oculta as linhas de assinatura manuais (usado na proposta digital). */
  semAceite?: boolean;
};

const txt = (v: unknown) => {
  const s = String(v ?? "").trim();
  return s === "null" || s === "undefined" ? "" : s;
};

function enderecoDe(r: Row | undefined | null): string {
  if (!r) return "";
  const rua = [
    txt(pick(r, ["endereco", "logradouro"])),
    txt(pick(r, ["numero_endereco", "numero"])),
  ]
    .filter(Boolean)
    .join(", ");
  const local = [txt(pick(r, ["bairro"])), txt(pick(r, ["cidade", "municipio"]))]
    .filter(Boolean)
    .join(" - ");
  const uf = txt(pick(r, ["uf", "estado"]));
  const cep = txt(pick(r, ["cep"]));
  return [rua, local, uf, cep && `CEP ${cep}`].filter(Boolean).join(" · ");
}

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="orc-bloco">
      <h2>{titulo}</h2>
      <div>{children}</div>
    </section>
  );
}

/** Folha comercial do orçamento (reutilizada no PDF clássico e na proposta digital). */
export function OrcamentoDocumento({ id, orcamento, linhas, empresa, cliente, vendedor, itens, unidades, marcas, semAceite }: OrcamentoDocumentoProps) {
  const itemById = new Map(itens.map((i) => [String(rowId(i) ?? ""), i]));
  const unidadeById = new Map(unidades.map((u) => [String(rowId(u) ?? ""), u]));
  const marcaById = new Map(marcas.map((m) => [String(rowId(m) ?? ""), m]));

  const numero = numeroComVersao(txt(orcamento["numero"]), orcamento["versao_atual"]) || "Oferta";
  const situacao = situacaoOf(orcamento["situacao"]);
  const parcelas = parcelasFromValue(orcamento["parcelas"]);
  const servicosSep = agruparServicos(
    (Array.isArray(orcamento["parcelas_servicos"]) ? (orcamento["parcelas_servicos"] as ParcelaServico[]) : [])
      .map((p) => ({ ...p, linha: String(p.sid ?? p.linha ?? ""), valor: num(p.valor), numero: num(p.numero) })),
  );
  const mostrarInclusos = orcamento["mostrar_valores_inclusos"] === true;
  const descontoValor = num(orcamento["desconto_valor"]);
  const frete = num(orcamento["frete"]);
  const adicionais = num(orcamento["valores_adicionais"]);

  const empresaNome =
    txt(pick(empresa ?? {}, ["nome", "razao_social", "nome_fantasia", "titulo"])) ||
    "Minha empresa";
  const empresaLogo = txt(pick(empresa ?? {}, ["logo", "logo_url", "logotipo", "imagem"]));
  const clienteNome = txt(pick(cliente ?? {}, ["razao_social", "nome_fantasia", "nome"])) || "—";

  const linhasOrdenadas = [...linhas].sort(
    (a, b) => Number(a["ordem"] ?? 0) - Number(b["ordem"] ?? 0),
  );
  const natDe = (l: Row) =>
    naturezaOf(l["natureza"], itemById.get(String(pick(l, ["item_id"]) ?? ""))?.["tipo"]);
  // Com "mostrar valores", os inclusos viram itens normais; sem, ficam só na lista de conferência
  // e saem do total exibido ao cliente (o total interno segue completo para compras/financeiro).
  // Inclusos ficam no próprio ambiente; só o preço unitário vira "Incluso". Totais seguem completos.
  const linhasInclusas: Row[] = [];
  const linhasCobradas = linhasOrdenadas;
  const ocultaValor = (l: Row) => !mostrarInclusos && l["incluso"] === true;
  const valorInclusos = linhasInclusas
    .filter((l) => natDe(l) !== "recorrente")
    .reduce((s, l) => s + num(l["total_linha"]), 0);
  const totalItens = Math.max(0, num(orcamento["total_itens"]) - valorInclusos);
  const totalLiquido = Math.max(0, num(orcamento["total_liquido"]) - valorInclusos);
  const linhasImpl = linhasCobradas.filter((l) => natDe(l) !== "recorrente");
  const linhasRec = linhasCobradas.filter((l) => natDe(l) === "recorrente");
  const modalidade = modalidadeOf(orcamento["modalidade"]);
  const temImpl = linhasImpl.length > 0 || linhasRec.length === 0 || num(orcamento["total_liquido"]) - valorInclusos > 0.004;
  const descontoAvista = num(orcamento["desconto_avista_valor"]);
  const totalAvista = num(orcamento["total_avista"]) || totalLiquido - descontoAvista;
  const taxaInstalacao = num(orcamento["taxa_instalacao"]);
  const isenta = orcamento["taxa_instalacao_isenta"] === true;
  const vigencia = num(orcamento["vigencia_meses"]) || 36;
  const reajuste = txt(orcamento["reajuste_indice"]) || "IPCA";
  const totalRecorrente =
    num(orcamento["total_recorrente"]) || linhasRec.reduce((s, l) => s + num(l["total_linha"]), 0);

  const datasItens = linhasRec.map((l) => txt(l["dt_inicio_faturamento"]).slice(0, 10)).filter(Boolean).sort();
  const primeiroFat = txt(orcamento["dt_primeiro_faturamento"]).slice(0, 10) || datasItens[0] || "";


  const temProdPag = !!(txt(orcamento["forma_pagamento"]) || parcelas.length > 0 || modalidade !== "prazo");
  const blocoProdutos = () => (
    <Bloco titulo={`Forma de pagamento · Produtos e equipamentos · ${modalidadeLabel(modalidade)}`}>
                  {modalidade === "avista" && (
                    <div className="orc-avista">
                      {descontoAvista > 0 ? (
                        <>De <s>{formatBRL(totalLiquido)}</s> por <strong>{formatBRL(totalAvista)}</strong> à vista</>
                      ) : (
                        <>Pagamento à vista: <strong>{formatBRL(totalAvista)}</strong></>
                      )}
                    </div>
                  )}
                  {modalidade === "comodato" && (
                    <div className="orc-texto">
                      Equipamentos cedidos em <strong>regime de comodato</strong>, permanecendo propriedade da contratada.
                      {taxaInstalacao > 0 && (
                        <div>
                          Taxa de instalação: {isenta ? (
                            <><s>{formatBRL(taxaInstalacao)}</s> <strong>isenta</strong> mediante permanência de {vigencia} meses (cobrada integralmente em caso de cancelamento antecipado).</>
                          ) : (
                            <strong>{formatBRL(taxaInstalacao)}</strong>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {txt(orcamento["forma_pagamento"]) && (
                    <div>
                      <strong>{txt(orcamento["forma_pagamento"])}</strong>
                      {parcelas.length > 1 && <> · {parcelas.length}x</>}
                    </div>
                  )}
                  {txt(orcamento["forma_pagamento_obs"]) && (
                    <p className="orc-texto">{txt(orcamento["forma_pagamento_obs"])}</p>
                  )}
                  {parcelas.length > 1 && (
                    <table className="orc-parcelas">
                      <thead>
                        <tr>
                          <th>Parcela</th>
                          <th>Vencimento</th>
                          <th className="orc-right">Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parcelas.map((p) => (
                          <tr key={p.numero}>
                            <td>
                              {p.numero}/{parcelas.length}
                            </td>
                            <td>{formatDate(p.vencimento)}</td>
                            <td className="orc-right">{formatBRL(p.valor)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Bloco>
  );
  const blocoServico = ({ linha, parcelas: ps }: { linha: string; parcelas: ParcelaServico[] }) => {
    const p0 = ps[0]!;
                const total = ps.reduce((s, p) => s + p.valor, 0);
                return (
                  <Bloco key={linha} titulo={`Forma de pagamento · ${p0.descricao}`}>
                    <div>
                      <strong>{p0.forma || txt(orcamento["forma_pagamento"]) || "Pagamento"}</strong>
                      {ps.length > 1 && <> · {ps.length}x</>} · total {formatBRL(total)}
                    </div>
                    <table className="orc-parcelas">
                      <thead>
                        <tr><th>Parcela</th><th>Vencimento</th><th className="orc-right">Valor</th></tr>
                      </thead>
                      <tbody>
                        {ps.map((p) => (
                          <tr key={p.numero}>
                            <td>{p.numero}/{ps.length}{p.numero === 1 && ps.length > 1 && num(p0.entrada) > 0 ? " (entrada)" : ""}</td>
                            <td>{formatDate(p.vencimento)}</td>
                            <td className="orc-right">{formatBRL(p.valor)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Bloco>
                );
              
  };
  const blocosAmb = new Map<string, string[]>();
  {
    const gs = agruparPorBloco(linhasImpl, (l) => String(l["bloco"] ?? ""));
    const comProd = gs.find((g) => g.rows.some((l) => natDe(l) === "produto"));
    const nomes = new Set(gs.map((g) => g.bloco));
    if (gs.some((g) => g.bloco)) {
      if (comProd && temProdPag) blocosAmb.set(comProd.bloco, ["__prod"]);
      for (const sv of servicosSep) {
        const b = sv.parcelas[0]?.bloco ?? "";
        if (nomes.has(b)) blocosAmb.set(b, [...(blocosAmb.get(b) ?? []), sv.linha]);
      }
    }
  }
  const usados = new Set([...blocosAmb.values()].flat());
  const pagamentosDo = (bloco: string) => {
    const ids = blocosAmb.get(bloco) ?? [];
    if (!ids.length) return null;
    return (
      <div className="orc-condicoes orc-amb-pag">
        {ids.map((id) => id === "__prod" ? <div key="__prod">{blocoProdutos()}</div> : (() => { const sv = servicosSep.find((x) => x.linha === id); return sv ? blocoServico(sv) : null; })())}
      </div>
    );
  };

  const ambDe = (rows: Row[]) => agruparPorBloco(rows, (l) => String(l["bloco"] ?? "")).map((g) => ({ nome: g.bloco || "Itens gerais", total: g.rows.reduce((t, l) => t + num(l["total_linha"]), 0) }));
  const ambImpl = ambDe(linhasImpl);
  const ambRec = ambDe(linhasRec);
  const tabela = (rows: Row[], mensal: boolean) => {
    const grupos = agruparPorBloco(rows, (l) => String(l["bloco"] ?? ""));
    if (!grupos.some((g) => g.bloco)) return tabelaSimples(rows, mensal);
    return (
      <>
        {grupos.map((g, gi) => {
          const sub = g.rows.reduce((s, l) => s + num(l["total_linha"]), 0);
          const nome = g.bloco || "Itens gerais";
          return (
            <div key={g.bloco || "_geral"} className="orc-amb">
              <div className="orc-amb-head">
                <div>
                  <span className="orc-amb-idx">Ambiente {gi + 1}</span>
                  <strong>{nome}</strong>
                </div>
                <span className="orc-amb-qtd">
                  {g.rows.length} {g.rows.length === 1 ? "item" : "itens"}
                </span>
              </div>
              {tabelaSimples(g.rows, mensal)}
              <div className="orc-amb-foot">
                <span>Subtotal · {nome}{mensal ? " (mensal)" : ""}</span>
                <strong>{formatBRL(sub)}</strong>
              </div>
              {!mensal && pagamentosDo(g.bloco)}
            </div>
          );
        })}
      </>
    );
  };

  const tabelaSimples = (rows: Row[], mensal: boolean) => (
    <table className="orc-tabela">
      <thead>
        <tr>
          <th className="orc-col-num">#</th>
          <th>{mensal ? "Serviço" : "Descrição"}</th>
          <th className="orc-right">Qtd.</th>
          <th>Un.</th>
          <th className="orc-right">{mensal ? "Mensal unit." : "Valor unit."}</th>
          <th className="orc-right">{mensal ? "Mensalidade" : "Total"}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((l, i) => {
          const item = itemById.get(String(pick(l, ["item_id"]) ?? ""));
          const marca = marcaById.get(String(pick(item ?? {}, ["itens_marcas_id"]) ?? ""));
          const nomeMarca = txt(pick(marca ?? {}, ["descricao"]));
          const unidade = unidadeById.get(String(pick(l, ["unidade_medida_id"]) ?? ""));
          const descricao = txt(pick(item ?? {}, ["descricao"])) || textoDetalhe(l["detalhe"]) || "Item";
          const detalhe = txt(l["detalhe"]);
          return (
            <tr key={String(rowId(l) ?? i)}>
              <td className="orc-col-num">{i + 1}</td>
              <td>
                <strong>{descricao}</strong>
                {nomeMarca && <div className="orc-detalhe">Marca: {nomeMarca}</div>}
                {detalhe && textoDetalhe(detalhe) !== descricao && <div className="orc-detalhe prop-rich" dangerouslySetInnerHTML={{ __html: htmlSeguro(detalhe) }} />}
                {mensal && (txt(l["dt_inicio_faturamento"]) || primeiroFat) && (
                  <div className="orc-detalhe">Cobrança a partir de: {formatDate(txt(l["dt_inicio_faturamento"]) || primeiroFat)}</div>
                )}
              </td>
              <td className="orc-right">{formatQtd(l["quantidade"])}</td>
              <td>{txt(pick(unidade ?? {}, ["sigla", "descricao"])) || "—"}</td>
              <td className="orc-right">{ocultaValor(l) ? "Incluso" : formatBRL(l["valor_unitario"])}</td>
              <td className="orc-right">{ocultaValor(l) ? "Incluso" : formatBRL(l["total_linha"])}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
        <div id={id} className="orc-doc">
          {/* ----------------------- cabeçalho ----------------------- */}
          <header className="orc-top">
            <div className="orc-emitente">
              {empresaLogo ? (
                <img src={empresaLogo} alt={empresaNome} className="orc-logo" />
              ) : (
                <div className="orc-logo-fallback">{empresaNome.slice(0, 2).toUpperCase()}</div>
              )}
              <div>
                <strong>{empresaNome}</strong>
                {txt(pick(empresa ?? {}, ["razao_social"])) &&
                  txt(pick(empresa ?? {}, ["razao_social"])) !== empresaNome && (
                    <div>{txt(pick(empresa ?? {}, ["razao_social"]))}</div>
                  )}
                {(() => {
                  const doc = txt(pick(empresa ?? {}, ["cnpj_cpf", "cnpj", "documento"]));
                  const tel = txt(pick(empresa ?? {}, ["telefone1", "telefone", "fone", "celular"]));
                  const mail = txt(pick(empresa ?? {}, ["email"]));
                  const partes = [doc && `CNPJ ${formatCpfCnpj(doc)}`, tel && formatPhoneDisplay(tel), mail].filter(Boolean);
                  return partes.length ? <div className="orc-emitente-info">{partes.join(" · ")}</div> : null;
                })()}
                {enderecoDe(empresa) && <div className="orc-emitente-info">{enderecoDe(empresa)}</div>}
              </div>
            </div>

            <div className="orc-identificacao">
              <span className="orc-rotulo">Oferta</span>
              <span className="orc-numero">{numero}</span>
              <span
                className={`orc-situacao orc-situacao-${situacao.replace(/\s+/g, "-").toLowerCase()}`}
              >
                {situacao}
              </span>
              <div className="orc-datas">
                <div>
                  <span>Emissão</span>
                  <strong>{formatDate(orcamento["dt_orcamento"])}</strong>
                </div>
                <div>
                  <span>Válido até</span>
                  <strong>{formatDate(orcamento["validade_orcamento"])}</strong>
                </div>
              </div>
            </div>
          </header>

          {/* ------------------------- cliente ------------------------- */}
          <div className="orc-partes">
            <Bloco titulo="Cliente">
              <strong>{clienteNome}</strong>
              {txt(pick(cliente ?? {}, ["nome_fantasia"])) &&
                txt(pick(cliente ?? {}, ["nome_fantasia"])) !== clienteNome && (
                  <div>{txt(pick(cliente ?? {}, ["nome_fantasia"]))}</div>
                )}
              {txt(pick(cliente ?? {}, ["documento"])) && (
                <div>{formatCpfCnpj(txt(pick(cliente ?? {}, ["documento"])))}</div>
              )}
              {txt(pick(cliente ?? {}, ["telefone", "celular"])) && (
                <div>{txt(pick(cliente ?? {}, ["telefone", "celular"]))}</div>
              )}
              {txt(pick(cliente ?? {}, ["email"])) && (
                <div>{txt(pick(cliente ?? {}, ["email"]))}</div>
              )}
              {enderecoDe(cliente) && <div>{enderecoDe(cliente)}</div>}
            </Bloco>

            <Bloco titulo="Atendimento">
              <div>
                <span className="orc-label">Consultor</span>
                <strong>{txt(pick(vendedor ?? {}, ["nome", "email"])) || "—"}</strong>
              </div>
              {txt(pick(vendedor ?? {}, ["email"])) && (
                <div>{txt(pick(vendedor ?? {}, ["email"]))}</div>
              )}
              {txt(pick(vendedor ?? {}, ["telefone", "celular"])) && (
                <div>{txt(pick(vendedor ?? {}, ["telefone", "celular"]))}</div>
              )}
            </Bloco>
          </div>

          {txt(orcamento["descricao"]) && (
            <Bloco titulo="Objeto da oferta">
              {ehHtml(txt(orcamento["descricao"])) ? (
                <div className="orc-texto prop-rich" dangerouslySetInnerHTML={{ __html: htmlSeguro(txt(orcamento["descricao"])) }} />
              ) : (
                <p className="orc-texto">{txt(orcamento["descricao"])}</p>
              )}
            </Bloco>
          )}

          {/* -------------------- 1. implantação -------------------- */}
          {(linhasImpl.length > 0 || (linhasRec.length === 0 && linhasInclusas.length === 0)) && (
            <>
              {linhasRec.length > 0 && <h3 className="orc-grupo">1. Implantação, equipamentos e instalação</h3>}
              {tabela(linhasImpl, false)}
            </>
          )}

          {linhasInclusas.length > 0 && (
            <>
              <h3 className="orc-grupo">Relação de equipamentos e materiais inclusos (conferência)</h3>
              <table className="orc-tabela">
                <thead>
                  <tr>
                    <th className="orc-col-num">#</th>
                    <th>Descrição</th>
                    <th className="orc-right">Qtd.</th>
                    <th>Un.</th>
                    <th className="orc-right">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {linhasInclusas.map((l, i) => {
                    const item = itemById.get(String(pick(l, ["item_id"]) ?? ""));
                    const marca = marcaById.get(String(pick(item ?? {}, ["itens_marcas_id"]) ?? ""));
                    const nomeMarca = txt(pick(marca ?? {}, ["descricao"]));
                    const unidade = unidadeById.get(String(pick(l, ["unidade_medida_id"]) ?? ""));
                    const descricao = txt(pick(item ?? {}, ["descricao"])) || textoDetalhe(l["detalhe"]) || "Item";
                    const detalhe = txt(l["detalhe"]);
                    return (
                      <tr key={String(rowId(l) ?? i)}>
                        <td className="orc-col-num">{i + 1}</td>
                        <td>
                          <strong>{descricao}</strong>
                          {nomeMarca && <div className="orc-detalhe">Marca: {nomeMarca}</div>}
                          {detalhe && textoDetalhe(detalhe) !== descricao && <div className="orc-detalhe prop-rich" dangerouslySetInnerHTML={{ __html: htmlSeguro(detalhe) }} />}
                        </td>
                        <td className="orc-right">{formatQtd(l["quantidade"])}</td>
                        <td>{txt(pick(unidade ?? {}, ["sigla", "descricao"])) || "—"}</td>
                        <td className="orc-right">Incluso</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}

          <div className="orc-fechamento">
            <div className="orc-condicoes">
              {temProdPag && !usados.has("__prod") && blocoProdutos()}
              {servicosSep.filter((sv) => !usados.has(sv.linha)).map(blocoServico)}
            </div>

            {temImpl && <div className="orc-totais">
              <div>
                <span>Subtotal da implantação</span>
                <span>{formatBRL(totalItens)}</span>
              </div>
              {descontoValor > 0 && (
                <div>
                  <span>Desconto</span>
                  <span>− {formatBRL(descontoValor)}</span>
                </div>
              )}
              {frete > 0 && (
                <div>
                  <span>Frete</span>
                  <span>{formatBRL(frete)}</span>
                </div>
              )}
              {adicionais > 0 && (
                <div>
                  <span>Valores adicionais</span>
                  <span>{formatBRL(adicionais)}</span>
                </div>
              )}
              {modalidade === "avista" && descontoAvista > 0 && (
                <div>
                  <span>Desconto à vista</span>
                  <span>− {formatBRL(descontoAvista)}</span>
                </div>
              )}
              <div className="orc-total-final">
                <span>{modalidade === "avista" ? "Total à vista" : "Total da implantação"}</span>
                <span>{formatBRL(modalidade === "avista" ? totalAvista : totalLiquido)}</span>
              </div>
            </div>}
          </div>

          {/* ------------------ 2. recorrentes mensais ------------------ */}
          {linhasRec.length > 0 && (
            <>
              <h3 className="orc-grupo">{linhasImpl.length > 0 ? "2. " : ""}Serviços recorrentes mensais</h3>
              {tabela(linhasRec, true)}
              <div className="orc-totais orc-totais-rec">
                <div className="orc-total-final">
                  <span>Mensalidade</span>
                  <span>{formatBRL(totalRecorrente)}/mês</span>
                </div>
                <div>
                  <span>Vigência {vigencia} meses · reajuste anual pelo {reajuste}{primeiroFat ? ` · 1º faturamento em ${formatDate(primeiroFat)}` : " · 1º faturamento no mês seguinte à implantação"}</span>
                </div>
              </div>

              <Bloco titulo="Resumo do investimento">
                <div className="orc-resumo">
                  {temImpl && ambImpl.length > 1 && ambImpl.map((a, i) => (
                    <div key={`i${i}`}><span>Investimento inicial · Ambiente {i + 1} · {a.nome}</span><strong>{formatBRL(a.total)}</strong></div>
                  ))}
                  {temImpl && <div>
                    <span>{ambImpl.length > 1 ? "Total do investimento inicial" : "Investimento inicial / implantação"}</span>
                    <strong>{formatBRL(modalidade === "avista" ? totalAvista : totalLiquido)}{modalidade === "comodato" && " · comodato"}</strong>
                  </div>}
                  {ambRec.length > 1 && ambRec.map((a, i) => (
                    <div key={`r${i}`}><span>Serviços mensais · Ambiente {i + 1} · {a.nome}</span><strong>{formatBRL(a.total)}/mês</strong></div>
                  ))}
                  <div>
                    <span>{ambRec.length > 1 ? "Total mensal dos serviços" : "Mensalidade dos serviços"}</span>
                    <strong>{formatBRL(totalRecorrente)}/mês</strong>
                  </div>
                </div>
              </Bloco>
            </>
          )}

          {txt(orcamento["obs_nota_fiscal"]) && (
            <Bloco titulo="Observações complementares">
              <p className="orc-texto">{txt(orcamento["obs_nota_fiscal"])}</p>
            </Bloco>
          )}

          {!semAceite && <footer className="orc-rodape">
            {empresaNome} · Oferta {numero} · Válida até{" "}
            {formatDate(orcamento["validade_orcamento"])}
          </footer>}
        </div>
  );
}
