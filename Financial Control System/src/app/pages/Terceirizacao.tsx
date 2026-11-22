import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api";
import { SearchableSelect } from "../components/SearchableSelect";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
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
  AlertDialogTrigger,
} from "../components/ui/alert-dialog";
import {
  Factory,
  Plus,
  Undo2,
  Trash2,
  Pencil,
  CheckCircle2,
  AlertTriangle,
  PackageCheck,
  ClipboardList,
  History,
  PackagePlus,
  CalendarRange,
  Filter,
  Package,
  ChevronDown,
  ChevronRight,
  Boxes,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "../components/ui/utils";
import { Progress } from "../components/ui/progress";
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
  quantidade: number;
  valor_mao_obra?: number;
  valor_mao_obra_total?: number;
  data_retorno: string | null;
  observacao: string;
  criado_em: string | null;
  usuario_nome: string;
};

type HistoricoResumo = {
  quantidade: number;
  valor_mao_obra_total: number;
  por_terceiro: {
    terceiro_id: number | null;
    terceiro_nome: string;
    quantidade: number;
    valor_mao_obra_total: number;
  }[];
};

type PecaPendenteOpcao = {
  peca_id: number;
  terceiro_id: number;
  terceiro_nome: string;
  compra_id: number | null;
  romaneio_label: string;
  produto_nome: string;
  quantidade_no_terceiro: number;
  valor_mao_obra: number;
};

export function Terceirizacao() {
  const [compras, setCompras] = useState<CompraResumo[]>([]);
  const [terceiros, setTerceiros] = useState<{ id: number; nome: string }[]>([]);
  const [detalhes, setDetalhes] = useState<Record<number, DetalheTerceiro>>({});
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [ocultarVazios, setOcultarVazios] = useState(false);
  const [mostrarConcluidos, setMostrarConcluidos] = useState(false);
  const [filtroTerceiroId, setFiltroTerceiroId] = useState("all");
  const [filtroRomaneioKey, setFiltroRomaneioKey] = useState("all");
  const semana = useMemo(() => getSemanaAtualISO(), []);
  const [periodoInicio, setPeriodoInicio] = useState(semana.inicio);
  const [periodoFim, setPeriodoFim] = useState(semana.fim);
  const [periodoItens, setPeriodoItens] = useState<HistoricoItem[]>([]);
  const [periodoResumo, setPeriodoResumo] = useState<HistoricoResumo | null>(null);
  const [periodoLoading, setPeriodoLoading] = useState(false);
  const [periodoBuscado, setPeriodoBuscado] = useState(false);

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

  const [retornoOpen, setRetornoOpen] = useState(false);
  const [retornoTerceiroId, setRetornoTerceiroId] = useState<number | null>(null);
  const [retornoPeca, setRetornoPeca] = useState<PecaRomaneio | null>(null);
  const [retornoQtd, setRetornoQtd] = useState("");
  const [editMoOpen, setEditMoOpen] = useState(false);
  const [editMoPeca, setEditMoPeca] = useState<PecaRomaneio | null>(null);
  const [editMoValor, setEditMoValor] = useState("");
  const [acaoId, setAcaoId] = useState<number | null>(null);

  const [rapidoOpen, setRapidoOpen] = useState(false);
  const [rapidoTerceiroId, setRapidoTerceiroId] = useState("");
  const [rapidoRomaneioKey, setRapidoRomaneioKey] = useState("");
  const [rapidoPecaId, setRapidoPecaId] = useState("");
  const [rapidoQtd, setRapidoQtd] = useState("");
  const [rapidoData, setRapidoData] = useState(getTodayLocalISO());
  const [rapidoObs, setRapidoObs] = useState("");
  const [rapidoSalvando, setRapidoSalvando] = useState(false);

  const [historicoOpen, setHistoricoOpen] = useState(false);
  const [historico, setHistorico] = useState<HistoricoItem[]>([]);
  const [historicoResumo, setHistoricoResumo] = useState<HistoricoResumo | null>(null);
  const [historicoLoading, setHistoricoLoading] = useState(false);
  const [estoqueExpandido, setEstoqueExpandido] = useState<Record<number, boolean>>({});

  const carregarBoard = useCallback(async (lista: { id: number; nome: string }[]) => {
    if (lista.length === 0) {
      setDetalhes({});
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
      const map: Record<number, DetalheTerceiro> = {};
      for (const row of results) {
        if (row) map[row[0]] = row[1];
      }
      setDetalhes(map);
    } finally {
      setLoadingBoard(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([api.getCompras().catch(() => []), api.getFornecedores().catch(() => [])]).then(([cs, fs]) => {
      setCompras((Array.isArray(cs) ? cs : []).filter((c: CompraResumo) => !c.cancelada && isOrdemCompraId(c.id)));
      const ts = (Array.isArray(fs) ? fs : [])
        .filter((f: { eh_terceiro?: boolean; ativo?: boolean }) => f.eh_terceiro && f.ativo !== false)
        .map((f: { id: number; nome: string }) => ({ id: f.id, nome: f.nome }));
      setTerceiros(ts);
      carregarBoard(ts);
    });
  }, [carregarBoard]);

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

  const romaneioFiltroOptions = useMemo(() => {
    const map = new Map<string, { label: string; search: string }>();
    for (const t of terceiros) {
      const d = detalhes[t.id];
      if (!d) continue;
      const todos = [...(d.romaneios_abertos || []), ...(d.romaneios_concluidos || [])];
      for (const r of todos) {
        if (r.compra_id == null) continue;
        const key = String(r.compra_id);
        if (map.has(key)) continue;
        const num = r.numero_venda_fornecedor?.trim() || String(r.compra_id);
        map.set(key, {
          label: `Nº ${num} · ${t.nome}${r.compra_id != null ? ` · compra #${r.compra_id}` : ""}`,
          search: `${num} ${t.nome} ${r.compra_id} ${r.fornecedor_compra_nome || ""}`,
        });
      }
    }
    return [...map.entries()]
      .map(([id, v]) => ({ id, label: v.label, searchText: v.search }))
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  }, [terceiros, detalhes]);

  const terceiroFiltroOptions = useMemo(
    () => [
      { id: "all", label: "Todos os terceiros", searchText: "todos" },
      ...terceiros.map((t) => ({ id: String(t.id), label: t.nome, searchText: t.nome })),
    ],
    [terceiros]
  );

  const romaneioFiltroSelectOptions = useMemo(
    () => [{ id: "all", label: "Todos os romaneios", searchText: "todos" }, ...romaneioFiltroOptions],
    [romaneioFiltroOptions]
  );

  const colunas = useMemo(() => {
    const compraFiltro =
      filtroRomaneioKey && filtroRomaneioKey !== "all" ? Number(filtroRomaneioKey) : null;
    const tidFiltro =
      filtroTerceiroId && filtroTerceiroId !== "all" ? Number(filtroTerceiroId) : null;

    return terceiros
      .map((t) => {
        const d = detalhes[t.id];
        let abertos = d?.romaneios_abertos || [];
        let concluidos = d?.romaneios_concluidos || [];
        if (compraFiltro != null && Number.isFinite(compraFiltro)) {
          abertos = abertos.filter((r) => r.compra_id === compraFiltro);
          concluidos = concluidos.filter((r) => r.compra_id === compraFiltro);
        }
        const temAberto = abertos.length > 0;
        const temAlgo = temAberto || concluidos.length > 0;
        return { ...t, detalhe: d, abertos, concluidos, temAberto, temAlgo };
      })
      .filter((c) => {
        if (tidFiltro != null && c.id !== tidFiltro) return false;
        if (compraFiltro != null && Number.isFinite(compraFiltro)) {
          return c.temAlgo;
        }
        if (mostrarConcluidos) return c.concluidos.length > 0 && !c.temAberto;
        if (ocultarVazios && !c.temAlgo) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.temAberto !== b.temAberto) return a.temAberto ? -1 : 1;
        return a.nome.localeCompare(b.nome, "pt-BR");
      });
  }, [terceiros, detalhes, ocultarVazios, mostrarConcluidos, filtroTerceiroId, filtroRomaneioKey]);

  const pecasPendentes = useMemo(() => {
    const out: PecaPendenteOpcao[] = [];
    for (const t of terceiros) {
      const d = detalhes[t.id];
      if (!d) continue;
      for (const r of d.romaneios_abertos || []) {
        const num =
          r.numero_venda_fornecedor?.trim() ||
          (r.compra_id != null ? String(r.compra_id) : "—");
        for (const p of r.pecas) {
          if (p.quantidade_no_terceiro <= 0) continue;
          out.push({
            peca_id: p.id,
            terceiro_id: t.id,
            terceiro_nome: t.nome,
            compra_id: r.compra_id,
            romaneio_label: `Nº ${num}`,
            produto_nome: p.produto_nome,
            quantidade_no_terceiro: p.quantidade_no_terceiro,
            valor_mao_obra: p.valor_mao_obra,
          });
        }
      }
    }
    return out;
  }, [terceiros, detalhes]);

  /** Relatório compacto: estoque atual em cada terceiro (por produto). */
  const estoqueNosTerceiros = useMemo(() => {
    const tidFiltro =
      filtroTerceiroId && filtroTerceiroId !== "all" ? Number(filtroTerceiroId) : null;
    const compraFiltro =
      filtroRomaneioKey && filtroRomaneioKey !== "all" ? Number(filtroRomaneioKey) : null;

    type ProdutoAgg = {
      produto_id: number | null;
      produto_nome: string;
      quantidade: number;
      romaneios: number;
    };
    type TerceiroAgg = {
      terceiro_id: number;
      terceiro_nome: string;
      quantidade: number;
      produtos: ProdutoAgg[];
      romaneios_abertos: number;
    };

    const rows: TerceiroAgg[] = [];
    for (const t of terceiros) {
      if (tidFiltro != null && t.id !== tidFiltro) continue;
      const d = detalhes[t.id];
      if (!d) continue;
      let abertos = d.romaneios_abertos || [];
      if (compraFiltro != null && Number.isFinite(compraFiltro)) {
        abertos = abertos.filter((r) => r.compra_id === compraFiltro);
      }
      const byProd = new Map<string, ProdutoAgg>();
      let total = 0;
      for (const r of abertos) {
        for (const p of r.pecas) {
          if (p.quantidade_no_terceiro <= 0) continue;
          total += p.quantidade_no_terceiro;
          const key = `${p.produto_id ?? "x"}:${p.produto_nome}`;
          const cur = byProd.get(key) || {
            produto_id: p.produto_id ?? null,
            produto_nome: p.produto_nome,
            quantidade: 0,
            romaneios: 0,
          };
          cur.quantidade += p.quantidade_no_terceiro;
          cur.romaneios += 1;
          byProd.set(key, cur);
        }
      }
      if (total <= 0) continue;
      rows.push({
        terceiro_id: t.id,
        terceiro_nome: t.nome,
        quantidade: total,
        romaneios_abertos: abertos.filter((r) => r.qtd_no_terceiro > 0).length,
        produtos: [...byProd.values()].sort((a, b) => b.quantidade - a.quantidade),
      });
    }
    rows.sort((a, b) => b.quantidade - a.quantidade);
    const totalGeral = rows.reduce((s, r) => s + r.quantidade, 0);
    return { rows, totalGeral };
  }, [terceiros, detalhes, filtroTerceiroId, filtroRomaneioKey]);

  const rapidoTerceiroOptions = useMemo(() => {
    const ids = new Set(pecasPendentes.map((p) => p.terceiro_id));
    return terceiros
      .filter((t) => ids.has(t.id))
      .map((t) => ({ id: String(t.id), label: t.nome, searchText: t.nome }));
  }, [terceiros, pecasPendentes]);

  const rapidoRomaneioOptions = useMemo(() => {
    const tid = Number(rapidoTerceiroId);
    const map = new Map<string, { label: string; search: string }>();
    for (const p of pecasPendentes) {
      if (p.terceiro_id !== tid) continue;
      const key = `${p.terceiro_id}:${p.compra_id ?? "x"}`;
      if (!map.has(key)) {
        map.set(key, {
          label: `${p.romaneio_label}${p.compra_id != null ? ` · compra #${p.compra_id}` : ""}`,
          search: `${p.romaneio_label} ${p.compra_id ?? ""} ${p.terceiro_nome}`,
        });
      }
    }
    return [...map.entries()].map(([id, v]) => ({ id, label: v.label, searchText: v.search }));
  }, [pecasPendentes, rapidoTerceiroId]);

  const rapidoProdutoOptions = useMemo(() => {
    const [tidStr, compraStr] = rapidoRomaneioKey.split(":");
    const tid = Number(tidStr);
    const compraId =
      compraStr === "x" || compraStr == null || compraStr === "" ? null : Number(compraStr);
    return pecasPendentes
      .filter((p) => {
        if (p.terceiro_id !== tid) return false;
        if (compraId == null) return p.compra_id == null;
        return p.compra_id === compraId;
      })
      .map((p) => ({
        id: String(p.peca_id),
        label: `${p.produto_nome} · falta ${formatQty(p.quantidade_no_terceiro)}`,
        searchText: `${p.produto_nome} ${p.quantidade_no_terceiro}`,
      }));
  }, [pecasPendentes, rapidoRomaneioKey]);

  const rapidoPecaSel = useMemo(
    () => pecasPendentes.find((p) => String(p.peca_id) === rapidoPecaId) || null,
    [pecasPendentes, rapidoPecaId]
  );

  const abrirRegistrarRapido = () => {
    setRapidoTerceiroId("");
    setRapidoRomaneioKey("");
    setRapidoPecaId("");
    setRapidoQtd("");
    setRapidoData(getTodayLocalISO());
    setRapidoObs("");
    setRapidoOpen(true);
  };

  const carregarHistorico = useCallback(async () => {
    setHistoricoLoading(true);
    try {
      const data = await api.getTerceirizacaoHistorico({
        limit: 200,
        data_inicio: periodoInicio || undefined,
        data_fim: periodoFim || undefined,
        terceiro_id: filtroTerceiroId !== "all" ? filtroTerceiroId : undefined,
        compra_id: filtroRomaneioKey !== "all" ? filtroRomaneioKey : undefined,
      });
      setHistorico((data.itens || []) as HistoricoItem[]);
      setHistoricoResumo(data.resumo as HistoricoResumo);
    } catch {
      toast.error("Erro ao carregar histórico.");
      setHistorico([]);
      setHistoricoResumo(null);
    } finally {
      setHistoricoLoading(false);
    }
  }, [periodoInicio, periodoFim, filtroTerceiroId, filtroRomaneioKey]);

  const buscarPeriodo = useCallback(async () => {
    if (!periodoInicio || !periodoFim) {
      toast.error("Informe a data inicial e a final.");
      return;
    }
    if (periodoInicio > periodoFim) {
      toast.error("A data inicial não pode ser maior que a final.");
      return;
    }
    setPeriodoLoading(true);
    try {
      const data = await api.getTerceirizacaoHistorico({
        limit: 500,
        data_inicio: periodoInicio,
        data_fim: periodoFim,
        terceiro_id: filtroTerceiroId !== "all" ? filtroTerceiroId : undefined,
        compra_id: filtroRomaneioKey !== "all" ? filtroRomaneioKey : undefined,
      });
      setPeriodoItens((data.itens || []) as HistoricoItem[]);
      setPeriodoResumo(data.resumo as HistoricoResumo);
      setPeriodoBuscado(true);
    } catch {
      toast.error("Erro ao buscar retornos do período.");
      setPeriodoItens([]);
      setPeriodoResumo(null);
    } finally {
      setPeriodoLoading(false);
    }
  }, [periodoInicio, periodoFim, filtroTerceiroId, filtroRomaneioKey]);

  const aplicarSemanaAtual = () => {
    const s = getSemanaAtualISO();
    setPeriodoInicio(s.inicio);
    setPeriodoFim(s.fim);
  };

  useEffect(() => {
    if (terceiros.length === 0 || periodoBuscado) return;
    void buscarPeriodo();
    // Resumo da semana atual na primeira abertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terceiros.length]);

  const abrirHistorico = async () => {
    setHistoricoOpen(true);
    await carregarHistorico();
  };

  const abrirAddRomaneioLivre = () => {
    const tid =
      filtroTerceiroId !== "all"
        ? filtroTerceiroId
        : terceiros[0]
          ? String(terceiros[0].id)
          : "";
    setTerceiroId(tid);
    setCompraId("");
    setItens([]);
    setCompraInfo(null);
    setValorMoGeral("");
    setObservacao("");
    setDataEnvio(getTodayLocalISO());
    setAddOpen(true);
  };

  const confirmarRapido = async () => {
    if (!rapidoPecaSel) {
      toast.error("Selecione o romaneio e o produto.");
      return;
    }
    const q = parseInt(String(rapidoQtd).replace(/\D/g, ""), 10);
    if (!Number.isFinite(q) || q <= 0) {
      toast.error("Informe a quantidade retornada.");
      return;
    }
    setRapidoSalvando(true);
    try {
      const res = await api.retornarTerceirizacao({
        peca_id: rapidoPecaSel.peca_id,
        quantidade: q,
        data_retorno: rapidoData,
        observacao: rapidoObs.trim(),
      });
      for (const a of res.avisos || []) toast.warning(a);
      if (res.romaneios_concluidos?.length) {
        toast.success(
          `Registrado. Romaneio(s) concluído(s): ${res.romaneios_concluidos.map((id) => `#${id}`).join(", ")}`
        );
      } else {
        toast.success(`Retorno registrado: ${formatQty(res.aplicado)} peça(s).`);
      }
      setRapidoOpen(false);
      await carregarBoard(terceiros);
      if (historicoOpen) await carregarHistorico();
      if (periodoBuscado) await buscarPeriodo();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao registrar.");
    } finally {
      setRapidoSalvando(false);
    }
  };

  const detalheRetorno = retornoTerceiroId != null ? detalhes[retornoTerceiroId] : null;

  const disponivelMesmoProdutoOutros = useMemo(() => {
    if (!detalheRetorno || !retornoPeca) return 0;
    const pid = retornoPeca.produto_id;
    const nome = retornoPeca.produto_nome;
    let total = 0;
    for (const r of detalheRetorno.romaneios_abertos || []) {
      for (const p of r.pecas) {
        if (p.id === retornoPeca.id) continue;
        const same = pid != null ? p.produto_id === pid : p.produto_nome === nome;
        if (same) total += p.quantidade_no_terceiro;
      }
    }
    return total;
  }, [detalheRetorno, retornoPeca]);

  const avisoRetorno = useMemo(() => {
    if (!retornoPeca) return null;
    const q = parseInt(String(retornoQtd).replace(/\D/g, ""), 10);
    if (!Number.isFinite(q) || q <= 0) return null;
    const noRomaneio = retornoPeca.quantidade_no_terceiro;
    const totalProd = noRomaneio + disponivelMesmoProdutoOutros;
    if (q > noRomaneio && q <= totalProd) {
      return {
        tipo: "distribuir" as const,
        texto: `Passa deste romaneio (${formatQty(noRomaneio)}). O excedente será aplicado em outro romaneio com o mesmo produto.`,
      };
    }
    if (q > totalProd) {
      return {
        tipo: "excede" as const,
        texto: `Passa do disponível deste produto (${formatQty(totalProd)}). Só serão aplicadas ${formatQty(totalProd)}.`,
      };
    }
    return null;
  }, [retornoPeca, retornoQtd, disponivelMesmoProdutoOutros]);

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
      toast.success("Romaneio adicionado ao terceiro.");
      setAddOpen(false);
      await carregarBoard(terceiros);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao adicionar romaneio.");
    } finally {
      setSalvando(false);
    }
  };

  const abrirRetorno = (terceiroPk: number, p: PecaRomaneio, compraIdGrupo: number | null) => {
    setRetornoTerceiroId(terceiroPk);
    setRetornoPeca({ ...p, compra_id: compraIdGrupo });
    setRetornoQtd(String(p.quantidade_no_terceiro || ""));
    setRetornoOpen(true);
  };

  const confirmarRetorno = async () => {
    if (!retornoPeca) return;
    const q = parseInt(String(retornoQtd).replace(/\D/g, ""), 10);
    if (!Number.isFinite(q) || q <= 0) {
      toast.error("Informe a quantidade retornada.");
      return;
    }
    setAcaoId(retornoPeca.id);
    try {
      const res = await api.retornarTerceirizacao({
        peca_id: retornoPeca.id,
        quantidade: q,
        data_retorno: getTodayLocalISO(),
      });
      for (const a of res.avisos || []) toast.warning(a);
      if (res.romaneios_concluidos?.length) {
        toast.success(
          `Retorno registrado. Romaneio(s) concluído(s): ${res.romaneios_concluidos.map((id) => `#${id}`).join(", ")}`
        );
      } else {
        toast.success(`Retorno registrado (${res.aplicado} peça(s)).`);
      }
      setRetornoOpen(false);
      setRetornoPeca(null);
      await carregarBoard(terceiros);
      if (historicoOpen) await carregarHistorico();
      if (periodoBuscado) await buscarPeriodo();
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

  const salvarMo = async () => {
    if (!editMoPeca) return;
    setAcaoId(editMoPeca.id);
    try {
      await api.patchTerceirizacao(editMoPeca.id, { valor_mao_obra: parseMoneyInput(editMoValor) });
      toast.success("Mão de obra atualizada.");
      setEditMoOpen(false);
      setEditMoPeca(null);
      await carregarBoard(terceiros);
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
      await carregarBoard(terceiros);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao remover.");
    } finally {
      setAcaoId(null);
    }
  };

  const renderRomaneioCompacto = (terceiroPk: number, r: RomaneioGrupo, concluido: boolean) => {
    const numLabel = r.numero_venda_fornecedor?.trim()
      ? `Nº ${r.numero_venda_fornecedor}`
      : r.compra_id != null
        ? `Nº ${r.compra_id}`
        : "Romaneio";
    const pecasVisiveis = concluido
      ? r.pecas
      : r.pecas.filter((p) => p.quantidade_no_terceiro > 0 || p.quantidade_retornada > 0);
    const pendentes = pecasVisiveis.filter((p) => p.quantidade_no_terceiro > 0);
    const jaOk = pecasVisiveis.filter((p) => p.quantidade_no_terceiro <= 0 && p.quantidade_retornada > 0);
    const pct =
      r.qtd_enviada > 0 ? Math.min(100, Math.round((r.qtd_retornada / r.qtd_enviada) * 100)) : 0;

    return (
      <article
        key={`${terceiroPk}-${r.compra_id ?? "x"}-${concluido ? "c" : "a"}`}
        className={cn(
          "rounded-xl border overflow-hidden",
          concluido
            ? "border-dashed border-emerald-500/30 bg-emerald-500/[0.03]"
            : "border-border bg-card shadow-sm"
        )}
      >
        <div
          className={cn(
            "px-3 py-2.5 border-b",
            concluido ? "bg-emerald-500/[0.06]" : "bg-muted/30"
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold text-sm tracking-tight flex flex-wrap items-center gap-1.5">
                <ClipboardList className={cn("h-3.5 w-3.5 shrink-0", concluido ? "text-emerald-600" : "text-primary")} />
                <span>{numLabel}</span>
                {concluido && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-medium rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 px-1.5 py-0.5">
                    <CheckCircle2 className="h-3 w-3" />
                    Concluído
                  </span>
                )}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                {dataDestaqueRomaneio(r)}
                {r.compra_id != null ? ` · compra #${r.compra_id}` : ""}
              </div>
            </div>
            {!concluido && (
              <div className="text-right shrink-0 leading-tight">
                <div className="text-[10px] text-muted-foreground">Enviado</div>
                <div className="text-sm font-semibold tabular-nums">{formatQty(r.qtd_enviada)}</div>
              </div>
            )}
          </div>

          {!concluido && (
            <div className="mt-2.5 space-y-1.5">
              <div className="flex items-end justify-between gap-2 text-xs">
                <div>
                  <div className="text-[10px] text-amber-800/90 dark:text-amber-300/90">Estocado terceiro</div>
                  <div className="text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400 leading-none">
                    {formatQty(r.qtd_no_terceiro)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-emerald-800/90 dark:text-emerald-300/90">Retornou</div>
                  <div className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400 leading-none">
                    {formatQty(r.qtd_retornada)}
                  </div>
                </div>
              </div>
              <Progress value={pct} className="h-2" />
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>{pct}% do romaneio retornou</span>
                <span>MO pend. {formatMoney(r.total_mao_obra_pendente ?? 0)}</span>
              </div>
            </div>
          )}
        </div>

        <div className="p-2 space-y-2">
          {!concluido && pendentes.length > 0 && (
            <div className="space-y-2">
              {pendentes.map((p) => {
                const pctPeca =
                  p.quantidade > 0 ? Math.min(100, Math.round((p.quantidade_retornada / p.quantidade) * 100)) : 0;
                return (
                  <div
                    key={p.id}
                    className="rounded-xl border border-border/80 bg-background p-3 space-y-2.5 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold leading-snug">{p.produto_nome}</div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                          Enviado {formatQty(p.quantidade)} · MO {formatMoney(p.valor_mao_obra)}/un
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 px-2.5 py-2">
                        <div className="text-[10px] font-medium text-amber-900/80 dark:text-amber-200/90">
                          Estocado terceiro
                        </div>
                        <div className="text-xl font-bold tabular-nums text-amber-800 dark:text-amber-300 leading-tight">
                          {formatQty(p.quantidade_no_terceiro)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-2">
                        <div className="text-[10px] font-medium text-emerald-900/80 dark:text-emerald-200/90">
                          Retornou
                        </div>
                        <div className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400 leading-tight">
                          {formatQty(p.quantidade_retornada)}
                        </div>
                      </div>
                    </div>

                    <Progress value={pctPeca} className="h-1.5" />

                    <div className="flex items-center gap-1.5 pt-0.5">
                      <Button
                        type="button"
                        size="sm"
                        className="h-9 flex-1 gap-1.5 font-medium"
                        disabled={acaoId === p.id}
                        onClick={() => abrirRetorno(terceiroPk, p, r.compra_id)}
                      >
                        <Undo2 className="h-4 w-4" />
                        Registrar retorno
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 w-9 p-0 shrink-0"
                        disabled={acaoId === p.id}
                        onClick={() => abrirEditMo(p)}
                        title="Editar mão de obra"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9 w-9 p-0 shrink-0 text-destructive hover:text-destructive"
                            disabled={acaoId === p.id}
                            title="Remover"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Remover registro?</AlertDialogTitle>
                            <AlertDialogDescription>
                              Remove o vínculo de <strong>{p.produto_nome}</strong>
                              {r.compra_id != null ? ` (romaneio #${r.compra_id})` : ""}.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancelar</AlertDialogCancel>
                            <AlertDialogAction onClick={() => removerRegistro(p.id)}>Remover</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!concluido && jaOk.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700/80 dark:text-emerald-400/90">
                Já retornou tudo
              </div>
              {jaOk.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05] px-3 py-2 text-sm"
                >
                  <PackageCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate flex-1 font-medium">{p.produto_nome}</span>
                  <span className="tabular-nums text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
                    {formatQty(p.quantidade_retornada)} / {formatQty(p.quantidade)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {concluido &&
            pecasVisiveis.map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted-foreground"
              >
                <PackageCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                <span className="truncate flex-1">{p.produto_nome}</span>
                <span className="tabular-nums font-medium text-foreground">{formatQty(p.quantidade)}</span>
              </div>
            ))}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2.5 text-primary">
            <Factory className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Terceirização</h1>
            <p className="text-sm text-muted-foreground">
              Estocado no terceiro, retornos do período e quanto pagar de mão de obra.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => carregarBoard(terceiros)} disabled={loadingBoard}>
            Atualizar
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={abrirHistorico}>
            <History className="h-4 w-4" />
            Histórico
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="gap-1.5 h-9"
            onClick={abrirAddRomaneioLivre}
            disabled={terceiros.length === 0}
          >
            <Plus className="h-4 w-4" />
            Adicionar romaneio
          </Button>
          <Button
            type="button"
            size="sm"
            className="gap-1.5 h-9"
            onClick={abrirRegistrarRapido}
            disabled={pecasPendentes.length === 0}
          >
            <PackagePlus className="h-4 w-4" />
            Registrar retorno
          </Button>
        </div>
      </div>

      {terceiros.length > 0 && (
        <Card className="border-amber-500/25 bg-amber-500/[0.04]">
          <CardContent className="pt-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <div className="rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300 p-2 shrink-0">
                  <Boxes className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold">Estoque nos terceiros</div>
                  <p className="text-xs text-muted-foreground">
                    Peças ainda estocadas com cada terceiro.
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Total estocado</div>
                <div className="text-xl font-bold tabular-nums text-amber-800 dark:text-amber-300 leading-none">
                  {formatQty(estoqueNosTerceiros.totalGeral)}
                </div>
              </div>
            </div>

            {estoqueNosTerceiros.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground rounded-lg border border-dashed bg-background/60 px-3 py-4 text-center">
                Nenhum estoque pendente nos terceiros
                {filtroTerceiroId !== "all" || filtroRomaneioKey !== "all" ? " com os filtros atuais" : ""}.
              </p>
            ) : (
              <div className="space-y-2">
                {estoqueNosTerceiros.rows.map((row) => {
                  const aberto = !!estoqueExpandido[row.terceiro_id];
                  return (
                    <div key={row.terceiro_id} className="rounded-xl border bg-background overflow-hidden">
                      <div className="flex items-center gap-2 px-3 py-2.5">
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          onClick={() =>
                            setEstoqueExpandido((prev) => ({
                              ...prev,
                              [row.terceiro_id]: !prev[row.terceiro_id],
                            }))
                          }
                        >
                          {aberto ? (
                            <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                          )}
                          <Package className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-sm uppercase truncate">{row.terceiro_nome}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {row.produtos.length} produto(s) · {row.romaneios_abertos} romaneio(s)
                            </div>
                          </div>
                          <div className="text-right shrink-0 pr-1">
                            <div className="text-lg font-bold tabular-nums text-amber-800 dark:text-amber-300 leading-none">
                              {formatQty(row.quantidade)}
                            </div>
                            <div className="text-[10px] text-muted-foreground">peças</div>
                          </div>
                        </button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-8 shrink-0 gap-1"
                          onClick={() => abrirAddRomaneio(row.terceiro_id)}
                          title="Enviar mais peças para este terceiro"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Enviar
                        </Button>
                      </div>
                      {aberto && (
                        <div className="border-t bg-muted/20">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Produto</TableHead>
                                <TableHead className="text-center w-24">Romaneios</TableHead>
                                <TableHead className="text-right w-28">Estocado</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {row.produtos.map((p) => (
                                <TableRow key={`${row.terceiro_id}-${p.produto_id ?? p.produto_nome}`}>
                                  <TableCell className="font-medium">{p.produto_nome}</TableCell>
                                  <TableCell className="text-center tabular-nums text-muted-foreground">
                                    {p.romaneios}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums font-semibold text-amber-800 dark:text-amber-300">
                                    {formatQty(p.quantidade)}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {terceiros.length > 0 && (
        <Card>
          <CardContent className="pt-4 space-y-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Filter className="h-4 w-4 text-muted-foreground" />
              Filtros
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label className="text-xs">Terceiro</Label>
                <SearchableSelect
                  value={filtroTerceiroId}
                  onValueChange={(v) => {
                    setFiltroTerceiroId(v || "all");
                    setFiltroRomaneioKey("all");
                  }}
                  options={terceiroFiltroOptions}
                  placeholder="Todos os terceiros"
                  searchPlaceholder="Buscar terceiro…"
                  emptyHint="Nenhum terceiro"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Romaneio</Label>
                <SearchableSelect
                  value={filtroRomaneioKey}
                  onValueChange={(v) => setFiltroRomaneioKey(v || "all")}
                  options={romaneioFiltroSelectOptions}
                  placeholder="Todos os romaneios"
                  searchPlaceholder="Nº do romaneio…"
                  emptyHint="Nenhum romaneio"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Retornos de</Label>
                <Input type="date" value={periodoInicio} onChange={(e) => setPeriodoInicio(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Até</Label>
                <Input type="date" value={periodoFim} onChange={(e) => setPeriodoFim(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={aplicarSemanaAtual}>
                <CalendarRange className="h-3.5 w-3.5" />
                Esta semana
              </Button>
              <Button type="button" size="sm" className="gap-1.5" onClick={buscarPeriodo} disabled={periodoLoading}>
                {periodoLoading ? "Buscando…" : "Buscar retornos do período"}
              </Button>
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none ml-auto">
                <Checkbox checked={ocultarVazios} onCheckedChange={(c) => setOcultarVazios(c === true)} />
                Ocultar sem romaneio
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                <Checkbox checked={mostrarConcluidos} onCheckedChange={(c) => setMostrarConcluidos(c === true)} />
                Só concluídos
              </label>
            </div>

            {periodoBuscado && (
              <div className="rounded-xl border bg-muted/20 p-3 space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <div className="text-xs text-muted-foreground">
                      Retornos de {formatDateBr(periodoInicio)} a {formatDateBr(periodoFim)}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-4">
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Peças retornadas</div>
                        <div className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatQty(periodoResumo?.quantidade || 0)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">A pagar (MO)</div>
                        <div className="text-xl font-bold tabular-nums">
                          {formatMoney(periodoResumo?.valor_mao_obra_total || 0)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {(periodoResumo?.por_terceiro || []).length > 0 ? (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {(periodoResumo?.por_terceiro || []).map((t) => (
                      <div
                        key={`${t.terceiro_id ?? t.terceiro_nome}`}
                        className="rounded-lg border bg-background px-3 py-2.5 space-y-1"
                      >
                        <div className="font-medium text-sm truncate uppercase">{t.terceiro_nome}</div>
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>Retornou {formatQty(t.quantidade)}</span>
                          <span className="font-semibold text-foreground tabular-nums">
                            {formatMoney(t.valor_mao_obra_total)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Nenhum retorno neste período com os filtros atuais.</p>
                )}

                {periodoItens.length > 0 && (
                  <div className="rounded-lg border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Data</TableHead>
                          <TableHead>Terceiro</TableHead>
                          <TableHead>Romaneio</TableHead>
                          <TableHead>Produto</TableHead>
                          <TableHead className="text-right">Qtd</TableHead>
                          <TableHead className="text-right">A pagar</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {periodoItens.slice(0, 40).map((h) => (
                          <TableRow key={h.id}>
                            <TableCell className="whitespace-nowrap">{formatDateBr(h.data_retorno)}</TableCell>
                            <TableCell className="max-w-[120px] truncate">{h.terceiro_nome}</TableCell>
                            <TableCell className="whitespace-nowrap">
                              {h.numero_venda_fornecedor
                                ? `Nº ${h.numero_venda_fornecedor}`
                                : h.compra_id != null
                                  ? `#${h.compra_id}`
                                  : "—"}
                            </TableCell>
                            <TableCell className="max-w-[180px] truncate">{h.produto_nome}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatQty(h.quantidade)}</TableCell>
                            <TableCell className="text-right tabular-nums font-medium">
                              {formatMoney(h.valor_mao_obra_total ?? (h.valor_mao_obra || 0) * h.quantidade)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {periodoItens.length > 40 && (
                      <p className="text-[11px] text-muted-foreground px-3 py-2">
                        Mostrando 40 de {periodoItens.length}. Abra o Histórico para ver tudo.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {terceiros.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Cadastre em{" "}
            <Link to="/cadastro" className="underline underline-offset-2 text-foreground">
              Cadastro → Fornecedores
            </Link>{" "}
            e marque <strong>É terceiro</strong>.
          </CardContent>
        </Card>
      ) : loadingBoard && Object.keys(detalhes).length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-12">Carregando…</p>
      ) : colunas.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground space-y-3">
            <p>Nenhum terceiro encontrado com esses filtros.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                onClick={() => {
                  setFiltroTerceiroId("all");
                  setFiltroRomaneioKey("all");
                  setOcultarVazios(false);
                  setMostrarConcluidos(false);
                }}
                variant="outline"
                size="sm"
              >
                Limpar filtros
              </Button>
              <Button type="button" onClick={abrirAddRomaneioLivre} size="sm" className="gap-1">
                <Plus className="h-3.5 w-3.5" />
                Adicionar romaneio
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="w-full">
          <div
            className={cn(
              "grid gap-4 min-h-[420px] w-full",
              colunas.length <= 1 && "grid-cols-1",
              colunas.length === 2 && "grid-cols-1 sm:grid-cols-2",
              colunas.length === 3 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
              colunas.length >= 4 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            )}
          >
            {colunas.map((col) => {
              const f = col.detalhe?.fechamento;
              return (
                <section
                  key={col.id}
                  className="min-w-0 w-full flex flex-col rounded-xl border bg-card shadow-sm"
                >
                  <header className="sticky top-0 z-[1] rounded-t-xl border-b bg-gradient-to-b from-muted/70 to-muted/40 px-3 py-3 space-y-2 backdrop-blur-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <div className="rounded-lg bg-background border p-1.5 text-primary shrink-0">
                          <Factory className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="font-semibold tracking-tight truncate text-base uppercase">
                            {col.nome}
                          </h2>
                          <p className="text-[11px] text-muted-foreground">
                            {col.temAberto
                              ? `${col.abertos.length} romaneio(s) em aberto`
                              : col.temAlgo
                                ? "Tudo concluído"
                                : "Sem romaneios"}
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-8 shrink-0 gap-1"
                        onClick={() => abrirAddRomaneio(col.id)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Romaneio
                      </Button>
                    </div>
                    {f && (f.qtd_enviada > 0 || f.qtd_pendente > 0) && (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-2 gap-2">
                          <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.09] px-3 py-2.5">
                            <div className="text-[11px] font-medium text-amber-900/85 dark:text-amber-200/90">
                              Estocado terceiro
                            </div>
                            <div className="text-2xl font-bold tabular-nums text-amber-800 dark:text-amber-300 leading-none mt-1">
                              {formatQty(f.qtd_pendente)}
                            </div>
                          </div>
                          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.09] px-3 py-2.5">
                            <div className="text-[11px] font-medium text-emerald-900/85 dark:text-emerald-200/90">
                              Retornou
                            </div>
                            <div className="text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400 leading-none mt-1">
                              {formatQty(f.qtd_retornada)}
                            </div>
                          </div>
                        </div>
                        <div className="flex justify-between text-[10px] text-muted-foreground px-0.5">
                          <span>Enviado {formatQty(f.qtd_enviada)}</span>
                          <span>MO pend. {formatMoney(f.total_mao_obra_pendente ?? 0)}</span>
                        </div>
                      </div>
                    )}
                  </header>

                  <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-muted/10">
                    {col.abertos.length === 0 && col.concluidos.length === 0 && (
                      <p className="text-xs text-muted-foreground text-center py-8">
                        Sem peças. Adicione um romaneio.
                      </p>
                    )}
                    {col.abertos.map((r) => renderRomaneioCompacto(col.id, r, false))}
                    {col.concluidos.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 uppercase tracking-wide">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Concluídos
                        </div>
                        {col.concluidos.map((r) => renderRomaneioCompacto(col.id, r, true))}
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Adicionar romaneio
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
              {salvando ? "Salvando…" : "Adicionar ao terceiro"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={retornoOpen} onOpenChange={setRetornoOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Registrar retorno</DialogTitle>
          </DialogHeader>
          {retornoPeca && (
            <div className="space-y-3">
              <p className="text-sm">
                <span className="font-medium">{retornoPeca.produto_nome}</span>
                {retornoPeca.compra_id != null ? (
                  <span className="text-muted-foreground"> · romaneio #{retornoPeca.compra_id}</span>
                ) : null}
              </p>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.08] p-2.5">
                  <div className="text-xs text-amber-900/80 dark:text-amber-200/90">Estocado neste romaneio</div>
                  <div className="text-lg font-bold tabular-nums text-amber-800 dark:text-amber-300">
                    {formatQty(retornoPeca.quantidade_no_terceiro)}
                  </div>
                </div>
                <div className="rounded-lg border p-2.5">
                  <div className="text-xs text-muted-foreground">Mesmo produto em outros</div>
                  <div className="text-lg font-bold tabular-nums">
                    {formatQty(disponivelMesmoProdutoOutros)}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Quantidade que está retornando agora</Label>
                <Input
                  value={retornoQtd}
                  onChange={(e) => setRetornoQtd(e.target.value)}
                  inputMode="numeric"
                  className="h-11 text-base"
                  autoFocus
                />
              </div>
              {avisoRetorno && (
                <div
                  className={cn(
                    "flex gap-2 rounded-md border p-3 text-sm",
                    avisoRetorno.tipo === "excede"
                      ? "border-destructive/40 bg-destructive/5 text-destructive"
                      : "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                  )}
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <p>{avisoRetorno.texto}</p>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRetornoOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" onClick={confirmarRetorno} disabled={acaoId != null}>
              Confirmar retorno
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

      <Dialog open={rapidoOpen} onOpenChange={setRapidoOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PackagePlus className="h-5 w-5 text-primary" />
              Registrar retorno
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Anote o retorno sem navegar nas colunas: escolha o romaneio, o produto e a quantidade.
            </p>

            {pecasPendentes.length === 0 ? (
              <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                Não há peças pendentes no momento.
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label>Terceiro</Label>
                  <SearchableSelect
                    value={rapidoTerceiroId}
                    onValueChange={(v) => {
                      setRapidoTerceiroId(v);
                      setRapidoRomaneioKey("");
                      setRapidoPecaId("");
                      setRapidoQtd("");
                    }}
                    options={rapidoTerceiroOptions}
                    placeholder="Selecionar terceiro…"
                    searchPlaceholder="Pesquisar terceiro…"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Romaneio</Label>
                  <SearchableSelect
                    value={rapidoRomaneioKey}
                    onValueChange={(v) => {
                      setRapidoRomaneioKey(v);
                      setRapidoPecaId("");
                      setRapidoQtd("");
                    }}
                    options={rapidoRomaneioOptions}
                    placeholder={rapidoTerceiroId ? "Selecionar romaneio…" : "Escolha o terceiro primeiro"}
                    searchPlaceholder="Nº do romaneio…"
                    disabled={!rapidoTerceiroId}
                    emptyHint="Nenhum romaneio pendente neste terceiro"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Produto</Label>
                  <SearchableSelect
                    value={rapidoPecaId}
                    onValueChange={(v) => {
                      setRapidoPecaId(v);
                      const peca = pecasPendentes.find((p) => String(p.peca_id) === v);
                      setRapidoQtd(peca ? String(peca.quantidade_no_terceiro) : "");
                    }}
                    options={rapidoProdutoOptions}
                    placeholder={rapidoRomaneioKey ? "Selecionar produto…" : "Escolha o romaneio primeiro"}
                    searchPlaceholder="Produto…"
                    disabled={!rapidoRomaneioKey}
                    emptyHint="Nenhum produto pendente neste romaneio"
                  />
                </div>

                {rapidoPecaSel && (
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.07] px-3 py-2.5 text-sm space-y-1">
                    <div className="flex justify-between gap-2">
                      <span className="text-amber-900/85 dark:text-amber-200/90">Estocado terceiro</span>
                      <span className="font-bold tabular-nums text-amber-800 dark:text-amber-300 text-base">
                        {formatQty(rapidoPecaSel.quantidade_no_terceiro)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                      <span>Já retornou deste item</span>
                      <span className="tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                        {formatQty(rapidoPecaSel.quantidade_retornada)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Quantidade retornada agora</Label>
                    <Input
                      value={rapidoQtd}
                      onChange={(e) => setRapidoQtd(e.target.value)}
                      inputMode="numeric"
                      placeholder="0"
                      className="h-11 text-base"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Data do retorno</Label>
                    <Input
                      type="date"
                      value={rapidoData}
                      onChange={(e) => setRapidoData(e.target.value || getTodayLocalISO())}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Observação (opcional)</Label>
                  <Input
                    value={rapidoObs}
                    onChange={(e) => setRapidoObs(e.target.value)}
                    placeholder="Ex.: parcial da manhã, conferido…"
                    maxLength={255}
                  />
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRapidoOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={confirmarRapido}
              disabled={rapidoSalvando || !rapidoPecaSel || pecasPendentes.length === 0}
              className="gap-1.5"
            >
              <PackageCheck className="h-4 w-4" />
              {rapidoSalvando ? "Salvando…" : "Registrar retorno"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Sheet open={historicoOpen} onOpenChange={setHistoricoOpen}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <History className="h-5 w-5" />
              Histórico de retornos
            </SheetTitle>
            <SheetDescription>
              Usa o período e os filtros da tela. Mostra quantidade e valor de MO a pagar.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-3 pb-6">
            {historicoResumo && (
              <div className="rounded-lg border bg-muted/30 px-3 py-2.5 grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Retornou</div>
                  <div className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatQty(historicoResumo.quantidade)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">A pagar</div>
                  <div className="font-bold tabular-nums">
                    {formatMoney(historicoResumo.valor_mao_obra_total)}
                  </div>
                </div>
              </div>
            )}
            <div className="flex justify-end">
              <Button type="button" variant="outline" size="sm" onClick={carregarHistorico} disabled={historicoLoading}>
                Atualizar
              </Button>
            </div>
            {historicoLoading ? (
              <p className="text-sm text-muted-foreground text-center py-10">Carregando…</p>
            ) : historico.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                Nenhuma anotação no período/filtros. Use <strong>Registrar retorno</strong> ou ajuste as datas.
              </div>
            ) : (
              <ol className="relative space-y-0 border-l border-border/70 ml-2">
                {historico.map((h) => (
                  <li key={h.id} className="relative pl-5 pb-5 last:pb-0">
                    <span className="absolute -left-1.5 top-1.5 h-3 w-3 rounded-full border-2 border-background bg-emerald-500" />
                    <div className="rounded-xl border bg-card p-3 space-y-1.5 shadow-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-sm truncate">{h.produto_nome || "Produto"}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {h.terceiro_nome}
                            {h.numero_venda_fornecedor
                              ? ` · Nº ${h.numero_venda_fornecedor}`
                              : h.compra_id != null
                                ? ` · compra #${h.compra_id}`
                                : ""}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                            +{formatQty(h.quantidade)}
                          </div>
                          <div className="text-[11px] font-semibold tabular-nums">
                            {formatMoney(h.valor_mao_obra_total ?? (h.valor_mao_obra || 0) * h.quantidade)}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span>Anotado {formatDateTimeBr(h.criado_em)}</span>
                        <span>Retorno {formatDateBr(h.data_retorno)}</span>
                        {h.usuario_nome ? <span>{h.usuario_nome}</span> : null}
                      </div>
                      {h.observacao ? (
                        <p className="text-xs text-muted-foreground border-t pt-1.5">{h.observacao}</p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
