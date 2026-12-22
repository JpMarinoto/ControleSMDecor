import React, { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Badge } from "../components/ui/badge";
import { StatCard } from "../components/StatCard";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import {
  Store,
  TrendingUp,
  Package,
  Percent,
  PiggyBank,
  Link2,
  RefreshCw,
  CalendarDays,
  ShoppingBag,
  AlertCircle,
  ExternalLink,
  Plus,
  Pencil,
  Trash2,
  Boxes,
  Eye,
  Megaphone,
  Calculator,
} from "lucide-react";
import { ShopeeCustosTab, ShopeeMateriaisTab, type ProdutoOpcao } from "./ShopeeCustosMateriais";
import { ExtratoCascata, ExtratoPeriodoCard } from "./ShopeeExtrato";
import { formatCurrencyBrl } from "../lib/format";
import { api } from "../lib/api";
import type {
  ShopeeIntegracaoStatus,
  ShopeeLoja,
  ShopeePedido,
  ShopeePeriodoLucro,
  ShopeeResumoLoja,
  ShopeeResumoLucro,
  ShopeeVinculo,
} from "../lib/shopeeApi";
import {
  SHOPEE_LOJA_VAZIA,
  SHOPEE_STATUS_OPCOES,
  dividirPeriodo,
  resumoLucroPlaceholder,
} from "../lib/shopeeApi";
import { getTodayLocalISO } from "../lib/format";
import { toast } from "sonner";

const PERIODOS: { id: ShopeePeriodoLucro; label: string }[] = [
  { id: "dia", label: "Hoje" },
  { id: "semana", label: "Esta semana" },
  { id: "semana_passada", label: "Semana passada" },
  { id: "mes", label: "Este mês" },
  { id: "mes_passado", label: "Mês passado" },
  { id: "intervalo", label: "Personalizado" },
];

const AUTO_SYNC_MINUTOS = 15;

function fmtData(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR");
}

function fmtDataHora(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function corStatus(status: string) {
  if (status === "COMPLETED") return "bg-emerald-600 hover:bg-emerald-600";
  if (status === "CANCELLED" || status === "IN_CANCEL" || status === "TO_RETURN")
    return "bg-red-600 hover:bg-red-600";
  if (status === "UNPAID") return "bg-zinc-500 hover:bg-zinc-500";
  if (status === "SHIPPED" || status === "TO_CONFIRM_RECEIVE") return "bg-blue-600 hover:bg-blue-600";
  return "bg-amber-600 hover:bg-amber-600";
}

function lojaParaForm(loja: ShopeeLoja) {
  return {
    nome: loja.nome,
    partner_id: loja.partner_id,
    partner_key: "",
    redirect_url: loja.redirect_url,
    ambiente: loja.ambiente === "sandbox" ? ("sandbox" as const) : ("producao" as const),
  };
}

function defaultRedirectUrl() {
  if (typeof window === "undefined") return "";
  // Produção: https://dominio/api/...
  // Homolog:  https://dominio/homolog/api/...
  const base = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
  const prefix = base && base !== "/" ? base : "";
  return `${window.location.origin}${prefix}/api/shopee/oauth/callback/`;
}

export function ShopeeLojaPanel() {
  const [status, setStatus] = useState<ShopeeIntegracaoStatus | null>(null);
  const [lojas, setLojas] = useState<ShopeeLoja[]>([]);
  const [lojaSelecionadaId, setLojaSelecionadaId] = useState<number | null>(null);
  const [resumo, setResumo] = useState<ShopeeResumoLucro | null>(null);
  const [periodo, setPeriodo] = useState<ShopeePeriodoLucro>("dia");
  const [dataInicio, setDataInicio] = useState(getTodayLocalISO());
  const [dataFim, setDataFim] = useState(getTodayLocalISO());
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loadingResumo, setLoadingResumo] = useState(true);

  const [pedidos, setPedidos] = useState<ShopeePedido[]>([]);
  const [statusFiltro, setStatusFiltro] = useState<string>("todos");
  const [pedidoDetalhe, setPedidoDetalhe] = useState<ShopeePedido | null>(null);
  const [vinculos, setVinculos] = useState<ShopeeVinculo[]>([]);
  const [produtos, setProdutos] = useState<ProdutoOpcao[]>([]);
  const [abaAtiva, setAbaAtiva] = useState("visao-geral");
  const [versaoSync, setVersaoSync] = useState(0);
  const [resumoLojas, setResumoLojas] = useState<ShopeeResumoLoja[]>([]);
  const [sincronizando, setSincronizando] = useState(false);
  const [syncProgresso, setSyncProgresso] = useState("");
  const autoSyncFeito = useRef<Set<string>>(new Set());

  const [lojaDialogOpen, setLojaDialogOpen] = useState(false);
  const [lojaForm, setLojaForm] = useState(SHOPEE_LOJA_VAZIA);
  const [editandoLoja, setEditandoLoja] = useState<ShopeeLoja | null>(null);
  const [salvandoLoja, setSalvandoLoja] = useState(false);
  const [excluirLoja, setExcluirLoja] = useState<ShopeeLoja | null>(null);
  const [excluindoLoja, setExcluindoLoja] = useState(false);
  const [conectandoLojaId, setConectandoLojaId] = useState<number | null>(null);

  const paramsPeriodo = useMemo(
    () => (periodo === "intervalo" ? { data_inicio: dataInicio, data_fim: dataFim } : {}),
    [periodo, dataInicio, dataFim]
  );

  const carregarLojas = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const [st, lista] = await Promise.all([api.getShopeeIntegracaoStatus(), api.getShopeeLojas()]);
      setStatus(st);
      setLojas(lista);
      setLojaSelecionadaId((atual) => {
        if (atual && lista.some((l) => l.id === atual)) return atual;
        return (lista.find((l) => l.conectado) ?? lista[0])?.id ?? null;
      });
    } catch {
      setStatus({
        conectado: false,
        modo: "desenvolvimento",
        mensagem: "Não foi possível contactar o servidor.",
        proximos_passos: ["Verifique se o backend está em execução."],
      });
      setLojas([]);
      toast.error("Erro ao carregar dados da Shopee");
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const carregarDados = useCallback(async () => {
    if (!lojaSelecionadaId) {
      setResumo(resumoLucroPlaceholder(periodo));
      setPedidos([]);
      setVinculos([]);
      setLoadingResumo(false);
      return null;
    }
    setLoadingResumo(true);
    try {
      const [rs, ps, vs] = await Promise.all([
        api.getShopeeResumoLucro(periodo, { ...paramsPeriodo, loja_id: lojaSelecionadaId }),
        api.getShopeePedidos(lojaSelecionadaId, periodo, {
          ...paramsPeriodo,
          status: statusFiltro === "todos" ? "" : statusFiltro,
        }),
        api.getShopeeVinculos(lojaSelecionadaId),
      ]);
      setResumo(rs);
      setPedidos(ps);
      setVinculos(vs);
      if (lojas.length > 1) {
        api
          .getShopeeResumoLojas(periodo, paramsPeriodo)
          .then((r) => setResumoLojas(r.lojas))
          .catch(() => setResumoLojas([]));
      }
      return rs;
    } catch (err) {
      setResumo(resumoLucroPlaceholder(periodo));
      toast.error(err instanceof Error ? err.message : "Erro ao carregar indicadores Shopee");
      return null;
    } finally {
      setLoadingResumo(false);
    }
  }, [lojaSelecionadaId, periodo, paramsPeriodo, statusFiltro, lojas.length]);

  const sincronizar = useCallback(
    async (inicio: string, fim: string, silencioso = false) => {
      if (!lojaSelecionadaId) return;
      const loja = lojas.find((l) => l.id === lojaSelecionadaId);
      if (!loja?.conectado) {
        if (!silencioso) toast.error("Autorize a loja em Conexão API antes de sincronizar.");
        return;
      }
      const blocos = dividirPeriodo(inicio, fim, 2);
      setSincronizando(true);
      let total = 0;
      let pendentes = 0;
      let adsErro = "";
      try {
        for (let i = 0; i < blocos.length; i++) {
          const bl = blocos[i];
          setSyncProgresso(
            blocos.length > 1
              ? `Sincronizando ${i + 1}/${blocos.length} (${fmtData(bl.inicio)} — ${fmtData(bl.fim)})…`
              : "Sincronizando com a Shopee…"
          );
          const r = await api.sincronizarShopee(lojaSelecionadaId, bl.inicio, bl.fim);
          total += r.pedidos_encontrados;
          pendentes += r.repasses_pendentes;
          if (r.ads_erro) adsErro = r.ads_erro;
        }
        if (!silencioso) {
          toast.success(
            `${total} pedido(s) sincronizado(s).` +
              (pendentes ? ` ${pendentes} ainda sem repasse da Shopee (valor estimado).` : "")
          );
        }
        if (adsErro) toast.warning(`Ads não sincronizado: ${adsErro}. Verifique a permissão de Ads do app na Open Platform.`);
        await carregarDados();
        setVersaoSync((v) => v + 1);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erro ao sincronizar";
        toast.error(msg);
        if (/reconectar/i.test(msg)) carregarLojas();
      } finally {
        setSincronizando(false);
        setSyncProgresso("");
      }
    },
    [lojaSelecionadaId, lojas, carregarDados, carregarLojas]
  );

  useEffect(() => {
    carregarLojas();
  }, [carregarLojas]);

  // Carrega indicadores e, se a última sincronização for antiga, sincroniza sozinho
  useEffect(() => {
    let ativo = true;
    (async () => {
      const rs = await carregarDados();
      if (!ativo || !rs || rs.fonte !== "api" || !lojaSelecionadaId) return;
      const chave = `${lojaSelecionadaId}|${rs.data_inicio}|${rs.data_fim}`;
      if (autoSyncFeito.current.has(chave)) return;
      const ult = rs.ultima_sincronizacao ? new Date(rs.ultima_sincronizacao).getTime() : 0;
      if (Date.now() - ult < AUTO_SYNC_MINUTOS * 60_000) return;
      autoSyncFeito.current.add(chave);
      sincronizar(rs.data_inicio, rs.data_fim, true);
    })();
    return () => {
      ativo = false;
    };
    // sincronizar muda junto com carregarDados; não precisa disparar de novo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregarDados]);

  useEffect(() => {
    api
      .getProdutos()
      .then((lista: unknown) => {
        if (Array.isArray(lista)) setProdutos(lista as typeof produtos);
      })
      .catch(() => {});
  }, []);

  const carregar = useCallback(async () => {
    await carregarLojas();
    await carregarDados();
  }, [carregarLojas, carregarDados]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauth = params.get("oauth");
    if (!oauth) return;
    if (oauth === "ok") {
      toast.success("Loja autorizada na Shopee. Shop ID e tokens salvos automaticamente.");
      carregarLojas();
    } else if (oauth === "erro") {
      const msg = params.get("msg") || "Falha na autorização";
      toast.error(`OAuth Shopee: ${decodeURIComponent(msg)}`);
    }
    params.delete("oauth");
    params.delete("msg");
    params.delete("loja_id");
    const qs = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }, [carregarLojas]);

  const abrirNovaLoja = () => {
    setEditandoLoja(null);
    setLojaForm({ ...SHOPEE_LOJA_VAZIA, redirect_url: defaultRedirectUrl() });
    setLojaDialogOpen(true);
  };

  const abrirEditarLoja = (loja: ShopeeLoja) => {
    setEditandoLoja(loja);
    setLojaForm(lojaParaForm(loja));
    setLojaDialogOpen(true);
  };

  const handleSalvarLoja = async (e: FormEvent) => {
    e.preventDefault();
    const nome = lojaForm.nome.trim();
    if (!nome) {
      toast.error("Informe o nome da loja");
      return;
    }
    if (!lojaForm.partner_id.trim() || !lojaForm.redirect_url.trim()) {
      toast.error("Informe Partner ID e Redirect URL");
      return;
    }
    if (!editandoLoja && !lojaForm.partner_key.trim()) {
      toast.error("Informe a Partner Key");
      return;
    }
    const body = {
      nome,
      partner_id: lojaForm.partner_id.trim(),
      redirect_url: lojaForm.redirect_url.trim(),
      ambiente: lojaForm.ambiente,
      ...(lojaForm.partner_key.trim() ? { partner_key: lojaForm.partner_key.trim() } : {}),
    };
    try {
      setSalvandoLoja(true);
      if (editandoLoja) {
        await api.updateShopeeLoja(editandoLoja.id, body);
        toast.success("Loja atualizada");
      } else {
        await api.createShopeeLoja(body);
        toast.success("Loja adicionada. Clique em Conectar Loja para autorizar na Shopee.");
      }
      setLojaDialogOpen(false);
      setEditandoLoja(null);
      setLojaForm(SHOPEE_LOJA_VAZIA);
      await carregar();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao guardar loja");
    } finally {
      setSalvandoLoja(false);
    }
  };

  const handleExcluirLoja = async () => {
    if (!excluirLoja) return;
    try {
      setExcluindoLoja(true);
      await api.deleteShopeeLoja(excluirLoja.id);
      toast.success("Loja removida");
      setExcluirLoja(null);
      await carregar();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao excluir loja");
    } finally {
      setExcluindoLoja(false);
    }
  };

  const handleConectarShopee = async (loja: ShopeeLoja) => {
    if (!loja.partner_id || !loja.partner_key_definida || !loja.redirect_url) {
      toast.error("Preencha Nome, Partner ID, Partner Key e Redirect URL antes de conectar.");
      return;
    }
    try {
      setConectandoLojaId(loja.id);
      const data = await api.startShopeeOAuth(loja.id);
      const authUrl = typeof data?.auth_url === "string" ? data.auth_url.trim() : "";
      if (!authUrl || !/^https:\/\//i.test(authUrl)) {
        toast.error(
          "Não foi possível gerar a URL da Shopee. Verifique Partner ID, Partner Key e o ambiente (Sandbox/Produção)."
        );
        setConectandoLojaId(null);
        return;
      }
      // Nunca navegar para /api/... — só para o host da Shopee
      if (authUrl.includes("/api/shopee/")) {
        toast.error("URL OAuth inválida (apontou para a API local). Tente novamente.");
        setConectandoLojaId(null);
        return;
      }
      if (data.aviso_sandbox) {
        toast.info("Ambiente Sandbox: pedidos reais exigem app em Produção na Open Platform.");
      }
      // assign evita histórico estranho; abre a página de autorização da Shopee
      window.location.assign(authUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao iniciar OAuth");
      setConectandoLojaId(null);
    }
  };

  const lojaSelecionada = lojas.find((l) => l.id === lojaSelecionadaId) ?? null;
  const resumoAtual = resumo ?? resumoLucroPlaceholder(periodo);
  const margem = resumoAtual.receita_bruta > 0 ? (resumoAtual.lucro_liquido / resumoAtual.receita_bruta) * 100 : 0;
  const vinculosSemCusto = vinculos.filter((v) => v.custo == null).length;
  const maxDia = Math.max(1, ...(resumoAtual.por_dia ?? []).map((d) => Math.abs(d.receita)));

  const barraPeriodo = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {PERIODOS.map((p) => (
          <Button
            key={p.id}
            variant={periodo === p.id ? "default" : "outline"}
            size="sm"
            onClick={() => setPeriodo(p.id)}
          >
            <CalendarDays className="size-4 mr-1.5" />
            {p.label}
          </Button>
        ))}
        {periodo === "intervalo" && (
          <div className="flex items-center gap-1.5">
            <Input
              type="date"
              className="h-8 w-[150px]"
              value={dataInicio}
              max={dataFim}
              onChange={(e) => e.target.value && setDataInicio(e.target.value)}
            />
            <span className="text-muted-foreground text-sm">até</span>
            <Input
              type="date"
              className="h-8 w-[150px]"
              value={dataFim}
              min={dataInicio}
              onChange={(e) => e.target.value && setDataFim(e.target.value)}
            />
          </div>
        )}
        {resumoAtual.fonte === "placeholder" && (
          <Badge variant="secondary" className="self-center ml-1">
            Sem dados
          </Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Período:{" "}
        {resumoAtual.data_inicio === resumoAtual.data_fim
          ? fmtData(resumoAtual.data_inicio)
          : `${fmtData(resumoAtual.data_inicio)} — ${fmtData(resumoAtual.data_fim)}`}
      </p>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-2xl font-semibold flex items-center gap-2">
              <Store className="size-6 text-orange-500" />
              Shopee
            </h2>
            {loadingStatus ? (
              <Badge variant="secondary">A carregar…</Badge>
            ) : status?.conectado ? (
              <Badge className="bg-emerald-600 hover:bg-emerald-600">
                {status.lojas_conectadas ?? 0} loja(s) configurada(s)
              </Badge>
            ) : (
              <Badge variant="outline" className="text-amber-700 border-amber-300 bg-amber-50">
                {lojas.length > 0 ? "Credenciais incompletas" : "Nenhuma loja"}
              </Badge>
            )}
          </div>
          {lojas.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Label htmlFor="shopee-loja-ativa" className="text-sm text-muted-foreground shrink-0">
                Loja ativa:
              </Label>
              <Select
                value={lojaSelecionadaId != null ? String(lojaSelecionadaId) : undefined}
                onValueChange={(v) => setLojaSelecionadaId(Number(v))}
              >
                <SelectTrigger id="shopee-loja-ativa" className="w-[min(100%,280px)]">
                  <SelectValue placeholder="Selecione a loja" />
                </SelectTrigger>
                <SelectContent>
                  {lojas.map((loja) => (
                    <SelectItem key={loja.id} value={String(loja.id)}>
                      {loja.nome}
                      {loja.conectado ? " ✓" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex gap-2">
            <Button
              size="sm"
              className="bg-orange-500 hover:bg-orange-600 text-white"
              onClick={() => {
                if (abaAtiva === "materiais") {
                  const hoje = new Date();
                  const ini = new Date(hoje);
                  ini.setDate(hoje.getDate() - 6);
                  const iso = (d: Date) =>
                    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                  sincronizar(iso(ini), iso(hoje));
                } else sincronizar(resumoAtual.data_inicio, resumoAtual.data_fim);
              }}
              disabled={sincronizando || !lojaSelecionada?.conectado}
              title={lojaSelecionada?.conectado ? "Buscar pedidos e repasses na Shopee" : "Autorize a loja primeiro"}
            >
              <ShoppingBag className={`size-4 mr-2 ${sincronizando ? "animate-pulse" : ""}`} />
              {sincronizando ? "Sincronizando…" : "Sincronizar Shopee"}
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">
            {syncProgresso || `Última sincronização: ${fmtDataHora(resumoAtual.ultima_sincronizacao)}`}
          </span>
        </div>
      </div>

      {!loadingStatus && status && !status.conectado && (
        <Card className={status.conectado ? "border-emerald-200 bg-emerald-50/40 dark:bg-emerald-950/20" : "border-amber-200 bg-amber-50/50 dark:bg-amber-950/20"}>
          <CardContent className="pt-6 flex gap-3">
            <AlertCircle className={`size-5 shrink-0 mt-0.5 ${status.conectado ? "text-emerald-600" : "text-amber-600"}`} />
            <div className="space-y-1 text-sm">
              <p className="font-medium text-foreground">{status.mensagem}</p>
              <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
                {status.proximos_passos.map((passo) => (
                  <li key={passo}>{passo}</li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs value={abaAtiva} onValueChange={setAbaAtiva} className="w-full space-y-4">
        <TabsList className="flex w-full flex-wrap gap-1 h-auto p-1 justify-start max-w-2xl">
          <TabsTrigger value="visao-geral" className="gap-1.5 text-xs sm:text-sm">
            <TrendingUp className="size-4 shrink-0" />
            Resumo
          </TabsTrigger>
          <TabsTrigger value="pedidos" className="gap-1.5 text-xs sm:text-sm">
            <ShoppingBag className="size-4 shrink-0" />
            Pedidos
          </TabsTrigger>
          <TabsTrigger value="custos" className="gap-1.5 text-xs sm:text-sm">
            <Calculator className="size-4 shrink-0" />
            Lucro por produto
            {vinculosSemCusto > 0 && (
              <Badge variant="destructive" className="ml-1 h-5 px-1.5 text-[10px]">
                {vinculosSemCusto}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="materiais" className="gap-1.5 text-xs sm:text-sm">
            <Boxes className="size-4 shrink-0" />
            Materiais
          </TabsTrigger>
          <TabsTrigger value="configuracao" className="gap-1.5 text-xs sm:text-sm">
            <Link2 className="size-4 shrink-0" />
            Configurações
          </TabsTrigger>
        </TabsList>

        {lojaSelecionada && abaAtiva !== "configuracao" && abaAtiva !== "materiais" && barraPeriodo}

        <TabsContent value="visao-geral" className="mt-2 space-y-6">
          {!lojaSelecionada && !loadingStatus && (
            <Card className="border-dashed">
              <CardContent className="pt-6 text-sm text-muted-foreground">
                Cadastre ao menos uma loja na aba <strong>Configurações</strong> para acompanhar os indicadores.
              </CardContent>
            </Card>
          )}

          {lojaSelecionada && (
            <>

              {!lojaSelecionada.conectado && (
                <Card className="border-amber-200 bg-amber-50/50 dark:bg-amber-950/20">
                  <CardContent className="pt-6 text-sm">
                    Esta loja ainda não está autorizada. Vá em <strong>Configurações</strong> e clique em{" "}
                    <strong>Conectar Loja</strong>.
                  </CardContent>
                </Card>
              )}

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  title="Lucro líquido"
                  value={loadingResumo ? "…" : formatCurrencyBrl(resumoAtual.lucro_liquido)}
                  icon={PiggyBank}
                  iconColor="bg-emerald-500/10 text-emerald-600"
                />
                <StatCard
                  title="Receita bruta"
                  value={loadingResumo ? "…" : formatCurrencyBrl(resumoAtual.receita_bruta)}
                  icon={TrendingUp}
                  iconColor="bg-blue-500/10 text-blue-600"
                />
                <StatCard
                  title={
                    resumoAtual.ads_roas
                      ? `Shopee Ads · ROAS ${resumoAtual.ads_roas.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}`
                      : "Shopee Ads"
                  }
                  value={loadingResumo ? "…" : formatCurrencyBrl(resumoAtual.ads ?? 0)}
                  icon={Megaphone}
                  iconColor="bg-orange-500/10 text-orange-600"
                />
                <StatCard
                  title="Pedidos"
                  value={loadingResumo ? "…" : `${resumoAtual.pedidos} (${resumoAtual.itens_vendidos} itens)`}
                  icon={Package}
                  iconColor="bg-violet-500/10 text-violet-600"
                />
              </div>

              {((resumoAtual.pedidos_sem_custo ?? 0) > 0 || (resumoAtual.pedidos_sem_repasse ?? 0) > 0) && (
                <Card className="border-amber-200 bg-amber-50/50 dark:bg-amber-950/20">
                  <CardContent className="pt-6 flex gap-3 text-sm">
                    <AlertCircle className="size-5 shrink-0 text-amber-600" />
                    <div className="space-y-1">
                      {(resumoAtual.pedidos_sem_custo ?? 0) > 0 && (
                        <p>
                          <strong>{resumoAtual.pedidos_sem_custo}</strong> pedido(s) têm produtos sem vínculo — o custo
                          deles está zerado. Defina na aba <strong>Lucro por produto</strong>.
                        </p>
                      )}
                      {(resumoAtual.pedidos_sem_repasse ?? 0) > 0 && (
                        <p>
                          <strong>{resumoAtual.pedidos_sem_repasse}</strong> pedido(s) ainda sem repasse informado pela
                          Shopee — taxas e lucro desses pedidos são provisórios até a próxima sincronização.
                        </p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )}

              <ExtratoPeriodoCard
                lojaId={lojaSelecionada.id}
                periodo={periodo}
                paramsPeriodo={paramsPeriodo}
                versao={versaoSync}
              />

              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Composição do lucro</CardTitle>
                    <CardDescription>
                      Taxas e repasse vêm do extrato de cada pedido na Shopee; custo vem dos produtos vinculados.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableBody>
                        <TableRow>
                          <TableCell>Receita bruta (vendas)</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrencyBrl(resumoAtual.receita_bruta)}
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>(−) Comissão e taxas Shopee</TableCell>
                          <TableCell className="text-right tabular-nums text-red-600">
                            − {formatCurrencyBrl(resumoAtual.comissao_shopee)}
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>(−) Cupons, frete e ajustes</TableCell>
                          <TableCell className="text-right tabular-nums text-red-600">
                            − {formatCurrencyBrl(resumoAtual.taxas_logistica)}
                          </TableCell>
                        </TableRow>
                        <TableRow className="font-medium">
                          <TableCell>= Repasse da Shopee</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrencyBrl(resumoAtual.repasse ?? 0)}
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>(−) Custo dos produtos</TableCell>
                          <TableCell className="text-right tabular-nums text-red-600">
                            − {formatCurrencyBrl(resumoAtual.custo_produtos)}
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>
                            (−) Imposto
                            {resumoAtual.imposto_percentual ? (
                              <span className="text-xs text-muted-foreground">
                                {" "}
                                ({resumoAtual.imposto_percentual.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% da receita)
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground"> (defina na aba Custos)</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-red-600">
                            − {formatCurrencyBrl(resumoAtual.imposto ?? 0)}
                          </TableCell>
                        </TableRow>
                        <TableRow className="text-muted-foreground">
                          <TableCell>= Lucro antes do Ads</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrencyBrl(resumoAtual.lucro_antes_ads ?? resumoAtual.lucro_liquido)}
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>(−) Shopee Ads</TableCell>
                          <TableCell className="text-right tabular-nums text-red-600">
                            − {formatCurrencyBrl(resumoAtual.ads ?? 0)}
                          </TableCell>
                        </TableRow>
                        <TableRow className="font-semibold">
                          <TableCell>= Lucro líquido real</TableCell>
                          <TableCell
                            className={`text-right tabular-nums ${resumoAtual.lucro_liquido >= 0 ? "text-emerald-600" : "text-red-600"}`}
                          >
                            {formatCurrencyBrl(resumoAtual.lucro_liquido)}
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="text-muted-foreground">Margem sobre a receita</TableCell>
                          <TableCell className="text-right tabular-nums">{margem.toFixed(1)}%</TableCell>
                        </TableRow>
                        {(resumoAtual.pedidos_cancelados ?? 0) > 0 && (
                          <TableRow>
                            <TableCell className="text-muted-foreground">Cancelados (fora do cálculo)</TableCell>
                            <TableCell className="text-right tabular-nums">{resumoAtual.pedidos_cancelados}</TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Por dia</CardTitle>
                    <CardDescription>Receita (azul) e lucro já com Ads (verde) de cada dia.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    {(resumoAtual.por_dia ?? []).length === 0 ? (
                      <p className="text-sm text-muted-foreground py-6 text-center">
                        Nenhum pedido no período. Clique em <strong>Sincronizar Shopee</strong> para importar.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                        {(resumoAtual.por_dia ?? [])
                          .slice()
                          .reverse()
                          .map((d) => (
                            <div key={d.data} className="text-sm">
                              <div className="flex justify-between gap-2">
                                <span className="text-muted-foreground">
                                  {fmtData(d.data)} · {d.pedidos} ped.
                                  {d.ads ? ` · Ads ${formatCurrencyBrl(d.ads)}` : ""}
                                </span>
                                <span className="tabular-nums">
                                  {formatCurrencyBrl(d.receita)} ·{" "}
                                  <span className={d.lucro >= 0 ? "text-emerald-600" : "text-red-600"}>
                                    {formatCurrencyBrl(d.lucro)}
                                  </span>
                                </span>
                              </div>
                              <div className="h-1.5 bg-muted rounded mt-1 relative overflow-hidden">
                                <div
                                  className="absolute inset-y-0 left-0 bg-blue-500/40 rounded"
                                  style={{ width: `${(Math.abs(d.receita) / maxDia) * 100}%` }}
                                />
                                <div
                                  className={`absolute inset-y-0 left-0 rounded ${d.lucro >= 0 ? "bg-emerald-500" : "bg-red-500"}`}
                                  style={{ width: `${(Math.abs(d.lucro) / maxDia) * 100}%` }}
                                />
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
              {resumoLojas.length > 1 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Lucro por loja</CardTitle>
                    <CardDescription>Mesmo período, já descontando taxas, custo, imposto e Ads de cada loja.</CardDescription>
                  </CardHeader>
                  <CardContent className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Loja</TableHead>
                          <TableHead className="text-right">Receita</TableHead>
                          <TableHead className="text-right">Ads</TableHead>
                          <TableHead className="text-right">Lucro real</TableHead>
                          <TableHead className="text-right">Margem</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {resumoLojas.map((r) => (
                          <TableRow
                            key={r.loja_id}
                            className={`cursor-pointer ${r.loja_id === lojaSelecionadaId ? "bg-orange-50/60 dark:bg-orange-950/20" : ""}`}
                            onClick={() => setLojaSelecionadaId(r.loja_id)}
                          >
                            <TableCell className="font-medium">{r.nome}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatCurrencyBrl(r.receita_bruta)}</TableCell>
                            <TableCell className="text-right tabular-nums text-red-600">{formatCurrencyBrl(r.ads ?? 0)}</TableCell>
                            <TableCell
                              className={`text-right tabular-nums font-semibold ${r.lucro_liquido >= 0 ? "text-emerald-600" : "text-red-600"}`}
                            >
                              {formatCurrencyBrl(r.lucro_liquido)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {r.receita_bruta > 0 ? `${((r.lucro_liquido / r.receita_bruta) * 100).toFixed(1)}%` : "—"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="pedidos" className="mt-2 space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">
                  Pedidos{lojaSelecionada ? ` — ${lojaSelecionada.nome}` : ""}
                </CardTitle>
                <CardDescription>
                  {pedidos.length} pedido(s) sincronizado(s) no período. Clique num pedido para ver itens e taxas.
                </CardDescription>
              </div>
              <Select value={statusFiltro} onValueChange={setStatusFiltro}>
                <SelectTrigger className="w-[200px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os estados</SelectItem>
                  {SHOPEE_STATUS_OPCOES.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent>
              {pedidos.length === 0 ? (
                <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
                  <ShoppingBag className="size-10 mx-auto mb-3 opacity-40" />
                  <p className="font-medium text-foreground">Nenhum pedido no período</p>
                  <p className="text-sm mt-1 max-w-md mx-auto">
                    {lojaSelecionada?.conectado
                      ? "Clique em Sincronizar Shopee para importar os pedidos."
                      : "Autorize a loja na aba Conexão API para importar pedidos."}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Data</TableHead>
                        <TableHead>Pedido</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead>Itens</TableHead>
                        <TableHead className="text-right">Receita</TableHead>
                        <TableHead className="text-right">Taxas</TableHead>
                        <TableHead className="text-right">Repasse</TableHead>
                        <TableHead className="text-right">Custo</TableHead>
                        <TableHead className="text-right" title="Antes do Ads, que é descontado no total da loja">Lucro*</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pedidos.map((p) => (
                        <TableRow
                          key={p.id}
                          className={`cursor-pointer ${p.conta_no_lucro ? "" : "opacity-50"}`}
                          onClick={() => setPedidoDetalhe(p)}
                        >
                          <TableCell className="whitespace-nowrap text-xs">{fmtDataHora(p.criado_em)}</TableCell>
                          <TableCell className="font-mono text-xs">
                            {p.order_sn}
                            {p.comprador && <div className="text-muted-foreground font-sans">{p.comprador}</div>}
                          </TableCell>
                          <TableCell>
                            <Badge className={corStatus(p.status)}>{p.status_label}</Badge>
                          </TableCell>
                          <TableCell className="text-xs max-w-[260px]">
                            {p.itens.map((it, i) => (
                              <div key={i} className="truncate" title={`${it.item_nome} ${it.model_nome}`}>
                                {it.quantidade}× {it.item_nome}
                                {it.model_nome ? ` (${it.model_nome})` : ""}
                                {it.custo_unitario == null && (
                                  <span className="text-amber-600" title="Sem produto vinculado">
                                    {" "}
                                    ⚠
                                  </span>
                                )}
                              </div>
                            ))}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{formatCurrencyBrl(p.receita)}</TableCell>
                          <TableCell className="text-right tabular-nums text-red-600">
                            {formatCurrencyBrl(p.taxas + p.outros)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrencyBrl(p.repasse)}
                            {!p.repasse_confirmado && p.conta_no_lucro && (
                              <div className="text-[10px] text-muted-foreground">estimado</div>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{formatCurrencyBrl(p.custo)}</TableCell>
                          <TableCell
                            className={`text-right tabular-nums font-medium ${p.lucro >= 0 ? "text-emerald-600" : "text-red-600"}`}
                          >
                            {formatCurrencyBrl(p.lucro)}
                          </TableCell>
                          <TableCell>
                            <Eye className="size-4 text-muted-foreground" />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="custos" className="mt-2">
          <ShopeeCustosTab
            loja={lojaSelecionada}
            produtos={produtos}
            periodo={periodo}
            paramsPeriodo={paramsPeriodo}
            onAlterado={() => {
              carregarLojas();
              carregarDados();
            }}
          />
        </TabsContent>

        <TabsContent value="materiais" className="mt-2">
          <ShopeeMateriaisTab
            lojas={lojas}
            lojaId={lojaSelecionadaId}
            produtos={produtos}
            versaoDados={versaoSync}
            onIrParaCustos={() => setAbaAtiva("custos")}
          />
        </TabsContent>

        <TabsContent value="configuracao" className="mt-2 space-y-6">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">Lojas Shopee</CardTitle>
                <CardDescription>
                  Informe só Nome, Partner ID, Partner Key e Redirect URL. Shop ID e tokens vêm do OAuth ao clicar em Conectar Loja.
                </CardDescription>
              </div>
              <Button size="sm" onClick={abrirNovaLoja}>
                <Plus className="size-4 mr-1.5" />
                Adicionar loja
              </Button>
            </CardHeader>
            <CardContent>
              {lojas.length === 0 ? (
                <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
                  <Store className="size-10 mx-auto mb-3 opacity-40" />
                  <p className="font-medium text-foreground">Nenhuma loja cadastrada</p>
                  <p className="text-sm mt-1 mb-4">Adicione a loja e depois autorize na Shopee com Conectar Loja.</p>
                  <Button variant="secondary" onClick={abrirNovaLoja}>
                    <Plus className="size-4 mr-1.5" />
                    Adicionar loja
                  </Button>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Loja</TableHead>
                      <TableHead>Ambiente</TableHead>
                      <TableHead>Shop ID</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead className="text-right">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lojas.map((loja) => (
                      <TableRow key={loja.id}>
                        <TableCell className="font-medium">
                          <div>{loja.nome}</div>
                          <div className="text-xs text-muted-foreground font-mono">Partner {loja.partner_id || "—"}</div>
                        </TableCell>
                        <TableCell>
                          {loja.ambiente === "producao" ? (
                            <Badge className="bg-emerald-600 hover:bg-emerald-600">Produção</Badge>
                          ) : (
                            <Badge variant="outline" className="text-amber-700 border-amber-300">Sandbox</Badge>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{loja.shop_id || "— (via OAuth)"}</TableCell>
                        <TableCell>
                          {loja.conectado ? (
                            <Badge className="bg-emerald-600 hover:bg-emerald-600">Autorizada</Badge>
                          ) : (
                            <Badge variant="outline">Aguardando OAuth</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end flex-wrap gap-1">
                            <Button
                              type="button"
                              size="sm"
                              disabled={conectandoLojaId === loja.id}
                              onClick={() => handleConectarShopee(loja)}
                            >
                              <Link2 className="size-4 mr-1.5" />
                              {conectandoLojaId === loja.id ? "A redirecionar…" : loja.conectado ? "Reconectar" : "Conectar Loja"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              title="Editar"
                              onClick={() => abrirEditarLoja(loja)}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              title="Excluir"
                              className="text-destructive hover:text-destructive"
                              onClick={() => setExcluirLoja(loja)}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Loja real (Produção)</CardTitle>
              <CardDescription>
                Use o <strong>Partner ID</strong> e a <strong>Partner Key de Produção</strong> do app na Open Platform
                (não os campos “de teste”). O ambiente padrão é Produção — host{" "}
                <code className="text-xs">partner.shopeemobile.com</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" asChild>
                <a href="https://open.shopee.com/" target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-4 mr-2" />
                  Abrir Open Platform
                </a>
              </Button>
            </CardContent>
          </Card>

        </TabsContent>
      </Tabs>

      <Dialog open={!!pedidoDetalhe} onOpenChange={(open) => !open && setPedidoDetalhe(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
          {pedidoDetalhe && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">{pedidoDetalhe.order_sn}</DialogTitle>
                <DialogDescription>
                  {fmtDataHora(pedidoDetalhe.criado_em)} · {pedidoDetalhe.status_label}
                  {pedidoDetalhe.comprador ? ` · ${pedidoDetalhe.comprador}` : ""}
                  {pedidoDetalhe.transportadora ? ` · ${pedidoDetalhe.transportadora}` : ""}
                </DialogDescription>
              </DialogHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Qtd</TableHead>
                    <TableHead className="text-right">Preço</TableHead>
                    <TableHead className="text-right">Custo un.</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pedidoDetalhe.itens.map((it, i) => (
                    <TableRow key={i}>
                      <TableCell>
                        <div className="font-medium">{it.item_nome}</div>
                        <div className="text-xs text-muted-foreground">
                          {it.model_nome}
                          {it.produto_nome ? ` → ${it.produto_nome}` : " → sem vínculo"}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">{it.quantidade}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrencyBrl(it.preco_unitario)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {it.custo_unitario != null ? formatCurrencyBrl(it.custo_unitario) : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {pedidoDetalhe.extrato ? (
                <div className="rounded-lg border px-4 py-3">
                  <p className="text-sm font-semibold mb-1">Extrato da Shopee</p>
                  <ExtratoCascata extrato={pedidoDetalhe.extrato} />
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  A Shopee ainda não informou o extrato deste pedido — valores abaixo são estimados.
                </p>
              )}
              <Table>
                <TableBody>
                  {(
                    [
                      ...(pedidoDetalhe.extrato
                        ? []
                        : ([["Receita dos produtos", pedidoDetalhe.receita, "", true]] as [string, number, string, boolean][])),
                      ...(pedidoDetalhe.extrato
                        ? []
                        : ([
                            ["Comissão", -pedidoDetalhe.comissao, "text-red-600", false],
                            ["Taxa de serviço", -pedidoDetalhe.taxa_servico, "text-red-600", false],
                            ["Taxa de transação", -pedidoDetalhe.taxa_transacao, "text-red-600", false],
                            ["Comissão de afiliados", -pedidoDetalhe.taxa_afiliados, "text-red-600", false],
                            ["Cupons, frete e ajustes", -pedidoDetalhe.outros, "text-red-600", false],
                          ] as [string, number, string, boolean][])),
                      [
                        pedidoDetalhe.repasse_confirmado ? "Repasse da Shopee" : "Repasse estimado",
                        pedidoDetalhe.repasse,
                        "font-medium",
                        true,
                      ],
                      ["Custo dos produtos", -pedidoDetalhe.custo, "text-red-600", true],
                      ["Imposto", -(pedidoDetalhe.imposto ?? 0), "text-red-600", false],
                      [
                        "Lucro do pedido (antes do Ads)",
                        pedidoDetalhe.lucro,
                        pedidoDetalhe.lucro >= 0 ? "text-emerald-600 font-semibold" : "text-red-600 font-semibold",
                        true,
                      ],
                    ] as [string, number, string, boolean][]
                  )
                    .filter(([, valor, , sempre]) => sempre || valor !== 0)
                    .map(([label, valor, cls]) => (
                      <TableRow key={label}>
                        <TableCell>{label}</TableCell>
                        <TableCell className={`text-right tabular-nums ${cls}`}>{formatCurrencyBrl(valor)}</TableCell>
                      </TableRow>
                    ))}
                  <TableRow>
                    <TableCell className="text-muted-foreground">Total pago pelo comprador</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatCurrencyBrl(pedidoDetalhe.total_pago_comprador)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              {!pedidoDetalhe.conta_no_lucro && (
                <p className="text-xs text-muted-foreground">
                  Este pedido não entra no cálculo de lucro (não pago ou cancelado).
                </p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={lojaDialogOpen} onOpenChange={setLojaDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editandoLoja ? "Editar loja" : "Adicionar loja"}</DialogTitle>
            <DialogDescription>
              Só estes campos. Shop ID, Merchant ID e tokens são preenchidos automaticamente após Conectar Loja.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSalvarLoja} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="loja-nome">Nome da loja *</Label>
              <Input
                id="loja-nome"
                value={lojaForm.nome}
                onChange={(e) => setLojaForm((f) => ({ ...f, nome: e.target.value }))}
                placeholder="Ex.: SM Decor Principal"
                autoComplete="off"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="loja-partner-id">Partner ID *</Label>
              <Input
                id="loja-partner-id"
                value={lojaForm.partner_id}
                onChange={(e) => setLojaForm((f) => ({ ...f, partner_id: e.target.value }))}
                placeholder="ID do app na Open Platform"
                autoComplete="off"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="loja-partner-key">Partner Key *</Label>
              <Input
                id="loja-partner-key"
                type="password"
                value={lojaForm.partner_key}
                onChange={(e) => setLojaForm((f) => ({ ...f, partner_key: e.target.value }))}
                placeholder={
                  editandoLoja?.partner_key_definida
                    ? "Deixe em branco para manter a chave atual"
                    : "Chave secreta do app"
                }
                autoComplete="new-password"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="loja-redirect">Redirect URL (OAuth) *</Label>
              <Input
                id="loja-redirect"
                value={lojaForm.redirect_url}
                onChange={(e) => setLojaForm((f) => ({ ...f, redirect_url: e.target.value }))}
                placeholder="https://seu-dominio.com/api/shopee/oauth/callback/"
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                Cadastre este mesmo domínio/URL no app da Open Platform (callback).
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="loja-ambiente">Ambiente</Label>
              <Select
                value={lojaForm.ambiente}
                onValueChange={(v) =>
                  setLojaForm((f) => ({ ...f, ambiente: v === "sandbox" ? "sandbox" : "producao" }))
                }
              >
                <SelectTrigger id="loja-ambiente">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="producao">Produção (loja real)</SelectItem>
                  <SelectItem value="sandbox">Sandbox (somente teste)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={() => setLojaDialogOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={salvandoLoja}>
                {salvandoLoja ? "A guardar…" : editandoLoja ? "Guardar alterações" : "Adicionar loja"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!excluirLoja} onOpenChange={(open) => !open && setExcluirLoja(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir loja?</AlertDialogTitle>
            <AlertDialogDescription>
              A loja <strong>{excluirLoja?.nome}</strong> será removida. As credenciais guardadas no servidor serão apagadas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={excluindoLoja}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleExcluirLoja();
              }}
              disabled={excluindoLoja}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {excluindoLoja ? "A excluir…" : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
