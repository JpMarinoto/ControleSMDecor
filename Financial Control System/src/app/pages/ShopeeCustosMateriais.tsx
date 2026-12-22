import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Badge } from "../components/ui/badge";
import { Checkbox } from "../components/ui/checkbox";
import { Switch } from "../components/ui/switch";
import { RadioGroup, RadioGroupItem } from "../components/ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  AlertCircle,
  Lock,
  Search,
  Scale,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Pencil,
  Plus,
  Receipt,
  Settings2,
  Trash2,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { SearchableSelect, type SearchableSelectOption } from "../components/SearchableSelect";
import { api } from "../lib/api";
import { formatCurrencyBrl } from "../lib/format";
import {
  ORIGEM_CUSTO_LABEL,
  type ShopeeConferencia,
  type ShopeeConsumo,
  type ShopeeConsumoMaterial,
  type ShopeeGrupoMaterial,
  type ShopeeLoja,
  type ShopeePeriodoLucro,
  type ShopeePrecificacaoOpcao,
  type ShopeePreviaCusto,
  type ShopeeVinculo,
} from "../lib/shopeeApi";

export type ProdutoOpcao = { id: number; nome: string; preco_custo?: number | string; categoria_nome?: string };

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtN = (n: number, max = 0) => n.toLocaleString("pt-BR", { maximumFractionDigits: max });

function corOrigem(origem: string) {
  if (origem === "precificacao") return "bg-blue-600 hover:bg-blue-600";
  if (origem === "composicao") return "bg-violet-600 hover:bg-violet-600";
  if (origem === "manual") return "bg-zinc-700 hover:bg-zinc-700";
  if (origem === "produto") return "bg-teal-600 hover:bg-teal-600";
  return "";
}

function useOpcoesProduto(produtos: ProdutoOpcao[]): SearchableSelectOption[] {
  return useMemo(
    () =>
      produtos.map((p) => ({
        id: String(p.id),
        label: `${p.nome} · ${formatCurrencyBrl(Number(p.preco_custo) || 0)}`,
        searchText: p.nome,
        group: p.categoria_nome,
      })),
    [produtos]
  );
}

/* ------------------------------------------------------------------ */
/* Aba CUSTOS                                                          */
/* ------------------------------------------------------------------ */

export function ShopeeCustosTab({
  loja,
  produtos,
  periodo,
  paramsPeriodo,
  onAlterado,
}: {
  loja: ShopeeLoja | null;
  produtos: ProdutoOpcao[];
  periodo: ShopeePeriodoLucro;
  paramsPeriodo: { data_inicio?: string; data_fim?: string };
  /** Custos/imposto mudaram: recarregar lucro. */
  onAlterado: () => void;
}) {
  const [vinculos, setVinculos] = useState<ShopeeVinculo[]>([]);
  const [planilhas, setPlanilhas] = useState<ShopeePrecificacaoOpcao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"vendidos" | "todos" | "sem_custo">("vendidos");
  const [editando, setEditando] = useState<ShopeeVinculo | null>(null);
  const [importarAberto, setImportarAberto] = useState(false);
  const [impostoAberto, setImpostoAberto] = useState(false);
  const [conferenciaAberta, setConferenciaAberta] = useState(false);
  const [refazerAberto, setRefazerAberto] = useState(false);
  const [refazendo, setRefazendo] = useState(false);
  const [nf, setNf] = useState("");
  const [imp, setImp] = useState("");
  const [salvandoImposto, setSalvandoImposto] = useState(false);
  const opcoesProduto = useOpcoesProduto(produtos);

  const carregar = useCallback(async () => {
    if (!loja) return;
    setCarregando(true);
    try {
      const [vs, ps] = await Promise.all([
        api.getShopeeVinculos(loja.id, { periodo, ...paramsPeriodo }),
        api.getShopeePrecificacoes(),
      ]);
      setVinculos(vs);
      setPlanilhas(ps);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao carregar custos");
    } finally {
      setCarregando(false);
    }
  }, [loja, periodo, paramsPeriodo]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const salvarGasto = async (v: ShopeeVinculo, valor: number | null) => {
    try {
      await api.updateShopeeVinculo(
        v.id,
        valor == null ? { custo_origem: "" } : { custo_unitario: valor, custo_origem: "manual" }
      );
      toast.success(valor == null ? "Gasto removido" : `Gasto total salvo: ${formatCurrencyBrl(valor)} por kit`);
      await carregar();
      onAlterado();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar gasto");
    }
  };

  useEffect(() => {
    setNf(loja?.nf_percent != null ? String(loja.nf_percent).replace(".", ",") : "0");
    setImp(loja?.imposto_percent != null ? String(loja.imposto_percent).replace(".", ",") : "0");
  }, [loja?.id, loja?.nf_percent, loja?.imposto_percent]);

  if (!loja) {
    return (
      <Card className="border-dashed">
        <CardContent className="pt-6 text-sm text-muted-foreground">
          Cadastre e autorize uma loja na aba <strong>Configurações</strong>.
        </CardContent>
      </Card>
    );
  }

  const comCusto = vinculos.filter((v) => v.custo != null).length;
  const pendentes = vinculos.filter((v) => v.custo == null && (v.resultado?.kits ?? 0) > 0).length;
  const ligadas = vinculos.filter((v) => v.precificacao_ligada).length;
  const kitsSalvos = vinculos.reduce((s, v) => s + (v.resultado?.kits_salvos ?? 0), 0);
  const refazer = async () => {
    try {
      setRefazendo(true);
      const r = await api.refazerCustosShopee(loja.id, { periodo, ...paramsPeriodo });
      toast.success(`${r.pedidos} pedido(s) recalculado(s) com os gastos de hoje.`);
      setRefazerAberto(false);
      await carregar();
      onAlterado();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao refazer");
    } finally {
      setRefazendo(false);
    }
  };
  const sumidas = vinculos.filter((v) => v.precificacao_ligada && !v.precificacao_ligada.encontrada).length;
  const taxaImposto = ((Number(loja.nf_percent) || 0) * (Number(loja.imposto_percent) || 0)) / 100;
  const planilhaLoja = planilhas.find((p) => p.id === loja.precificacao_id);
  const planilhaPadraoId =
    loja.precificacao_id ??
    planilhas.find((p) => p.nome.toLowerCase().includes(loja.nome.toLowerCase()))?.id ??
    planilhas[0]?.id ??
    null;

  const termo = busca.trim().toLowerCase();
  const vendidos = vinculos.filter((v) => (v.resultado?.kits ?? 0) > 0);
  const tot = vendidos.reduce(
    (a, v) => {
      const r = v.resultado!;
      a.kits += r.kits;
      a.repasse += r.repasse;
      if (r.gasto_total != null) a.gasto += r.gasto_total;
      if (r.lucro != null) a.lucro += r.lucro;
      else a.semGasto += r.kits;
      a.imposto += r.imposto;
      return a;
    },
    { kits: 0, repasse: 0, gasto: 0, lucro: 0, imposto: 0, semGasto: 0 }
  );
  const visiveis = vinculos
    .filter((v) => {
    if (filtro === "vendidos" && !(v.resultado?.kits)) return false;
    if (filtro === "sem_custo" && (v.custo != null || !(v.resultado?.kits))) return false;
    if (!termo) return true;
    return `${v.item_nome} ${v.model_nome} ${v.sku}`.toLowerCase().includes(termo);
  })
    .sort((a, b) => (b.resultado?.kits ?? 0) - (a.resultado?.kits ?? 0));

  const salvarImposto = async () => {
    const n = Number(nf.replace(",", "."));
    const i = Number(imp.replace(",", "."));
    if (!(n >= 0 && n <= 100 && i >= 0 && i <= 100)) {
      toast.error("Use percentuais entre 0 e 100.");
      return;
    }
    try {
      setSalvandoImposto(true);
      await api.updateShopeeImposto(loja.id, { nf_percent: n, imposto_percent: i });
      toast.success("Imposto da loja atualizado");
      setImpostoAberto(false);
      onAlterado();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar imposto");
    } finally {
      setSalvandoImposto(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Os três números que importam */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border px-5 py-4">
          <p className="text-sm text-muted-foreground">Recebido da Shopee</p>
          <p className="text-2xl font-semibold tabular-nums">{brl(tot.repasse)}</p>
          <p className="text-xs text-muted-foreground">{fmtN(tot.kits)} kits vendidos</p>
        </div>
        <div className="rounded-xl border px-5 py-4">
          <p className="text-sm text-muted-foreground">Gasto com os kits</p>
          <p className="text-2xl font-semibold tabular-nums">{brl(tot.gasto + tot.imposto)}</p>
          <p className="text-xs text-muted-foreground">
            {tot.imposto > 0 ? `inclui ${brl(tot.imposto)} de imposto` : "produto + embalagem"}
          </p>
        </div>
        <div
          className={`rounded-xl border px-5 py-4 ${
            tot.lucro >= 0
              ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30"
              : "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30"
          }`}
        >
          <p className="text-sm text-muted-foreground">Lucro (antes do Ads)</p>
          <p
            className={`text-2xl font-semibold tabular-nums ${
              tot.lucro >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"
            }`}
          >
            {brl(tot.lucro)}
          </p>
          <p className="text-xs text-muted-foreground">
            {tot.repasse > 0 ? `${fmtN((tot.lucro / tot.repasse) * 100, 1)}% do que entrou` : "—"}
          </p>
        </div>
      </div>

      {planilhas.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-4 py-2.5 text-sm">
          <FileSpreadsheet className="size-4 text-muted-foreground shrink-0" />
          <span className="flex-1 min-w-[240px]">
            Precificação de <strong>{loja.nome}</strong>:{" "}
            <strong>
              {planilhaLoja?.nome ?? planilhas.find((p) => p.id === planilhaPadraoId)?.nome ?? "nenhuma escolhida"}
            </strong>
            {!planilhaLoja && planilhaPadraoId != null && (
              <span className="text-muted-foreground"> (achada pelo nome — confirme em Trocar)</span>
            )}
            <span className="text-muted-foreground">
              {" "}· {ligadas} variação(ões) ligada(s) — mudou a planilha, o gasto da semana atual muda sozinho; semanas
              fechadas ficam salvas.
            </span>
            {sumidas > 0 && (
              <span className="text-amber-600"> {sumidas} com item que não existe mais na planilha.</span>
            )}
          </span>
          <Button size="sm" variant="outline" onClick={() => setImportarAberto(true)} disabled={!vinculos.length}>
            Trocar precificação
          </Button>
        </div>
      )}

      {kitsSalvos > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm dark:border-sky-900 dark:bg-sky-950/30">
          <Lock className="size-4 text-sky-600 shrink-0" />
          <span className="flex-1 min-w-[240px]">
            <strong>Semana fechada:</strong> {fmtN(kitsSalvos)} kit(s) deste período estão com o gasto salvo da semana em que
            foram vendidos. Mudar a precificação agora só muda a semana atual.
          </span>
          <Button size="sm" variant="ghost" onClick={() => setRefazerAberto(true)}>
            Refazer com os gastos de hoje
          </Button>
        </div>
      )}

      {pendentes > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm dark:border-amber-800 dark:bg-amber-950/30">
          <AlertCircle className="size-4 text-amber-600 shrink-0" />
          <span className="flex-1 min-w-[200px]">
            <strong>{pendentes}</strong> variação(ões) vendida(s) sem gasto — o lucro ainda está incompleto.
          </span>
          <Button size="sm" variant="outline" onClick={() => setFiltro("sem_custo")}>
            Preencher agora
          </Button>
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <div className="inline-flex rounded-lg bg-muted p-1">
            {(
              [
                ["vendidos", `Vendidas · ${vendidos.length}`],
                ["sem_custo", `Sem gasto · ${pendentes}`],
                ["todos", `Todas · ${vinculos.length}`],
              ] as const
            ).map(([id, rot]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFiltro(id)}
                className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                  filtro === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {rot}
              </button>
            ))}
          </div>
          <div className="relative ml-auto">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="shopee-custo-busca"
              placeholder="Buscar…"
              className="h-9 w-[200px] pl-8"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-9">
                <Settings2 className="size-4 mr-1.5" />
                Ajustes
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuItem onSelect={() => setImpostoAberto(true)}>
                <Receipt className="size-4 mr-2" />
                Imposto p/ gasto digitado
                <span className="ml-auto text-xs text-muted-foreground">{fmtN(taxaImposto, 2)}%</span>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!vinculos.length} onSelect={() => setImportarAberto(true)}>
                <FileSpreadsheet className="size-4 mr-2" />
                Trocar precificação da loja
              </DropdownMenuItem>
              {planilhas.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setConferenciaAberta((v) => !v)}>
                    <Scale className="size-4 mr-2" />
                    {conferenciaAberta ? "Esconder" : "Conferir"} precificação × Shopee
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Variação</TableHead>
                <TableHead className="text-right">Recebe por kit</TableHead>
                <TableHead className="w-[140px]">Gasto por kit</TableHead>
                <TableHead className="text-right pr-4">Lucro</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiveis.map((v) => {
                const r = v.resultado;
                const kits = r?.kits ?? 0;
                return (
                  <TableRow key={v.id} className="group">
                    <TableCell className="pl-4 max-w-[340px]">
                      <div className="font-medium truncate" title={`${v.item_nome} — ${v.model_nome}`}>
                        {v.model_nome || v.item_nome || `Item ${v.item_id}`}
                      </div>
                      <div className="text-xs text-muted-foreground truncate" title={v.item_nome}>
                        {kits ? `${fmtN(kits)} vendido${kits > 1 ? "s" : ""}` : "sem vendas no período"}
                        {v.sku ? ` · ${v.sku}` : ""}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r && kits ? brl(r.repasse / kits) : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <GastoInput vinculo={v} onSalvar={(valor) => salvarGasto(v, valor)} />
                      {v.precificacao_ligada && (
                        <p
                          className={`mt-0.5 max-w-[140px] truncate text-[10px] ${
                            v.precificacao_ligada.encontrada ? "text-muted-foreground" : "text-amber-600"
                          }`}
                          title={`${v.precificacao_ligada.nome}: ${v.precificacao_ligada.descricao} × ${v.precificacao_ligada.unidade}`}
                        >
                          {v.precificacao_ligada.encontrada
                            ? `↳ ${v.precificacao_ligada.nome}`
                            : "item sumiu da planilha"}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums pr-4">
                      {r && r.lucro != null && kits ? (
                        <>
                          <div className={`font-semibold ${r.lucro >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                            {brl(r.lucro)}
                          </div>
                          <div className="text-xs text-muted-foreground">{brl(r.lucro / kits)} por kit</div>
                          {(r.kits_salvos ?? 0) > 0 && r.gasto_total != null && (
                            <div
                              className="flex items-center justify-end gap-1 text-[10px] text-sky-700 dark:text-sky-400"
                              title="Gasto salvo da semana em que o kit foi vendido"
                            >
                              <Lock className="size-3" />
                              gasto da época {brl(r.gasto_total / kits)}
                            </div>
                          )}
                        </>
                      ) : kits ? (
                        <span className="text-xs text-amber-600">falta o gasto</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-2">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 opacity-40 group-hover:opacity-100 focus-visible:opacity-100"
                        title="Escolher na precificação / materiais"
                        aria-label={`Editar gasto de ${v.model_nome}`}
                        onClick={() => setEditando(v)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {visiveis.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-muted-foreground py-10">
                    {carregando
                      ? "A carregar…"
                      : filtro === "sem_custo"
                        ? "Tudo certo — todas as variações vendidas têm gasto."
                        : "Nenhuma variação aqui."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">
          Lucro = o que a Shopee devolveu − gasto total do kit. Use o lápis para ligar a variação a um item da
          precificação (o gasto já vem com imposto) ou digite o gasto e aperte Enter.
        </p>
      </Card>

      {conferenciaAberta && planilhas.length > 0 && (
        <ConferenciaPrecificacao
          loja={loja}
          planilhas={planilhas}
          planilhaPadrao={planilhaPadraoId}
          periodo={periodo}
          paramsPeriodo={paramsPeriodo}
          abertoInicial
        />
      )}

      <Dialog open={refazerAberto} onOpenChange={setRefazerAberto}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Refazer este período com os gastos de hoje?</DialogTitle>
            <DialogDescription>
              O lucro deste período deixa de usar o gasto salvo da época e passa a usar o gasto atual de cada variação (a
              precificação de hoje). Use só para corrigir um gasto que estava errado. As outras semanas não mudam.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefazerAberto(false)}>
              Cancelar
            </Button>
            <Button onClick={refazer} disabled={refazendo}>
              {refazendo ? "A refazer…" : "Refazer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={impostoAberto} onOpenChange={setImpostoAberto}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Imposto da loja {loja.nome}</DialogTitle>
            <DialogDescription>
              Cada loja tem o seu. Descontado das vendas desta loja: % das vendas com nota × alíquota. Se o seu gasto total
              já inclui imposto, deixe 0.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-end gap-2">
            <div className="space-y-1 flex-1">
              <Label htmlFor="shopee-nf" className="text-xs">Vendas com nota (%)</Label>
              <Input id="shopee-nf" inputMode="decimal" value={nf} onChange={(e) => setNf(e.target.value)} />
            </div>
            <span className="pb-2 text-muted-foreground">×</span>
            <div className="space-y-1 flex-1">
              <Label htmlFor="shopee-imp" className="text-xs">Alíquota (%)</Label>
              <Input id="shopee-imp" inputMode="decimal" value={imp} onChange={(e) => setImp(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setImpostoAberto(false)}>Cancelar</Button>
            <Button onClick={salvarImposto} disabled={salvandoImposto}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editando && (
        <EditarCustoDialog
          vinculo={editando}
          planilhas={planilhas}
          planilhaPadrao={planilhaPadraoId}
          opcoesProduto={opcoesProduto}
          produtos={produtos}
          onFechar={() => setEditando(null)}
          onSalvo={(novo) => {
            setVinculos((l) => l.map((x) => (x.id === novo.id ? novo : x)));
            setEditando(null);
            onAlterado();
          }}
        />
      )}

      {importarAberto && (
        <ImportarCustosDialog
          loja={loja}
          planilhas={planilhas}
          onFechar={() => setImportarAberto(false)}
          onImportado={async () => {
            setImportarAberto(false);
            await carregar();
            onAlterado();
          }}
        />
      )}
    </div>
  );
}

function Sinal({ v, className = "" }: { v: number; className?: string }) {
  const cor = Math.abs(v) < 0.005 ? "text-muted-foreground" : v > 0 ? "text-emerald-600" : "text-red-600";
  return (
    <span className={`tabular-nums ${cor} ${className}`}>
      {v > 0.004 ? "+" : ""}
      {brl(v)}
    </span>
  );
}

function ConferenciaPrecificacao({
  loja,
  planilhas,
  planilhaPadrao,
  periodo,
  paramsPeriodo,
  abertoInicial = false,
}: {
  loja: ShopeeLoja;
  planilhas: ShopeePrecificacaoOpcao[];
  planilhaPadrao: number | null;
  periodo: ShopeePeriodoLucro;
  paramsPeriodo: { data_inicio?: string; data_fim?: string };
  abertoInicial?: boolean;
}) {
  const [aberto, setAberto] = useState(abertoInicial);
  const [planilhaId, setPlanilhaId] = useState<string>(planilhaPadrao ? String(planilhaPadrao) : "");
  const [dados, setDados] = useState<ShopeeConferencia | null>(null);
  const [carregando, setCarregando] = useState(false);

  useEffect(() => {
    if (!planilhaId && planilhaPadrao) setPlanilhaId(String(planilhaPadrao));
  }, [planilhaPadrao, planilhaId]);

  useEffect(() => {
    if (!planilhaId) return;
    let ativo = true;
    setCarregando(true);
    api
      .getShopeeConferencia(loja.id, { periodo, ...paramsPeriodo, precificacao_id: Number(planilhaId) })
      .then((d) => ativo && setDados(d))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Erro na conferência"))
      .finally(() => ativo && setCarregando(false));
    return () => {
      ativo = false;
    };
  }, [loja.id, periodo, paramsPeriodo, planilhaId]);

  const t = dados?.totais;
  const causas = t
    ? [
        { nome: "Taxas da Shopee acima da tabela", v: t.taxas, dica: "Comissão + taxa de serviço + transação cobradas além do que a precificação calcula" },
        { nome: "Preço vendido ≠ planilha", v: t.preco, dica: "Vendeu mais caro (+) ou mais barato/promoção (−) que o valor da planilha" },
        { nome: "Cupons da loja", v: t.cupom_loja, dica: "Cupons que você oferece saem do seu repasse" },
        { nome: "Afiliados", v: t.afiliados, dica: "Comissão paga a afiliados" },
        { nome: "Frete e outros", v: t.frete_outros, dica: "Diferença de frete cobrada do vendedor e ajustes" },
      ]
    : [];
  const maiorCausa = causas.length ? [...causas].sort((a, b) => a.v - b.v)[0] : null;

  return (
    <Card>
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-6 py-4 text-left hover:bg-muted/40 rounded-xl"
      >
        <div className="flex-1 min-w-[260px]">
          <p className="font-medium">Precificação × o que a Shopee devolveu</p>
          <p className="text-sm text-muted-foreground">
            {carregando || !t ? (
              "A conferir…"
            ) : dados!.pedidos === 0 ? (
              "Nenhum pedido com repasse da Shopee neste período."
            ) : (
              <>
                Previsto {brl(t.previsto)} · voltou {brl(t.real)} ·{" "}
                <Sinal v={t.diferenca} className="font-semibold" />
                {maiorCausa && maiorCausa.v < -0.5 && (
                  <>
                    {" "}— maior causa: <strong className="text-foreground">{maiorCausa.nome.toLowerCase()}</strong>
                  </>
                )}
              </>
            )}
          </p>
        </div>
        <ChevronDown className={`size-4 text-muted-foreground transition-transform ${aberto ? "rotate-180" : ""}`} />
      </button>

      {aberto && t && (
        <CardContent className="space-y-6 border-t pt-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-sm text-muted-foreground max-w-2xl">
              Para cada kit vendido, compara o <strong className="text-foreground">valor líquido da planilha</strong> (preço
              de venda − comissão da tabela) com o <strong className="text-foreground">repasse real</strong> do extrato
              da Shopee, e separa a diferença por causa. {fmtN(dados!.pedidos)} pedidos no período.
            </p>
            <div className="space-y-1">
              <Label className="text-xs">Planilha</Label>
              <Select value={planilhaId} onValueChange={setPlanilhaId}>
                <SelectTrigger className="w-[240px] h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {planilhas.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Causas */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {causas.map((c) => (
              <div key={c.nome} className="rounded-lg border px-4 py-3" title={c.dica}>
                <p className="text-xs text-muted-foreground leading-tight">{c.nome}</p>
                <Sinal v={c.v} className="text-lg font-semibold" />
              </div>
            ))}
          </div>
          {(t.cupom_shopee > 0 || t.moedas > 0) && (
            <p className="text-xs text-muted-foreground">
              Cupons da Shopee ({brl(t.cupom_shopee)}) e moedas ({brl(t.moedas)}) foram pagos pela Shopee — não saíram do
              seu repasse.
            </p>
          )}

          {/* Taxa real por faixa */}
          <div>
            <h4 className="text-sm font-semibold mb-2">Taxa da Shopee por faixa de preço</h4>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Faixa</TableHead>
                  <TableHead className="text-right">Kits</TableHead>
                  <TableHead className="text-right">Tabela da precificação</TableHead>
                  <TableHead className="text-right">Cobrado de verdade</TableHead>
                  <TableHead className="text-right">A mais</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados!.faixas.map((f) => (
                  <TableRow key={f.faixa}>
                    <TableCell>{f.faixa}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtN(f.kits)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtN(f.taxa_tabela_pct, 1)}% do preço</TableCell>
                    <TableCell className="text-right tabular-nums font-medium">{fmtN(f.taxa_real_pct, 1)}% do preço</TableCell>
                    <TableCell className="text-right">
                      <Sinal v={-f.a_mais} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Por linha da planilha */}
          <div className="overflow-x-auto">
            <h4 className="text-sm font-semibold mb-2">Por kit da planilha (por kit vendido)</h4>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kit</TableHead>
                  <TableHead className="text-right">Vendidos</TableHead>
                  <TableHead className="text-right">Preço planilha → vendido</TableHead>
                  <TableHead className="text-right">Planilha prevê voltar</TableHead>
                  <TableHead className="text-right">Voltou de verdade</TableHead>
                  <TableHead className="text-right">Diferença</TableHead>
                  <TableHead>Por quê</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados!.linhas.map((l) => {
                  const k = l.kits || 1;
                  const motivos = [
                    { n: "taxas", v: l.taxas / k },
                    { n: "preço", v: l.preco / k },
                    { n: "cupom", v: l.cupom_loja / k },
                    { n: "afiliados", v: l.afiliados / k },
                    { n: "frete/outros", v: l.frete_outros / k },
                  ].filter((m) => Math.abs(m.v) >= 0.01);
                  return (
                    <TableRow key={`${l.descricao}-${l.unidade}`}>
                      <TableCell className="font-medium whitespace-nowrap">
                        {l.descricao} × {l.unidade}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmtN(l.kits)}</TableCell>
                      <TableCell className="text-right tabular-nums whitespace-nowrap">
                        {brl(l.preco_planilha)}
                        {Math.abs(l.preco_medio - l.preco_planilha) >= 0.01 && (
                          <span className="text-muted-foreground"> → {brl(l.preco_medio)}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{brl(l.previsto_kit)}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium">{brl(l.real_kit)}</TableCell>
                      <TableCell className="text-right">
                        <Sinal v={l.diferenca_kit} className="font-semibold" />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground min-w-[200px]">
                        {motivos.map((m, i) => (
                          <span key={m.n}>
                            {i > 0 && " · "}
                            {m.n} <Sinal v={m.v} />
                          </span>
                        ))}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {dados!.sem_linha.length > 0 && (
              <p className="text-xs text-amber-600 mt-2">
                Sem linha correspondente na planilha (fora da conta):{" "}
                {dados!.sem_linha.slice(0, 5).map((x) => `${x.kits}× ${x.nome || x.sku}`).join(", ")}
                {dados!.sem_linha.length > 5 ? "…" : ""}
              </p>
            )}
          </div>
        </CardContent>
      )}
    </Card>
  );
}

function GastoInput({ vinculo, onSalvar }: { vinculo: ShopeeVinculo; onSalvar: (valor: number | null) => Promise<void> }) {
  const formatar = (n: number | null) => (n == null ? "" : n.toFixed(2).replace(".", ","));
  const [valor, setValor] = useState(formatar(vinculo.custo));
  const [salvando, setSalvando] = useState(false);
  useEffect(() => setValor(formatar(vinculo.custo)), [vinculo.custo]);

  const confirmar = async () => {
    const txt = valor.trim();
    const atual = vinculo.custo;
    if (txt === "") {
      if (atual != null && vinculo.custo_origem_salva) {
        setSalvando(true);
        await onSalvar(null);
        setSalvando(false);
      }
      return;
    }
    const n = Number(txt.replace(/\./g, "").replace(",", "."));
    if (!(n >= 0)) {
      toast.error("Gasto inválido");
      setValor(formatar(atual));
      return;
    }
    if (atual != null && Math.abs(n - atual) < 0.005) return;
    setSalvando(true);
    await onSalvar(Math.round(n * 100) / 100);
    setSalvando(false);
  };

  return (
    <div>
      <div className="relative">
        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">R$</span>
        <Input
          aria-label={`Gasto total do kit ${vinculo.model_nome}`}
          inputMode="decimal"
          className={`h-9 pl-8 tabular-nums ${vinculo.custo == null ? "border-amber-400" : ""}`}
          placeholder="0,00"
          value={valor}
          disabled={salvando}
          onChange={(e) => setValor(e.target.value)}
          onBlur={confirmar}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setValor(formatar(vinculo.custo));
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
    </div>
  );
}

function EditarCustoDialog({
  vinculo,
  planilhas,
  planilhaPadrao,
  opcoesProduto,
  produtos,
  onFechar,
  onSalvo,
}: {
  vinculo: ShopeeVinculo;
  planilhas: ShopeePrecificacaoOpcao[];
  planilhaPadrao: number | null;
  opcoesProduto: SearchableSelectOption[];
  produtos: ProdutoOpcao[];
  onFechar: () => void;
  onSalvo: (v: ShopeeVinculo) => void;
}) {
  const origemInicial =
    vinculo.custo_origem_salva ||
    (vinculo.custo_unitario != null
      ? "manual"
      : vinculo.materiais.length
        ? "composicao"
        : planilhas.length
          ? "precificacao"
          : "manual");
  const [origem, setOrigem] = useState<string>(origemInicial);
  const [manual, setManual] = useState(
    vinculo.custo_unitario != null ? String(vinculo.custo_unitario.toFixed(2)).replace(".", ",") : ""
  );
  const [linhas, setLinhas] = useState(
    vinculo.materiais.map((m) => ({ material_id: String(m.material_id), quantidade: String(m.quantidade), principal: m.principal }))
  );
  const [salvando, setSalvando] = useState(false);
  const planilhaInicial = vinculo.precificacao_ligada?.id ?? planilhaPadrao;
  const [planilhaId, setPlanilhaId] = useState<string>(planilhaInicial ? String(planilhaInicial) : "");
  const [linhasPlan, setLinhasPlan] = useState<{ indice: number; descricao: string; unidade: number; custo: number; pecas: number; insumos: number; imposto: number; venda: number }[]>([]);
  const [linhaEscolhida, setLinhaEscolhida] = useState<string>("");
  const [sugestaoExata, setSugestaoExata] = useState<boolean | null>(null);

  useEffect(() => {
    if (!planilhaId) return;
    let ativo = true;
    api
      .getShopeePrecificacaoLinhas(Number(planilhaId), vinculo.id)
      .then((r) => {
        if (!ativo) return;
        setLinhasPlan(r.linhas);
        setLinhaEscolhida(r.sugerida ? String(r.sugerida.indice) : "");
        setSugestaoExata(r.sugerida ? r.sugerida.exata : null);
      })
      .catch((err) => toast.error(err instanceof Error ? err.message : "Erro ao abrir a precificação"));
    return () => {
      ativo = false;
    };
  }, [planilhaId, vinculo.id]);

  const opcoesLinhas: SearchableSelectOption[] = useMemo(
    () =>
      linhasPlan.map((l) => ({
        id: String(l.indice),
        label: `${l.descricao} × ${l.unidade} — gasto ${formatCurrencyBrl(l.custo)}`,
        searchText: `${l.descricao} ${l.unidade}`,
        group: l.descricao,
      })),
    [linhasPlan]
  );
  const linhaSel = linhasPlan.find((l) => String(l.indice) === linhaEscolhida);

  const custoPorId = useMemo(() => new Map(produtos.map((p) => [String(p.id), Number(p.preco_custo) || 0])), [produtos]);
  // Peça principal pelo custo da precificação (não o preço do cadastro); extras pelo cadastro.
  const pecaPlan = vinculo.custo_peca_precificacao ?? null;
  const custoMateriais = linhas.reduce(
    (s, l) =>
      s +
      (l.principal && pecaPlan != null ? pecaPlan : custoPorId.get(l.material_id) ?? 0) *
        (Number(String(l.quantidade).replace(",", ".")) || 0),
    0
  );

  const salvar = async () => {
    const materiais = linhas
      .filter((l) => l.material_id)
      .map((l) => ({
        material_id: Number(l.material_id),
        quantidade: Number(String(l.quantidade).replace(",", ".")),
        principal: l.principal,
      }));
    if (materiais.some((m) => !(m.quantidade > 0))) {
      toast.error("Informe a quantidade de cada material.");
      return;
    }
    const body: Parameters<typeof api.updateShopeeVinculo>[1] = { materiais, custo_origem: origem };
    if (origem === "precificacao") {
      if (!planilhaId || !linhaSel) {
        toast.error("Escolha a linha da precificação que corresponde a este kit.");
        return;
      }
      delete body.custo_origem;
      body.precificacao_linha = { precificacao_id: Number(planilhaId), indice: linhaSel.indice };
    }
    if (origem === "manual") {
      const c = Number(manual.replace(",", "."));
      if (!(c >= 0) || manual.trim() === "") {
        toast.error("Informe o custo do kit.");
        return;
      }
      body.custo_unitario = c;
    }
    if (origem === "composicao" && materiais.length === 0) {
      toast.error("Adicione ao menos um material para usar o custo dos materiais.");
      return;
    }
    try {
      setSalvando(true);
      const novo = await api.updateShopeeVinculo(vinculo.id, body);
      toast.success("Gasto do kit salvo");
      onSalvo(novo);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left">
          <DialogTitle>{vinculo.model_nome || vinculo.item_nome}</DialogTitle>
          <DialogDescription className="break-words">
            {vinculo.item_nome}
            {vinculo.sku ? ` · ${vinculo.sku}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
            {(
              [
                ["precificacao", "Precificação", planilhas.length === 0],
                ["manual", "Digitar valor", false],
                ["composicao", "Materiais", false],
              ] as [string, string, boolean][]
            ).map(([id, rot, off]) => (
              <button
                key={id}
                type="button"
                disabled={off}
                onClick={() => setOrigem(id)}
                className={`rounded-md px-2 py-1.5 text-sm ${
                  origem === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"
                } disabled:opacity-40`}
              >
                {rot}
              </button>
            ))}
          </div>

          {origem === "precificacao" && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">1. Precificação</Label>
                <Select
                  value={planilhaId}
                  onValueChange={(v) => {
                    setLinhasPlan([]);
                    setLinhaEscolhida("");
                    setPlanilhaId(v);
                  }}
                >
                  <SelectTrigger className="w-full min-w-0">
                    <SelectValue placeholder="Escolher…" />
                  </SelectTrigger>
                  <SelectContent>
                    {planilhas.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>
                        {p.nome}
                        {p.mes_referencia ? ` · ${p.mes_referencia}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold">2. Item da precificação</Label>
                <SearchableSelect
                  value={linhaEscolhida}
                  onValueChange={setLinhaEscolhida}
                  options={opcoesLinhas}
                  placeholder={!planilhaId ? "Escolha a precificação" : linhasPlan.length ? "Escolher item…" : "A carregar…"}
                  searchPlaceholder="Pesquisar (ex.: 40x11 50)…"
                  listClassName="w-[var(--radix-popover-trigger-width)] p-0"
                />
                {sugestaoExata != null && linhaSel && (
                  <p className={`text-xs ${sugestaoExata ? "text-muted-foreground" : "text-amber-600"}`}>
                    {sugestaoExata
                      ? "Sugerido pelo SKU do anúncio — confira."
                      : "Não há o tamanho exato; sugerido o mais próximo. Confira."}
                  </p>
                )}
              </div>

              {linhaSel ? (
                <div className="rounded-xl border bg-muted/30 px-4 py-3">
                  <p className="mb-3 text-sm font-medium">
                    {linhaSel.descricao} × {linhaSel.unidade}
                  </p>
                  {linhaSel.venda > 0 && (
                    <p className="mb-3 text-xs text-muted-foreground">
                      Vendido a {formatCurrencyBrl(linhaSel.venda)} na planilha
                    </p>
                  )}
                  <div className="space-y-2 text-sm">
                    {(
                      [
                        ["Peças", linhaSel.pecas],
                        ["Insumos (embalagem, etiqueta, fita…)", linhaSel.insumos],
                        ["Imposto da precificação", linhaSel.imposto],
                      ] as [string, number][]
                    ).map(([n, v]) => (
                      <div key={n} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
                        <span className="text-muted-foreground">{n}</span>
                        <span className="tabular-nums">{formatCurrencyBrl(v)}</span>
                      </div>
                    ))}
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 border-t pt-2">
                      <span className="font-semibold">Gasto total do kit</span>
                      <span className="text-lg font-semibold tabular-nums">{formatCurrencyBrl(linhaSel.custo)}</span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">
                    O gasto fica ligado a este item. Se a precificação mudar, o valor acompanha. O imposto já está incluso.
                  </p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Escolha a precificação e o item para ver o gasto.</p>
              )}

              {vinculo.precificacao_ligada && (
                <p className={`text-xs ${vinculo.precificacao_ligada.encontrada ? "text-muted-foreground" : "text-amber-600"}`}>
                  Ligado hoje a: {vinculo.precificacao_ligada.nome} · {vinculo.precificacao_ligada.descricao} ×{" "}
                  {vinculo.precificacao_ligada.unidade}
                  {!vinculo.precificacao_ligada.encontrada && " — esse item não existe mais na planilha; escolha outro."}
                </p>
              )}
            </div>
          )}

          {origem === "manual" && (
            <div className="space-y-1.5">
              <Label htmlFor="custo-manual">Gasto total do kit (R$)</Label>
              <Input
                id="custo-manual"
                inputMode="decimal"
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder="0,00"
                className="max-w-[180px]"
              />
              <p className="text-xs text-muted-foreground">Valor digitado à mão: o imposto da loja é descontado à parte.</p>
            </div>
          )}

          {origem === "composicao" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Material gasto por kit</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setLinhas((l) => [...l, { material_id: "", quantidade: "1", principal: false }])}
                >
                  <Plus className="size-4 mr-1" />
                  Material
                </Button>
              </div>
              {linhas.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Sem materiais. Ex.: kit com 200 placas → 200 × Ripado; some embalagem e dupla face se quiser o custo completo.
                </p>
              )}
              {linhas.map((l, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_72px_auto] items-center gap-2">
                  <SearchableSelect
                    value={l.material_id}
                    onValueChange={(v) => setLinhas((ls) => ls.map((x, j) => (j === i ? { ...x, material_id: v } : x)))}
                    options={opcoesProduto}
                    placeholder="Material…"
                    searchPlaceholder="Pesquisar material…"
                    listClassName="w-[var(--radix-popover-trigger-width)] p-0"
                  />
                  <Input
                    aria-label="Quantidade por kit"
                    inputMode="decimal"
                    value={l.quantidade}
                    onChange={(e) => setLinhas((ls) => ls.map((x, j) => (j === i ? { ...x, quantidade: e.target.value } : x)))}
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-destructive"
                    title="Remover"
                    onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
              {linhas.length > 0 && (
                <p className="text-right text-xs text-muted-foreground">
                  Custo dos materiais: <strong className="text-foreground">{formatCurrencyBrl(custoMateriais)}</strong>
                </p>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3 sm:gap-2">
          <Button variant="outline" onClick={onFechar}>
            Cancelar
          </Button>
          <Button onClick={salvar} disabled={salvando}>
            {salvando ? "Salvando…" : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportarCustosDialog({
  loja,
  planilhas,
  onFechar,
  onImportado,
}: {
  loja: ShopeeLoja;
  planilhas: ShopeePrecificacaoOpcao[];
  onFechar: () => void;
  onImportado: () => void;
}) {
  const sugerida = useMemo(() => {
    if (loja.precificacao_id && planilhas.some((p) => p.id === loja.precificacao_id)) return loja.precificacao_id;
    const nome = loja.nome.toLowerCase();
    return (planilhas.find((p) => p.nome.toLowerCase().includes(nome)) ?? planilhas[0])?.id ?? null;
  }, [loja, planilhas]);
  const [planilhaId, setPlanilhaId] = useState<number | null>(sugerida);
  const [previa, setPrevia] = useState<ShopeePreviaCusto[]>([]);
  const [info, setInfo] = useState<{ nf_percent: string; imposto_percent: string } | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [soSemCusto, setSoSemCusto] = useState(false);
  const [importando, setImportando] = useState(false);

  useEffect(() => {
    if (!planilhaId) return;
    let ativo = true;
    setCarregando(true);
    api
      .previaCustosShopee(loja.id, planilhaId)
      .then((r) => {
        if (!ativo) return;
        setPrevia(r.linhas);
        setInfo(r.precificacao);
      })
      .catch((err) => toast.error(err instanceof Error ? err.message : "Erro na prévia"))
      .finally(() => ativo && setCarregando(false));
    return () => {
      ativo = false;
    };
  }, [loja.id, planilhaId]);

  const aplicaveis = previa.filter((p) => p.custo_novo != null && (!soSemCusto || p.custo_atual == null));
  const semLinha = previa.filter((p) => p.custo_novo == null).length;
  const estimados = aplicaveis.filter((p) => !p.exata).length;

  const importar = async () => {
    if (!planilhaId) return;
    try {
      setImportando(true);
      const r = await api.importarCustosShopee(loja.id, { precificacao_id: planilhaId, somente_sem_custo: soSemCusto });
      toast.success(`${r.atualizados} variação(ões) ligada(s) à planilha. Mudou a planilha, muda o gasto.`);
      onImportado();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao importar");
    } finally {
      setImportando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
        <DialogHeader>
          <DialogTitle>Precificação da loja {loja.nome}</DialogTitle>
          <DialogDescription>
            Escolha a planilha desta loja (ex.: a nova de 21/12). As variações já ligadas continuam no mesmo item na planilha
            nova; as outras são achadas pelo SKU. Depois disso, qualquer mudança na planilha já muda o gasto aqui.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1 min-w-[240px] flex-1">
            <Label htmlFor="planilha-import">Planilha</Label>
            <Select value={planilhaId ? String(planilhaId) : undefined} onValueChange={(v) => setPlanilhaId(Number(v))}>
              <SelectTrigger id="planilha-import">
                <SelectValue placeholder="Escolha a planilha" />
              </SelectTrigger>
              <SelectContent>
                {planilhas.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.nome}
                    {p.mes_referencia ? ` · ${p.mes_referencia}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label htmlFor="so-sem-custo" className="flex items-center gap-2 text-sm pb-2 cursor-pointer">
            <Checkbox id="so-sem-custo" checked={soSemCusto} onCheckedChange={(c) => setSoSemCusto(c === true)} />
            Só variações sem gasto
          </label>
        </div>

        {info && (
          <p className="text-xs text-muted-foreground">
            Imposto da planilha: {info.nf_percent}% com nota × {info.imposto_percent}% de alíquota — já vai dentro do gasto
            de cada kit.
          </p>
        )}

        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Variação</TableHead>
                <TableHead className="text-right">Atual</TableHead>
                <TableHead className="text-right">Novo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {previa.map((p) => {
                const vai = p.custo_novo != null && (!soSemCusto || p.custo_atual == null);
                return (
                  <TableRow key={p.vinculo_id} className={vai ? "" : "opacity-50"}>
                    <TableCell className="max-w-[340px]">
                      <div className="truncate font-medium">{p.model_nome || p.item_nome}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {p.custo_novo != null
                          ? `${p.ja_ligada ? "mesmo item · " : "pelo SKU · "}${p.referencia}`
                          : `${p.ja_ligada ? `${p.descricao} × ${p.unidade}` : p.sku || "sem SKU"} · não tem na planilha`}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {p.custo_atual != null ? formatCurrencyBrl(p.custo_atual) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.custo_novo != null ? (
                        <>
                          <span className="font-semibold">{formatCurrencyBrl(p.custo_novo)}</span>
                          {!p.exata && <div className="text-[10px] text-amber-600">estimado</div>}
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {previa.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="text-center text-sm text-muted-foreground py-6">
                    {carregando ? "A calcular…" : "Escolha uma planilha."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>

        <p className="text-sm">
          <strong>{aplicaveis.length}</strong> variação(ões) serão ligadas a esta planilha
          {estimados > 0 && <span className="text-amber-600"> ({estimados} estimados pela linha mais próxima)</span>}
          {semLinha > 0 && <span className="text-muted-foreground"> · {semLinha} sem linha correspondente</span>}.
        </p>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onFechar}>
            Cancelar
          </Button>
          <Button onClick={importar} disabled={importando || carregando || aplicaveis.length === 0}>
            {importando ? "A ligar…" : `Usar esta planilha (${aplicaveis.length})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Aba MATERIAIS                                                       */
/* ------------------------------------------------------------------ */

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function isoLocal(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function somaDias(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoLocal(d);
}

function nomeDia(iso: string, hoje: string, longo = false) {
  if (iso === hoje) return "hoje";
  if (iso === somaDias(hoje, 1)) return "amanhã";
  if (iso === somaDias(hoje, -1)) return "ontem";
  const d = new Date(`${iso}T12:00:00`);
  return longo
    ? d.toLocaleDateString("pt-BR", { weekday: "long" })
    : DIAS_SEMANA[d.getDay()];
}

function fmtDiaMes(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/** "4 kits de 50 · 2 kits de 100" */
function textoKits(m: ShopeeConsumoMaterial) {
  const porKit = new Map<number, number>();
  for (const d of m.detalhes) porKit.set(d.por_kit, (porKit.get(d.por_kit) ?? 0) + d.kits);
  return [...porKit.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([pk, k]) => `${fmtN(k)} ${k === 1 ? "kit" : "kits"} de ${fmtN(pk, 3)}`)
    .join(" · ");
}

const CHAVE_ESTOQUE = "shopee_materiais_comparar_estoque";

export function ShopeeMateriaisTab({
  lojas,
  lojaId,
  produtos,
  versaoDados,
  onIrParaCustos,
}: {
  lojas: ShopeeLoja[];
  lojaId: number | null;
  produtos: ProdutoOpcao[];
  /** Muda quando os pedidos foram sincronizados de novo. */
  versaoDados?: number;
  onIrParaCustos: () => void;
}) {
  const hoje = isoLocal(new Date());
  const [dia, setDia] = useState(hoje);
  const [escopo, setEscopo] = useState<string>("loja");
  const [dados, setDados] = useState<ShopeeConsumo | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [ajustarAberto, setAjustarAberto] = useState(false);
  const [versao, setVersao] = useState(0);
  const [comEstoque, setComEstoque] = useState(() => localStorage.getItem(CHAVE_ESTOQUE) === "1");

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    api
      .getShopeeConsumoMateriais({ dia, loja_id: escopo === "todas" ? null : lojaId })
      .then((d) => ativo && setDados(d))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Erro ao calcular materiais"))
      .finally(() => ativo && setCarregando(false));
    return () => {
      ativo = false;
    };
  }, [dia, escopo, lojaId, versao, versaoDados]);

  const alternarEstoque = (v: boolean) => {
    setComEstoque(v);
    localStorage.setItem(CHAVE_ESTOQUE, v ? "1" : "0");
  };

  // Faixa de dias: hoje ±3 e qualquer dia com pedidos perto disso
  const diasInfo = new Map((dados?.dias ?? []).map((d) => [d.data, d]));
  const faixa: string[] = [];
  for (let i = -3; i <= 3; i++) faixa.push(somaDias(dia, i));

  const materiais = dados?.materiais ?? [];
  const familias = useMemo(() => {
    const g = new Map<string, { nome: string; total: number; itens: ShopeeConsumoMaterial[] }>();
    for (const m of materiais) {
      const nome = (m.grupo || "").split("|")[0] || "Outros";
      const x = g.get(nome) ?? { nome, total: 0, itens: [] };
      x.total += m.quantidade;
      x.itens.push(m);
      g.set(nome, x);
    }
    return [...g.values()].sort((a, b) => b.total - a.total);
  }, [materiais]);
  const semLeitura = dados?.sem_composicao ?? [];
  const lojaAtual = lojas.find((l) => l.id === lojaId) ?? null;
  const faltando = materiais.filter((m) => m.estoque_atual != null && m.estoque_atual < m.quantidade).length;

  return (
    <div className="space-y-6">
      {/* Dias */}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" className="shrink-0" title="Dia anterior" onClick={() => setDia((d) => somaDias(d, -1))}>
          <ChevronLeft className="size-4" />
        </Button>
        <div className="flex gap-1.5 overflow-x-auto">
          {faixa.map((d) => {
            const info = diasInfo.get(d);
            const ativo = d === dia;
            return (
              <button
                key={d}
                type="button"
                onClick={() => setDia(d)}
                aria-pressed={ativo}
                className={`min-w-[84px] rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                  ativo ? "border-orange-500 bg-orange-500 text-white" : "bg-card hover:bg-muted/60"
                }`}
              >
                <span className={`block text-xs capitalize ${ativo ? "text-orange-50" : "text-muted-foreground"}`}>
                  {nomeDia(d, hoje)} {fmtDiaMes(d)}
                </span>
                <span className="block text-sm font-semibold tabular-nums">
                  {info ? `${fmtN(info.pedidos)} ped.` : "—"}
                </span>
              </button>
            );
          })}
        </div>
        <Button size="icon" variant="outline" className="shrink-0" title="Próximo dia" onClick={() => setDia((d) => somaDias(d, 1))}>
          <ChevronRight className="size-4" />
        </Button>
        {dia !== hoje && (
          <Button size="sm" variant="ghost" onClick={() => setDia(hoje)}>
            Hoje
          </Button>
        )}
        <div className="ml-auto flex items-center gap-3">
          {lojas.length > 1 && (
            <Select value={escopo} onValueChange={setEscopo}>
              <SelectTrigger className="w-[200px] h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="loja">Só {lojaAtual?.nome ?? "esta loja"}</SelectItem>
                <SelectItem value="todas">Todas as lojas</SelectItem>
              </SelectContent>
            </Select>
          )}
          <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
            <Switch checked={comEstoque} onCheckedChange={alternarEstoque} />
            Comparar com estoque
          </label>
        </div>
      </div>

      {/* O que sai no dia (mesmo formato da Terceirização: total por produto) */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <CardTitle className="text-lg">
                Para levar {dia === hoje ? "hoje" : dia === somaDias(hoje, 1) ? "amanhã" : `na ${nomeDia(dia, hoje, true)}`},{" "}
                {new Date(`${dia}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long" })}
              </CardTitle>
              <CardDescription>
                Pedidos pagos e confirmados, pelo prazo de envio da Shopee (ou o dia em que foram coletados).
              </CardDescription>
            </div>
            <div className="flex gap-5 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">Pedidos</p>
                <p className="text-xl font-semibold tabular-nums">{carregando ? "…" : fmtN(dados?.pedidos ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Kits</p>
                <p className="text-xl font-semibold tabular-nums">{carregando ? "…" : fmtN(dados?.kits_vendidos ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">A enviar</p>
                <p className="text-xl font-semibold tabular-nums text-orange-600">{carregando ? "…" : fmtN(dados?.a_enviar ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Já enviados</p>
                <p className="text-xl font-semibold tabular-nums text-emerald-600">
                  {carregando ? "…" : fmtN(dados?.ja_enviados ?? 0)}
                </p>
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {!carregando && familias.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-8">
              Nenhum pedido pago para levar neste dia. Clique em <strong>Sincronizar Shopee</strong> para buscar os mais recentes.
            </p>
          )}
          {familias.map((f) => (
            <div key={f.nome}>
              <div className="flex items-baseline justify-between gap-4 border-b border-foreground/20 pb-1.5">
                <h4 className="text-sm font-semibold tracking-wide">{f.nome}</h4>
                <span className="text-[13px] font-semibold tabular-nums text-muted-foreground">{fmtN(f.total)}</span>
              </div>
              <ul>
                {f.itens.map((m) => {
                  const falta = m.estoque_atual != null ? m.quantidade - m.estoque_atual : 0;
                  return (
                    <li key={m.chave} className="flex items-baseline justify-between gap-4 border-b py-2.5">
                      <span className="min-w-0 break-words">
                        <span className="font-medium">{(m.linha || m.material_nome).split(" · ").join(" ")}</span>{" "}
                        <span className="text-[13px] text-muted-foreground">{textoKits(m)}</span>
                        <span className="block text-xs text-muted-foreground">
                          {m.material_id != null ? m.material_nome : "sem material no cadastro"}
                          {comEstoque && m.estoque_atual != null && (
                            <span className={falta > 0 ? "text-red-600 font-medium" : ""}>
                              {" · "}estoque {fmtN(m.estoque_atual)}
                              {falta > 0 ? ` — faltam ${fmtN(falta)}` : ""}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="text-lg font-semibold tabular-nums">{fmtN(m.quantidade, 2)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {familias.length > 0 && (
            <div className="flex flex-wrap justify-between gap-2 pt-1 text-sm text-muted-foreground">
              <span>Custo do material: {brl(dados?.custo_total ?? 0)}</span>
              {comEstoque && faltando > 0 && (
                <span className="text-red-600 font-medium">
                  {faltando} {faltando === 1 ? "material" : "materiais"} sem estoque suficiente
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {semLeitura.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/50 dark:bg-amber-950/20">
          <CardContent className="pt-6 space-y-3">
            <div className="flex gap-3">
              <AlertCircle className="size-5 shrink-0 text-amber-600" />
              <div className="text-sm">
                <p className="font-medium">
                  {fmtN(semLeitura.reduce((s, x) => s + x.kits, 0))} kit(s) não entraram na conta: o SKU não diz quantas peças
                  levam.
                </p>
                <ul className="mt-1 text-muted-foreground space-y-0.5">
                  {semLeitura.slice(0, 6).map((x, i) => (
                    <li key={i} className="truncate">
                      {x.kits}× {x.model_nome || x.item_nome}
                      {x.sku ? ` (${x.sku})` : ""}
                    </li>
                  ))}
                  {semLeitura.length > 6 && <li>e mais {semLeitura.length - 6}…</li>}
                </ul>
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={onIrParaCustos}>
              Definir o material no lápis da variação
            </Button>
          </CardContent>
        </Card>
      )}

      {lojaAtual && (
        <AjustarMateriais
          loja={lojaAtual}
          produtos={produtos}
          aberto={ajustarAberto}
          onAbrir={setAjustarAberto}
          onAplicado={() => setVersao((v) => v + 1)}
        />
      )}
    </div>
  );
}

function AjustarMateriais({
  loja,
  produtos,
  aberto,
  onAbrir,
  onAplicado,
}: {
  loja: ShopeeLoja;
  produtos: ProdutoOpcao[];
  aberto: boolean;
  onAbrir: (v: boolean) => void;
  onAplicado: () => void;
}) {
  const [grupos, setGrupos] = useState<ShopeeGrupoMaterial[]>([]);
  const [escolha, setEscolha] = useState<Record<string, string>>({});
  const [aplicando, setAplicando] = useState<string | null>(null);
  const opcoes = useOpcoesProduto(produtos);

  const carregar = useCallback(async () => {
    try {
      setGrupos(await api.getShopeeGruposMateriais(loja.id));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao carregar linhas");
    }
  }, [loja.id]);

  useEffect(() => {
    if (aberto) carregar();
  }, [aberto, carregar]);

  const aplicar = async (g: ShopeeGrupoMaterial) => {
    const id = escolha[g.grupo] ?? String(g.material_id ?? g.sugestao_id ?? "");
    if (!id) return;
    try {
      setAplicando(g.grupo);
      const r = await api.aplicarMaterialGrupoShopee({ grupo: g.grupo, material_id: Number(id), loja_id: loja.id });
      toast.success(`Material salvo em ${r.atualizadas} variação(ões) de ${g.familia} ${g.cor_label}`);
      await carregar();
      onAplicado();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar material");
    } finally {
      setAplicando(null);
    }
  };

  return (
    <Card>
      <button
        type="button"
        onClick={() => onAbrir(!aberto)}
        aria-expanded={aberto}
        className="w-full flex items-center gap-3 px-6 py-4 text-left hover:bg-muted/40 rounded-xl"
      >
        <Settings2 className="size-5 text-muted-foreground" />
        <div className="flex-1 min-w-0">
          <p className="font-medium">Trocar o material de uma linha</p>
          <p className="text-xs text-muted-foreground">
            Só se a escolha automática estiver errada. Vale para todos os tamanhos da linha.
          </p>
        </div>
        <ChevronDown className={`size-4 text-muted-foreground transition-transform ${aberto ? "rotate-180" : ""}`} />
      </button>
      {aberto && (
        <CardContent className="pt-0">
          {grupos.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">A carregar…</p>
          ) : (
            <div className="divide-y border-t">
              {grupos.map((g) => {
                const valor = escolha[g.grupo] ?? String(g.material_id ?? g.sugestao_id ?? "");
                const salvo = g.material_id != null && valor === String(g.material_id);
                return (
                  <div key={g.grupo} className="py-3 grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,360px)_auto] md:items-center">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {g.familia} · {g.cor_label || "sem cor"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {g.variacoes} tamanho(s)
                        {salvo ? (
                          <span className="text-emerald-600"> · salvo</span>
                        ) : g.sugestao_id && !escolha[g.grupo] ? (
                          <span> · escolhido pelo SKU</span>
                        ) : !valor ? (
                          <span className="text-amber-600"> · sem material no cadastro</span>
                        ) : null}
                      </p>
                    </div>
                    <SearchableSelect
                      value={valor}
                      onValueChange={(v) => setEscolha((s) => ({ ...s, [g.grupo]: v }))}
                      options={opcoes}
                      placeholder="Escolher material…"
                      searchPlaceholder="Pesquisar material…"
                      listClassName="w-[420px]"
                    />
                    <Button size="sm" variant={salvo ? "outline" : "default"} disabled={aplicando !== null || !valor || salvo} onClick={() => aplicar(g)}>
                      {aplicando === g.grupo ? "A salvar…" : salvo ? "Salvo" : "Salvar"}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
