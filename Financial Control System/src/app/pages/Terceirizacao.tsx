import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api";
import { SearchableSelect, normalizeSearchText } from "../components/SearchableSelect";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import {
  Dialog,
  DialogContent,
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
import { AlertTriangle, ChevronRight, MoreHorizontal, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { cn } from "../components/ui/utils";
import { Progress } from "../components/ui/progress";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../components/ui/sheet";

type CompraResumo = {
  id: number | string;
  fornecedor?: string;
  numero_venda_fornecedor?: string;
  data?: string | null;
  cancelada?: boolean;
  itens?: { id: number; produto_nome?: string; material_nome?: string; quantidade?: number }[];
};

type ItemCompra = {
  id: number;
  produto_nome: string;
  quantidade: number;
  quantidade_no_terceiro: number;
  quantidade_disponivel: number;
};

type PecaRomaneio = {
  id: number;
  produto_id?: number;
  produto_nome: string;
  produto_original_id?: number | null;
  produto_original_nome?: string;
  produto_alterado?: boolean;
  categoria_id?: number | null;
  categoria_nome?: string;
  quantidade: number;
  quantidade_retornada: number;
  quantidade_no_terceiro: number;
  valor_mao_obra: number;
  total_mao_obra?: number;
  total_mao_obra_enviada?: number;
  total_mao_obra_retornada?: number;
  total_mao_obra_pendente?: number;
  status: string;
  status_label: string;
  data_envio: string | null;
  observacao: string;
  compra_id?: number | null;
};

type RomaneioGrupo = {
  compra_id: number | null;
  numero_venda_fornecedor: string;
  fornecedor_compra_nome: string;
  compra_data: string | null;
  qtd_enviada: number;
  qtd_no_terceiro: number;
  qtd_retornada: number;
  valor_mao_obra: number;
  total_mao_obra?: number;
  total_mao_obra_enviada?: number;
  total_mao_obra_retornada?: number;
  total_mao_obra_pendente?: number;
  concluido: boolean;
  pecas: PecaRomaneio[];
};

type DetalheTerceiro = {
  terceiro_id: number;
  terceiro_nome: string;
  fechamento: {
    qtd_enviada: number;
    qtd_retornada: number;
    qtd_pendente: number;
    total_mao_obra: number;
    total_mao_obra_enviada?: number;
    total_mao_obra_retornada?: number;
    total_mao_obra_pendente?: number;
    romaneios_abertos: number;
    romaneios_concluidos: number;
  };
  romaneios_abertos: RomaneioGrupo[];
  romaneios_concluidos: RomaneioGrupo[];
};

function toLocalISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getTodayLocalISO() {
  return toLocalISO(new Date());
}

/** Segunda a domingo da semana atual (local). */
function getSemanaAtualISO() {
  const hoje = new Date();
  const dia = hoje.getDay();
  const diffSeg = dia === 0 ? -6 : 1 - dia;
  const inicio = new Date(hoje);
  inicio.setDate(hoje.getDate() + diffSeg);
  const fim = new Date(inicio);
  fim.setDate(inicio.getDate() + 6);
  return { inicio: toLocalISO(inicio), fim: toLocalISO(fim) };
}

function formatDateBr(iso: string | null | undefined) {
  if (!iso) return "—";
  const s = String(iso).slice(0, 10);
  const [y, m, d] = s.split("-");
  if (!y || !m || !d) return s;
  return `${d}/${m}/${y}`;
}

function formatQty(n: number) {
  return Number(n || 0).toLocaleString("pt-BR");
}

function formatMoney(n: number) {
  return Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function parseMoneyInput(raw: string): number {
  const v = parseFloat(String(raw).replace(",", ".").trim());
  return Number.isFinite(v) ? v : 0;
}

function isOrdemCompraId(id: number | string) {
  return typeof id === "number" || (/^\d+$/.test(String(id)) && !String(id).startsWith("item-"));
}

function dataDestaqueRomaneio(r: RomaneioGrupo) {
  const datas = r.pecas.map((p) => p.data_envio).filter(Boolean) as string[];
  if (datas.length) return formatDateBr(datas.sort().reverse()[0]);
  return formatDateBr(r.compra_data);
}

function formatDateTimeBr(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type HistoricoItem = {
  id: number;
  peca_id: number | null;
  terceiro_id: number | null;
  terceiro_nome: string;
  compra_id: number | null;
  numero_venda_fornecedor: string;
  produto_id: number | null;
  produto_nome: string;
  produto_recebido_id?: number | null;
  produto_recebido_nome?: string;
  trocou_produto?: boolean;
  quantidade: number;
  valor_mao_obra?: number;
  valor_mao_obra_total?: number;
  data_retorno: string | null;
  observacao: string;
  criado_em: string | null;
  usuario_nome: string;
  pago?: boolean;
  pago_em?: string | null;
  pago_usuario_nome?: string;
};

type HistoricoResumo = {
  total_registros?: number;
  quantidade: number;
  valor_mao_obra_total: number;
  quantidade_em_aberto?: number;
  valor_em_aberto?: number;
  quantidade_pago?: number;
  valor_pago?: number;
  por_terceiro: {
    terceiro_id: number | null;
    terceiro_nome: string;
    quantidade: number;
    valor_mao_obra_total: number;
  }[];
};

/** "23 a 29/11" no mesmo mês; "30/11 a 06/12" entre meses; datas completas entre anos. */
function formatPeriodo(inicio: string, fim: string) {
  if (!inicio || !fim) return "período";
  const [anoI, mesI, diaI] = inicio.split("-");
  const [anoF, mesF, diaF] = fim.split("-");
  if (inicio === fim) return `${diaI}/${mesI}`;
  if (anoI !== anoF) return `${formatDateBr(inicio)} a ${formatDateBr(fim)}`;
  if (mesI === mesF) return `${diaI} a ${diaF}/${mesF}`;
  return `${diaI}/${mesI} a ${diaF}/${mesF}`;
}

function parseQtdInput(raw: string): number {
  const q = parseInt(String(raw).replace(/\D/g, ""), 10);
  return Number.isFinite(q) ? q : 0;
}

function numeroRomaneio(r: RomaneioGrupo) {
  return r.numero_venda_fornecedor?.trim() || (r.compra_id != null ? String(r.compra_id) : "sem número");
}

function romaneioCombinaBusca(r: RomaneioGrupo, q: string) {
  const texto = [
    numeroRomaneio(r),
    r.compra_id != null ? `#${r.compra_id}` : "",
    r.fornecedor_compra_nome,
    ...r.pecas.flatMap((p) => [p.produto_nome, p.produto_original_nome || "", p.categoria_nome || ""]),
  ].join(" ");
  return normalizeSearchText(texto).includes(q);
}

export function Terceirizacao() {
  const [compras, setCompras] = useState<CompraResumo[]>([]);
  const [terceiros, setTerceiros] = useState<{ id: number; nome: string }[]>([]);
  const [detalhes, setDetalhes] = useState<Record<number, DetalheTerceiro>>({});
  const [carregandoInicio, setCarregandoInicio] = useState(true);
  const [loadingBoard, setLoadingBoard] = useState(false);

  const [busca, setBusca] = useState("");
  const [ocultarVazios, setOcultarVazios] = useState(false);
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const [mostrarEstoque, setMostrarEstoque] = useState(false);
  const [mostrarConcluidos, setMostrarConcluidos] = useState(false);
  const painelRef = useRef<HTMLElement>(null);

  const semana = useMemo(() => getSemanaAtualISO(), []);
  const [periodoInicio, setPeriodoInicio] = useState(semana.inicio);
  const [periodoFim, setPeriodoFim] = useState(semana.fim);
  const periodoValido = !!periodoInicio && !!periodoFim && periodoInicio <= periodoFim;
  const [periodoResumo, setPeriodoResumo] = useState<HistoricoResumo | null>(null);
  const resumoReq = useRef(0);

  const [terceiroId, setTerceiroId] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [compraId, setCompraId] = useState("");
  const [itens, setItens] = useState<ItemCompra[]>([]);
  const [compraInfo, setCompraInfo] = useState<{
    fornecedor_nome: string;
    numero_venda_fornecedor: string;
    data: string | null;
  } | null>(null);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [qtds, setQtds] = useState<Record<number, string>>({});
  const [moPorItem, setMoPorItem] = useState<Record<number, string>>({});
  const [valorMoGeral, setValorMoGeral] = useState("");
  const [dataEnvio, setDataEnvio] = useState(getTodayLocalISO());
  const [observacao, setObservacao] = useState("");
  const [loadingCompra, setLoadingCompra] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const [retornoPecaId, setRetornoPecaId] = useState<number | null>(null);
  const [retornoQtd, setRetornoQtd] = useState("");
  const [retornoData, setRetornoData] = useState(getTodayLocalISO());
  const [retornoObs, setRetornoObs] = useState("");
  const [produtosOpts, setProdutosOpts] = useState<{ id: string; label: string; searchText?: string }[]>([]);
  const [editMoOpen, setEditMoOpen] = useState(false);
  const [editMoPeca, setEditMoPeca] = useState<PecaRomaneio | null>(null);
  const [editMoValor, setEditMoValor] = useState("");
  const [editProdOpen, setEditProdOpen] = useState(false);
  const [editProdPeca, setEditProdPeca] = useState<PecaRomaneio | null>(null);
  const [editProdId, setEditProdId] = useState("");
  const [editProdSalvando, setEditProdSalvando] = useState(false);
  const [removerAlvo, setRemoverAlvo] = useState<{ peca: PecaRomaneio; romaneio: string } | null>(null);
  const [acaoId, setAcaoId] = useState<number | null>(null);

  const [historicoOpen, setHistoricoOpen] = useState(false);
  const [historicoTerceiroId, setHistoricoTerceiroId] = useState("all");
  const [historicoRomaneioKey, setHistoricoRomaneioKey] = useState("all");
  const [historico, setHistorico] = useState<HistoricoItem[]>([]);
  const [historicoResumo, setHistoricoResumo] = useState<HistoricoResumo | null>(null);
  const [historicoLoading, setHistoricoLoading] = useState(false);
  const [historicoSelecionados, setHistoricoSelecionados] = useState<Record<number, boolean>>({});
  const [historicoFiltroPago, setHistoricoFiltroPago] = useState<"all" | "aberto" | "pago">("aberto");
  const [marcandoPago, setMarcandoPago] = useState(false);
  const [confirmarPagarRomaneioId, setConfirmarPagarRomaneioId] = useState<number | null>(null);
  const [editHistOpen, setEditHistOpen] = useState(false);
  const [editHistItem, setEditHistItem] = useState<HistoricoItem | null>(null);
  const [editHistQtd, setEditHistQtd] = useState("");
  const [editHistData, setEditHistData] = useState(getTodayLocalISO());
  const [editHistObs, setEditHistObs] = useState("");
  const [editHistSalvando, setEditHistSalvando] = useState(false);
  const [editHistLista, setEditHistLista] = useState<HistoricoItem[]>([]);
  const [escolhendoHistOpen, setEscolhendoHistOpen] = useState(false);
  const [carregandoHistPeca, setCarregandoHistPeca] = useState(false);
  const historicoReq = useRef(0);
  const boardReq = useRef(0);

  const carregarBoard = useCallback(async (lista: { id: number; nome: string }[]) => {
    const req = ++boardReq.current;
    if (lista.length === 0) {
      if (req === boardReq.current) setDetalhes({});
      return;
    }
    setLoadingBoard(true);
    try {
      const results = await Promise.all(
        lista.map(async (t) => {
          try {
            const d = (await api.getTerceirizacaoTerceiro(t.id)) as DetalheTerceiro;
            return [t.id, d] as const;
          } catch {
            return null;
          }
        })
      );
      if (req !== boardReq.current) return;
      const map: Record<number, DetalheTerceiro> = {};
      for (const row of results) {
        if (row) map[row[0]] = row[1];
      }
      setDetalhes(map);
      if (results.some((row) => row === null)) {
        toast.error("Alguns terceiros não carregaram. Clique em Atualizar.");
      }
    } finally {
      if (req === boardReq.current) setLoadingBoard(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([
      api.getCompras().catch(() => []),
      api.getFornecedores().catch(() => []),
      api.getProdutos().catch(() => []),
    ])
      .then(([cs, fs, ps]) => {
        setCompras((Array.isArray(cs) ? cs : []).filter((c: CompraResumo) => !c.cancelada && isOrdemCompraId(c.id)));
        const ts = (Array.isArray(fs) ? fs : [])
          .filter((f: { eh_terceiro?: boolean; ativo?: boolean }) => f.eh_terceiro && f.ativo !== false)
          .map((f: { id: number; nome: string }) => ({ id: f.id, nome: f.nome }));
        setTerceiros(ts);
        setProdutosOpts(
          (Array.isArray(ps) ? ps : [])
            .filter((p: { ativo?: boolean; id?: number; nome?: string }) => p.ativo !== false && p.id != null)
            .map((p: { id: number; nome?: string }) => ({
              id: String(p.id),
              label: p.nome || `Produto #${p.id}`,
              searchText: p.nome || "",
            }))
            .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))
        );
        return carregarBoard(ts);
      })
      .finally(() => setCarregandoInicio(false));
  }, [carregarBoard]);

  /** Total a pagar do período, de todos os terceiros (independe dos filtros do histórico). */
  const carregarResumo = useCallback(async () => {
    const req = ++resumoReq.current;
    setPeriodoResumo(null);
    if (!periodoValido) return;
    try {
      const data = await api.getTerceirizacaoHistorico({
        limit: 500,
        data_inicio: periodoInicio,
        data_fim: periodoFim,
      });
      if (req === resumoReq.current) setPeriodoResumo(data.resumo as HistoricoResumo);
    } catch {
      if (req === resumoReq.current) toast.error("Não foi possível calcular o valor a pagar.");
    }
  }, [periodoInicio, periodoFim, periodoValido]);

  useEffect(() => {
    if (terceiros.length > 0) void carregarResumo();
  }, [terceiros.length, carregarResumo]);

  const atualizarTudo = () => Promise.all([carregarBoard(terceiros), carregarResumo()]);

  const carregarHistorico = useCallback(async () => {
    const req = ++historicoReq.current;
    if (!periodoValido) {
      setHistorico([]);
      setHistoricoResumo(null);
      setHistoricoLoading(false);
      return;
    }
    setHistoricoLoading(true);
    try {
      const data = await api.getTerceirizacaoHistorico({
        limit: 500,
        data_inicio: periodoInicio,
        data_fim: periodoFim,
        terceiro_id: historicoTerceiroId !== "all" ? historicoTerceiroId : undefined,
        compra_id: historicoRomaneioKey !== "all" ? historicoRomaneioKey : undefined,
        pago: historicoFiltroPago === "all" ? undefined : historicoFiltroPago,
      });
      if (req !== historicoReq.current) return;
      const itens = (data.itens || []) as HistoricoItem[];
      setHistorico(itens);
      setHistoricoResumo(data.resumo as HistoricoResumo);
      // Em aberto: marca tudo. Em pagos/todos: começa sem seleção.
      const sel: Record<number, boolean> = {};
      for (const h of itens) {
        sel[h.id] = historicoFiltroPago === "aberto" ? !h.pago : false;
      }
      setHistoricoSelecionados(sel);
    } catch {
      if (req !== historicoReq.current) return;
      toast.error("Erro ao carregar histórico.");
      setHistorico([]);
      setHistoricoResumo(null);
      setHistoricoSelecionados({});
    } finally {
      if (req === historicoReq.current) setHistoricoLoading(false);
    }
  }, [periodoInicio, periodoFim, periodoValido, historicoTerceiroId, historicoRomaneioKey, historicoFiltroPago]);

  useEffect(() => {
    if (historicoOpen) void carregarHistorico();
  }, [historicoOpen, carregarHistorico]);

  const abrirHistorico = (tid: string) => {
    setHistoricoTerceiroId(tid);
    setHistoricoRomaneioKey("all");
    setHistoricoFiltroPago("aberto");
    setHistoricoSelecionados({});
    setHistoricoOpen(true);
  };

  const historicoSelecao = useMemo(() => {
    let qtd = 0;
    let valor = 0;
    let n = 0;
    const ids: number[] = [];
    const compraIds = new Set<number>();
    let temAberto = false;
    let temPago = false;
    for (const h of historico) {
      if (!historicoSelecionados[h.id]) continue;
      n += 1;
      ids.push(h.id);
      qtd += Number(h.quantidade || 0);
      valor += Number(h.valor_mao_obra_total ?? (h.valor_mao_obra || 0) * h.quantidade);
      if (h.compra_id != null) compraIds.add(h.compra_id);
      if (h.pago) temPago = true;
      else temAberto = true;
    }
    return {
      itens: n,
      ids,
      quantidade: qtd,
      valor: Math.round(valor * 100) / 100,
      todos: historico.length > 0 && n === historico.length,
      alguns: n > 0 && n < historico.length,
      compraIds: [...compraIds],
      temAberto,
      temPago,
    };
  }, [historico, historicoSelecionados]);

  const marcarTodosHistorico = (marcado: boolean) => {
    const next: Record<number, boolean> = {};
    for (const h of historico) next[h.id] = marcado;
    setHistoricoSelecionados(next);
  };

  const marcarSelecionadosPago = async (pago: boolean) => {
    if (historicoSelecao.ids.length === 0) {
      toast.error("Selecione ao menos um retorno.");
      return;
    }
    setMarcandoPago(true);
    try {
      const res = await api.marcarTerceirizacaoHistoricoPago({
        ids: historicoSelecao.ids,
        pago,
      });
      toast.success(
        pago
          ? `${res.afetados} retorno(s) marcado(s) como pago.`
          : `${res.afetados} retorno(s) voltaram para em aberto.`
      );
      await Promise.all([carregarHistorico(), carregarResumo()]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao atualizar pagamento.");
    } finally {
      setMarcandoPago(false);
    }
  };

  /** Paga o romaneio inteiro: todas as entradas daquele compra_id (não só o período filtrado). */
  const pagarRomaneioInteiro = async (compraId: number) => {
    const terceiroId =
      historicoTerceiroId !== "all"
        ? historicoTerceiroId
        : historico.find((h) => h.compra_id === compraId)?.terceiro_id;
    if (terceiroId == null || terceiroId === "") {
      toast.error("Selecione o terceiro antes de pagar o romaneio inteiro.");
      setConfirmarPagarRomaneioId(null);
      return;
    }
    setMarcandoPago(true);
    try {
      const res = await api.marcarTerceirizacaoHistoricoPago({
        compra_id: compraId,
        terceiro_id: terceiroId,
        pago: true,
      });
      toast.success(
        res.afetados > 0
          ? `Romaneio pago: ${res.afetados} entrada(s) marcada(s).`
          : "Nada pendente nesse romaneio."
      );
      setConfirmarPagarRomaneioId(null);
      await Promise.all([carregarHistorico(), carregarResumo(), carregarBoard(terceiros)]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao pagar romaneio.");
    } finally {
      setMarcandoPago(false);
    }
  };

  const abrirEditarHistorico = (h: HistoricoItem) => {
    setEscolhendoHistOpen(false);
    setEditHistLista([]);
    setEditHistItem(h);
    setEditHistQtd(String(h.quantidade));
    setEditHistData(h.data_retorno?.slice(0, 10) || getTodayLocalISO());
    setEditHistObs(h.observacao || "");
    setEditHistOpen(true);
  };

  /** Abre correção do(s) retorno(s) de uma peça — inclusive as que já voltaram tudo. */
  const abrirCorrigirRetornoPeca = async (p: PecaRomaneio) => {
    if (p.quantidade_retornada <= 0) {
      toast.error("Essa peça ainda não tem retorno para corrigir.");
      return;
    }
    setCarregandoHistPeca(true);
    try {
      const data = await api.getTerceirizacaoHistorico({ peca_id: p.id, limit: 50, pago: "all" });
      const itens = (data.itens || []) as HistoricoItem[];
      if (itens.length === 0) {
        toast.error("Não achei anotação de retorno desta peça. Use Retornos e a pagar.");
        return;
      }
      if (itens.length === 1) {
        abrirEditarHistorico(itens[0]);
        return;
      }
      setEditHistLista(itens);
      setEscolhendoHistOpen(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao buscar retornos da peça.");
    } finally {
      setCarregandoHistPeca(false);
    }
  };

  const salvarEditarHistorico = async () => {
    if (!editHistItem) return;
    const q = parseQtdInput(editHistQtd);
    if (q <= 0) {
      toast.error("Informe uma quantidade maior que zero.");
      return;
    }
    if (!editHistData) {
      toast.error("Informe a data do retorno.");
      return;
    }
    setEditHistSalvando(true);
    try {
      await api.updateTerceirizacaoHistorico(editHistItem.id, {
        quantidade: q,
        data_retorno: editHistData,
        observacao: editHistObs.trim(),
      });
      toast.success("Retorno atualizado.");
      setEditHistOpen(false);
      setEditHistItem(null);
      await Promise.all([carregarHistorico(), carregarResumo(), carregarBoard(terceiros)]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar alteração.");
    } finally {
      setEditHistSalvando(false);
    }
  };

  const excluirHistorico = async () => {
    if (!editHistItem) return;
    setEditHistSalvando(true);
    try {
      await api.deleteTerceirizacaoHistorico(editHistItem.id);
      toast.success("Anotação de retorno removida.");
      setEditHistOpen(false);
      setEditHistItem(null);
      await Promise.all([carregarHistorico(), carregarResumo(), carregarBoard(terceiros)]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao excluir.");
    } finally {
      setEditHistSalvando(false);
    }
  };

  const aplicarSemanaAtual = () => {
    const s = getSemanaAtualISO();
    setPeriodoInicio(s.inicio);
    setPeriodoFim(s.fim);
  };

  const compraOptions = useMemo(
    () =>
      compras.map((c) => {
        const id = String(c.id);
        const forn = c.fornecedor || "Fornecedor";
        const numForn = (c.numero_venda_fornecedor || "").trim();
        return {
          id,
          label: `#${id} — ${forn}${numForn ? ` · nº forn. ${numForn}` : ""} (${formatDateBr(c.data)})`,
          searchText: `${id} ${forn} ${numForn} ${c.data || ""}`,
        };
      }),
    [compras]
  );

  const terceiroFiltroOptions = useMemo(
    () => [
      { id: "all", label: "Todos os terceiros" },
      ...terceiros.map((t) => ({ id: String(t.id), label: t.nome })),
    ],
    [terceiros]
  );

  const romaneioFiltroOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of terceiros) {
      if (historicoTerceiroId !== "all" && String(t.id) !== historicoTerceiroId) continue;
      const d = detalhes[t.id];
      for (const r of [...(d?.romaneios_abertos || []), ...(d?.romaneios_concluidos || [])]) {
        if (r.compra_id == null) continue;
        map.set(String(r.compra_id), `${numeroRomaneio(r)} · compra #${r.compra_id}`);
      }
    }
    return [
      { id: "all", label: "Todos os romaneios" },
      ...[...map.entries()]
        .map(([id, label]) => ({ id, label }))
        .sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { numeric: true })),
    ];
  }, [terceiros, detalhes, historicoTerceiroId]);

  const labelRomaneioConfirmacao = useMemo(() => {
    if (confirmarPagarRomaneioId == null) return "";
    const h = historico.find((x) => x.compra_id === confirmarPagarRomaneioId);
    if (h?.numero_venda_fornecedor) return `Nº ${h.numero_venda_fornecedor} (compra #${confirmarPagarRomaneioId})`;
    const opt = romaneioFiltroOptions.find((o) => o.id === String(confirmarPagarRomaneioId));
    return opt?.label || `compra #${confirmarPagarRomaneioId}`;
  }, [confirmarPagarRomaneioId, historico, romaneioFiltroOptions]);

  const buscaNorm = normalizeSearchText(busca);

  const lista = useMemo(
    () =>
      terceiros
        .map((t) => {
          const detalhe = detalhes[t.id];
          const todosAbertos = detalhe?.romaneios_abertos || [];
          const todosConcluidos = detalhe?.romaneios_concluidos || [];
          const mostraTudo = !buscaNorm || normalizeSearchText(t.nome).includes(buscaNorm);
          const filtrar = (rs: RomaneioGrupo[]) =>
            mostraTudo ? rs : rs.filter((r) => romaneioCombinaBusca(r, buscaNorm));
          const abertos = filtrar(todosAbertos);
          const concluidos = filtrar(todosConcluidos);
          return {
            ...t,
            detalhe,
            abertos,
            concluidos,
            qtdAbertos: todosAbertos.length,
            vazio: !!detalhe && todosAbertos.length + todosConcluidos.length === 0,
            combina: mostraTudo || abertos.length + concluidos.length > 0,
          };
        })
        .filter((t) => t.combina && !(ocultarVazios && t.vazio))
        .sort((a, b) => {
          if (a.qtdAbertos > 0 !== b.qtdAbertos > 0) return a.qtdAbertos > 0 ? -1 : 1;
          return a.nome.localeCompare(b.nome, "pt-BR");
        }),
    [terceiros, detalhes, buscaNorm, ocultarVazios]
  );

  const sel = lista.find((t) => t.id === selecionadoId) ?? lista[0] ?? null;
  const temTerceiroVazio = terceiros.some((t) => {
    const d = detalhes[t.id];
    return !!d && d.romaneios_abertos.length + d.romaneios_concluidos.length === 0;
  });
  const boardCompleto = terceiros.every((t) => detalhes[t.id]);
  const totalFora = terceiros.reduce((s, t) => s + (detalhes[t.id]?.fechamento.qtd_pendente || 0), 0);

  const resumoSel = sel ? periodoResumo?.por_terceiro.find((t) => t.terceiro_id === sel.id) : undefined;
  const aPagarSel = periodoResumo ? formatMoney(resumoSel?.valor_mao_obra_total || 0) : "—";

  const selAbertos = sel?.detalhe?.romaneios_abertos;

  /** Saldo do terceiro selecionado somado por produto, agrupado por categoria. */
  const estoquePorCategoria = useMemo(() => {
    const map = new Map<
      string,
      {
        nome: string;
        categoriaId: number | null;
        categoriaNome: string;
        quantidade: number;
        romaneios: number;
      }
    >();
    for (const r of selAbertos || []) {
      for (const p of r.pecas) {
        if (p.quantidade_no_terceiro <= 0) continue;
        const catNome = (p.categoria_nome || "").trim() || "Sem categoria";
        const key = `${p.categoria_id ?? "s"}:${p.produto_id ?? "x"}:${p.produto_nome}`;
        const cur = map.get(key) || {
          nome: p.produto_nome,
          categoriaId: p.categoria_id ?? null,
          categoriaNome: catNome,
          quantidade: 0,
          romaneios: 0,
        };
        cur.quantidade += p.quantidade_no_terceiro;
        cur.romaneios += 1;
        map.set(key, cur);
      }
    }
    const grupos = new Map<
      string,
      {
        categoriaId: number | null;
        categoriaNome: string;
        total: number;
        itens: { key: string; nome: string; quantidade: number; romaneios: number }[];
      }
    >();
    for (const [key, v] of map) {
      const gk = v.categoriaId != null ? `c:${v.categoriaId}` : `n:${v.categoriaNome}`;
      const g = grupos.get(gk) || {
        categoriaId: v.categoriaId,
        categoriaNome: v.categoriaNome,
        total: 0,
        itens: [],
      };
      g.total += v.quantidade;
      g.itens.push({ key, nome: v.nome, quantidade: v.quantidade, romaneios: v.romaneios });
      grupos.set(gk, g);
    }
    const out = [...grupos.values()];
    for (const g of out) {
      g.itens.sort(
        (a, b) => b.quantidade - a.quantidade || a.nome.localeCompare(b.nome, "pt-BR")
      );
    }
    out.sort((a, b) => {
      if (a.categoriaNome === "Sem categoria" && b.categoriaNome !== "Sem categoria") return 1;
      if (b.categoriaNome === "Sem categoria" && a.categoriaNome !== "Sem categoria") return -1;
      return a.categoriaNome.localeCompare(b.categoriaNome, "pt-BR");
    });
    return out;
  }, [selAbertos]);

  const pecasAbertas = (selAbertos || []).flatMap((r) => r.pecas);
  const retornoPeca = pecasAbertas.find((p) => p.id === retornoPecaId) || null;
  const disponivelOutros = retornoPeca
    ? pecasAbertas
        .filter(
          (p) =>
            p.id !== retornoPeca.id &&
            (retornoPeca.produto_id != null
              ? p.produto_id === retornoPeca.produto_id
              : p.produto_nome === retornoPeca.produto_nome)
        )
        .reduce((s, p) => s + p.quantidade_no_terceiro, 0)
    : 0;

  const avisoRetorno = (() => {
    if (!retornoPeca) return null;
    const q = parseQtdInput(retornoQtd);
    const noRomaneio = retornoPeca.quantidade_no_terceiro;
    const totalProd = noRomaneio + disponivelOutros;
    if (q > totalProd) {
      return {
        excede: true,
        texto: `Passa do disponível deste produto. Só ${formatQty(totalProd)} serão registradas.`,
      };
    }
    if (q > noRomaneio) {
      return {
        excede: false,
        texto: `Este romaneio só tem ${formatQty(noRomaneio)}. As outras ${formatQty(q - noRomaneio)} serão descontadas de outro romaneio com o mesmo produto.`,
      };
    }
    return null;
  })();

  const selecionarTerceiro = (id: number) => {
    setSelecionadoId(id);
    setRetornoPecaId(null);
    // No celular o painel fica abaixo da lista.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => painelRef.current?.scrollIntoView({ block: "start" }));
    }
  };

  const carregarCompra = useCallback(async (id: string) => {
    if (!id) {
      setItens([]);
      setCompraInfo(null);
      setSelected({});
      setQtds({});
      setMoPorItem({});
      return;
    }
    setLoadingCompra(true);
    try {
      const data = await api.getTerceirizacaoCompra(id);
      setCompraInfo({
        fornecedor_nome: data.fornecedor_nome,
        numero_venda_fornecedor: data.numero_venda_fornecedor || "",
        data: data.data,
      });
      setItens(data.itens || []);
      const sel: Record<number, boolean> = {};
      const qt: Record<number, string> = {};
      const mo: Record<number, string> = {};
      for (const it of data.itens || []) {
        sel[it.id] = it.quantidade_disponivel > 0;
        qt[it.id] = String(it.quantidade_disponivel || 0);
        mo[it.id] = "";
      }
      setSelected(sel);
      setQtds(qt);
      setMoPorItem(mo);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao carregar compra.");
      setItens([]);
      setCompraInfo(null);
    } finally {
      setLoadingCompra(false);
    }
  }, []);

  useEffect(() => {
    if (addOpen) carregarCompra(compraId);
  }, [addOpen, compraId, carregarCompra]);

  const abrirAddRomaneio = (tid: number) => {
    setTerceiroId(String(tid));
    setCompraId("");
    setItens([]);
    setCompraInfo(null);
    setValorMoGeral("");
    setObservacao("");
    setDataEnvio(getTodayLocalISO());
    setAddOpen(true);
  };

  const handleAdicionar = async () => {
    if (!terceiroId) {
      toast.error("Selecione o fornecedor terceiro.");
      return;
    }
    if (!compraId) {
      toast.error("Selecione a compra (romaneio).");
      return;
    }
    const payloadItens = itens
      .filter((it) => selected[it.id] && it.quantidade_disponivel > 0)
      .map((it) => {
        const q = parseInt(String(qtds[it.id] ?? "").replace(/\D/g, ""), 10);
        const moItem = String(moPorItem[it.id] ?? "").trim();
        return {
          compra_produto_id: it.id,
          quantidade: Number.isFinite(q) && q > 0 ? Math.min(q, it.quantidade_disponivel) : it.quantidade_disponivel,
          ...(moItem ? { valor_mao_obra: parseMoneyInput(moItem) } : {}),
        };
      })
      .filter((x) => x.quantidade > 0);

    if (payloadItens.length === 0) {
      toast.error("Marque ao menos uma peça disponível.");
      return;
    }

    setSalvando(true);
    try {
      await api.marcarTerceirizacao({
        compra_id: Number(compraId),
        terceiro_id: Number(terceiroId),
        data_envio: dataEnvio,
        observacao: observacao.trim(),
        ...(valorMoGeral.trim() ? { valor_mao_obra: parseMoneyInput(valorMoGeral) } : {}),
        itens: payloadItens,
      });
      toast.success("Romaneio enviado ao terceiro.");
      setAddOpen(false);
      setSelecionadoId(Number(terceiroId));
      await carregarBoard(terceiros);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao enviar romaneio.");
    } finally {
      setSalvando(false);
    }
  };

  const abrirRetorno = (p: PecaRomaneio) => {
    if (retornoPecaId === p.id) {
      setRetornoPecaId(null);
      return;
    }
    setRetornoPecaId(p.id);
    setRetornoQtd(String(p.quantidade_no_terceiro || ""));
    setRetornoData(getTodayLocalISO());
    setRetornoObs("");
  };

  const confirmarRetorno = async () => {
    if (!retornoPeca || acaoId != null) return;
    const q = parseQtdInput(retornoQtd);
    if (q <= 0) {
      toast.error("Informe a quantidade que voltou.");
      return;
    }
    setAcaoId(retornoPeca.id);
    try {
      const res = await api.retornarTerceirizacao({
        peca_id: retornoPeca.id,
        quantidade: q,
        data_retorno: retornoData || getTodayLocalISO(),
        observacao: retornoObs.trim(),
      });
      for (const a of res.avisos || []) toast.warning(a);
      if (res.romaneios_concluidos?.length) {
        toast.success(
          `Retorno registrado. Concluído: ${res.romaneios_concluidos.map((id) => `compra #${id}`).join(", ")}.`
        );
      } else {
        toast.success(`Retorno registrado: ${formatQty(res.aplicado)} peça(s).`);
      }
      setRetornoPecaId(null);
      await atualizarTudo();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao registrar retorno.");
    } finally {
      setAcaoId(null);
    }
  };

  const abrirEditMo = (p: PecaRomaneio) => {
    setEditMoPeca(p);
    setEditMoValor(String(p.valor_mao_obra ?? "").replace(".", ","));
    setEditMoOpen(true);
  };

  const abrirTrocarProduto = (p: PecaRomaneio) => {
    setEditProdPeca(p);
    setEditProdId(p.produto_id != null ? String(p.produto_id) : "");
    setEditProdOpen(true);
  };

  const aplicarPecaNoBoard = (atualizada: PecaRomaneio) => {
    setDetalhes((prev) => {
      const next: Record<number, DetalheTerceiro> = {};
      for (const [tid, det] of Object.entries(prev)) {
        const mapGrupo = (rs: RomaneioGrupo[]) =>
          rs.map((r) => ({
            ...r,
            pecas: r.pecas.map((p) => (p.id === atualizada.id ? { ...p, ...atualizada } : p)),
          }));
        next[Number(tid)] = {
          ...det,
          romaneios_abertos: mapGrupo(det.romaneios_abertos || []),
          romaneios_concluidos: mapGrupo(det.romaneios_concluidos || []),
        };
      }
      return next;
    });
  };

  const salvarTrocarProduto = async () => {
    if (!editProdPeca) return;
    if (!editProdId) {
      toast.error("Selecione o produto.");
      return;
    }
    setEditProdSalvando(true);
    try {
      const originalId = editProdPeca.produto_original_id ?? null;
      const mesmoDaCompra = originalId != null && String(originalId) === editProdId;
      const res = (await api.patchTerceirizacao(editProdPeca.id, {
        produto_id: mesmoDaCompra ? null : Number(editProdId),
      })) as PecaRomaneio;
      aplicarPecaNoBoard(res);
      const novoNome = res.produto_nome || produtosOpts.find((o) => o.id === editProdId)?.label || "produto";
      toast.success(
        mesmoDaCompra
          ? `Romaneio restaurado: volta a aparecer ${novoNome}.`
          : `Romaneio atualizado: agora aparece ${novoNome}.`
      );
      setEditProdOpen(false);
      setEditProdPeca(null);
      setRetornoPecaId(null);
      await atualizarTudo();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao trocar produto.");
    } finally {
      setEditProdSalvando(false);
    }
  };

  const salvarMo = async () => {
    if (!editMoPeca) return;
    setAcaoId(editMoPeca.id);
    try {
      await api.patchTerceirizacao(editMoPeca.id, { valor_mao_obra: parseMoneyInput(editMoValor) });
      toast.success("Mão de obra atualizada.");
      setEditMoOpen(false);
      setEditMoPeca(null);
      await atualizarTudo();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar mão de obra.");
    } finally {
      setAcaoId(null);
    }
  };

  const removerRegistro = async (id: number) => {
    setAcaoId(id);
    try {
      await api.deleteTerceirizacao(id);
      toast.success("Registro removido.");
      setRetornoPecaId(null);
      await atualizarTudo();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao remover.");
    } finally {
      setAcaoId(null);
    }
  };

  const renderFormRetorno = (p: PecaRomaneio, r: RomaneioGrupo) => (
    <form
      className="flex flex-col gap-3 rounded-lg bg-accent p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void confirmarRetorno();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-1 sm:w-40">
          <Label htmlFor="retorno-qtd" className="text-[13px] font-normal">
            Quantidade que voltou
          </Label>
          <Input
            id="retorno-qtd"
            value={retornoQtd}
            onChange={(e) => setRetornoQtd(e.target.value)}
            onFocus={(e) => e.target.select()}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            className="h-11 border-primary/40 bg-background text-lg font-semibold tabular-nums md:text-lg"
          />
        </div>
        <div className="w-full space-y-1 sm:w-44">
          <Label htmlFor="retorno-data" className="text-[13px] font-normal">
            Data
          </Label>
          <Input
            id="retorno-data"
            type="date"
            value={retornoData}
            onChange={(e) => setRetornoData(e.target.value || getTodayLocalISO())}
            className="h-11 border-primary/40 bg-background"
          />
        </div>
        <div className="min-w-0 flex-[1_1_200px] space-y-1">
          <Label htmlFor="retorno-obs" className="text-[13px] font-normal">
            Observação (opcional)
          </Label>
          <Input
            id="retorno-obs"
            value={retornoObs}
            onChange={(e) => setRetornoObs(e.target.value)}
            maxLength={255}
            className="h-11 border-primary/40 bg-background"
          />
        </div>
      </div>

      {avisoRetorno ? (
        <p
          role="status"
          className={cn(
            "flex gap-2 text-sm",
            avisoRetorno.excede ? "text-destructive" : "text-amber-800 dark:text-amber-300"
          )}
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {avisoRetorno.texto}
        </p>
      ) : disponivelOutros > 0 ? (
        <p className="text-sm text-muted-foreground">
          Há mais {formatQty(disponivelOutros)} deste produto em outros romaneios deste terceiro.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" className="h-11 px-5" disabled={acaoId != null}>
          {acaoId === p.id ? "Salvando…" : "Confirmar"}
        </Button>
        <Button type="button" variant="ghost" className="h-11" onClick={() => setRetornoPecaId(null)}>
          Cancelar
        </Button>
        <div className="flex flex-wrap gap-1 sm:ml-auto">
          <Button
            type="button"
            variant="link"
            className="h-11 px-2 text-foreground underline"
            disabled={acaoId != null}
            onClick={() => abrirEditMo(p)}
          >
            Editar mão de obra
          </Button>
          <Button
            type="button"
            variant="link"
            className="h-11 px-2 text-destructive underline"
            disabled={acaoId != null}
            onClick={() => setRemoverAlvo({ peca: p, romaneio: numeroRomaneio(r) })}
          >
            Remover
          </Button>
        </div>
      </div>
    </form>
  );

  const renderPeca = (p: PecaRomaneio, r: RomaneioGrupo) => {
    const pendente = p.quantidade_no_terceiro > 0;
    const aberta = pendente && retornoPecaId === p.id;
    const pct = p.quantidade > 0 ? Math.min(100, (p.quantidade_retornada / p.quantidade) * 100) : 0;
    return (
      <li key={p.id} className="flex flex-col gap-3.5 border-b py-3.5">
        <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(10rem,14rem)_5.5rem_10.5rem]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-medium break-words">{p.produto_nome}</span>
              {p.produto_alterado ? (
                <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-900 dark:bg-sky-900/40 dark:text-sky-200">
                  Trocado
                </span>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0 text-muted-foreground/70 hover:text-foreground"
                    disabled={acaoId != null}
                    aria-label="Mais opções da peça"
                  >
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuItem
                    disabled={acaoId != null}
                    onClick={() => abrirTrocarProduto(p)}
                  >
                    Trocar produto neste romaneio
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="text-[13px] text-muted-foreground">
              {p.produto_alterado && p.produto_original_nome
                ? `Na compra era ${p.produto_original_nome} · `
                : ""}
              {p.valor_mao_obra > 0
                ? `${formatMoney(p.valor_mao_obra)} por peça`
                : "Mão de obra não definida"}
            </div>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Progress value={pct} className="h-1.5" aria-label={`Quanto voltou de ${p.produto_nome}`} />
            <div className="text-[13px] tabular-nums text-muted-foreground">
              {formatQty(p.quantidade_retornada)} de {formatQty(p.quantidade)} voltaram
            </div>
          </div>
          <div className="text-left sm:text-right">
            <div className="text-xs text-muted-foreground">Falta</div>
            <div className="text-lg font-semibold leading-tight tabular-nums">
              {formatQty(p.quantidade_no_terceiro)}
            </div>
          </div>
          <div className="flex w-full flex-col gap-1.5 justify-self-stretch sm:justify-self-end">
            {pendente ? (
              <Button
                type="button"
                variant="outline"
                className="h-10 w-full border-primary"
                aria-expanded={aberta}
                disabled={acaoId != null}
                onClick={() => abrirRetorno(p)}
              >
                Registrar retorno
              </Button>
            ) : (
              <div className="flex h-10 w-full items-center justify-center rounded-md border border-emerald-500/30 bg-emerald-500/10 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                Voltou tudo
              </div>
            )}
            {p.quantidade_retornada > 0 ? (
              <Button
                type="button"
                variant="ghost"
                className="h-8 w-full px-2 text-xs text-muted-foreground"
                disabled={acaoId != null || carregandoHistPeca}
                onClick={() => void abrirCorrigirRetornoPeca(p)}
              >
                {carregandoHistPeca ? "Carregando…" : "Corrigir retorno"}
              </Button>
            ) : (
              <div className="h-8" aria-hidden />
            )}
          </div>
        </div>
        {aberta && renderFormRetorno(p, r)}
      </li>
    );
  };

  const renderRomaneio = (r: RomaneioGrupo) => (
    <section key={r.compra_id ?? "sem-compra"}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-foreground pb-2.5">
        <h3 className="text-base font-semibold">Romaneio {numeroRomaneio(r)}</h3>
        <span className="text-sm text-muted-foreground">
          {r.compra_id != null ? `Compra #${r.compra_id}, enviado em ` : "Enviado em "}
          {dataDestaqueRomaneio(r)}
        </span>
      </div>
      <ul>{r.pecas.map((p) => renderPeca(p, r))}</ul>
    </section>
  );

  if (carregandoInicio) {
    return <p className="py-16 text-center text-sm text-muted-foreground">Carregando…</p>;
  }

  if (terceiros.length === 0) {
    return (
      <div className="mx-auto max-w-lg space-y-2 px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Terceirização</h1>
        <p className="text-muted-foreground">
          Nenhum terceiro cadastrado. Vá em{" "}
          <Link to="/cadastro" className="text-foreground underline underline-offset-2">
            Cadastro → Fornecedores
          </Link>{" "}
          e marque <strong>É terceiro</strong>.
        </p>
      </div>
    );
  }

  const concluidosVisiveis = mostrarConcluidos || !!buscaNorm;
  const fechamento = sel?.detalhe?.fechamento;

  return (
    <div className="flex flex-col lg:min-h-[calc(100dvh-65px)] lg:flex-row">
      <aside className="flex shrink-0 flex-col gap-5 border-b bg-muted px-4 py-6 lg:sticky lg:top-[65px] lg:h-[calc(100dvh-65px)] lg:w-80 lg:overflow-y-auto lg:border-b-0 xl:w-[21rem]">
        <div className="flex items-start justify-between gap-2 pl-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Terceirização</h1>
            <p className="text-muted-foreground">
              <strong className="font-semibold tabular-nums text-foreground">
                {boardCompleto ? formatQty(totalFora) : "—"}
              </strong>{" "}
              peças com os terceiros
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label="Atualizar"
            title="Atualizar"
            disabled={loadingBoard}
            onClick={() => void atualizarTudo()}
          >
            <RefreshCw className={cn(loadingBoard && "animate-spin")} />
          </Button>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            value={busca}
            onChange={(e) => {
              setBusca(e.target.value);
              setRetornoPecaId(null);
            }}
            placeholder="Buscar romaneio ou produto"
            aria-label="Buscar romaneio, produto ou terceiro"
            className="h-11 border-border bg-background pl-9"
          />
        </div>

        <nav aria-label="Terceiros" className="flex flex-col gap-1">
          {lista.map((t) => {
            const ativo = t.id === sel?.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-current={ativo ? "true" : undefined}
                onClick={() => selecionarTerceiro(t.id)}
                className={cn(
                  "flex min-h-16 w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  ativo ? "bg-primary/15" : "hover:bg-primary/5"
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{t.nome}</span>
                  <span className="block text-[13px] font-normal text-muted-foreground">
                    {!t.detalhe
                      ? loadingBoard
                        ? "Carregando…"
                        : "Não carregou"
                      : t.qtdAbertos === 1
                        ? "1 romaneio aberto"
                        : t.qtdAbertos > 1
                          ? `${t.qtdAbertos} romaneios abertos`
                          : t.vazio
                            ? "Sem romaneios"
                            : "Tudo concluído"}
                  </span>
                </span>
                <span className="text-lg font-semibold tabular-nums">
                  {t.detalhe ? formatQty(t.detalhe.fechamento.qtd_pendente) : "—"}
                </span>
              </button>
            );
          })}
          {lista.length === 0 && (
            <p className="px-3 py-4 text-sm text-muted-foreground">Nada encontrado.</p>
          )}
        </nav>

        {temTerceiroVazio && (
          <label className="flex min-h-11 cursor-pointer select-none items-center gap-2 px-3 text-sm font-normal text-muted-foreground">
            <Checkbox checked={ocultarVazios} onCheckedChange={(c) => setOcultarVazios(c === true)} />
            Ocultar sem romaneio
          </label>
        )}

        <div className="grid gap-2 px-3 sm:grid-cols-2 lg:grid-cols-1">
          <Button type="button" className="h-11" onClick={() => abrirAddRomaneio(sel?.id ?? terceiros[0].id)}>
            Enviar romaneio
          </Button>
          <Button type="button" variant="outline" className="h-11" onClick={() => abrirHistorico("all")}>
            Retornos e a pagar
          </Button>
        </div>
      </aside>

      <section
        ref={painelRef}
        aria-label={sel ? `Peças com ${sel.nome}` : "Peças com o terceiro"}
        className="flex min-w-0 flex-1 scroll-mt-16 flex-col gap-8 px-4 pb-12 pt-7 sm:px-8 xl:px-12"
      >
        {!sel ? (
          <div className="space-y-3 py-12 text-center text-muted-foreground">
            <p>Nada encontrado com essa busca ou filtro.</p>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={() => {
                setBusca("");
                setOcultarVazios(false);
              }}
            >
              Limpar busca e filtro
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
              <h2 className="min-w-0 break-words text-[1.75rem] font-semibold leading-tight tracking-tight">
                {sel.nome}
              </h2>
              {fechamento && (
                <dl className="flex flex-wrap gap-x-9 gap-y-4">
                  <div>
                    <dt className="text-[13px] text-muted-foreground">Ainda lá</dt>
                    <dd className="text-[1.375rem] font-semibold leading-snug tabular-nums text-amber-800 dark:text-amber-300">
                      {formatQty(fechamento.qtd_pendente)}
                    </dd>
                    <dd className="text-[13px] tabular-nums text-muted-foreground">
                      {formatMoney(fechamento.total_mao_obra_pendente ?? 0)} quando voltar
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[13px] text-muted-foreground">Já voltou</dt>
                    <dd className="text-[1.375rem] font-semibold leading-snug tabular-nums">
                      {formatQty(fechamento.qtd_retornada)}
                    </dd>
                    <dd className="text-[13px] tabular-nums text-muted-foreground">
                      de {formatQty(fechamento.qtd_enviada)} enviadas
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[13px] text-muted-foreground">
                      A pagar, {formatPeriodo(periodoInicio, periodoFim)}
                    </dt>
                    <dd className="text-[1.375rem] font-semibold leading-snug tabular-nums">{aPagarSel}</dd>
                    <dd>
                      <button
                        type="button"
                        className="rounded-sm text-[13px] font-normal underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        onClick={() => abrirHistorico(String(sel.id))}
                      >
                        Filtrar e selecionar
                      </button>
                    </dd>
                  </div>
                </dl>
              )}
            </div>

            {!sel.detalhe ? (
              <p className="py-8 text-muted-foreground">
                {loadingBoard ? "Carregando…" : "Não foi possível carregar este terceiro. Clique em Atualizar."}
              </p>
            ) : (
              <>
                {sel.abertos.map(renderRomaneio)}

                {sel.abertos.length === 0 && (
                  <p className="text-muted-foreground">
                    {sel.vazio
                      ? "Nenhuma peça enviada ainda. Use Enviar romaneio para começar."
                      : sel.qtdAbertos > 0
                        ? "Nenhum romaneio aberto com essa busca."
                        : "Tudo já voltou. Nenhum romaneio aberto."}
                  </p>
                )}

                {estoquePorCategoria.length > 0 && (
                  <div>
                    <BotaoSecao
                      aberto={mostrarEstoque}
                      onClick={() => setMostrarEstoque((v) => !v)}
                      titulo="Total por produto"
                    />
                    {mostrarEstoque && (
                      <div className="space-y-4 border-t pt-2">
                        {estoquePorCategoria.map((g) => (
                          <div key={`${g.categoriaId ?? "s"}:${g.categoriaNome}`}>
                            <div className="flex items-baseline justify-between gap-4 border-b border-foreground/20 pb-1.5">
                              <h4 className="text-sm font-semibold tracking-wide">{g.categoriaNome}</h4>
                              <span className="text-[13px] font-semibold tabular-nums text-muted-foreground">
                                {formatQty(g.total)}
                              </span>
                            </div>
                            <ul>
                              {g.itens.map((p) => (
                                <li
                                  key={p.key}
                                  className="flex items-baseline justify-between gap-4 border-b py-2.5"
                                >
                                  <span className="min-w-0 break-words">
                                    {p.nome}{" "}
                                    <span className="text-[13px] text-muted-foreground">
                                      {p.romaneios === 1 ? "em 1 romaneio" : `em ${p.romaneios} romaneios`}
                                    </span>
                                  </span>
                                  <span className="font-semibold tabular-nums">{formatQty(p.quantidade)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {sel.concluidos.length > 0 && (
                  <div>
                    <BotaoSecao
                      aberto={concluidosVisiveis}
                      onClick={() => setMostrarConcluidos((v) => !v)}
                      titulo={`Romaneios concluídos (${sel.concluidos.length})`}
                    />
                    {concluidosVisiveis && (
                      <div className="flex flex-col gap-8 pt-3">{sel.concluidos.map(renderRomaneio)}</div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Enviar romaneio
              {terceiroId
                ? ` — ${terceiros.find((t) => String(t.id) === terceiroId)?.nome || ""}`
                : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Fornecedor terceiro</Label>
              <SearchableSelect
                value={terceiroId}
                onValueChange={setTerceiroId}
                options={terceiros.map((t) => ({
                  id: String(t.id),
                  label: t.nome,
                  searchText: t.nome,
                }))}
                placeholder="Escolha o terceiro…"
                searchPlaceholder="Buscar terceiro…"
                emptyHint="Nenhum terceiro cadastrado"
              />
              <p className="text-[11px] text-muted-foreground">
                Não achou? Cadastre em{" "}
                <Link to="/cadastro" className="underline underline-offset-2">
                  Cadastro → Fornecedores
                </Link>{" "}
                marcando <strong>É terceiro</strong>.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Compra (romaneio)</Label>
              <SearchableSelect
                value={compraId}
                onValueChange={setCompraId}
                options={compraOptions}
                placeholder="Nº da compra, nº do fornecedor ou nome…"
                searchPlaceholder="Buscar compra…"
                emptyHint="Nenhuma compra encontrada"
              />
            </div>

            {compraInfo && (
              <p className="text-sm text-muted-foreground">
                {compraInfo.fornecedor_nome}
                {compraInfo.numero_venda_fornecedor ? ` · nº forn. ${compraInfo.numero_venda_fornecedor}` : ""}
                {" · "}
                {formatDateBr(compraInfo.data)}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label>Data de envio</Label>
                <Input type="date" value={dataEnvio} onChange={(e) => setDataEnvio(e.target.value || getTodayLocalISO())} />
              </div>
              <div className="space-y-2">
                <Label>MO unitária geral (R$/peça)</Label>
                <Input
                  value={valorMoGeral}
                  onChange={(e) => setValorMoGeral(e.target.value)}
                  placeholder="0,00"
                  inputMode="decimal"
                />
                <p className="text-[11px] text-muted-foreground">Total = unitário × quantidade.</p>
              </div>
              <div className="space-y-2">
                <Label>Observação</Label>
                <Input value={observacao} onChange={(e) => setObservacao(e.target.value)} maxLength={255} />
              </div>
            </div>

            {loadingCompra ? (
              <p className="text-sm text-muted-foreground text-center py-6">Carregando itens…</p>
            ) : !compraId ? (
              <p className="text-sm text-muted-foreground text-center py-6">Selecione a compra.</p>
            ) : itens.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">Sem itens.</p>
            ) : (
              <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12 text-center">Marcar</TableHead>
                      <TableHead>Produto</TableHead>
                      <TableHead className="text-center">Disp.</TableHead>
                      <TableHead className="text-center">Qtd</TableHead>
                      <TableHead className="text-center">MO unit.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {itens.map((it) => {
                      const ok = it.quantidade_disponivel > 0;
                      return (
                        <TableRow key={it.id} className={!ok ? "opacity-50" : undefined}>
                          <TableCell className="text-center">
                            <Checkbox
                              checked={!!selected[it.id]}
                              disabled={!ok}
                              onCheckedChange={(c) => setSelected((p) => ({ ...p, [it.id]: c === true }))}
                            />
                          </TableCell>
                          <TableCell>
                            {it.produto_nome}
                            <div className="text-xs text-muted-foreground">
                              Compra {it.quantidade} · já no 3º {it.quantidade_no_terceiro}
                            </div>
                          </TableCell>
                          <TableCell className="text-center tabular-nums">{it.quantidade_disponivel}</TableCell>
                          <TableCell className="text-center">
                            <Input
                              className="h-8 w-20 mx-auto text-center"
                              disabled={!ok || !selected[it.id]}
                              value={qtds[it.id] ?? ""}
                              onChange={(e) => setQtds((p) => ({ ...p, [it.id]: e.target.value }))}
                            />
                          </TableCell>
                          <TableCell className="text-center">
                            <Input
                              className="h-8 w-24 mx-auto text-center"
                              disabled={!ok || !selected[it.id]}
                              value={moPorItem[it.id] ?? ""}
                              onChange={(e) => setMoPorItem((p) => ({ ...p, [it.id]: e.target.value }))}
                              placeholder="opcional"
                              inputMode="decimal"
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" onClick={handleAdicionar} disabled={salvando || !compraId}>
              {salvando ? "Salvando…" : "Enviar ao terceiro"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editMoOpen} onOpenChange={setEditMoOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mão de obra unitária</DialogTitle>
          </DialogHeader>
          {editMoPeca && (
            <div className="space-y-3">
              <p className="text-sm font-medium">{editMoPeca.produto_nome}</p>
              <p className="text-xs text-muted-foreground">
                Qtd {formatQty(editMoPeca.quantidade)} · total previsto{" "}
                {formatMoney(parseMoneyInput(editMoValor) * editMoPeca.quantidade)}
              </p>
              <div className="space-y-2">
                <Label>Valor por peça (R$)</Label>
                <Input value={editMoValor} onChange={(e) => setEditMoValor(e.target.value)} inputMode="decimal" />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditMoOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" onClick={salvarMo} disabled={acaoId != null}>
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editProdOpen} onOpenChange={setEditProdOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Trocar produto na terceirização</DialogTitle>
          </DialogHeader>
          {editProdPeca && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                O item neste romaneio da terceirização passa a aparecer com o novo nome (ex.: 45x11 →
                40x10) e o estoque do terceiro acompanha. A compra em si continua com{" "}
                <strong>{editProdPeca.produto_original_nome || editProdPeca.produto_nome}</strong>.
              </p>
              <div className="space-y-2">
                <Label>Como aparece no romaneio agora</Label>
                <p className="text-sm font-medium">{editProdPeca.produto_nome}</p>
              </div>
              <div className="space-y-2">
                <Label>Passar a aparecer como</Label>
                <SearchableSelect
                  value={editProdId}
                  onValueChange={setEditProdId}
                  options={produtosOpts}
                  placeholder="Ex.: Ripado 40x10…"
                  searchPlaceholder="Buscar produto…"
                  emptyHint="Nenhum produto"
                />
              </div>
            </div>
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
            {editProdPeca?.produto_alterado ? (
              <Button
                type="button"
                variant="outline"
                disabled={editProdSalvando}
                onClick={() => {
                  if (editProdPeca?.produto_original_id != null) {
                    setEditProdId(String(editProdPeca.produto_original_id));
                  }
                }}
              >
                Usar o da compra
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setEditProdOpen(false)}>
                Cancelar
              </Button>
              <Button type="button" disabled={editProdSalvando} onClick={() => void salvarTrocarProduto()}>
                {editProdSalvando ? "Salvando…" : "Salvar"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={removerAlvo != null} onOpenChange={(o) => !o && setRemoverAlvo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover registro?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove o vínculo de <strong>{removerAlvo?.peca.produto_nome}</strong> com o romaneio{" "}
              {removerAlvo?.romaneio}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removerAlvo) void removerRegistro(removerAlvo.peca.id);
              }}
            >
              Remover
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet open={historicoOpen} onOpenChange={setHistoricoOpen}>
        <SheetContent className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b px-4 py-4 pr-12">
            <SheetTitle>Retornos e a pagar</SheetTitle>
            <SheetDescription>
              Filtre por data e romaneio, marque o que foi entregue e veja quanto deve.
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 pb-8">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="historico-de" className="text-[13px] font-normal">
                    De
                  </Label>
                  <Input
                    id="historico-de"
                    type="date"
                    className="h-11"
                    value={periodoInicio}
                    onChange={(e) => setPeriodoInicio(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="historico-ate" className="text-[13px] font-normal">
                    Até
                  </Label>
                  <Input
                    id="historico-ate"
                    type="date"
                    className="h-11"
                    value={periodoFim}
                    onChange={(e) => setPeriodoFim(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="historico-terceiro" className="text-[13px] font-normal">
                  Terceiro
                </Label>
                <SearchableSelect
                  triggerId="historico-terceiro"
                  value={historicoTerceiroId}
                  onValueChange={(v) => {
                    setHistoricoTerceiroId(v || "all");
                    setHistoricoRomaneioKey("all");
                  }}
                  options={terceiroFiltroOptions}
                  placeholder="Todos os terceiros"
                  searchPlaceholder="Buscar terceiro…"
                  emptyHint="Nenhum terceiro"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="historico-romaneio" className="text-[13px] font-normal">
                  Romaneio
                </Label>
                <SearchableSelect
                  triggerId="historico-romaneio"
                  value={historicoRomaneioKey}
                  onValueChange={(v) => setHistoricoRomaneioKey(v || "all")}
                  options={romaneioFiltroOptions}
                  placeholder="Todos os romaneios"
                  searchPlaceholder="Nº do romaneio…"
                  emptyHint="Nenhum romaneio"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[13px] font-normal">Situação</Label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "aberto", label: "Em aberto" },
                      { id: "pago", label: "Pagos" },
                      { id: "all", label: "Todos" },
                    ] as const
                  ).map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      variant={historicoFiltroPago === opt.id ? "default" : "outline"}
                      className="h-10"
                      onClick={() => setHistoricoFiltroPago(opt.id)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="h-11 flex-1" onClick={aplicarSemanaAtual}>
                  Esta semana
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 flex-1"
                  disabled={historicoLoading || !periodoValido}
                  onClick={() => {
                    void carregarHistorico();
                    void carregarResumo();
                  }}
                >
                  Atualizar
                </Button>
              </div>
            </div>

            {!periodoValido ? (
              <p role="alert" className="text-sm text-destructive">
                Preencha as duas datas. A inicial não pode ser depois da final.
              </p>
            ) : historicoLoading ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Carregando…</p>
            ) : !historicoResumo ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Não foi possível carregar. Clique em Atualizar.
              </p>
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-3 rounded-xl border bg-muted/40 px-3 py-3">
                  <div>
                    <dt className="text-[13px] text-muted-foreground">Em aberto (período)</dt>
                    <dd className="text-xl font-semibold tabular-nums">
                      {formatMoney(historicoResumo.valor_em_aberto ?? historicoResumo.valor_mao_obra_total)}
                    </dd>
                    <dd className="text-[11px] text-muted-foreground">
                      {formatQty(historicoResumo.quantidade_em_aberto ?? historicoResumo.quantidade)} peça(s)
                    </dd>
                  </div>
                  <div className="text-right">
                    <dt className="text-[13px] text-muted-foreground">Selecionado</dt>
                    <dd className="text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(historicoSelecao.valor)}
                    </dd>
                    <dd className="text-[11px] text-muted-foreground">
                      {historicoSelecao.itens} item(ns) · {formatQty(historicoSelecao.quantidade)} pç
                    </dd>
                  </div>
                </dl>

                {historicoRomaneioKey !== "all" && (
                  <Button
                    type="button"
                    className="h-11 w-full"
                    disabled={marcandoPago}
                    onClick={() => setConfirmarPagarRomaneioId(Number(historicoRomaneioKey))}
                  >
                    Pagar romaneio inteiro
                  </Button>
                )}

                {historico.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum retorno neste filtro.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                      <label className="flex min-h-10 cursor-pointer select-none items-center gap-2 text-sm">
                        <Checkbox
                          checked={
                            historicoSelecao.todos
                              ? true
                              : historicoSelecao.alguns
                                ? "indeterminate"
                                : false
                          }
                          onCheckedChange={(c) => marcarTodosHistorico(c === true)}
                        />
                        Marcar tudo
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-9"
                        disabled={historicoSelecao.itens === 0}
                        onClick={() => marcarTodosHistorico(false)}
                      >
                        Limpar seleção
                      </Button>
                    </div>

                    <ul className="space-y-0">
                      {historico.map((h) => {
                        const marcado = !!historicoSelecionados[h.id];
                        const valorItem =
                          h.valor_mao_obra_total ?? (h.valor_mao_obra || 0) * h.quantidade;
                        return (
                          <li key={h.id} className="border-b">
                            <div className={cn("flex gap-3 py-3", !marcado && "opacity-55")}>
                              <Checkbox
                                className="mt-1"
                                checked={marcado}
                                onCheckedChange={(c) =>
                                  setHistoricoSelecionados((prev) => ({
                                    ...prev,
                                    [h.id]: c === true,
                                  }))
                                }
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="break-words text-sm font-medium">
                                        {h.produto_nome || "Produto"}
                                      </span>
                                      {h.pago ? (
                                        <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                                          Pago
                                        </span>
                                      ) : (
                                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                                          Em aberto
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[13px] text-muted-foreground">
                                      {h.terceiro_nome}
                                      {h.numero_venda_fornecedor
                                        ? `, romaneio ${h.numero_venda_fornecedor}`
                                        : h.compra_id != null
                                          ? `, compra #${h.compra_id}`
                                          : ""}
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 flex-col items-end gap-1">
                                    <div className="text-right tabular-nums">
                                      <div className="text-sm font-semibold">{formatQty(h.quantidade)}</div>
                                      <div className="text-[13px] font-medium">{formatMoney(valorItem)}</div>
                                    </div>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 px-2 text-xs"
                                      onClick={() => abrirEditarHistorico(h)}
                                    >
                                      Editar
                                    </Button>
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                  <span>Voltou em {formatDateBr(h.data_retorno)}</span>
                                  {h.pago && h.pago_em ? (
                                    <span>· pago em {formatDateTimeBr(h.pago_em)}</span>
                                  ) : null}
                                </div>
                                {h.observacao ? (
                                  <p className="break-words text-[13px]">{h.observacao}</p>
                                ) : null}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
                {(historicoResumo.total_registros ?? 0) > historico.length && (
                  <p className="text-[13px] text-muted-foreground">
                    A lista mostra {formatQty(historico.length)} de {formatQty(historicoResumo.total_registros ?? 0)}{" "}
                    retornos. A seleção usa só os itens listados.
                  </p>
                )}
              </>
            )}
          </div>

          {!historicoLoading && historico.length > 0 && (
            <div className="shrink-0 space-y-2 border-t bg-background px-4 py-3">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    Total selecionado
                  </div>
                  <div className="text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatMoney(historicoSelecao.valor)}
                  </div>
                </div>
                <div className="text-right text-sm tabular-nums text-muted-foreground">
                  {formatQty(historicoSelecao.quantidade)} peça(s)
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="h-11 flex-1"
                  disabled={marcandoPago || !historicoSelecao.temAberto}
                  onClick={() => void marcarSelecionadosPago(true)}
                >
                  {marcandoPago ? "Salvando…" : "Marcar selecionados como pago"}
                </Button>
                {historicoSelecao.temPago && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    disabled={marcandoPago}
                    onClick={() => void marcarSelecionadosPago(false)}
                  >
                    Desfazer pago
                  </Button>
                )}
              </div>
              {historicoSelecao.compraIds.length === 1 && historicoRomaneioKey === "all" && (
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 w-full"
                  disabled={marcandoPago}
                  onClick={() => setConfirmarPagarRomaneioId(historicoSelecao.compraIds[0])}
                >
                  Pagar romaneio inteiro (#{historicoSelecao.compraIds[0]})
                </Button>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={confirmarPagarRomaneioId != null}
        onOpenChange={(o) => !o && setConfirmarPagarRomaneioId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Marcar romaneio como pago?</AlertDialogTitle>
            <AlertDialogDescription>
              Isso marca <strong>todas</strong> as entradas do romaneio{" "}
              <strong>{labelRomaneioConfirmacao}</strong> como pagas — inclusive as de outras
              datas, não só as do período filtrado. Essa ação pode ser desfeita depois.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={marcandoPago}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={marcandoPago || confirmarPagarRomaneioId == null}
              onClick={(e) => {
                e.preventDefault();
                if (confirmarPagarRomaneioId != null) void pagarRomaneioInteiro(confirmarPagarRomaneioId);
              }}
            >
              {marcandoPago ? "Salvando…" : "Confirmar pagamento"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={escolhendoHistOpen}
        onOpenChange={(o) => {
          setEscolhendoHistOpen(o);
          if (!o) setEditHistLista([]);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Qual retorno corrigir?</DialogTitle>
          </DialogHeader>
          <ul className="max-h-[50vh] space-y-0 overflow-y-auto border-t">
            {editHistLista.map((h) => (
              <li key={h.id} className="border-b">
                <button
                  type="button"
                  className="flex w-full items-start justify-between gap-3 py-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  onClick={() => abrirEditarHistorico(h)}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      {formatQty(h.quantidade)} peça(s) · {formatDateBr(h.data_retorno)}
                    </div>
                    <div className="text-[13px] text-muted-foreground">
                      {h.pago ? "Pago" : "Em aberto"}
                      {h.observacao ? ` · ${h.observacao}` : ""}
                    </div>
                  </div>
                  <span className="shrink-0 text-sm font-medium tabular-nums">
                    {formatMoney(h.valor_mao_obra_total ?? (h.valor_mao_obra || 0) * h.quantidade)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEscolhendoHistOpen(false)}>
              Cancelar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editHistOpen} onOpenChange={setEditHistOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Corrigir retorno</DialogTitle>
          </DialogHeader>
          {editHistItem && (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-medium">{editHistItem.produto_nome}</p>
                <p className="text-[13px] text-muted-foreground">
                  {editHistItem.terceiro_nome}
                  {editHistItem.numero_venda_fornecedor
                    ? ` · romaneio ${editHistItem.numero_venda_fornecedor}`
                    : editHistItem.compra_id != null
                      ? ` · compra #${editHistItem.compra_id}`
                      : ""}
                </p>
              </div>
              <div className="space-y-2">
                <Label>Quantidade retornada</Label>
                <Input
                  value={editHistQtd}
                  onChange={(e) => setEditHistQtd(e.target.value)}
                  inputMode="numeric"
                  className="h-11 text-base"
                />
                <p className="text-[11px] text-muted-foreground">
                  Ajuste se digitou a quantidade errada. O saldo no terceiro é atualizado junto.
                </p>
              </div>
              <div className="space-y-2">
                <Label>Data do retorno</Label>
                <Input
                  type="date"
                  value={editHistData}
                  onChange={(e) => setEditHistData(e.target.value || getTodayLocalISO())}
                  className="h-11"
                />
              </div>
              <div className="space-y-2">
                <Label>Observação</Label>
                <Input
                  value={editHistObs}
                  onChange={(e) => setEditHistObs(e.target.value)}
                  maxLength={255}
                />
              </div>
            </div>
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
            <Button
              type="button"
              variant="destructive"
              disabled={editHistSalvando}
              onClick={() => void excluirHistorico()}
            >
              Excluir anotação
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setEditHistOpen(false)}>
                Cancelar
              </Button>
              <Button type="button" disabled={editHistSalvando} onClick={() => void salvarEditarHistorico()}>
                {editHistSalvando ? "Salvando…" : "Salvar"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BotaoSecao({
  aberto,
  onClick,
  titulo,
}: {
  aberto: boolean;
  onClick: () => void;
  titulo: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={aberto}
      onClick={onClick}
      className="flex min-h-11 items-center gap-2 rounded-md pr-2 text-left font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <ChevronRight className={cn("size-4 shrink-0 transition-transform", aberto && "rotate-90")} aria-hidden />
      {titulo}
    </button>
  );
}
