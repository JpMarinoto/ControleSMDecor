import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { retornoConferenciaSeguro } from "../lib/conferenciaRetorno";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "../components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "../components/ui/command";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/ui/collapsible";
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
  TrendingUp,
  Plus,
  Trash2,
  Copy,
  Pencil,
  Check,
  X,
  Printer,
  Calendar,
  Hash,
  Package,
  Ban,
  ChevronsUpDown,
  Search,
  PanelRightOpen,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { SearchableSelect } from "../components/SearchableSelect";
import { CadastroRapidoItemDialog } from "../components/CadastroRapidoItemDialog";

function clienteSearchText(c: {
  nome?: string;
  cpf?: string;
  cnpj?: string;
  telefone?: string;
}): string {
  return [c.nome, c.cpf, c.cnpj, c.telefone].filter(Boolean).join(" ");
}

function produtoRotulo(p: { nome?: string; id?: number | string }, nomesDuplicados?: Set<string>): string {
  const base = String(p.nome ?? "").trim() || (p.id != null ? `Produto #${p.id}` : "Produto");
  if (nomesDuplicados && nomesDuplicados.has(base.toLowerCase()) && p.id != null) {
    return `${base} (#${p.id})`;
  }
  return base;
}

import {
  formatDateOnly,
  parseDateOnlyToTime,
  parseLancamentoToTime,
  getTodayLocalISO,
  formatCurrencyBrl,
  formatDecimalInput,
  parsePrecoDecimal,
  parseQtdInteira,
} from "../lib/format";

function precoUniProdutoVenda(p: {
  preco_venda?: number | string | null;
  precoInicial?: number | string | null;
} | null | undefined): string {
  if (!p) return "";
  const preco = p.preco_venda ?? p.precoInicial;
  if (preco == null || preco === "") return "";
  const n = parsePrecoDecimal(preco);
  return Number.isFinite(n) ? formatDecimalInput(n) : String(preco);
}
import { useAuth } from "../contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "../components/ui/dialog";
import { Checkbox } from "../components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { empresa, empresaEnderecoLinha, empresaDocumento } from "../data/empresa";
import { resolvePrintLogoDataUrl } from "../lib/printLogo";
import { SimpleConfirmDialog, ConfirmacaoComSenhaDialog } from "../components/ConfirmacaoDialog";
import { DocumentPrintPreview } from "../components/DocumentPrintPreview";

interface ItemVenda {
  id: number;
  produto: number;
  produto_nome?: string;
  quantidade: number;
  preco_unitario: number;
}

interface NovoItemVendaForm {
  id: string;
  produtoId: string;
  quantidade: string;
  precoUnitario: string;
}

interface Venda {
  id: string | number;
  cliente: number;
  clienteNome: string;
  total: number;
  data: string;
  data_lancamento?: string;
  cancelada?: boolean;
  observacao?: string;
  itens?: ItemVenda[];
}

export function Venda() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const retornoConferenciaRef = useRef<string | null>(null);
  const [vendas, setVendas] = useState<Venda[]>([]);
  const [produtos, setProdutos] = useState<any[]>([]);
  const [clientes, setClientes] = useState<any[]>([]);
  const [detailVenda, setDetailVenda] = useState<Venda | null>(null);
  const [detailAdding, setDetailAdding] = useState(false);
  const [addItemProdutoId, setAddItemProdutoId] = useState("");
  const [addItemPickerOpen, setAddItemPickerOpen] = useState(false);
  const [addItemPickerQuery, setAddItemPickerQuery] = useState("");
  const [addItemPickerExpanded, setAddItemPickerExpanded] = useState<Set<string>>(new Set());
  const [addItemQuantidade, setAddItemQuantidade] = useState("1");
  const [addItemPreco, setAddItemPreco] = useState("");

  const [itensForm, setItensForm] = useState<NovoItemVendaForm[]>([]);

  const [clienteId, setClienteId] = useState("");
  const [produtoId, setProdutoId] = useState("");
  const [produtoPickerOpen, setProdutoPickerOpen] = useState(false);
  const [produtoPickerQuery, setProdutoPickerQuery] = useState("");
  const [produtoPickerExpanded, setProdutoPickerExpanded] = useState<Set<string>>(new Set());
  const [precoUnitario, setPrecoUnitario] = useState("");
  const [quantidade, setQuantidade] = useState("");
  const [formaPagamento, setFormaPagamento] = useState("");
  const [data, setData] = useState(getTodayLocalISO());
  const [observacaoNova, setObservacaoNova] = useState("");
  const [cadastroRapidoOpen, setCadastroRapidoOpen] = useState(false);
  const [cadastroRapidoOrigem, setCadastroRapidoOrigem] = useState<"nova" | "detalhe">("nova");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editQtd, setEditQtd] = useState("");
  const [editPreco, setEditPreco] = useState("");
  const [editingVendaItemId, setEditingVendaItemId] = useState<number | null>(null);
  const [editVendaQtd, setEditVendaQtd] = useState("");
  const [editVendaPreco, setEditVendaPreco] = useState("");
  const [savingVendaItem, setSavingVendaItem] = useState(false);
  const [searchCliente, setSearchCliente] = useState("");
  const [searchItem, setSearchItem] = useState("");
  const [searchData, setSearchData] = useState("");
  const [searchNumero, setSearchNumero] = useState("");
  const [copiarConfirmOpen, setCopiarConfirmOpen] = useState(false);

  const norm = (s: unknown) =>
    String(s ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .trim();
  const [simpleConfirm, setSimpleConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel?: string;
    onConfirm: () => void;
  } | null>(null);
  const [excluirVendaOpen, setExcluirVendaOpen] = useState(false);
  const [printPreview, setPrintPreview] = useState<{
    html: string;
    titulo: string;
    downloadBaseName: string;
  } | null>(null);
  /** Impressão da venda: com ou sem colunas de preço/total (via do cliente). */
  const [vendaImpressaoComValores, setVendaImpressaoComValores] = useState(false);
  const [editDetailDataVenda, setEditDetailDataVenda] = useState("");
  const { user } = useAuth();
  const isChefe = user?.is_chefe === true;
  useEffect(() => {
    if (detailVenda?.data) setEditDetailDataVenda(String(detailVenda.data).slice(0, 10));
  }, [detailVenda?.id, detailVenda?.data]);

  const getEmpresaHeaderHtml = (logoDataUrl: string | null) => {
    const doc = empresaDocumento();
    const endereco = empresaEnderecoLinha();
    const contatos = [empresa.telefone, empresa.email, empresa.site].filter(Boolean).join(" • ");
    const logoBlock = logoDataUrl
      ? `<div class="os-logo"><img src="${logoDataUrl}" alt="" /></div>`
      : "";
    return `
      <div class="os-header">
        ${logoBlock}
        <div class="empresa-block">
          <div class="empresa-nome">${empresa.nome || "Empresa"}</div>
          ${empresa.nomeFantasia && empresa.nomeFantasia !== (empresa.nome || "") ? `<div class="empresa-fantasia">${empresa.nomeFantasia}</div>` : ""}
          <div class="empresa-docs">
            ${doc ? `<span>${doc}</span>` : ""}
            ${empresa.ie ? `<span>IE: ${empresa.ie}</span>` : ""}
          </div>
          ${endereco ? `<div class="empresa-endereco">${endereco}</div>` : ""}
          ${contatos ? `<div class="empresa-contato">${contatos}</div>` : ""}
        </div>
      </div>`;
  };

  useEffect(() => {
    loadData();
  }, []);

  /** Recarrega produtos para não usar preço global em cache. */
  const recarregarProdutos = async () => {
    const list = await api.getProdutos().catch(() => null);
    if (Array.isArray(list)) {
      setProdutos(list);
      return list;
    }
    return produtos;
  };

  /**
   * Preço da venda:
   * 1) preço específico do cliente (Cadastro no detalhe do cliente), se existir
   * 2) senão, preço global do produto
   * (não usa histórico de vendas antigas)
   */
  const aplicarPrecoUniVenda = async (pid: string, cliente?: string) => {
    if (!pid) {
      setPrecoUnitario("");
      return;
    }
    const list = await recarregarProdutos();
    const prod = list.find((p: any) => String(p.id) === pid);
    setPrecoUnitario(precoUniProdutoVenda(prod));
    const cid = cliente ?? clienteId;
    if (!cid) return;
    try {
      const preco = await api.getUltimoPrecoClienteProduto(cid, pid);
      if (preco != null && Number(preco) > 0) {
        setPrecoUnitario(String(preco));
      }
    } catch {
      /* mantém preço global */
    }
  };

  const selecionarProdutoVenda = (pid: string) => {
    setProdutoId(pid);
    void aplicarPrecoUniVenda(pid);
  };

  const aplicarAddItemPrecoVenda = async (pid: string) => {
    if (!pid) {
      setAddItemPreco("");
      return;
    }
    const list = await recarregarProdutos();
    const prod = list.find((p: any) => String(p.id) === pid);
    setAddItemPreco(precoUniProdutoVenda(prod));
    const clienteVenda = detailVenda?.cliente;
    if (!clienteVenda) return;
    try {
      const preco = await api.getUltimoPrecoClienteProduto(String(clienteVenda), pid);
      if (preco != null && Number(preco) > 0) {
        setAddItemPreco(String(preco));
      }
    } catch {
      /* mantém preço global */
    }
  };


  const abrirCadastroRapidoProduto = (origem: "nova" | "detalhe") => {
    setCadastroRapidoOrigem(origem);
    setCadastroRapidoOpen(true);
  };

  const handleProdutoCriadoRapido = async (created: Record<string, unknown>) => {
    const list = await api.getProdutos().catch(() => []);
    const all = Array.isArray(list) ? list : [];
    setProdutos(all);
    const id = String(created.id);
    if (cadastroRapidoOrigem === "detalhe") {
      setAddItemProdutoId(id);
      if (isChefe) void aplicarAddItemPrecoVenda(id);
    } else {
      selecionarProdutoVenda(id);
    }
  };

  // Ao trocar cliente ou produto, aplica preço específico do cliente (ou o global)
  useEffect(() => {
    if (!produtoId) {
      setPrecoUnitario("");
      return;
    }
    void aplicarPrecoUniVenda(produtoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só reage a troca de cliente/produto
  }, [produtoId, clienteId]);

  const loadData = async () => {
    try {
      const [vendasRes, clientesRes, produtosRes] = await Promise.all([
        api.getVendas().catch(() => []),
        api.getClientes().catch(() => []),
        api.getProdutos().catch(() => []),
      ]);
      setVendas(
        Array.isArray(vendasRes)
          ? vendasRes.map((v: any) => ({
              id: v.id,
              cliente: v.cliente,
              clienteNome: v.clienteNome || "",
              total: Number(v.total) || 0,
              data: v.data || "",
              data_lancamento: v.data_lancamento || "",
              cancelada: v.cancelada === true,
              observacao: typeof v.observacao === "string" ? v.observacao : "",
              itens: v.itens || [],
            }))
          : []
      );
      setClientes(Array.isArray(clientesRes) ? clientesRes : []);
      setProdutos(Array.isArray(produtosRes) ? produtosRes : []);
    } catch {
      toast.error("Erro ao carregar dados");
    }
  };

  const openDetail = async (v: Venda) => {
    try {
      const d = await api.getVendaDetalhe(String(v.id));
      const raw = d as Record<string, unknown> | null;
      setDetailVenda(
        raw && typeof raw === "object"
          ? { ...d, cancelada: raw.cancelada === true }
          : d
      );
      setAddItemProdutoId("");
      setAddItemQuantidade("1");
       setAddItemPreco("");
    } catch {
      toast.error("Erro ao carregar detalhe da venda");
    }
  };

  const fecharDetalheVenda = () => {
    setDetailVenda(null);
    const retorno = retornoConferenciaRef.current;
    retornoConferenciaRef.current = null;
    if (retorno) navigate(retorno);
  };

  useEffect(() => {
    const id = searchParams.get("venda");
    if (!id) return;
    const retorno = retornoConferenciaSeguro(searchParams.get("retorno"));
    if (retorno) retornoConferenciaRef.current = retorno;
    void openDetail({ id: Number(id) } as Venda);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("venda");
        next.delete("retorno");
        return next;
      },
      { replace: true }
    );
    // Abre uma vez por clique no atalho (?venda=).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const salvarDataVendaNoDetalhe = () => {
    if (!detailVenda || detailVenda.cancelada) return;
    const trimmed = (editDetailDataVenda || "").trim().slice(0, 10);
    if (trimmed.length < 10) {
      toast.error("Informe a data da venda");
      return;
    }
    if (trimmed === String(detailVenda.data || "").slice(0, 10)) {
      toast.info("Data já é esta.");
      return;
    }
    setSimpleConfirm({
      title: "Alterar data da venda",
      description:
        "A data da operação será atualizada. A data de lançamento (quando foi salvo no sistema) não muda.",
      confirmLabel: "Confirmar",
      onConfirm: () => {
        void (async () => {
          try {
            const raw = await api.patchVenda(String(detailVenda.id), { data: trimmed });
            const u = raw as Record<string, unknown>;
            const next: Venda =
              raw && typeof raw === "object"
                ? {
                    ...(raw as unknown as Venda),
                    cancelada: u.cancelada === true,
                    clienteNome: (u.clienteNome as string) || detailVenda.clienteNome,
                    data: (u.data as string) || trimmed,
                    data_lancamento: (u.data_lancamento as string) || detailVenda.data_lancamento,
                    itens: (u.itens as ItemVenda[]) || detailVenda.itens,
                  }
                : detailVenda;
            setDetailVenda(next);
            setVendas((prev) =>
              prev.map((x) =>
                String(x.id) === String(detailVenda.id)
                  ? { ...x, data: next.data || trimmed, data_lancamento: next.data_lancamento }
                  : x
              )
            );
            toast.success("Data da venda atualizada");
            setSimpleConfirm(null);
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : "Erro ao atualizar data";
            toast.error(msg);
            setSimpleConfirm(null);
          }
        })();
      },
    });
  };

  const handleCopiarVenda = async () => {
    if (!detailVenda) return;
    setCopiarConfirmOpen(false);
    try {
      await api.copiarVenda(String(detailVenda.id));
      toast.success("Venda copiada com sucesso");
      await loadData();
      fecharDetalheVenda();
    } catch {
      toast.error("Erro ao copiar venda");
    }
  };

  const copiarItemNaLista = (id: string) => {
    const item = itensForm.find((i) => i.id === id);
    if (!item) return;
    setItensForm((prev) => [...prev, { ...item, id: `${Date.now()}-${prev.length}` }]);
    toast.success("Item duplicado na lista");
  };

  const iniciarEdicaoItem = (item: NovoItemVendaForm) => {
    setEditingItemId(item.id);
    setEditQtd(item.quantidade);
    setEditPreco(item.precoUnitario);
  };

  const salvarEdicaoItem = () => {
    if (!editingItemId) return;
    const qtd = parseQtdInteira(editQtd);
    if (qtd === null) {
      toast.error("Quantidade deve ser válida");
      return;
    }
    const precoStr = editPreco.trim();
    const preco = parsePrecoDecimal(precoStr);
    if (!precoStr || isNaN(preco) || preco <= 0) {
      toast.error("Informe um preço unitário válido");
      return;
    }
    setItensForm((prev) =>
      prev.map((i) =>
        i.id === editingItemId
          ? { ...i, quantidade: String(qtd), precoUnitario: formatDecimalInput(preco) }
          : i
      )
    );
    setEditingItemId(null);
    setEditQtd("");
    setEditPreco("");
    toast.success("Item atualizado");
  };

  const cancelarEdicaoItem = () => {
    setEditingItemId(null);
    setEditQtd("");
    setEditPreco("");
  };

  const iniciarEdicaoItemVenda = (item: any) => {
    setEditingVendaItemId(item.id);
    setEditVendaQtd(String(item.quantidade ?? ""));
    setEditVendaPreco(formatDecimalInput(Number(item.preco_unitario ?? 0)));
  };

  const cancelarEdicaoItemVenda = () => {
    setEditingVendaItemId(null);
    setEditVendaQtd("");
    setEditVendaPreco("");
  };

  const salvarEdicaoItemVenda = () => {
    if (!detailVenda || detailVenda.cancelada) {
      toast.error(detailVenda?.cancelada ? "Esta venda está cancelada." : "");
      return;
    }
    if (!editingVendaItemId) return;
    const qtd = parseQtdInteira(editVendaQtd);
    const preco = parsePrecoDecimal(editVendaPreco);
    if (qtd === null) {
      toast.error("Quantidade inválida");
      return;
    }
    if (isNaN(preco) || preco < 0) {
      toast.error("Preço inválido");
      return;
    }
    const vendaId = String(detailVenda.id);
    const itemPk = editingVendaItemId;
    setSimpleConfirm({
      title: "Salvar alterações no item",
      description: "Confirma atualizar quantidade e preço deste item na venda?",
      confirmLabel: "Salvar",
      onConfirm: () => {
        void (async () => {
          setSavingVendaItem(true);
          try {
            const updated = await api.updateItemVenda(vendaId, itemPk, {
              quantidade: qtd,
              preco_unitario: preco,
            });
            setDetailVenda(updated);
            await loadData();
            toast.success("Item atualizado");
            cancelarEdicaoItemVenda();
          } catch (e: any) {
            toast.error(e?.message || "Erro ao atualizar item");
          } finally {
            setSavingVendaItem(false);
          }
        })();
      },
    });
  };

  const slugNomeArquivo = (nome: string) =>
    nome
      .replace(/[/\\?%*:|"<>]/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 72) || "cliente";

  const imprimirVenda = async (venda: Venda) => {
    const mostrarValoresNaFolha = vendaImpressaoComValores;
    const logoDataUrl = await resolvePrintLogoDataUrl();
    const empresaHeader = getEmpresaHeaderHtml(logoDataUrl);
    const escHtml = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const dataFormatada = formatDateOnly(venda.data);
    const usuarioNome =
      (user as any)?.first_name ||
      (user as any)?.username ||
      (user as any)?.email ||
      "";
    const toNum = (v: unknown): number => {
      if (typeof v === "number") return isNaN(v) ? 0 : v;
      if (typeof v === "string") {
        const n = Number(v.replace(",", "."));
        return isNaN(n) ? 0 : n;
      }
      if (v == null) return 0;
      const n = Number(v as any);
      return isNaN(n) ? 0 : n;
    };
    const clienteInfo = clientes.find((c: any) => c.id === venda.cliente);
    const clienteDoc = clienteInfo?.cpf || clienteInfo?.cnpj || "";
    const clienteTelefone = clienteInfo?.telefone || "";
    const itens = Array.isArray(venda.itens) ? venda.itens : [];
    const totalCalculadoVenda = itens.reduce((s, i) => {
      const totalItem =
        toNum((i as any).total_item) ||
        toNum((i as any).total) ||
        toNum((i as any).preco_unitario) * toNum((i as any).quantidade);
      return s + totalItem;
    }, 0);
    const totalVenda = toNum((venda as any).total) > 0 ? toNum((venda as any).total) : totalCalculadoVenda;
    const obsRaw = (venda.observacao || "").trim();

    const itensRows = itens
      .map((i) => {
        const nomeProd = ((i as any).produto_nome || "").trim() || "—";
        const precoUnit =
          toNum((i as any).preco_unitario) || toNum((i as any).precoUnitario) || 0;
        const qtd = toNum((i as any).quantidade);
        const totalItem =
          toNum((i as any).total_item) || toNum((i as any).total) || (precoUnit * qtd);
        if (mostrarValoresNaFolha) {
          return `<tr>
            <td>${nomeProd}</td>
            <td class="num">${qtd}</td>
            <td class="num">${formatCurrencyBrl(precoUnit)}</td>
            <td class="num">${formatCurrencyBrl(totalItem)}</td>
          </tr>`;
        }
        return `<tr>
          <td>${nomeProd}</td>
          <td class="num">${qtd}</td>
        </tr>`;
      })
      .join("");
    const numeroVenda = venda.id != null ? String(venda.id) : "";
    const conteudoVia = (viaLabel: string) => `
      <div class="doc">
        <div class="via">${viaLabel}</div>
        ${empresaHeader}
        <div class="doc-title">
          <h1>VENDA</h1>
          <div class="sub">Nº ${numeroVenda || "-"} — ${dataFormatada}</div>
        </div>

        <div class="info">
          <div><strong>Cliente:</strong> ${venda.clienteNome}</div>
          ${clienteDoc ? `<div><strong>Doc:</strong> ${clienteDoc}</div>` : ""}
          ${clienteTelefone ? `<div><strong>Telefone:</strong> ${clienteTelefone}</div>` : ""}
          <div><strong>Lançado por:</strong> ${usuarioNome || "-"}</div>
        </div>
        ${obsRaw ? `<div class="info" style="grid-column:1/-1;"><strong>Observação:</strong> ${escHtml(obsRaw)}</div>` : ""}

        <div class="tabela-itens">
          <table>
            <thead>
              ${
                mostrarValoresNaFolha
                  ? `<tr>
                       <th style="width: 46%;">Produto</th>
                       <th class="num" style="width: 18%;">Qtd</th>
                       <th class="num" style="width: 18%;">Vlr unitário</th>
                       <th class="num" style="width: 18%;">Total</th>
                     </tr>`
                  : `<tr>
                       <th style="width: 70%;">Produto</th>
                       <th class="num" style="width: 30%;">Qtd</th>
                     </tr>`
              }
            </thead>
            <tbody>
              ${itensRows}
            </tbody>
          </table>
          ${mostrarValoresNaFolha ? `<div class="total-venda"><strong>Total da venda: ${formatCurrencyBrl(totalVenda)}</strong></div>` : ""}
        </div>

        <div class="assinatura">
          <div class="assinatura-linha"></div>
          <div class="assinatura-texto">Assinatura do cliente</div>
        </div>
      </div>
    `;

    const docTitleEsc = escHtml(`Venda ${numeroVenda || "?"} — ${venda.clienteNome || ""}`.trim());
    const html = `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8"><title>${docTitleEsc}</title>
    <style>
      @page { size: A4; margin: 0; }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; }
      body { font-family: 'Segoe UI', system-ui, sans-serif; font-size: 11.5px; color: #111827; line-height: 1.25; background: #ffffff; }
      .folha { position: relative; width: 210mm; height: 297mm; margin: 0 auto; }
      .folha::after {
        content: "";
        position: absolute;
        left: 6%;
        right: 6%;
        top: 50%;
        border-top: 1px dashed rgba(148, 163, 184, 0.35);
        transform: translateY(-50%);
      }
      .folha::before {
        content: "";
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: 20px;
        height: 1px;
        background: rgba(148, 163, 184, 0.25);
      }
      .grid { display: grid; grid-template-rows: 1fr 1fr; height: 100%; }
      .via-bloco { height: 148.5mm; padding: 7mm; }
      .doc { width: 100%; height: 100%; background: #ffffff; border-radius: 8px; border: 1px solid #e5e7eb; padding: 10px 10px 8px; display: flex; flex-direction: column; }
      .via { font-size: 10.5px; color: #6b7280; letter-spacing: 0.12em; text-transform: uppercase; margin-bottom: 4px; }
      .os-header{display:flex;gap:8px;align-items:center;margin-bottom:6px}
      .os-logo img{max-height:38px;max-width:38px;object-fit:contain}
      .empresa-block { font-size: 10px; }
      .empresa-nome { font-size: 11px; font-weight: 700; color: #111827; letter-spacing: 0.01em; line-height: 1.15; }
      .empresa-fantasia { font-size: 10px; color: #4b5563; margin-top: 1px; }
      .empresa-docs { font-size: 9.5px; color: #6b7280; margin-top: 2px; }
      .empresa-docs span + span::before { content: " | "; }
      .empresa-endereco { font-size: 9.5px; color: #6b7280; margin-top: 1px; }
      .empresa-contato { font-size: 9.5px; color: #6b7280; margin-top: 1px; }
      .doc-title { text-align: right; margin-bottom: 6px; }
      .doc-title h1 { margin: 0; font-size: 12px; letter-spacing: 0.14em; color: #111827; }
      .doc-title .sub { font-size: 9.5px; color: #6b7280; margin-top: 2px; }
      .info {
        background: #ffffff;
        border-radius: 8px;
        padding: 8px 10px;
        margin-bottom: 10px;
        font-size: 11px;
        border: 1px solid #e5e7eb;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 4px 10px;
      }
      .info strong { font-weight: 600; color: #374151; }
      .tabela-itens table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 10px; border-radius: 6px; overflow: hidden; }
      .tabela-itens th, .tabela-itens td { border: 1px solid #e5e7eb; padding: 5px 6px; text-align: left; }
      .tabela-itens th { background: #f3f4f6; font-weight: 700; color: #374151; }
      .tabela-itens .num { text-align: right; white-space: nowrap; }
      .total-venda { display:flex; justify-content:flex-end; margin-top:6px; font-size:11px; }
      .assinatura { margin-top: auto; padding-top: 8px; text-align: center; }
      .assinatura-linha { width: 55%; max-width: 220px; margin: 0 auto 4px; border-bottom: 2px solid #4b5563; height: 18px; }
      .assinatura-texto { font-size: 9.5px; color: #6b7280; }
      @media print {
        /* Força layout em P&B (sem fundos) */
        * { -webkit-print-color-adjust: economy; print-color-adjust: economy; }
        body { background: #ffffff !important; color: #000 !important; }
        .doc { border-color: #000 !important; }
        .info { border-color: #000 !important; }
        .tabela-itens th, .tabela-itens td { border-color: #000 !important; }
        .tabela-itens th { background: #fff !important; color: #000 !important; }
        .empresa-fantasia, .empresa-docs, .empresa-endereco, .empresa-contato, .doc-title .sub, .via, .assinatura-texto { color: #000 !important; }
        .folha::after { border-top-color: rgba(0, 0, 0, 0.12) !important; }
        .folha::before { background: rgba(0, 0, 0, 0.08) !important; }
      }
    </style>
  </head>
  <body>
    <div class="folha">
      <div class="grid">
        <div class="via-bloco">${conteudoVia("Via do cliente")}</div>
        <div class="via-bloco">${conteudoVia("Via da empresa")}</div>
      </div>
    </div>
  </body>
</html>`;
    const tituloPrev =
      `Venda #${numeroVenda || "?"} — ${venda.clienteNome || ""}${mostrarValoresNaFolha ? "" : " · só quantidades"}`.trim();
    void api
      .registrarImpressao({
        tipo: "venda",
        titulo: tituloPrev,
        html,
        meta: { venda_id: venda.id, cliente_id: venda.cliente, com_valores: mostrarValoresNaFolha },
      })
      .catch(() => {});
    const nomeSlug = slugNomeArquivo(venda.clienteNome || "cliente");
    setPrintPreview({
      html,
      titulo: tituloPrev,
      downloadBaseName: `${nomeSlug}-venda-${numeroVenda || "nova"}${mostrarValoresNaFolha ? "" : "-sem-valores"}`,
    });
  };

  const handleAddItemToVenda = async () => {
    if (!detailVenda || detailVenda.cancelada) {
      toast.error(detailVenda?.cancelada ? "Esta venda está cancelada." : "Abra uma venda válida");
      return;
    }
    if (!addItemProdutoId || !addItemQuantidade) {
      toast.error("Selecione produto e quantidade");
      return;
    }
    const qtd = parseQtdInteira(addItemQuantidade);
    if (qtd === null) {
      toast.error("Quantidade inválida");
      return;
    }

    let precoNumber: number;
    if (isChefe) {
      precoNumber = parsePrecoDecimal(addItemPreco);
      if (isNaN(precoNumber) || precoNumber <= 0) {
        toast.error("Informe o preço unitário do produto");
        return;
      }
    } else {
      try {
        const preco = await api.getUltimoPrecoClienteProduto(String(detailVenda.cliente), addItemProdutoId);
        if (preco != null && Number(preco) > 0) {
          precoNumber = Number(preco);
        } else {
          const list = await recarregarProdutos();
          const prod = list.find((p: any) => String(p.id) === addItemProdutoId);
          precoNumber = Number(prod?.preco_venda ?? prod?.precoInicial ?? 0) || 0;
        }
        if (precoNumber <= 0) {
          toast.error("Preço não disponível para este produto. Peça ao chefe para definir.");
          return;
        }
      } catch {
        toast.error("Erro ao obter preço do produto");
        return;
      }
    }

    const vendaId = String(detailVenda.id);
    const produtoNum = Number(addItemProdutoId);
    setSimpleConfirm({
      title: "Adicionar item à venda",
      description: "Confirma incluir este produto na venda atual?",
      onConfirm: () => {
        void (async () => {
          setDetailAdding(true);
          try {
            const updated = await api.addItemVenda(vendaId, {
              produto: produtoNum,
              quantidade: qtd,
              preco_unitario: precoNumber,
            });
            setDetailVenda(updated);
            await loadData();
            setAddItemProdutoId("");
            setAddItemQuantidade("1");
            setAddItemPreco("");
            toast.success("Item adicionado");
          } catch {
            toast.error("Erro ao adicionar item");
          } finally {
            setDetailAdding(false);
          }
        })();
      },
    });
  };

  const handleRemoveItem = (itemId: number) => {
    if (!detailVenda || detailVenda.cancelada) {
      toast.error(detailVenda?.cancelada ? "Esta venda está cancelada." : "");
      return;
    }
    const vendaId = String(detailVenda.id);
    setSimpleConfirm({
      title: "Remover item",
      description: "Confirma remover este item da venda? Esta alteração não pode ser desfeita pelo sistema.",
      confirmLabel: "Remover",
      onConfirm: () => {
        void (async () => {
          try {
            await api.removeItemVenda(vendaId, itemId);
            const updated = await api.getVendaDetalhe(vendaId);
            setDetailVenda(updated);
            await loadData();
            toast.success("Item removido");
          } catch {
            toast.error("Erro ao remover item");
          }
        })();
      },
    });
  };

  const produtoSelecionado = produtos.find((p: any) => String(p.id) === produtoId);

  const nomesProdutoDuplicados = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of produtos) {
      const n = String(p.nome ?? "").trim().toLowerCase();
      if (!n) continue;
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [n, c] of counts) {
      if (c > 1) dups.add(n);
    }
    return dups;
  }, [produtos]);

  const produtosAgrupados = useMemo(() => {
    const m = new Map<string, typeof produtos>();
    for (const p of produtos) {
      const raw = (p as { categoria_nome?: string }).categoria_nome;
      const label = raw && String(raw).trim() ? String(raw).trim() : "Sem categoria";
      if (!m.has(label)) m.set(label, []);
      m.get(label)!.push(p);
    }
    return [...m.entries()].sort(([a], [b]) => {
      if (a === "Sem categoria") return 1;
      if (b === "Sem categoria") return -1;
      return a.localeCompare(b, "pt-BR");
    });
  }, [produtos]);

  const produtosFiltradosAgrupados = useMemo(() => {
    const q = norm(produtoPickerQuery);
    if (!q) return produtosAgrupados;
    return produtosAgrupados
      .map(([cat, list]) => [cat, list.filter((p: any) => norm(produtoRotulo(p, nomesProdutoDuplicados)).includes(q))] as const)
      .filter(([, list]) => list.length > 0);
  }, [produtosAgrupados, produtoPickerQuery, nomesProdutoDuplicados]);

  const addItemFiltradosAgrupados = useMemo(() => {
    const q = norm(addItemPickerQuery);
    if (!q) return produtosAgrupados;
    return produtosAgrupados
      .map(([cat, list]) => [cat, list.filter((p: any) => norm(produtoRotulo(p, nomesProdutoDuplicados)).includes(q))] as const)
      .filter(([, list]) => list.length > 0);
  }, [produtosAgrupados, addItemPickerQuery, nomesProdutoDuplicados]);
  const precoNum = precoUnitario
    ? parsePrecoDecimal(precoUnitario)
    : Number(produtoSelecionado?.preco_venda ?? produtoSelecionado?.precoInicial ?? 0);

  const adicionarItemNaLista = async () => {
    if (!produtoId || !quantidade) {
      toast.error("Selecione o produto e a quantidade");
      return;
    }

    const qtd = parseQtdInteira(quantidade);
    if (qtd === null) {
      toast.error("Quantidade inválida");
      return;
    }

    let precoParaItem = precoNum;
    if (isNaN(precoParaItem) || precoParaItem <= 0) {
      try {
        if (clienteId) {
          const precoApi = await api.getUltimoPrecoClienteProduto(clienteId, produtoId);
          if (precoApi != null && Number(precoApi) > 0) precoParaItem = Number(precoApi);
        }
        if (precoParaItem <= 0) {
          const list = await recarregarProdutos();
          const prod = list.find((p: any) => String(p.id) === produtoId);
          precoParaItem = Number(prod?.preco_venda ?? prod?.precoInicial ?? 0) || 0;
        }
        if (precoParaItem <= 0) {
          toast.error("Preço não definido no cadastro do produto. Informe o preço ou cadastre o valor.");
          return;
        }
      } catch {
        toast.error("Erro ao obter preço. Tente informar o valor manualmente.");
        return;
      }
    }

    setItensForm((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${prev.length}`,
        produtoId,
        quantidade: String(qtd),
        precoUnitario: formatDecimalInput(precoParaItem),
      },
    ]);

    setProdutoId("");
    setPrecoUnitario("");
    setQuantidade("");
  };

  const removerItemDaLista = (id: string) => {
    setItensForm((prev) => prev.filter((item) => item.id !== id));
  };

  const totalItensForm = itensForm.reduce((acc, item) => {
    const qtd = parseQtdInteira(item.quantidade) ?? 0;
    const preco = parsePrecoDecimal(item.precoUnitario);
    if (!qtd || isNaN(preco)) return acc;
    return acc + qtd * preco;
  }, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!clienteId || !formaPagamento) {
      toast.error("Preencha todos os campos obrigatórios");
      return;
    }

    const dataVenda = (data || "").trim().slice(0, 10);
    if (dataVenda.length < 10) {
      toast.error("Informe a data da venda");
      return;
    }

    if (itensForm.length === 0) {
      toast.error("Adicione pelo menos um produto na venda");
      return;
    }

    const itensPayload = itensForm.map((item) => {
      const prod = produtos.find((p: any) => String(p.id) === item.produtoId);
      const precoParsed = item.precoUnitario ? parsePrecoDecimal(item.precoUnitario) : NaN;
      const preco = Number.isFinite(precoParsed) && precoParsed > 0
        ? precoParsed
        : Number(prod?.preco_venda ?? prod?.precoInicial ?? 0);

      const qtd = parseQtdInteira(item.quantidade) ?? 0;

      return {
        produto: Number(item.produtoId),
        quantidade: qtd,
        preco_unitario: preco,
      };
    });

    setSimpleConfirm({
      title: "Registrar venda",
      description: "Confirma registrar esta venda com os itens e valores indicados?",
      confirmLabel: "Registrar venda",
      onConfirm: () => {
        void (async () => {
          const nomeCliente =
            (clientes.find((c: { id: number; nome?: string }) => String(c.id) === clienteId)?.nome as string) || "";
          try {
            const created = (await api.createVenda({
              cliente: Number(clienteId),
              itens: itensPayload,
              data: dataVenda,
              data_venda: dataVenda,
              forma_pagamento: formaPagamento || undefined,
              observacao: observacaoNova.trim() || undefined,
            })) as Record<string, unknown>;
            toast.success(nomeCliente ? `Venda registrada — ${nomeCliente}` : "Venda registrada com sucesso");
            await loadData();
            resetForm();
            const rawItens = created.itens;
            const itensNorm = Array.isArray(rawItens)
              ? rawItens.map((it: Record<string, unknown>) => ({
                  id: Number(it.id),
                  produto: Number(it.produto),
                  produto_nome: typeof it.produto_nome === "string" ? it.produto_nome : undefined,
                  quantidade: Number(it.quantidade) || 0,
                  preco_unitario: Number(it.preco_unitario) || 0,
                }))
              : [];
            const novaVenda: Venda = {
              id: created.id as string | number,
              cliente: Number(created.cliente ?? clienteId),
              clienteNome: (created.clienteNome as string) || nomeCliente,
              total: Number(created.total) || 0,
              data: (created.data as string) || dataVenda,
              data_lancamento: created.data_lancamento as string | undefined,
              cancelada: false,
              observacao:
                typeof created.observacao === "string"
                  ? created.observacao
                  : observacaoNova.trim() || undefined,
              itens: itensNorm,
            };
            await imprimirVenda(novaVenda);
          } catch {
            toast.error("Erro ao registrar venda");
          }
        })();
      },
    });
  };


  const resetForm = () => {
    setClienteId("");
    setProdutoId("");
    setPrecoUnitario("");
    setQuantidade("");
    setFormaPagamento("");
    setObservacaoNova("");
    setData(getTodayLocalISO());
    setItensForm([]);
  };

  const totalVendas = vendas.reduce((sum, v) => sum + v.total, 0);

  const vendasFiltradas = vendas.filter((v) => {
    if (searchNumero.trim()) {
      const termo = searchNumero.trim().replace(/^#/, "");
      if (!String(v.id ?? "").includes(termo)) return false;
    }
    if (searchCliente.trim() && !(v.clienteNome || "").toLowerCase().includes(searchCliente.trim().toLowerCase()))
      return false;
    if (searchData) {
      const vData = v.data ? v.data.slice(0, 10) : "";
      if (vData !== searchData) return false;
    }
    if (searchItem.trim()) {
      const termo = searchItem.trim().toLowerCase();
      const temItem = (v.itens || []).some(
        (i) => (i.produto_nome || "").toLowerCase().includes(termo) || String(i.produto).includes(termo)
      );
      if (!temItem) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-2">
          <h1 className="text-3xl font-semibold">Vendas</h1>
          <p className="text-muted-foreground">Registre vendas e consulte o histórico</p>
        </div>
        {isChefe && vendas.length > 0 && (
          <Card className="shrink-0 px-6 py-3">
            <p className="text-sm text-muted-foreground">Total em Vendas</p>
            <p className="text-2xl font-semibold text-green-600">{formatCurrencyBrl(totalVendas)}</p>
          </Card>
        )}
      </div>

      <Tabs defaultValue="nova" className="space-y-6">
        <TabsList className="grid w-full grid-cols-2 max-w-md">
          <TabsTrigger value="nova">Nova venda</TabsTrigger>
          <TabsTrigger value="historico">Histórico de vendas</TabsTrigger>
        </TabsList>

        <TabsContent value="nova" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="size-5" />
                Nova Venda
              </CardTitle>
              <p className="text-sm text-muted-foreground">Selecione o cliente, adicione os produtos, escolha a forma de pagamento e registre.</p>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="clienteId">Cliente *</Label>
                {clientes.length > 0 ? (
                  <SearchableSelect
                    value={clienteId}
                    onValueChange={setClienteId}
                    triggerId="clienteId"
                    placeholder="Selecione o cliente"
                    searchPlaceholder="Pesquisar cliente"
                    emptyHint="Nenhum cliente encontrado."
                    options={clientes.map((cliente: any) => ({
                      id: cliente.id,
                      label: String(cliente.nome ?? "").trim() || `Cliente #${cliente.id}`,
                      searchText: clienteSearchText(cliente),
                    }))}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">Cadastre clientes na aba Cadastro.</p>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Label htmlFor="produtoId" className="flex-1">Produto para adicionar *</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title="Cadastrar novo produto"
                    onClick={() => abrirCadastroRapidoProduto("nova")}
                  >
                    <Plus className="size-4" />
                  </Button>
                </div>
                <Popover
                  open={produtoPickerOpen}
                  onOpenChange={(open) => {
                    setProdutoPickerOpen(open);
                    if (!open) setProdutoPickerQuery("");
                  }}
                >
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-between"
                      aria-expanded={produtoPickerOpen}
                    >
                      <span className="truncate">
                        {produtoSelecionado ? produtoRotulo(produtoSelecionado, nomesProdutoDuplicados) : "Selecione um produto"}
                      </span>
                      <ChevronsUpDown className="size-4 opacity-60" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[min(36rem,95vw)] p-0" align="start">
                    <Command shouldFilter={false}>
                      <div className="flex items-center gap-2 px-3 py-2 border-b">
                        <Search className="size-4 text-muted-foreground" />
                        <CommandInput
                          value={produtoPickerQuery}
                          onValueChange={setProdutoPickerQuery}
                          placeholder="Pesquisar produto…"
                        />
                      </div>
                      <CommandList className="max-h-[320px]">
                        {produtos.length === 0 ? (
                          <CommandGroup heading="Produtos">
                            <CommandItem disabled>Nenhum produto cadastrado</CommandItem>
                          </CommandGroup>
                        ) : produtoPickerQuery.trim() && produtosFiltradosAgrupados.length === 0 ? (
                          <p className="py-6 text-center text-sm text-muted-foreground">
                            Nenhum produto corresponde à pesquisa.
                          </p>
                        ) : produtoPickerQuery.trim() ? (
                          produtosFiltradosAgrupados.map(([cat, list]) => (
                            <CommandGroup
                              key={cat}
                              heading={cat}
                              className={
                                "p-0 " +
                                "[&_[cmdk-group-heading]]:sticky [&_[cmdk-group-heading]]:top-0 [&_[cmdk-group-heading]]:z-10 " +
                                "[&_[cmdk-group-heading]]:bg-primary/5 [&_[cmdk-group-heading]]:text-primary " +
                                "[&_[cmdk-group-heading]]:border-y [&_[cmdk-group-heading]]:border-primary/30 " +
                                "[&_[cmdk-group-heading]]:border-l-4 [&_[cmdk-group-heading]]:border-l-primary " +
                                "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2.5 " +
                                "[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide"
                              }
                            >
                              {list.map((p: any) => (
                                <CommandItem
                                  key={p.id}
                                  value={`${p.id} ${produtoRotulo(p, nomesProdutoDuplicados)}`}
                                  onSelect={() => {
                                    selecionarProdutoVenda(String(p.id));
                                    setProdutoPickerOpen(false);
                                  }}
                                >
                                  {produtoRotulo(p, nomesProdutoDuplicados)}
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          ))
                        ) : (
                          produtosAgrupados.map(([cat, list]) => {
                            const isOpen = produtoPickerExpanded.has(cat);
                            return (
                              <Collapsible
                                key={cat}
                                open={isOpen}
                                onOpenChange={(open) => {
                                  setProdutoPickerExpanded((prev) => {
                                    const next = new Set(prev);
                                    if (open) next.add(cat);
                                    else next.delete(cat);
                                    return next;
                                  });
                                }}
                              >
                                <CollapsibleTrigger asChild>
                                  <button
                                    type="button"
                                    className="flex w-full items-center justify-between border-y border-primary/30 border-l-4 border-l-primary bg-primary/5 px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-primary hover:bg-primary/10"
                                  >
                                    <span className="truncate">{cat}</span>
                                    <span className="text-xs font-normal tabular-nums text-primary/70">
                                      {list.length}
                                    </span>
                                  </button>
                                </CollapsibleTrigger>
                                <CollapsibleContent>
                                  <div className="py-1">
                                    {list.map((p: any) => (
                                      <CommandItem
                                        key={p.id}
                                        value={`${p.id} ${produtoRotulo(p, nomesProdutoDuplicados)}`}
                                        onSelect={() => {
                                          selecionarProdutoVenda(String(p.id));
                                          setProdutoPickerOpen(false);
                                        }}
                                      >
                                        {produtoRotulo(p, nomesProdutoDuplicados)}
                                      </CommandItem>
                                    ))}
                                  </div>
                                </CollapsibleContent>
                              </Collapsible>
                            );
                          })
                        )}
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>

              <div className="space-y-2">
                <Label htmlFor="quantidade">Quantidade *</Label>
                <Input
                  id="quantidade"
                  type="number"
                  value={quantidade}
                  onChange={(e) => setQuantidade(e.target.value)}
                  placeholder="0"
                  min={1}
                  max={999999999}
                  step={1}
                />
                {produtoSelecionado && (
                  <p className="text-xs text-muted-foreground">
                    Estoque disponível: {produtoSelecionado.estoque ?? 0} unidades
                  </p>
                )}
              </div>

              {isChefe && (
                <div className="space-y-2">
                  <Label htmlFor="precoUnitarioVenda">Vlr Uni</Label>
                  <Input
                    id="precoUnitarioVenda"
                    type="text"
                    inputMode="decimal"
                    value={precoUnitario}
                    onChange={(e) => setPrecoUnitario(e.target.value)}
                  />
                </div>
              )}

              <div className="space-y-2 md:col-span-2">
                <Label>Itens desta venda</Label>
                <p className="text-xs text-muted-foreground">
                  Use <span className="inline-flex items-center gap-0.5"><Copy className="size-3" /> Copiar</span> no item para duplicar na lista e alterar só a quantidade.
                </p>
                <div className="flex flex-wrap gap-2 items-end">
                  <Button type="button" variant="outline" onClick={adicionarItemNaLista} disabled={!produtoId}>
                    <Plus className="size-4 mr-2" />
                    Adicionar produto à lista
                  </Button>
                </div>
                {itensForm.length > 0 ? (
                  <div className="w-full overflow-x-auto rounded-md border border-border/60">
                  <Table className="min-w-[720px] text-sm">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="min-w-[200px]">Produto</TableHead>
                        <TableHead className="w-20 text-right">Qtd</TableHead>
                        {isChefe && <TableHead className="w-32 text-right whitespace-nowrap">Vlr Uni</TableHead>}
                        {isChefe && <TableHead className="w-32 text-right whitespace-nowrap">Total</TableHead>}
                        <TableHead className="w-[132px] text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {itensForm.map((item) => {
                        const produto = produtos.find((p: any) => String(p.id) === item.produtoId);
                        const qtdItem = parseQtdInteira(item.quantidade) ?? 0;
                        const precoItem = parsePrecoDecimal(item.precoUnitario);
                        const isEditing = editingItemId === item.id;
                        const totalEdit =
                          (parseQtdInteira(editQtd) ?? 0) * (parsePrecoDecimal(editPreco) || 0);
                        return (
                          <TableRow key={item.id} className={isEditing ? "bg-primary/5 border-l-2 border-l-primary" : ""}>
                            <TableCell className="align-middle truncate">
                              {produto ? produtoRotulo(produto) : `#${item.produtoId}`}
                            </TableCell>
                            {isEditing ? (
                              <>
                                <TableCell className="text-right align-middle py-2">
                                  <Input
                                    type="text"
                                    inputMode="numeric"
                                    className="h-8 w-full min-w-0 max-w-16 text-right text-sm tabular-nums ml-auto block"
                                    value={editQtd}
                                    onChange={(e) => setEditQtd(e.target.value)}
                                    placeholder="Qtd"
                                  />
                                </TableCell>
                                {isChefe && (
                                  <TableCell className="text-right align-middle py-2">
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      className="h-8 w-full min-w-0 max-w-28 text-right text-sm tabular-nums ml-auto block"
                                      value={editPreco}
                                      onChange={(e) => setEditPreco(e.target.value)}
                                      placeholder="Preço"
                                    />
                                  </TableCell>
                                )}
                                {isChefe && (
                                  <TableCell className="text-right align-middle tabular-nums">
                                    {formatCurrencyBrl(Number.isFinite(totalEdit) ? totalEdit : 0)}
                                  </TableCell>
                                )}
                                <TableCell className="text-right align-middle py-2">
                                  <div className="flex items-center justify-end gap-0.5">
                                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-green-600 hover:bg-green-500/10 hover:text-green-700" onClick={salvarEdicaoItem} title="Salvar">
                                      <Check className="size-4" />
                                    </Button>
                                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 hover:bg-destructive/10 hover:text-destructive" onClick={cancelarEdicaoItem} title="Cancelar">
                                      <X className="size-4" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </>
                            ) : (
                              <>
                                <TableCell className="text-right align-middle tabular-nums font-medium">
                                  {item.quantidade}
                                </TableCell>
                                {isChefe && (
                                  <TableCell className="text-right align-middle tabular-nums">
                                    {formatCurrencyBrl(!isNaN(precoItem) ? precoItem : 0)}
                                  </TableCell>
                                )}
                                {isChefe && (
                                  <TableCell className="text-right align-middle tabular-nums">
                                    {formatCurrencyBrl(!isNaN(qtdItem * precoItem) ? qtdItem * precoItem : 0)}
                                  </TableCell>
                                )}
                                <TableCell className="text-right align-middle">
                                  <div className="flex items-center justify-end gap-0.5">
                                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => iniciarEdicaoItem(item)} title="Editar">
                                      <Pencil className="size-4" />
                                    </Button>
                                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => copiarItemNaLista(item.id)} title="Copiar item (mesmo produto, altere a quantidade)">
                                      <Copy className="size-4" />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8 text-destructive hover:bg-destructive/10"
                                      onClick={() => removerItemDaLista(item.id)}
                                      title="Excluir"
                                    >
                                      <Trash2 className="size-4" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </>
                            )}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Nenhum item adicionado ainda. Selecione o produto e a quantidade e clique em
                    &quot;Adicionar produto à lista&quot;.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="formaPagamento">Forma de Pagamento *</Label>
                <Select value={formaPagamento} onValueChange={setFormaPagamento}>
                  <SelectTrigger id="formaPagamento">
                    <SelectValue placeholder="Selecione" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Dinheiro">Dinheiro</SelectItem>
                    <SelectItem value="PIX">PIX</SelectItem>
                    <SelectItem value="A prazo">A prazo</SelectItem>
                    <SelectItem value="Cartão de Débito">Cartão de Débito</SelectItem>
                    <SelectItem value="Cartão de Crédito">Cartão de Crédito</SelectItem>
                    <SelectItem value="Transferência">Transferência</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="data">Data *</Label>
                <Input
                  id="data"
                  type="date"
                  value={data}
                  onChange={(e) => setData(e.target.value)}
                />
              </div>

              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="observacaoNova">Observação (opcional)</Label>
                <Textarea
                  id="observacaoNova"
                  placeholder="Notas sobre esta venda"
                  rows={2}
                  className="min-h-[3.25rem] resize-y"
                  value={observacaoNova}
                  onChange={(e) => setObservacaoNova(e.target.value)}
                />
              </div>
            </div>

            <div className="flex max-w-lg items-start gap-2 rounded-md border border-border bg-muted/30 px-3 py-2.5">
              <Checkbox
                id="venda-imp-valores-nova"
                checked={vendaImpressaoComValores}
                onCheckedChange={(c) => setVendaImpressaoComValores(c === true)}
                className="mt-0.5"
              />
              <Label htmlFor="venda-imp-valores-nova" className="cursor-pointer text-sm font-normal leading-snug">
                Mostrar valores (R$) na impressão após registrar
              </Label>
            </div>

            <Button type="submit" disabled={produtos.length === 0}>
              <Plus className="size-4 mr-2" />
              Registrar venda
            </Button>
          </form>
        </CardContent>
      </Card>
        </TabsContent>

        <TabsContent value="historico" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Histórico de vendas</CardTitle>
              <p className="text-sm text-muted-foreground">
                Pesquise por número da venda, cliente, item ou data. Clique em uma venda para ver detalhes ou copiar.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-2">
                  <Label htmlFor="searchNumeroVenda">Nº da venda</Label>
                  <Input
                    id="searchNumeroVenda"
                    inputMode="numeric"
                    placeholder="Ex.: 42"
                    value={searchNumero}
                    onChange={(e) => setSearchNumero(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="searchCliente">Cliente</Label>
                  <Input
                    id="searchCliente"
                    placeholder="Nome do cliente"
                    value={searchCliente}
                    onChange={(e) => setSearchCliente(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="searchItem">Item / Produto</Label>
                  <Input
                    id="searchItem"
                    placeholder="Nome do produto"
                    value={searchItem}
                    onChange={(e) => setSearchItem(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="searchData">Data</Label>
                  <Input
                    id="searchData"
                    type="date"
                    value={searchData}
                    onChange={(e) => setSearchData(e.target.value)}
                  />
                </div>
              </div>
              {vendasFiltradas.length > 0 ? (
                <div className="w-full overflow-x-auto rounded-md border border-border/60">
                <Table className="min-w-[800px] text-sm">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-[140px]">Cliente</TableHead>
                      <TableHead className="w-28 whitespace-nowrap">Data</TableHead>
                      <TableHead className="min-w-[240px]">Itens (quantidade × produto)</TableHead>
                      {isChefe && <TableHead className="w-36 text-right whitespace-nowrap">Total</TableHead>}
                      <TableHead className="w-12"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...vendasFiltradas]
                      .sort((a, b) => {
                        const t =
                          parseLancamentoToTime(b.data_lancamento, b.data) -
                          parseLancamentoToTime(a.data_lancamento, a.data);
                        if (t !== 0) return t;
                        return Number(b.id) - Number(a.id);
                      })
                      .map((venda) => (
                        <TableRow
                          key={venda.id}
                          className="cursor-pointer hover:bg-muted/50"
                          onClick={() => openDetail(venda)}
                        >
                          <TableCell className="font-medium">
                            <span className="inline-flex items-center gap-1.5">
                              {venda.cancelada ? (
                                <Ban className="size-3.5 shrink-0 text-destructive" aria-hidden title="Venda cancelada" />
                              ) : null}
                              <span className={venda.cancelada ? "text-muted-foreground" : undefined}>{venda.clienteNome}</span>
                            </span>
                          </TableCell>
                          <TableCell className="text-muted-foreground whitespace-nowrap">
                            {formatDateOnly(venda.data)}
                          </TableCell>
                          <TableCell className="text-sm max-w-md">
                            <span className="line-clamp-2 break-words">
                            {venda.itens && venda.itens.length > 0
                              ? venda.itens
                                  .map((i) => `${i.quantidade}× ${i.produto_nome || `Produto #${i.produto}`}`)
                                  .join(", ")
                              : "—"}
                            </span>
                          </TableCell>
                          {isChefe && (
                            <TableCell className="text-right font-medium text-green-600 tabular-nums whitespace-nowrap">
                              {formatCurrencyBrl(venda.total)}
                            </TableCell>
                          )}
                          <TableCell>
                            <span className="relative inline-flex">
                              <Button variant="ghost" size="icon" onClick={(e) => { e.stopPropagation(); openDetail(venda); }} title="Ver detalhes">
                                <PanelRightOpen className="size-4" />
                              </Button>
                              {venda.cancelada ? (
                                <span
                                  className="pointer-events-none absolute -right-0.5 -top-0.5 size-2 rounded-full bg-destructive ring-2 ring-background"
                                  title="Cancelada"
                                  aria-hidden
                                />
                              ) : null}
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
                </div>
              ) : (
                <p className="py-8 text-center text-muted-foreground">
                  {vendas.length === 0 ? "Nenhuma venda registrada" : "Nenhuma venda encontrada com os filtros informados."}
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={!!detailVenda} onOpenChange={(open) => !open && fecharDetalheVenda()}>
        <DialogContent className="flex max-h-[90vh] w-[min(56rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(56rem,96vw)]">
          {detailVenda && (
            <>
              <DialogHeader className="shrink-0 space-y-4 border-b bg-gradient-to-br from-muted/80 to-muted/30 px-6 pb-5 pt-6 text-left sm:pr-12">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Detalhe da venda
                </p>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <DialogTitle className="flex items-center gap-2 text-xl font-semibold leading-tight sm:text-2xl">
                      {detailVenda.cancelada ? (
                        <Ban className="size-5 shrink-0 text-destructive" aria-hidden title="Venda cancelada" />
                      ) : null}
                      {detailVenda.clienteNome}
                    </DialogTitle>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5" title="Data da operação de venda">
                        <Calendar className="size-3.5 shrink-0" />
                        {formatDateOnly(detailVenda.data)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Hash className="size-3.5 shrink-0" />
                        Nº {detailVenda.id}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {detailVenda.cancelada ? (
                      <Badge variant="destructive">Cancelada</Badge>
                    ) : (
                      <Badge variant="secondary" className="bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                        Ativa
                      </Badge>
                    )}
                    <Badge variant="outline" className="font-normal">
                      <Package className="size-3" />
                      {(detailVenda.itens || []).length} item(ns)
                    </Badge>
                  </div>
                </div>
              </DialogHeader>

              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <div className="mb-4 space-y-3 rounded-xl border bg-muted/20 p-4">
                  <div className="grid gap-0.5 text-sm">
                    <span className="text-muted-foreground">Data de lançamento (registro no sistema)</span>
                    <span className="font-medium tabular-nums">
                      {detailVenda.data_lancamento ? formatDateOnly(detailVenda.data_lancamento) : "—"}
                    </span>
                  </div>
                  {!detailVenda.cancelada && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
                      <div className="space-y-1.5 min-w-[180px]">
                        <Label htmlFor="detalhe-data-venda">Data da venda (operação)</Label>
                        <Input
                          id="detalhe-data-venda"
                          name="venda-operacao-data-uid"
                          type="date"
                          autoComplete="off"
                          value={editDetailDataVenda}
                          onChange={(e) => setEditDetailDataVenda(e.target.value.slice(0, 10))}
                        />
                      </div>
                      <Button type="button" variant="secondary" onClick={() => salvarDataVendaNoDetalhe()}>
                        Guardar data
                      </Button>
                    </div>
                  )}
                  {(detailVenda.observacao || "").trim() ? (
                    <div className="rounded-lg border bg-background/80 px-3 py-2 text-sm">
                      <span className="text-muted-foreground">Observação: </span>
                      <span className="whitespace-pre-wrap">{detailVenda.observacao}</span>
                    </div>
                  ) : null}
                </div>
                <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
                  <Table className="min-w-[640px] text-sm">
                <TableHeader>
                  <TableRow className="border-b bg-muted/50 hover:bg-muted/50">
                    <TableHead className="min-w-[180px] font-semibold">Produto</TableHead>
                    <TableHead className="w-24 text-right font-semibold">Qtd</TableHead>
                    {isChefe && (
                      <TableHead className="w-32 text-right font-semibold whitespace-nowrap">Preço un.</TableHead>
                    )}
                    {isChefe && (
                      <TableHead className="w-32 text-right font-semibold whitespace-nowrap">Total</TableHead>
                    )}
                    <TableHead className="w-[104px]"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(detailVenda.itens || []).map((item) => (
                    <TableRow key={item.id} className="border-border/60">
                      <TableCell className="font-medium break-words">
                        {(() => {
                          const p = produtos.find((x: any) => String(x.id) === String(item.produto));
                          return item.produto_nome || p?.nome || `#${item.produto}`;
                        })()}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {isChefe && editingVendaItemId === item.id ? (
                          <Input
                            type="number"
                            min={1}
                            className="h-8 w-20 ml-auto text-right"
                            value={editVendaQtd}
                            onChange={(e) => setEditVendaQtd(e.target.value)}
                          />
                        ) : (
                          item.quantidade
                        )}
                      </TableCell>
                      {isChefe && (
                        <TableCell className="text-right tabular-nums">
                          {editingVendaItemId === item.id ? (
                            <Input
                              type="text"
                              inputMode="decimal"
                              className="h-8 w-24 ml-auto text-right"
                              value={editVendaPreco}
                              onChange={(e) => setEditVendaPreco(e.target.value)}
                            />
                          ) : (
                            formatCurrencyBrl(item.preco_unitario)
                          )}
                        </TableCell>
                      )}
                      {isChefe && (
                        <TableCell className="text-right tabular-nums">
                          {editingVendaItemId === item.id
                            ? (() => {
                                const q = parseQtdInteira(editVendaQtd);
                                const p = parsePrecoDecimal(editVendaPreco);
                                if (q === null || !Number.isFinite(p)) return "—";
                                return formatCurrencyBrl(q * p);
                              })()
                            : formatCurrencyBrl(item.quantidade * item.preco_unitario)}
                        </TableCell>
                      )}
                      <TableCell>
                        {isChefe ? (
                          <div className="flex items-center justify-end gap-1">
                            {editingVendaItemId === item.id ? (
                              <>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={salvarEdicaoItemVenda}
                                  disabled={savingVendaItem}
                                  title="Salvar"
                                >
                                  <Check className="size-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={cancelarEdicaoItemVenda}
                                  disabled={savingVendaItem}
                                  title="Cancelar"
                                >
                                  <X className="size-4" />
                                </Button>
                              </>
                            ) : (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => iniciarEdicaoItemVenda(item)}
                                title="Editar item"
                                disabled={!!detailVenda.cancelada}
                              >
                                <Pencil className="size-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleRemoveItem(item.id)}
                              className="text-destructive"
                              title="Remover item"
                              disabled={savingVendaItem || !!detailVenda.cancelada}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleRemoveItem(item.id)}
                            className="text-destructive"
                            title="Remover item"
                            disabled={!!detailVenda.cancelada}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
                </div>

              {isChefe && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/15 bg-primary/5 px-4 py-3.5">
                  <span className="text-sm font-medium text-muted-foreground">Total da venda</span>
                  <span className="text-xl font-bold tabular-nums tracking-tight text-foreground">
                    {formatCurrencyBrl(detailVenda.total)}
                  </span>
                </div>
              )}

              <div className="mt-5 rounded-xl border bg-card p-4 shadow-sm space-y-3">
                <div className="flex items-center gap-2">
                  <Label className="text-sm font-semibold flex-1">Adicionar produto à mesma venda</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title="Cadastrar novo produto"
                    onClick={() => abrirCadastroRapidoProduto("detalhe")}
                    disabled={!!detailVenda.cancelada}
                  >
                    <Plus className="size-4" />
                  </Button>
                </div>
                <div className="flex gap-2 flex-wrap items-center">
                  <Popover
                    open={addItemPickerOpen}
                    onOpenChange={(open) => {
                      setAddItemPickerOpen(open);
                      if (!open) setAddItemPickerQuery("");
                    }}
                  >
                    <PopoverTrigger asChild>
                      <Button type="button" variant="outline" className="w-48 justify-between">
                        <span className="truncate">
                          {(() => {
                            const p = produtos.find((x: any) => String(x.id) === String(addItemProdutoId));
                            return p ? produtoRotulo(p, nomesProdutoDuplicados) : "Produto";
                          })()}
                        </span>
                        <ChevronsUpDown className="size-4 opacity-60" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[min(36rem,95vw)] p-0" align="start">
                      <Command shouldFilter={false}>
                        <div className="flex items-center gap-2 px-3 py-2 border-b">
                          <Search className="size-4 text-muted-foreground" />
                          <CommandInput
                            value={addItemPickerQuery}
                            onValueChange={setAddItemPickerQuery}
                            placeholder="Pesquisar produto…"
                          />
                        </div>
                        <CommandList className="max-h-[320px]">
                          {addItemPickerQuery.trim() && addItemFiltradosAgrupados.length === 0 ? (
                            <p className="py-6 text-center text-sm text-muted-foreground">
                              Nenhum produto corresponde à pesquisa.
                            </p>
                          ) : addItemPickerQuery.trim() ? (
                            addItemFiltradosAgrupados.map(([cat, list]) => (
                              <CommandGroup
                              key={cat}
                              heading={cat}
                              className={
                                "p-0 " +
                                "[&_[cmdk-group-heading]]:sticky [&_[cmdk-group-heading]]:top-0 [&_[cmdk-group-heading]]:z-10 " +
                                "[&_[cmdk-group-heading]]:bg-primary/5 [&_[cmdk-group-heading]]:text-primary " +
                                "[&_[cmdk-group-heading]]:border-y [&_[cmdk-group-heading]]:border-primary/30 " +
                                "[&_[cmdk-group-heading]]:border-l-4 [&_[cmdk-group-heading]]:border-l-primary " +
                                "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2.5 " +
                                "[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide"
                              }
                            >
                                {list.map((p: any) => (
                                  <CommandItem
                                    key={p.id}
                                    value={`${p.id} ${produtoRotulo(p, nomesProdutoDuplicados)}`}
                                    onSelect={() => {
                                      const pid = String(p.id);
                                      setAddItemProdutoId(pid);
                                      if (isChefe) aplicarAddItemPrecoVenda(pid);
                                      setAddItemPickerOpen(false);
                                    }}
                                  >
                                    <span className="truncate">{produtoRotulo(p, nomesProdutoDuplicados)}</span>
                                    {isChefe && (
                                      <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                                        {formatCurrencyBrl(Number(p.preco_venda ?? p.precoInicial ?? 0))}
                                      </span>
                                    )}
                                  </CommandItem>
                                ))}
                              </CommandGroup>
                            ))
                          ) : (
                            produtosAgrupados.map(([cat, list]) => {
                              const isOpen = addItemPickerExpanded.has(cat);
                              return (
                                <Collapsible
                                  key={cat}
                                  open={isOpen}
                                  onOpenChange={(open) => {
                                    setAddItemPickerExpanded((prev) => {
                                      const next = new Set(prev);
                                      if (open) next.add(cat);
                                      else next.delete(cat);
                                      return next;
                                    });
                                  }}
                                >
                                  <CollapsibleTrigger asChild>
                                    <button
                                      type="button"
                                      className="flex w-full items-center justify-between border-y border-primary/30 border-l-4 border-l-primary bg-primary/5 px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-primary hover:bg-primary/10"
                                    >
                                      <span className="truncate">{cat}</span>
                                      <span className="text-xs font-normal tabular-nums text-primary/70">
                                        {list.length}
                                      </span>
                                    </button>
                                  </CollapsibleTrigger>
                                  <CollapsibleContent>
                                    <div className="py-1">
                                      {list.map((p: any) => (
                                        <CommandItem
                                          key={p.id}
                                          value={`${p.id} ${produtoRotulo(p, nomesProdutoDuplicados)}`}
                                          onSelect={() => {
                                            const pid = String(p.id);
                                            setAddItemProdutoId(pid);
                                            if (isChefe) aplicarAddItemPrecoVenda(pid);
                                            setAddItemPickerOpen(false);
                                          }}
                                        >
                                          <span className="truncate">{produtoRotulo(p, nomesProdutoDuplicados)}</span>
                                          {isChefe && (
                                            <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                                              {formatCurrencyBrl(Number(p.preco_venda ?? p.precoInicial ?? 0))}
                                            </span>
                                          )}
                                        </CommandItem>
                                      ))}
                                    </div>
                                  </CollapsibleContent>
                                </Collapsible>
                              );
                            })
                          )}
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  <Input
                    type="number"
                    min={1}
                    className="w-20"
                    value={addItemQuantidade}
                    onChange={(e) => setAddItemQuantidade(e.target.value)}
                    max={999999999}
                    step={1}
                  />
                  {isChefe && (
                    <Input
                      type="text"
                      inputMode="decimal"
                      className="w-24"
                      placeholder="Preço un."
                      value={addItemPreco}
                      onChange={(e) => setAddItemPreco(e.target.value)}
                    />
                  )}
                  <Button onClick={() => void handleAddItemToVenda()} disabled={detailAdding || detailVenda.cancelada}>
                    {detailAdding ? "..." : "Adicionar"}
                  </Button>
                </div>
              </div>
              </div>

              <DialogFooter className="shrink-0 flex-col gap-3 border-t bg-muted/30 px-6 py-4 sm:flex sm:flex-col">
                <div className="flex w-full items-start gap-2">
                  <Checkbox
                    id="venda-imp-valores-detalhe"
                    checked={vendaImpressaoComValores}
                    onCheckedChange={(c) => setVendaImpressaoComValores(c === true)}
                    className="mt-0.5"
                  />
                  <Label htmlFor="venda-imp-valores-detalhe" className="cursor-pointer text-left text-sm font-normal leading-snug">
                    Mostrar valores (R$) na impressão
                  </Label>
                </div>
                <div className="flex w-full flex-wrap justify-end gap-2">
                  <Button variant="outline" onClick={() => detailVenda && void imprimirVenda(detailVenda)} title="Imprimir esta venda para o cliente pagar">
                    <Printer className="size-4 mr-2" />
                    Imprimir venda
                  </Button>
                  {!detailVenda.cancelada && (
                    <Button
                      variant="destructive"
                      onClick={() => setExcluirVendaOpen(true)}
                      title="Cancelar esta venda (exige senha)"
                    >
                      <Trash2 className="size-4 mr-2" />
                      Excluir venda
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setCopiarConfirmOpen(true)} disabled={!!detailVenda.cancelada}>
                    <Copy className="size-4 mr-2" />
                    Copiar venda
                  </Button>
                  <Button variant="default" onClick={() => fecharDetalheVenda()}>
                    Fechar
                  </Button>
                </div>
              </DialogFooter>
              <AlertDialog open={copiarConfirmOpen} onOpenChange={setCopiarConfirmOpen}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Copiar venda</AlertDialogTitle>
                    <AlertDialogDescription>
                      Uma nova venda será criada com o mesmo cliente e os mesmos itens. Deseja continuar?
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction onClick={handleCopiarVenda}>
                      Copiar
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )}
        </DialogContent>
      </Dialog>

      {simpleConfirm ? (
        <SimpleConfirmDialog
          open
          onOpenChange={(o) => {
            if (!o) setSimpleConfirm(null);
          }}
          title={simpleConfirm.title}
          description={simpleConfirm.description}
          confirmLabel={simpleConfirm.confirmLabel}
          onConfirm={simpleConfirm.onConfirm}
        />
      ) : null}

      <ConfirmacaoComSenhaDialog
        open={excluirVendaOpen}
        onOpenChange={setExcluirVendaOpen}
        title="Excluir venda"
        description="A venda será cancelada e deixará de contar no saldo do cliente (fica no histórico como cancelada). Digite o motivo e sua senha para confirmar."
        confirmLabel="Confirmar exclusão"
        requireMotivo
        onVerified={async ({ motivo, password: _password, observacao: _observacao }) => {
          if (!detailVenda) return;
          await api.deleteVenda(String(detailVenda.id), motivo);
          toast.success("Venda cancelada");
          await loadData();
          fecharDetalheVenda();
        }}
      />

      <CadastroRapidoItemDialog
        modo="produto-venda"
        open={cadastroRapidoOpen}
        onOpenChange={setCadastroRapidoOpen}
        onCreated={(item) => void handleProdutoCriadoRapido(item)}
        isChefe={isChefe}
      />

      <DocumentPrintPreview
        open={printPreview != null}
        onOpenChange={(o) => {
          if (!o) setPrintPreview(null);
        }}
        html={printPreview?.html ?? ""}
        titulo={printPreview?.titulo ?? ""}
        downloadBaseName={printPreview?.downloadBaseName}
      />
    </div>
  );
}
