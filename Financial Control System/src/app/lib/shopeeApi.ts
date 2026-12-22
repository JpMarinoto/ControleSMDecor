/**
 * Tipos e helpers para integração com a Shopee Open Platform.
 * Documentação: https://open.shopee.com/documents
 */

export type ShopeePeriodoLucro =
  | "dia"
  | "semana"
  | "semana_passada"
  | "7dias"
  | "mes"
  | "mes_passado"
  | "30dias"
  | "intervalo";
export type ShopeeAmbiente = "sandbox" | "producao";

export interface ShopeeIntegracaoStatus {
  conectado: boolean;
  modo: "desenvolvimento" | "producao" | "sandbox";
  mensagem: string;
  shop_id?: string | null;
  lojas?: ShopeeLoja[];
  total_lojas?: number;
  lojas_conectadas?: number;
  proximos_passos: string[];
}

export interface ShopeeLoja {
  id: number;
  nome: string;
  partner_id: string;
  partner_key_definida: boolean;
  redirect_url: string;
  ambiente: ShopeeAmbiente;
  shop_id: string;
  merchant_id: string;
  token_expires_at?: string | null;
  conectado: boolean;
  nf_percent?: number;
  imposto_percent?: number;
  precificacao_id?: number | null;
  criado_em?: string | null;
  atualizado_em?: string | null;
}

/** Campos que o usuário preenche — Shop ID / tokens vêm do OAuth. */
export interface ShopeeLojaForm {
  nome: string;
  partner_id: string;
  partner_key: string;
  redirect_url: string;
  ambiente: ShopeeAmbiente;
}

export const SHOPEE_LOJA_VAZIA: ShopeeLojaForm = {
  nome: "",
  partner_id: "",
  partner_key: "",
  redirect_url: "",
  ambiente: "producao",
};

export interface ShopeeResumoDia {
  data: string;
  receita: number;
  lucro: number;
  ads?: number;
  pedidos: number;
}

export interface ShopeeResumoLucro {
  periodo: ShopeePeriodoLucro;
  data_inicio: string;
  data_fim: string;
  receita_bruta: number;
  /** Comissão + taxa de serviço + taxa de transação + afiliados (reais, do repasse). */
  comissao_shopee: number;
  /** Outros descontos: cupons do vendedor, frete, ajustes (receita − taxas − repasse). */
  taxas_logistica: number;
  repasse?: number;
  custo_produtos: number;
  imposto?: number;
  imposto_percentual?: number;
  ads?: number;
  ads_roas?: number | null;
  lucro_antes_ads?: number;
  /** Lucro real: repasse − custo − imposto − Ads. */
  lucro_liquido: number;
  pedidos: number;
  itens_vendidos: number;
  pedidos_sem_repasse?: number;
  pedidos_sem_custo?: number;
  pedidos_cancelados?: number;
  por_dia?: ShopeeResumoDia[];
  ultima_sincronizacao?: string | null;
  loja_id?: number;
  fonte: "api" | "placeholder";
}

export interface ShopeePedidoItem {
  item_id: string;
  model_id: string;
  item_nome: string;
  model_nome: string;
  sku: string;
  quantidade: number;
  preco_unitario: number;
  preco_original: number;
  imagem: string;
  custo_unitario: number | null;
  produto_id: number | null;
  produto_nome: string;
}

export interface ShopeeExtratoLinha {
  chave: string;
  nome: string;
  /** "comissao" | "servico" | "outras" */
  grupo: string;
  valor: number;
  pct: number;
}

export interface ShopeeExtrato {
  preco_original: number;
  desconto_loja: number;
  venda: number;
  linhas: ShopeeExtratoLinha[];
  total_taxas: number;
  repasse: number;
  repasse_pct: number;
  informativo: { nome: string; valor: number }[];
  completo?: boolean;
}

export interface ShopeeExtratoPeriodo extends Omit<ShopeeExtrato, "linhas"> {
  pedidos: number;
  pedidos_sem_detalhe: number;
  data_inicio: string;
  data_fim: string;
  linhas: (ShopeeExtratoLinha & { pedidos: number })[];
}

export interface ShopeePedido {
  extrato?: ShopeeExtrato | null;
  id: number;
  order_sn: string;
  status: string;
  status_label: string;
  criado_em: string | null;
  pago_em: string | null;
  comprador: string;
  transportadora: string;
  metodo_pagamento: string;
  total_pago_comprador: number;
  receita: number;
  taxas: number;
  comissao: number;
  taxa_servico: number;
  taxa_transacao: number;
  taxa_afiliados: number;
  outros: number;
  repasse: number;
  repasse_confirmado: boolean;
  custo: number;
  imposto?: number;
  lucro: number;
  conta_no_lucro: boolean;
  itens_sem_custo: number;
  itens: ShopeePedidoItem[];
  repasse_detalhe: Record<string, unknown>;
}

export type ShopeeCustoOrigem = "" | "manual" | "precificacao" | "composicao" | "produto";

export interface ShopeeVinculoMaterial {
  id?: number;
  material_id: number;
  material_nome: string;
  material_custo: number;
  quantidade: number;
  principal: boolean;
}

export interface ShopeeVinculo {
  id: number;
  loja_id: number;
  item_id: string;
  model_id: string;
  item_nome: string;
  model_nome: string;
  sku: string;
  produto_id: number | null;
  produto_nome: string;
  produto_custo: number | null;
  quantidade_por_venda: number;
  /** Custo efetivo por unidade vendida (null = sem custo). */
  custo: number | null;
  custo_origem: ShopeeCustoOrigem;
  custo_origem_salva: ShopeeCustoOrigem;
  custo_unitario: number | null;
  custo_referencia: string;
  /** Item da precificação ao qual o gasto está ligado (acompanha a planilha). */
  precificacao_ligada?: {
    id: number;
    nome: string;
    descricao: string;
    unidade: number | null;
    encontrada: boolean;
    exata: boolean;
  } | null;
  custo_materiais: number | null;
  familia: string;
  cor: string;
  cor_label: string;
  pecas_por_kit: number;
  grupo: string;
  /** Custo de uma peça desta família na precificação da loja. */
  custo_peca_precificacao?: number | null;
  materiais: ShopeeVinculoMaterial[];
  /** Resultado no período pedido (kits, quanto voltou para a carteira, lucro). */
  resultado?: {
    kits: number;
    pedidos: number;
    receita: number;
    repasse: number;
    imposto: number;
    gasto_total: number | null;
    lucro: number | null;
    estimado: boolean;
    /** kits cujo gasto ficou salvo (semana já fechada) */
    kits_salvos?: number;
  } | null;
}

export interface ShopeePrecificacaoOpcao {
  id: number;
  nome: string;
  mes_referencia: string;
  linhas: number;
  usuario: string;
  nf_percent: string;
  imposto_percent: string;
  atualizado_em: string | null;
}

export interface ShopeePreviaCusto {
  vinculo_id: number;
  ja_ligada?: boolean;
  descricao?: string;
  unidade?: number;
  item_nome: string;
  model_nome: string;
  sku: string;
  familia: string;
  pecas_por_kit: number;
  custo_atual: number | null;
  origem_atual: string;
  custo_novo: number | null;
  exata: boolean;
  referencia: string;
}

export interface ShopeeGrupoMaterial {
  grupo: string;
  familia: string;
  cor: string;
  cor_label: string;
  variacoes: number;
  sem_quantidade: number;
  material_id: number | null;
  material_nome: string;
  misto: boolean;
  sugestao_id: number | null;
  sugestao_nome: string;
}

export interface ShopeeConsumoDetalhe {
  item_nome: string;
  model_nome: string;
  sku: string;
  por_kit: number;
  kits: number;
  quantidade: number;
}

export interface ShopeeConsumoMaterial {
  chave: string;
  material_id: number | null;
  material_nome: string;
  /** Linha(s) de produto: "Ripado 40x10 · Freijó Louro". */
  linha: string;
  grupo: string;
  /** Material escolhido automaticamente pelo SKU (nada configurado). */
  automatico: boolean;
  custo_unitario: number;
  estoque_atual: number | null;
  quantidade: number;
  kits: number;
  custo_total: number;
  detalhes: ShopeeConsumoDetalhe[];
}

export interface ShopeeConsumo {
  data_inicio: string;
  data_fim: string;
  pedidos: number;
  kits_vendidos: number;
  pecas_total?: number;
  automaticos?: number;
  /** Visão por dia de envio. */
  data?: string;
  a_enviar?: number;
  ja_enviados?: number;
  dias?: { data: string; pedidos: number; kits: number; a_enviar: number }[];
  custo_total: number;
  materiais: ShopeeConsumoMaterial[];
  sem_composicao: { vinculo_id: number | null; item_nome: string; model_nome: string; sku: string; kits: number }[];
}

export interface ShopeeConferenciaLinha {
  descricao: string;
  unidade: number;
  preco_planilha: number;
  preco_medio: number;
  previsto_kit: number;
  real_kit: number;
  diferenca_kit: number;
  kits: number;
  pedidos: number;
  previsto: number;
  real: number;
  diferenca: number;
  preco: number;
  taxas: number;
  cupom_loja: number;
  afiliados: number;
  frete_outros: number;
}

export interface ShopeeConferencia {
  precificacao_id: number;
  precificacao_nome: string;
  pedidos: number;
  data_inicio: string;
  data_fim: string;
  linhas: ShopeeConferenciaLinha[];
  faixas: { faixa: string; kits: number; taxa_real_pct: number; taxa_tabela_pct: number; a_mais: number }[];
  totais: {
    previsto: number;
    real: number;
    diferenca: number;
    preco: number;
    taxas: number;
    cupom_loja: number;
    afiliados: number;
    frete_outros: number;
    cupom_shopee: number;
    moedas: number;
    taxa_real: number;
    taxa_tabela: number;
  };
  sem_linha: { sku: string; nome: string; kits: number }[];
}

export interface ShopeeResumoLoja extends ShopeeResumoLucro {
  loja_id: number;
  nome: string;
  conectado: boolean;
}

export const ORIGEM_CUSTO_LABEL: Record<string, string> = {
  manual: "Manual",
  precificacao: "Precificação",
  composicao: "Materiais",
  produto: "Produto",
  "": "Sem custo",
};

export interface ShopeeSyncResultado {
  pedidos_encontrados: number;
  novos: number;
  atualizados: number;
  repasses: number;
  repasses_pendentes: number;
  ads_dias?: number;
  ads_erro?: string;
  data_inicio: string;
  data_fim: string;
}

export const SHOPEE_STATUS_OPCOES: { id: string; label: string }[] = [
  { id: "READY_TO_SHIP", label: "A enviar" },
  { id: "PROCESSED", label: "Processado" },
  { id: "SHIPPED", label: "Enviado" },
  { id: "TO_CONFIRM_RECEIVE", label: "Entregue (a confirmar)" },
  { id: "COMPLETED", label: "Concluído" },
  { id: "IN_CANCEL", label: "Em cancelamento" },
  { id: "CANCELLED", label: "Cancelado" },
  { id: "TO_RETURN", label: "Devolução" },
  { id: "UNPAID", label: "Não pago" },
];

/** Divide [inicio, fim] em blocos de até `dias` dias (datas ISO yyyy-mm-dd). */
export function dividirPeriodo(inicio: string, fim: string, dias = 15): { inicio: string; fim: string }[] {
  const out: { inicio: string; fim: string }[] = [];
  const toDate = (s: string) => new Date(`${s}T12:00:00`);
  const toIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let a = toDate(inicio);
  const b = toDate(fim);
  while (a <= b) {
    const c = new Date(a);
    c.setDate(c.getDate() + dias - 1);
    const fimBloco = c > b ? b : c;
    out.push({ inicio: toIso(a), fim: toIso(fimBloco) });
    a = new Date(fimBloco);
    a.setDate(a.getDate() + 1);
  }
  return out;
}

/** Placeholder até a API Shopee estar conectada. */
export function resumoLucroPlaceholder(periodo: ShopeePeriodoLucro): ShopeeResumoLucro {
  const hoje = new Date();
  const y = hoje.getFullYear();
  const m = String(hoje.getMonth() + 1).padStart(2, "0");
  const d = String(hoje.getDate()).padStart(2, "0");
  const hojeIso = `${y}-${m}-${d}`;

  if (periodo === "mes") {
    const ultimoDia = new Date(y, hoje.getMonth() + 1, 0).getDate();
    return {
      periodo,
      data_inicio: `${y}-${m}-01`,
      data_fim: `${y}-${m}-${String(ultimoDia).padStart(2, "0")}`,
      receita_bruta: 0,
      comissao_shopee: 0,
      taxas_logistica: 0,
      custo_produtos: 0,
      lucro_liquido: 0,
      pedidos: 0,
      itens_vendidos: 0,
      fonte: "placeholder",
    };
  }

  return {
    periodo,
    data_inicio: hojeIso,
    data_fim: hojeIso,
    receita_bruta: 0,
    comissao_shopee: 0,
    taxas_logistica: 0,
    custo_produtos: 0,
    lucro_liquido: 0,
    pedidos: 0,
    itens_vendidos: 0,
    fonte: "placeholder",
  };
}
