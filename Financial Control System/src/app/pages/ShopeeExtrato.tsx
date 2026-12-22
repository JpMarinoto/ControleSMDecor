import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { toast } from "sonner";
import { api } from "../lib/api";
import type { ShopeeExtrato, ShopeeExtratoPeriodo, ShopeePeriodoLucro } from "../lib/shopeeApi";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (n: number) => `${Math.abs(n).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

const GRUPOS: { id: string; titulo: string }[] = [
  { id: "comissao", titulo: "Comissão" },
  { id: "servico", titulo: "Taxa de serviço" },
  { id: "outras", titulo: "Outros descontos" },
];

/** Extrato em cascata: valor da venda → cada taxa → valor que volta. */
export function ExtratoCascata({
  extrato,
  mostrarPedidos = false,
}: {
  extrato: ShopeeExtrato | ShopeeExtratoPeriodo;
  mostrarPedidos?: boolean;
}) {
  const e = extrato;
  return (
    <div className="text-sm">
      {e.desconto_loja > 0.004 && (
        <>
          <Linha nome="Preço cheio do anúncio" valor={e.preco_original} fraco />
          <Linha nome="Desconto/promoção da sua loja" valor={-e.desconto_loja} fraco />
        </>
      )}
      <Linha nome="Valor da venda" valor={e.venda} forte />

      {GRUPOS.map((g) => {
        const linhas = e.linhas.filter((l) => l.grupo === g.id);
        if (!linhas.length) return null;
        const soma = linhas.reduce((s, l) => s + l.valor, 0);
        return (
          <div key={g.id} className="mt-3">
            <div className="flex items-baseline justify-between border-b border-foreground/20 pb-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.titulo}</span>
              <span className="text-xs font-semibold tabular-nums text-red-600">
                {brl(soma)} · {pct((soma / (e.venda || 1)) * 100)}
              </span>
            </div>
            {linhas.map((l) => (
              <div key={l.chave} className="flex items-baseline justify-between gap-4 border-b py-1.5">
                <span className="min-w-0">
                  {l.nome}
                  {mostrarPedidos && "pedidos" in l && (
                    <span className="text-xs text-muted-foreground"> · em {l.pedidos} pedido(s)</span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">
                  <span className="text-xs text-muted-foreground mr-2">{pct(l.pct)}</span>
                  <span className={l.valor < 0 ? "text-red-600" : "text-emerald-600"}>{brl(l.valor)}</span>
                </span>
              </div>
            ))}
          </div>
        );
      })}

      <div className="mt-3 flex items-baseline justify-between border-b py-1.5">
        <span className="font-medium">Total descontado pela Shopee</span>
        <span className="tabular-nums font-medium text-red-600">
          <span className="text-xs text-muted-foreground mr-2">{pct((e.total_taxas / (e.venda || 1)) * 100)}</span>
          {brl(e.total_taxas)}
        </span>
      </div>
      <div className="mt-2 flex items-baseline justify-between rounded-lg bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2.5">
        <span className="font-semibold">Valor que volta para você</span>
        <span className="tabular-nums">
          <span className="text-xs text-muted-foreground mr-2">{pct(e.repasse_pct)} da venda</span>
          <span className="text-lg font-semibold text-emerald-700 dark:text-emerald-400">{brl(e.repasse)}</span>
        </span>
      </div>
      {e.informativo.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Não saem do seu repasse: {e.informativo.map((i) => `${i.nome} ${brl(i.valor)}`).join(" · ")}.
        </p>
      )}
    </div>
  );
}

function Linha({ nome, valor, forte, fraco }: { nome: string; valor: number; forte?: boolean; fraco?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-1 ${fraco ? "text-muted-foreground" : ""}`}>
      <span className={forte ? "font-semibold" : ""}>{nome}</span>
      <span className={`tabular-nums ${forte ? "font-semibold" : ""}`}>{brl(valor)}</span>
    </div>
  );
}

/** Card do Resumo: todas as taxas da Shopee somadas no período. */
export function ExtratoPeriodoCard({
  lojaId,
  periodo,
  paramsPeriodo,
  versao,
}: {
  lojaId: number;
  periodo: ShopeePeriodoLucro;
  paramsPeriodo: { data_inicio?: string; data_fim?: string };
  versao?: number;
}) {
  const [dados, setDados] = useState<ShopeeExtratoPeriodo | null>(null);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    api
      .getShopeeExtratoTaxas(lojaId, { periodo, ...paramsPeriodo })
      .then((d) => ativo && setDados(d))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Erro ao carregar as taxas"))
      .finally(() => ativo && setCarregando(false));
    return () => {
      ativo = false;
    };
  }, [lojaId, periodo, paramsPeriodo, versao]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Todas as taxas da Shopee</CardTitle>
        <CardDescription>
          Tirado do extrato de cada pedido na Shopee, taxa por taxa, até o valor que volta para você.
          {dados && ` ${dados.pedidos} pedido(s) com repasse no período.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {carregando && !dados ? (
          <p className="text-sm text-muted-foreground py-6 text-center">A carregar…</p>
        ) : !dados || dados.pedidos === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">
            Nenhum pedido com repasse da Shopee neste período.
          </p>
        ) : (
          <>
            <ExtratoCascata extrato={dados} mostrarPedidos />
            {dados.pedidos_sem_detalhe > 0 && (
              <p className="mt-2 text-xs text-amber-600">
                {dados.pedidos_sem_detalhe} pedido(s) sem o detalhe por taxa — clique em Sincronizar Shopee para buscar.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
