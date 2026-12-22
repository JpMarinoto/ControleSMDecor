import type {
  ShopeeConferencia,
  ShopeeExtratoPeriodo,
  ShopeeConsumo,
  ShopeeGrupoMaterial,
  ShopeeLoja,
  ShopeePedido,
  ShopeePeriodoLucro,
  ShopeePrecificacaoOpcao,
  ShopeePreviaCusto,
  ShopeeResumoLoja,
  ShopeeResumoLucro,
  ShopeeSyncResultado,
  ShopeeVinculo,
} from "./shopeeApi";

// Autenticação por Token: o login devolve um token; guardamos em sessionStorage
// (some com o fechamento do navegador). Em homologação (Vite base /homolog/) a API fica em /homolog/api/.
function resolveApiBase(): string {
  const explicit = import.meta.env?.VITE_API_URL;
  if (explicit) return String(explicit).replace(/\/$/, "");
  const base = String(import.meta.env?.BASE_URL || "/");
  const root = base.endsWith("/") ? base.slice(0, -1) : base;
  return root ? `${root}/api` : "/api";
}
const API_BASE_URL = resolveApiBase();

/** Chave por API (produção vs /homolog) para não misturar tokens no mesmo domínio. */
const AUTH_TOKEN_KEY = `authToken:${API_BASE_URL}`;
const AUTH_TOKEN_KEY_LEGACY = "authToken";

/** Disparado quando a API responde 401 de autenticação (token inválido/expirado). */
export const AUTH_EXPIRED_EVENT = "smdecor:auth-expired";

function notifyAuthExpired(): void {
  if (typeof window === "undefined") return;
  clearAuthToken();
  window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
}

function isAuthFailureMessage(msg: string): boolean {
  const m = msg.trim().toLowerCase();
  return (
    m.includes("invalid token") ||
    m.includes("token inválido") ||
    m.includes("authentication credentials were not provided") ||
    m.includes("not_authenticated") ||
    m === "não autenticado." ||
    m.startsWith("não autenticado")
  );
}

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  const cur = sessionStorage.getItem(AUTH_TOKEN_KEY);
  if (cur) return cur;
  // Migra token legado (localStorage / chave antiga) para sessionStorage — sessão só nesta aba
  const legacy =
    sessionStorage.getItem(AUTH_TOKEN_KEY_LEGACY) ||
    localStorage.getItem(AUTH_TOKEN_KEY) ||
    (API_BASE_URL === "/api" ? localStorage.getItem(AUTH_TOKEN_KEY_LEGACY) : null);
  if (legacy) {
    setAuthToken(legacy);
    return legacy;
  }
  return null;
}

export function setAuthToken(token: string): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(AUTH_TOKEN_KEY, token);
  // Não persistir no localStorage: fechar o navegador encerra a sessão (mais seguro)
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY_LEGACY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY_LEGACY);
}

export function clearAuthToken(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY_LEGACY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY_LEGACY);
}

function authHeaders(): Record<string, string> {
  const t = getAuthToken();
  return t ? { Authorization: `Token ${t}` } : {};
}

function messageFromApiError(data: unknown): string {
  if (data == null) return '';
  if (typeof data === 'string') return data;
  if (typeof data !== 'object') return String(data);
  const o = data as Record<string, unknown>;
  if (typeof o.detail === 'string') return o.detail;
  if (typeof o.error === 'string') return o.error;
  const parts: string[] = [];
  for (const [, val] of Object.entries(o)) {
    if (Array.isArray(val) && val.length > 0) {
      const first = val[0];
      if (typeof first === 'string') parts.push(first);
    } else if (typeof val === 'string') parts.push(val);
  }
  return parts.join(' ') || '';
}

async function readJsonOrThrow(response: Response): Promise<unknown> {
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    const msg = messageFromApiError(body) || `Erro HTTP ${response.status}`;
    if (response.status === 401 && isAuthFailureMessage(msg)) {
      notifyAuthExpired();
      throw new Error("Sessão expirada ou inválida. Faça login novamente.");
    }
    throw new Error(msg);
  }
  return body;
}

export interface EstoqueItem {
  id: number;
  nome: string;
  estoque_atual: number;
  preco_unitario_base: number;
  total: number;
  categoria_id?: number | null;
  categoria_nome?: string | null;
  alterado_hoje?: boolean;
}

/** Resposta da API `/relatorio-lucros-vendas/` (margem por vendas no período). */
export interface RelatorioLucrosVendas {
  data_inicio: string;
  data_fim: string;
  receita_total: number;
  custo_total: number;
  lucro_total: number;
  por_cliente: { cliente_id: number; cliente_nome: string; receita: number; custo: number; lucro: number }[];
  por_produto: {
    produto_id: number;
    produto_nome: string;
    quantidade: number;
    receita: number;
    custo: number;
    lucro: number;
  }[];
}

/** Resposta da API `/relatorio-compras-periodo/` (compras por material/produto no intervalo). */
export interface RelatorioComprasPeriodo {
  data_inicio: string;
  data_fim: string;
  materiais: { material_id: number; nome: string; quantidade: number; total_gasto: number }[];
  produtos: { produto_id: number; nome: string; quantidade: number; total_gasto: number }[];
}

/** Resposta da API `/precificacoes/shopee/` (precificação salva no SQLite). */
export interface PrecificacaoShopeeApiRow {
  id: number;
  nome: string;
  usuarioId?: number;
  dataIso: string;
  mesReferencia: string;
  nfPercent: string;
  impostoPercent: string;
  linhas: unknown[];
}

/** Resposta da API `/precificacoes/tiktok/` (precificação TikTok Shop salva no SQLite). */
export interface PrecificacaoTiktokApiRow {
  id: number;
  nome: string;
  usuarioId?: number;
  dataIso: string;
  mesReferencia: string;
  nfPercent: string;
  impostoPercent: string;
  afiliadoPercent: string;
  comissaoPercent: string;
  comissaoCap: string;
  tarifaItem: string;
  ptePercent: string;
  pteCap: string;
  participarPte: boolean;
  linhas: unknown[];
}

export interface PrecificacaoUsuarioOption {
  id: number;
  username: string;
  nome: string;
  role: string;
  is_chefe: boolean;
  is_cliente?: boolean;
}

export const api = {
  // Auth
  authLogin: async (username: string, password: string) => {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/auth/login/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ username, password }),
      });
    } catch {
      throw new Error('Não foi possível conectar. Verifique a internet e tente novamente.');
    }
    let data: { error?: string; [k: string]: unknown } = {};
    let bodyText = '';
    try {
      bodyText = await response.text();
      if (bodyText) data = JSON.parse(bodyText) as typeof data;
    } catch {
      // body não é JSON
    }
    if (!response.ok) {
      const serverMsg = typeof data?.error === 'string' ? data.error : '';
      if (response.status === 401) throw new Error('Usuário ou senha incorretos.');
      if (response.status === 403) throw new Error('Acesso negado. Tente novamente.');
      if (response.status === 400) throw new Error(serverMsg || 'Dados inválidos.');
      throw new Error(serverMsg || 'Não foi possível entrar. Tente novamente.');
    }
    const token = data && typeof data === 'object' && data !== null && 'token' in data ? (data as { token: string }).token : null;
    if (token) setAuthToken(token);
    return data;
  },
  authLogout: async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/logout/`, {
        method: 'POST',
        headers: { ...authHeaders() },
      });
      await res.text();
    } finally {
      clearAuthToken();
    }
  },

  authVerifyPassword: async (password: string) => {
    const response = await fetch(`${API_BASE_URL}/auth/verify-password/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ password }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(messageFromApiError(body) || 'Senha incorreta');
    }
    return body;
  },

  authMe: async () => {
    const response = await fetch(`${API_BASE_URL}/auth/me/`, { headers: authHeaders() });
    if (!response.ok) {
      if (response.status === 401) {
        // Token inválido/ausente: limpa para não ficar preso em "Invalid token" nas próximas ações
        clearAuthToken();
      }
      return null;
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return null;
    }
    return data && typeof data === "object" && data !== null && "id" in data ? data : null;
  },

  /** Atualizar próprio perfil: nome de exibição e/ou senha (qualquer usuário logado). */
  updateMe: async (data: { nome_exibicao?: string; senha_atual?: string; nova_senha?: string }) => {
    const response = await fetch(`${API_BASE_URL}/auth/me/`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(data),
    });
    const text = await response.text();
    let body: { error?: string; field?: string; [k: string]: unknown } = {};
    try {
      if (text) body = JSON.parse(text) as typeof body;
    } catch {
      // ignore
    }
    if (!response.ok) {
      const msg = body?.error || text || `Erro ${response.status}`;
      throw new Error(msg);
    }
    return body && typeof body === "object" && "id" in body ? body : null;
  },

  // Usuários (apenas chefe)
  getUsuarios: async () => {
    const response = await fetch(`${API_BASE_URL}/usuarios/`, { headers: authHeaders() });
    if (!response.ok) {
      let body: { error?: string; detail?: string; hint?: string } = {};
      try {
        const text = await response.text();
        if (text) body = JSON.parse(text) as typeof body;
      } catch {
        // ignorar
      }
      const msg = body?.error || `Erro ${response.status}`;
      const hint = body?.hint ? ` — ${body.hint}` : "";
      const detail = body?.detail ? ` [${body.detail}]` : "";
      throw new Error(`${msg}${detail}${hint}`);
    }
    return response.json();
  },
  createUsuario: async (data: {
    username: string;
    password: string;
    nome_exibicao?: string;
    role?: string;
    pode_precificar?: boolean;
  }) => {
    const response = await fetch(`${API_BASE_URL}/usuarios/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    let out: { username?: string[]; password?: string[]; error?: string; [k: string]: unknown } = {};
    let bodyText = '';
    try {
      bodyText = await response.text();
      if (bodyText) out = JSON.parse(bodyText) as typeof out;
    } catch {
      // body não é JSON (ex.: página HTML de erro)
    }
    if (!response.ok) {
      const serverMsg =
        (typeof out?.error === 'string' && out.error) ||
        (Array.isArray(out?.username) && out.username[0]) ||
        (Array.isArray(out?.password) && out.password[0]) ||
        '';
      const hint = typeof (out as { hint?: string })?.hint === 'string' ? ` — ${(out as { hint: string }).hint}` : '';
      const detail = typeof (out as { detail?: string })?.detail === 'string' ? ` [${(out as { detail: string }).detail}]` : '';
      const byStatus: Record<number, string> = {
        400: 'Dados inválidos.',
        403: 'Sem permissão para criar usuários.',
        404: 'Serviço de usuários não encontrado. Verifique se o backend está a correr.',
        500: 'Erro interno no servidor ao criar usuário.',
      };
      const fallback = byStatus[response.status] || `Erro ao criar usuário (${response.status}).`;
      throw new Error(serverMsg ? `${serverMsg}${detail}${hint}` : fallback);
    }
    return out;
  },
  updateUsuario: async (
    id: number,
    data: { nome_exibicao?: string; role?: string; password?: string; pode_precificar?: boolean },
  ) => {
    const response = await fetch(`${API_BASE_URL}/usuarios/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      let err: { error?: string; hint?: string; detail?: string } = {};
      try {
        const text = await response.text();
        if (text) err = JSON.parse(text) as typeof err;
      } catch {
        // ignorar
      }
      const msg = err?.error || `Erro ${response.status} ao atualizar usuário`;
      const hint = err?.hint ? ` — ${err.hint}` : '';
      const detail = err?.detail ? ` [${err.detail}]` : '';
      throw new Error(`${msg}${detail}${hint}`);
    }
    return response.json();
  },
  deleteUsuario: async (id: number) => {
    const response = await fetch(`${API_BASE_URL}/usuarios/${id}/`, { method: 'DELETE', headers: authHeaders() });
    if (!response.ok) {
      let err: { error?: string; hint?: string; detail?: string } = {};
      try {
        const text = await response.text();
        if (text) err = JSON.parse(text) as typeof err;
      } catch {
        // ignorar
      }
      const msg = err?.error || `Erro ${response.status} ao desativar usuário`;
      const hint = err?.hint ? ` — ${err.hint}` : '';
      const detail = err?.detail ? ` [${err.detail}]` : '';
      throw new Error(`${msg}${detail}${hint}`);
    }
  },

  // Clientes
  getClientes: async (params?: { data_inicio?: string; data_fim?: string; incluir_inativos?: boolean }) => {
    const sp = new URLSearchParams();
    if (params?.data_inicio) sp.set('data_inicio', params.data_inicio);
    if (params?.data_fim) sp.set('data_fim', params.data_fim);
    if (params?.incluir_inativos) sp.set('incluir_inativos', '1');
    const qs = sp.toString();
    const url = qs ? `${API_BASE_URL}/clientes/?${qs}` : `${API_BASE_URL}/clientes/`;
    const response = await fetch(url, { headers: authHeaders() });
    return response.json();
  },
  
  createCliente: async (data: any) => {
    const response = await fetch(`${API_BASE_URL}/clientes/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  
  updateCliente: async (id: string, data: any) => {
    const response = await fetch(`${API_BASE_URL}/clientes/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  
  deleteCliente: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/clientes/${id}/`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string; code?: string; hint?: string };
      throw new Error(body.error || body.hint || 'Erro ao inativar');
    }
  },

  inativarCliente: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/clientes/${id}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ativo: false }),
    });
    if (!res.ok) throw new Error('Erro ao inativar');
    return res.json();
  },

  reativarCliente: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/clientes/${id}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ativo: true }),
    });
    if (!res.ok) throw new Error('Erro ao reativar');
    return res.json();
  },

  // Produtos
  getProdutos: async (params?: { incluir_inativos?: boolean }) => {
    const sp = new URLSearchParams();
    if (params?.incluir_inativos) sp.set("incluir_inativos", "1");
    const qs = sp.toString();
    const url = qs ? `${API_BASE_URL}/produtos/?${qs}` : `${API_BASE_URL}/produtos/`;
    const response = await fetch(url, { headers: authHeaders() });
    return response.json();
  },
  
  createProduto: async (data: any) => {
    const response = await fetch(`${API_BASE_URL}/produtos/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return readJsonOrThrow(response);
  },
  
  updateProduto: async (id: string, data: any) => {
    const response = await fetch(`${API_BASE_URL}/produtos/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return readJsonOrThrow(response);
  },
  
  deleteProduto: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/produtos/${id}/`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string; code?: string; hint?: string };
      throw new Error(body.error || body.hint || 'Erro ao excluir');
    }
  },

  inativarProduto: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/produtos/${id}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ativo: false }),
    });
    if (!res.ok) throw new Error('Erro ao inativar');
    return res.json();
  },

  /**
   * Apenas chefe. Pelo menos um de: preco_venda, preco_custo, margem_lucro_percent.
   * Com margem_lucro_percent: venda = custo × (1 + margem/100) por produto (custo em massa ou atual).
   * Sem margem no body: preco_venda e preco_custo atualizam e a margem cadastral é recalculada no servidor quando fizer sentido.
   */
  bulkUpdateProdutosPrecos: async (body: {
    ids: (string | number)[];
    preco_venda?: number | null;
    preco_custo?: number | null;
    margem_lucro_percent?: number | null;
  }) => {
    const payload: Record<string, unknown> = { ids: body.ids };
    if (body.preco_venda != null) payload.preco_venda = body.preco_venda;
    if (body.preco_custo != null) payload.preco_custo = body.preco_custo;
    if (body.margem_lucro_percent != null) payload.margem_lucro_percent = body.margem_lucro_percent;
    const response = await fetch(`${API_BASE_URL}/produtos/bulk-precos/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    });
    return readJsonOrThrow(response) as Promise<{ ok: number; failed: number; errors: { id: number; error: string }[] }>;
  },

  /** Apenas chefe. Envie preco_unitario_base e/ou preco_fabricacao (null zera o override de fabricação). */
  bulkUpdateMateriaisPrecos: async (body: {
    ids: (string | number)[];
    preco_unitario_base?: number;
    preco_fabricacao?: number | null;
  }) => {
    const payload: Record<string, unknown> = { ids: body.ids };
    if ('preco_unitario_base' in body) payload.preco_unitario_base = body.preco_unitario_base;
    if ('preco_fabricacao' in body) payload.preco_fabricacao = body.preco_fabricacao;
    const response = await fetch(`${API_BASE_URL}/materiais/bulk-precos/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    });
    return readJsonOrThrow(response) as Promise<{ ok: number; failed: number; errors: { id: number; error: string }[] }>;
  },

  // Vendas (backend retorna todas por padrão)
  getVendas: async () => {
    const response = await fetch(`${API_BASE_URL}/vendas/`, { headers: authHeaders() });
    if (!response.ok) return [];
    const data = await response.json().catch(() => null);
    return Array.isArray(data) ? data : [];
  },

  getRelatorioLucrosVendas: async (params: { data_inicio: string; data_fim: string; cliente_id?: string }) => {
    const sp = new URLSearchParams();
    sp.set('data_inicio', params.data_inicio);
    sp.set('data_fim', params.data_fim);
    if (params.cliente_id && params.cliente_id !== 'all') sp.set('cliente_id', params.cliente_id);
    const response = await fetch(`${API_BASE_URL}/relatorio-lucros-vendas/?${sp.toString()}`, {
      headers: authHeaders(),
    });
    return readJsonOrThrow(response) as Promise<RelatorioLucrosVendas>;
  },

  getRelatorioComprasPeriodo: async (params: { data_inicio: string; data_fim: string }) => {
    const sp = new URLSearchParams();
    sp.set('data_inicio', params.data_inicio);
    sp.set('data_fim', params.data_fim);
    const response = await fetch(`${API_BASE_URL}/relatorio-compras-periodo/?${sp.toString()}`, {
      headers: authHeaders(),
    });
    return readJsonOrThrow(response) as Promise<RelatorioComprasPeriodo>;
  },

  getVendaDetalhe: async (id: string) => {
    const response = await fetch(`${API_BASE_URL}/vendas/${id}/`, { headers: authHeaders() });
    return response.json();
  },

  patchVenda: async (
    id: string,
    body: { data?: string; data_venda?: string; marcada_paga?: boolean }
  ) => {
    const response = await fetch(`${API_BASE_URL}/vendas/${id}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  deleteVenda: async (id: string, motivo: string) => {
    const response = await fetch(`${API_BASE_URL}/vendas/${id}/`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ motivo }),
    });
    if (response.status === 204) return;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(messageFromApiError(body) || `HTTP ${response.status}`);
    }
  },

  addItemVenda: async (vendaId: string, data: { produto: number; quantidade: number; preco_unitario?: number }) => {
    const response = await fetch(`${API_BASE_URL}/vendas/${vendaId}/add_item/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  removeItemVenda: async (vendaId: string, itemId: number) => {
    await fetch(`${API_BASE_URL}/vendas/${vendaId}/itens/${itemId}/`, { method: 'DELETE', headers: authHeaders() });
  },

  updateItemVenda: async (vendaId: string, itemId: number, data: { quantidade?: number; preco_unitario?: number }) => {
    const response = await fetch(`${API_BASE_URL}/vendas/${vendaId}/itens/${itemId}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    const bodyText = await response.text();
    let bodyJson: any = null;
    try {
      bodyJson = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      bodyJson = null;
    }
    if (!response.ok) {
      const msg =
        (bodyJson && (bodyJson.error || bodyJson.detail)) ||
        (bodyJson && bodyJson.quantidade && bodyJson.quantidade[0]) ||
        (bodyJson && bodyJson.preco_unitario && bodyJson.preco_unitario[0]) ||
        `HTTP ${response.status}`;
      throw new Error(String(msg));
    }
    return bodyJson;
  },

  copiarVenda: async (vendaId: string) => {
    const response = await fetch(`${API_BASE_URL}/vendas/${vendaId}/copiar/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
    });
    return response.json();
  },

  getUltimoPrecoClienteProduto: async (clienteId: string, produtoId: string) => {
    const response = await fetch(
      `${API_BASE_URL}/ultimo-preco-cliente-produto/?cliente_id=${clienteId}&produto_id=${produtoId}`,
      { headers: authHeaders() }
    );
    const data = await response.json();
    return data?.preco ?? null;
  },

  createVenda: async (payload: Record<string, unknown>) => {
    const response = await fetch(`${API_BASE_URL}/vendas/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    });
    return readJsonOrThrow(response);
  },

  // Compras
  getCompras: async () => {
    const response = await fetch(`${API_BASE_URL}/compras/`, { headers: authHeaders() });
    if (!response.ok) return [];
    const data = await response.json().catch(() => null);
    return Array.isArray(data) ? data : [];
  },
  
  getCompraDetalhe: async (id: string) => {
    const response = await fetch(`${API_BASE_URL}/compras/${id}/`, { headers: authHeaders() });
    return response.json();
  },

  patchCompraOrdemData: async (
    id: string,
    body: {
      data?: string;
      data_compra?: string;
      numero_venda_fornecedor?: string;
    }
  ) => {
    const response = await fetch(`${API_BASE_URL}/compras/${id}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  addCompraItem: async (
    ordemId: string,
    data: {
      tipo: 'material' | 'produto';
      material?: number;
      produto?: number;
      quantidade: number;
      preco_no_dia: number;
    }
  ) => {
    const response = await fetch(`${API_BASE_URL}/compras/${ordemId}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return readJsonOrThrow(response);
  },

  updateCompra: async (
    id: string,
    data: {
      quantidade?: number;
      preco_no_dia?: number;
      material?: number;
      fornecedor?: number;
      produto?: number;
      /** Desambigua quando existem material e produto com o mesmo ID de linha. */
      tipo?: 'material' | 'produto';
    }
  ) => {
    const response = await fetch(`${API_BASE_URL}/compras/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return readJsonOrThrow(response);
  },

  deleteCompra: async (
    id: string,
    payload: { password: string; observacao: string; tipo?: 'material' | 'produto' }
  ) => {
    const response = await fetch(`${API_BASE_URL}/compras/${id}/`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        motivo: payload.observacao,
        observacao: payload.observacao,
        password: payload.password,
        ...(payload.tipo ? { tipo: payload.tipo } : {}),
      }),
    });
    if (response.status === 204) return;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(messageFromApiError(body) || `HTTP ${response.status}`);
    }
  },

  copiarCompra: async (compraId: string) => {
    const response = await fetch(`${API_BASE_URL}/compras/${compraId}/copiar/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
    });
    return response.json();
  },

  createCompra: async (data: any) => {
    const response = await fetch(`${API_BASE_URL}/compras/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    const body = await response.json();
    if (!response.ok) {
      const msg =
        body?.numero_venda_fornecedor?.[0] ??
        body?.fornecedor_id?.[0] ??
        body?.detail ??
        (typeof body === 'object' ? undefined : String(body));
      throw new Error(msg || 'Erro ao criar compra');
    }
    return body;
  },

  // Transações
  getTransactions: async () => {
    const response = await fetch(`${API_BASE_URL}/transacoes/`, { headers: authHeaders() });
    return response.json();
  },
  
  createTransaction: async (data: any) => {
    const response = await fetch(`${API_BASE_URL}/transacoes/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Fornecedores — por padrão só ativos; Cadastro usa incluir_inativos
  getFornecedores: async (params?: { incluir_inativos?: boolean }) => {
    const sp = new URLSearchParams();
    if (params?.incluir_inativos) sp.set('incluir_inativos', '1');
    const qs = sp.toString();
    const url = qs ? `${API_BASE_URL}/fornecedores/?${qs}` : `${API_BASE_URL}/fornecedores/`;
    const response = await fetch(url, { headers: authHeaders() });
    if (!response.ok) return [];
    const data = await response.json().catch(() => null);
    return Array.isArray(data) ? data : [];
  },
  
  createFornecedor: async (data: any) => {
    const response = await fetch(`${API_BASE_URL}/fornecedores/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  updateFornecedor: async (id: string, data: any) => {
    const response = await fetch(`${API_BASE_URL}/fornecedores/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  deleteFornecedor: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/fornecedores/${id}/`, { method: 'DELETE', headers: authHeaders() });
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string; code?: string; hint?: string };
      throw new Error(body.error || body.hint || 'Erro ao inativar');
    }
  },

  inativarFornecedor: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/fornecedores/${id}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ativo: false }),
    });
    if (!res.ok) throw new Error('Erro ao inativar');
    return res.json();
  },

  reativarFornecedor: async (id: string) => {
    const res = await fetch(`${API_BASE_URL}/fornecedores/${id}/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ativo: true }),
    });
    if (!res.ok) throw new Error('Erro ao reativar');
    return res.json();
  },

  /**
   * Compat: materiais = produtos (proxy legado).
   * Preferir getProdutos / createProduto / updateProduto no frontend novo.
   */
  getMateriais: async () => {
    const produtos = await api.getProdutos();
    const list = Array.isArray(produtos) ? produtos : [];
    return list.map((p: any) => ({
      id: p.id,
      nome: p.nome,
      categoria: p.categoria,
      fornecedor_padrao: p.fornecedor,
      fornecedor_padrao_id: p.fornecedor,
      fornecedor_padrao_nome: p.fornecedor_nome,
      preco_unitario_base: p.preco_custo,
      precoUnitarioBase: p.preco_custo,
      preco_fabricacao: p.preco_fabricacao,
      precoFabricacao: p.preco_fabricacao,
      estoque_atual: p.estoque_atual,
      eh_insumo: false,
    }));
  },

  createMaterial: async (data: any) => {
    const fornecedor =
      data.fornecedor ?? data.fornecedor_padrao ?? data.fornecedorPadrao ?? null;
    const preco =
      data.preco_custo ?? data.preco_unitario_base ?? data.precoUnitarioBase ?? 0;
    const payload: Record<string, unknown> = {
      nome: data.nome,
      categoria: data.categoria,
      eh_insumo: false,
      fabricado: false,
      revenda: false,
      fornecedor: fornecedor != null && fornecedor !== "" ? Number(fornecedor) : null,
      preco_custo: preco,
      preco_venda: data.preco_venda ?? 0,
      mao_obra_unitaria: 0,
      margem_lucro_percent: 0,
      descricao: data.descricao ?? "",
      insumos: [],
    };
    if ("preco_fabricacao" in data || "precoFabricacao" in data) {
      payload.preco_fabricacao = data.preco_fabricacao ?? data.precoFabricacao ?? null;
    }
    return api.createProduto(payload);
  },

  updateMaterial: async (id: string, data: any) => {
    const payload: Record<string, unknown> = { eh_insumo: false };
    if (data.nome != null) payload.nome = data.nome;
    if (data.categoria != null) payload.categoria = data.categoria;
    if ("fornecedor" in data || "fornecedor_padrao" in data || "fornecedorPadrao" in data) {
      const f = data.fornecedor ?? data.fornecedor_padrao ?? data.fornecedorPadrao;
      payload.fornecedor = f != null && f !== "" ? Number(f) : null;
    }
    if ("preco_custo" in data || "preco_unitario_base" in data || "precoUnitarioBase" in data) {
      payload.preco_custo = data.preco_custo ?? data.preco_unitario_base ?? data.precoUnitarioBase;
    }
    if ("preco_fabricacao" in data || "precoFabricacao" in data) {
      payload.preco_fabricacao = data.preco_fabricacao ?? data.precoFabricacao ?? null;
    }
    return api.updateProduto(id, payload);
  },

  deleteMaterial: async (id: string) => {
    await api.deleteProduto(id);
  },

  // Categorias
  getCategorias: async () => {
    const response = await fetch(`${API_BASE_URL}/categorias/`, { headers: authHeaders() });
    return response.json();
  },
  
  createCategoria: async (data: any) => {
    const response = await fetch(`${API_BASE_URL}/categorias/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  updateCategoria: async (id: string, data: any) => {
    const response = await fetch(`${API_BASE_URL}/categorias/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  deleteCategoria: async (id: string) => {
    await fetch(`${API_BASE_URL}/categorias/${id}/`, { method: 'DELETE', headers: authHeaders() });
  },

  // Contas Bancárias
  getContas: async () => {
    const response = await fetch(`${API_BASE_URL}/contas/`, { headers: authHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Erro ao carregar contas');
    return data;
  },
  
  createConta: async (data: any) => {
    const response = await fetch(`${API_BASE_URL}/contas/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  updateConta: async (id: string, data: any) => {
    const response = await fetch(`${API_BASE_URL}/contas/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  deleteConta: async (id: string) => {
    await fetch(`${API_BASE_URL}/contas/${id}/`, { method: 'DELETE', headers: authHeaders() });
  },

  // Logs
  getLogs: async () => {
    const response = await fetch(`${API_BASE_URL}/logs/`, { headers: authHeaders() });
    return response.json();
  },

  // Dívidas gerais
  getDividasGerais: async () => {
    const response = await fetch(`${API_BASE_URL}/dividas-gerais/`, { headers: authHeaders() });
    return response.json();
  },

  /** Snapshot financeiro ao fim do dia (23:59 America/Sao_Paulo). data = YYYY-MM-DD */
  getFinancasSnapshot: async (data: string) => {
    const sp = new URLSearchParams({ data });
    const response = await fetch(`${API_BASE_URL}/financas/snapshot/?${sp}`, { headers: authHeaders() });
    return readJsonOrThrow(response);
  },
  createDividaGeral: async (data: { nome: string; valor: number }) => {
    const response = await fetch(`${API_BASE_URL}/dividas-gerais/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  updateDividaGeral: async (id: string, data: { nome?: string; valor?: number }) => {
    const response = await fetch(`${API_BASE_URL}/dividas-gerais/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  deleteDividaGeral: async (id: string) => {
    await fetch(`${API_BASE_URL}/dividas-gerais/${id}/`, { method: 'DELETE', headers: authHeaders() });
  },

  // Funcionários
  getFuncionarios: async () => {
    const response = await fetch(`${API_BASE_URL}/funcionarios/`, { headers: authHeaders() });
    if (!response.ok) return [];
    const data = await response.json().catch(() => []);
    return Array.isArray(data) ? data : [];
  },
  createFuncionario: async (data: { nome: string; salario?: number; observacao?: string }) => {
    const response = await fetch(`${API_BASE_URL}/funcionarios/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  getFuncionarioDetalhe: async (id: string) => {
    const response = await fetch(`${API_BASE_URL}/funcionarios/${id}/`, { headers: authHeaders() });
    if (!response.ok) throw new Error('Funcionário não encontrado');
    return response.json();
  },
  updateFuncionario: async (id: string, data: { nome?: string; salario?: number; observacao?: string; ativo?: boolean }) => {
    const response = await fetch(`${API_BASE_URL}/funcionarios/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  deleteFuncionario: async (id: string) => {
    await fetch(`${API_BASE_URL}/funcionarios/${id}/`, { method: 'DELETE', headers: authHeaders() });
  },
  addFuncionarioHoraExtra: async (id: string, data: { quantidade_horas?: number; valor_hora?: number; valor_total?: number; data_referencia?: string; observacao?: string }) => {
    const response = await fetch(`${API_BASE_URL}/funcionarios/${id}/horas-extras/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  removeFuncionarioHoraExtra: async (id: string, heId: number) => {
    await fetch(`${API_BASE_URL}/funcionarios/${id}/horas-extras/${heId}/`, { method: 'DELETE', headers: authHeaders() });
  },
  addFuncionarioPagamento: async (id: string, data: { valor: number; data_pagamento?: string; observacao?: string }) => {
    const response = await fetch(`${API_BASE_URL}/funcionarios/${id}/pagamentos/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Outros a receber
  getOutrosAReceber: async () => {
    const response = await fetch(`${API_BASE_URL}/outros-a-receber/`, { headers: authHeaders() });
    return response.json();
  },
  createOutrosAReceber: async (data: { descricao: string; valor: number; data_prevista?: string }) => {
    const response = await fetch(`${API_BASE_URL}/outros-a-receber/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  updateOutrosAReceber: async (id: string, data: { descricao?: string; valor?: number; data_prevista?: string }) => {
    const response = await fetch(`${API_BASE_URL}/outros-a-receber/${id}/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  deleteOutrosAReceber: async (id: string) => {
    await fetch(`${API_BASE_URL}/outros-a-receber/${id}/`, { method: 'DELETE', headers: authHeaders() });
  },

  // Saídas (movimentações)
  getSaidas: async () => {
    const response = await fetch(`${API_BASE_URL}/saidas/`, { headers: authHeaders() });
    return response.json();
  },
  createSaida: async (data: { descricao: string; valor: number }) => {
    const response = await fetch(`${API_BASE_URL}/saidas/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Estoque
  getEstoque: async (): Promise<{ materiais: EstoqueItem[]; produtos: EstoqueItem[] }> => {
    const response = await fetch(`${API_BASE_URL}/estoque/`, { headers: authHeaders() });
    const data = await response.json();
    if (data && typeof data === 'object' && 'materiais' in data && 'produtos' in data) {
      return { materiais: data.materiais ?? [], produtos: data.produtos ?? [] };
    }
    return { materiais: Array.isArray(data) ? data : [], produtos: [] };
  },
  getEstoqueUltimaAtualizacao: async (): Promise<{
    last_update: null | { kind: 'material' | 'produto'; data: string | null; item_nome: string; detalhe: string; observacao?: string };
  }> => {
    const response = await fetch(`${API_BASE_URL}/estoque/ultima-atualizacao/`, { headers: authHeaders() });
    const data = await response.json().catch(() => ({ last_update: null }));
    return data && typeof data === 'object' && 'last_update' in data ? (data as any) : { last_update: null };
  },
  ajusteEstoque: async (data: {
    produto_id?: number;
    material_id?: number;
    tipo?: 'entrada' | 'saida';
    quantidade?: number;
    quantidade_nova?: number;
    observacao?: string;
  }) => {
    const payload = {
      ...data,
      produto_id: data.produto_id ?? data.material_id,
    };
    const response = await fetch(`${API_BASE_URL}/estoque/ajuste/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    });
    return response.json();
  },
  ajusteEstoqueProduto: async (data: {
    produto_id: number;
    quantidade_nova: number;
    observacao?: string;
  }) => {
    const response = await fetch(`${API_BASE_URL}/estoque/ajuste-produto/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Caixa (pagamento cliente/fornecedor)
  caixaPagamento: async (data: { tipo: 'cliente' | 'fornecedor'; valor: number; metodo: string; data?: string; observacao?: string; cliente_id?: number; fornecedor_id?: number; conta_id?: number }) => {
    const response = await fetch(`${API_BASE_URL}/caixa/pagamento/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  getCaixaHistorico: async (limit?: number) => {
    const url = limit != null ? `${API_BASE_URL}/caixa/historico/?limit=${limit}` : `${API_BASE_URL}/caixa/historico/`;
    const response = await fetch(url, { headers: authHeaders() });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { items: [] };
    }
    try {
      const data = await response.json();
      return data && typeof data === 'object' && Array.isArray(data.items) ? data : { items: [] };
    } catch {
      return { items: [] };
    }
  },

  // Conta: movimentos e atualizar saldo
  getContaMovimentos: async (contaId: string) => {
    const response = await fetch(`${API_BASE_URL}/contas/${contaId}/movimentos/`, { headers: authHeaders() });
    return response.json();
  },
  createContaMovimento: async (contaId: string, data: { tipo: 'entrada' | 'saida'; descricao: string; valor: number }) => {
    const response = await fetch(`${API_BASE_URL}/contas/${contaId}/movimentos/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },
  atualizarSaldoConta: async (contaId: string, saldo: number) => {
    const response = await fetch(`${API_BASE_URL}/contas/${contaId}/atualizar-saldo/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ saldo }),
    });
    return response.json();
  },

  // Cliente detalhe
  getClienteDetalhe: async (id: string) => {
    const response = await fetch(`${API_BASE_URL}/clientes/${id}/detalhe/`, { headers: authHeaders() });
    return response.json();
  },

  /** Preços específicos por produto para um cliente (chefe). */
  getClientePrecosProdutos: async (clienteId: string) => {
    const response = await fetch(`${API_BASE_URL}/clientes/${clienteId}/precos-produtos/`, { headers: authHeaders() });
    if (!response.ok) throw new Error("Erro ao carregar preços");
    return response.json();
  },
  setClientePrecoProduto: async (clienteId: string, data: { produto_id: number; preco: number }) => {
    const url = `${API_BASE_URL}/clientes/${clienteId}/precos-produtos/`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(data),
    });
    const bodyText = await response.text();
    let bodyJson: unknown = null;
    try {
      bodyJson = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      bodyJson = bodyText;
    }
    if (!response.ok) {
      const err = bodyJson as Record<string, unknown> | null;
      const partes: string[] = [
        `HTTP ${response.status} ${response.statusText}`,
        `URL: ${url}`,
        `Enviado: produto_id=${data.produto_id}, preco=${data.preco}`,
      ];
      if (err && typeof err === "object") {
        const msg =
          (Array.isArray(err.preco) && err.preco[0]) ||
          (Array.isArray(err.produto_id) && err.produto_id[0]) ||
          (typeof err.error === "string" && err.error) ||
          (typeof err.detail === "string" && err.detail);
        if (msg) partes.push(`Servidor: ${msg}`);
        partes.push(`Resposta: ${JSON.stringify(err)}`);
      } else if (bodyText) {
        partes.push(`Resposta: ${bodyText}`);
      }
      throw new Error(partes.join(" | "));
    }
    return (bodyJson ?? {}) as { id: number; produto_id: number; produto_nome: string; preco: number };
  },
  /** Vários preços específicos de uma vez (chefe). */
  setClientePrecoProdutosBulk: async (
    clienteId: string,
    updates: { produto_id: number; preco: number }[]
  ): Promise<{
    ok: number;
    failed: number;
    saved: { id: number; produto_id: number; produto_nome: string; preco: number; created?: boolean }[];
    errors: { index?: number; produto_id?: number; error: string }[];
  }> => {
    const url = `${API_BASE_URL}/clientes/${clienteId}/precos-produtos/`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ updates }),
    });
    const bodyText = await response.text();
    let bodyJson: Record<string, unknown> | null = null;
    try {
      bodyJson = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : null;
    } catch {
      bodyJson = null;
    }
    if (!response.ok) {
      const msg =
        (bodyJson && typeof bodyJson.error === "string" && bodyJson.error) ||
        `HTTP ${response.status}`;
      throw new Error(msg);
    }
    const saved = Array.isArray(bodyJson?.saved) ? bodyJson.saved : [];
    const errors = Array.isArray(bodyJson?.errors) ? bodyJson.errors : [];
    return {
      ok: typeof bodyJson?.ok === "number" ? bodyJson.ok : saved.length,
      failed: typeof bodyJson?.failed === "number" ? bodyJson.failed : errors.length,
      saved: saved as { id: number; produto_id: number; produto_nome: string; preco: number; created?: boolean }[],
      errors: errors as { index?: number; produto_id?: number; error: string }[],
    };
  },
  deleteClientePrecoProduto: async (clienteId: string, produtoId: number) => {
    const response = await fetch(
      `${API_BASE_URL}/clientes/${clienteId}/precos-produtos/?produto_id=${produtoId}`,
      { method: "DELETE", headers: authHeaders() }
    );
    if (!response.ok && response.status !== 404) throw new Error("Erro ao remover preço");
  },

  // Fornecedor detalhe e materiais do fornecedor
  getFornecedorDetalhe: async (id: string) => {
    const response = await fetch(`${API_BASE_URL}/fornecedores/${id}/detalhe/`, { headers: authHeaders() });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    let text = await response.text();
    // Fallback: backend pode enviar Infinity/-Infinity/NaN (inválido em JSON); corrige antes do parse
    text = text.replace(/:\s*Infinity\b/g, ':0').replace(/:\s*-Infinity\b/g, ':0').replace(/:\s*NaN\b/g, ':0');
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("Resposta inválida (JSON) do servidor");
    }
  },

  /** Só chefe. Body: { marcada_paga, ordem_id? } ou { marcada_paga, linha_id?: "mat-1"|"prod-2" } */
  patchFornecedorCompraMarcacaoPaga: async (
    fornecedorId: string,
    body: { marcada_paga: boolean; ordem_id?: number; linha_id?: string }
  ) => {
    const response = await fetch(`${API_BASE_URL}/fornecedores/${fornecedorId}/compra-marcacao-paga/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  getFornecedorMateriais: async (id: string): Promise<{ id: number; nome: string; preco_unitario_base: number }[]> => {
    const response = await fetch(`${API_BASE_URL}/fornecedores/${id}/materiais/`, { headers: authHeaders() });
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  },
  getFornecedorProdutos: async (
    id: string
  ): Promise<{ id: number; nome: string; preco_venda: number; estoque_atual: number; ativo: boolean }[]> => {
    const response = await fetch(`${API_BASE_URL}/fornecedores/${id}/produtos/`, { headers: authHeaders() });
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  },
  pagarFornecedor: async (id: string, valor: number) => {
    const response = await fetch(`${API_BASE_URL}/fornecedores/${id}/detalhe/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ valor }),
    });
    return response.json();
  },

  /** Editar pagamento de cliente (chefe). Metodo: Pix, Dinheiro, Cartão crédito, Cartão débito, Cheque */
  updatePagamentoCliente: async (
    pagamentoId: number | string,
    body: { valor?: number; metodo?: string; data?: string; conta_id?: number | null; observacao?: string }
  ) => {
    const response = await fetch(`${API_BASE_URL}/pagamentos/cliente/${pagamentoId}/`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    if (!response.ok) {
      const err = data as Record<string, unknown>;
      const msg =
        (typeof err?.error === "string" && err.error) ||
        (Array.isArray(err?.valor) && String(err.valor[0])) ||
        `HTTP ${response.status}`;
      throw new Error(msg);
    }
    return data as Record<string, unknown>;
  },

  deletePagamentoCliente: async (pagamentoId: number | string, motivo: string) => {
    const response = await fetch(`${API_BASE_URL}/pagamentos/cliente/${pagamentoId}/`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ motivo }),
    });
    if (!response.ok && response.status !== 204) {
      const text = await response.text();
      let msg = text;
      try {
        const j = JSON.parse(text) as unknown;
        msg = messageFromApiError(j) || text;
      } catch {
        /* usar texto cru */
      }
      throw new Error(msg || `HTTP ${response.status}`);
    }
  },

  updatePagamentoFornecedor: async (
    pagamentoId: number | string,
    body: { valor?: number; metodo?: string; data?: string; conta_id?: number | null; observacao?: string }
  ) => {
    const response = await fetch(`${API_BASE_URL}/pagamentos/fornecedor/${pagamentoId}/`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    if (!response.ok) {
      const err = data as Record<string, unknown>;
      const msg =
        (typeof err?.error === "string" && err.error) ||
        (Array.isArray(err?.valor) && String(err.valor[0])) ||
        `HTTP ${response.status}`;
      throw new Error(msg);
    }
    return data as Record<string, unknown>;
  },

  deletePagamentoFornecedor: async (pagamentoId: number | string, motivo: string) => {
    const response = await fetch(`${API_BASE_URL}/pagamentos/fornecedor/${pagamentoId}/`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ motivo }),
    });
    if (!response.ok && response.status !== 204) {
      const text = await response.text();
      let msg = text;
      try {
        const j = JSON.parse(text) as unknown;
        msg = messageFromApiError(j) || text;
      } catch {
        /* usar texto cru */
      }
      throw new Error(msg || `HTTP ${response.status}`);
    }
  },

  registrarImpressao: async (body: {
    tipo: string;
    titulo?: string;
    html: string;
    meta?: Record<string, unknown>;
  }) => {
    const response = await fetch(`${API_BASE_URL}/impressoes/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  getPrecificacoesShopee: async (usuarioId?: number | null): Promise<PrecificacaoShopeeApiRow[]> => {
    const q = usuarioId != null ? `?usuario_id=${usuarioId}` : "";
    const response = await fetch(`${API_BASE_URL}/precificacoes/shopee/${q}`, {
      headers: authHeaders(),
    });
    const data = await readJsonOrThrow(response);
    return Array.isArray(data) ? (data as PrecificacaoShopeeApiRow[]) : [];
  },

  savePrecificacaoShopee: async (body: {
    nome: string;
    mesReferencia: string;
    nfPercent: string;
    impostoPercent: string;
    linhas: unknown[];
    usuario_id?: number;
  }) => {
    const response = await fetch(`${API_BASE_URL}/precificacoes/shopee/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<PrecificacaoShopeeApiRow>;
  },

  deletePrecificacaoShopee: async (id: number | string, usuarioId?: number | null) => {
    const q = usuarioId != null ? `?usuario_id=${usuarioId}` : "";
    const response = await fetch(`${API_BASE_URL}/precificacoes/shopee/${id}/${q}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!response.ok && response.status !== 204) {
      const text = await response.text();
      let msg = text;
      try {
        const j = JSON.parse(text) as unknown;
        msg = messageFromApiError(j) || text;
      } catch {
        /* usar texto cru */
      }
      throw new Error(msg || `HTTP ${response.status}`);
    }
  },

  getPrecificacoesTiktok: async (usuarioId?: number | null): Promise<PrecificacaoTiktokApiRow[]> => {
    const q = usuarioId != null ? `?usuario_id=${usuarioId}` : "";
    const response = await fetch(`${API_BASE_URL}/precificacoes/tiktok/${q}`, {
      headers: authHeaders(),
    });
    const data = await readJsonOrThrow(response);
    return Array.isArray(data) ? (data as PrecificacaoTiktokApiRow[]) : [];
  },

  savePrecificacaoTiktok: async (body: {
    nome: string;
    mesReferencia: string;
    nfPercent: string;
    impostoPercent: string;
    afiliadoPercent: string;
    comissaoPercent: string;
    comissaoCap: string;
    tarifaItem: string;
    ptePercent: string;
    pteCap: string;
    participarPte: boolean;
    linhas: unknown[];
    usuario_id?: number;
  }) => {
    const response = await fetch(`${API_BASE_URL}/precificacoes/tiktok/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<PrecificacaoTiktokApiRow>;
  },

  deletePrecificacaoTiktok: async (id: number | string, usuarioId?: number | null) => {
    const q = usuarioId != null ? `?usuario_id=${usuarioId}` : "";
    const response = await fetch(`${API_BASE_URL}/precificacoes/tiktok/${id}/${q}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!response.ok && response.status !== 204) {
      const text = await response.text();
      let msg = text;
      try {
        const j = JSON.parse(text) as unknown;
        msg = messageFromApiError(j) || text;
      } catch {
        /* usar texto cru */
      }
      throw new Error(msg || `HTTP ${response.status}`);
    }
  },

  getPrecificacaoUsuarios: async (): Promise<PrecificacaoUsuarioOption[]> => {
    const response = await fetch(`${API_BASE_URL}/precificacoes/usuarios/`, {
      headers: authHeaders(),
    });
    const data = await readJsonOrThrow(response);
    return Array.isArray(data) ? (data as PrecificacaoUsuarioOption[]) : [];
  },

  getShopeeIntegracaoStatus: async () => {
    const response = await fetch(`${API_BASE_URL}/shopee/status/`, { headers: authHeaders() });
    return readJsonOrThrow(response) as Promise<{
      conectado: boolean;
      modo: "desenvolvimento" | "producao" | "sandbox";
      mensagem: string;
      shop_id?: string | null;
      lojas?: {
        id: number;
        nome: string;
        partner_id: string;
        partner_key_definida: boolean;
        redirect_url: string;
        ambiente: "sandbox" | "producao";
        shop_id: string;
        merchant_id: string;
        token_expires_at?: string | null;
        conectado: boolean;
        criado_em?: string | null;
        atualizado_em?: string | null;
      }[];
      total_lojas?: number;
      lojas_conectadas?: number;
      proximos_passos: string[];
    }>;
  },

  getShopeeLojas: async () => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/`, { headers: authHeaders() });
    return readJsonOrThrow(response) as Promise<
      {
        id: number;
        nome: string;
        partner_id: string;
        partner_key_definida: boolean;
        redirect_url: string;
        ambiente: "sandbox" | "producao";
        shop_id: string;
        merchant_id: string;
        token_expires_at?: string | null;
        conectado: boolean;
        criado_em?: string | null;
        atualizado_em?: string | null;
      }[]
    >;
  },

  createShopeeLoja: async (body: {
    nome: string;
    partner_id?: string;
    partner_key?: string;
    redirect_url?: string;
    ambiente?: "sandbox" | "producao";
  }) => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  updateShopeeLoja: async (
    id: number,
    body: {
      nome: string;
      partner_id?: string;
      partner_key?: string;
      redirect_url?: string;
      ambiente?: "sandbox" | "producao";
    }
  ) => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${id}/`, {
      method: "PATCH",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  deleteShopeeLoja: async (id: number) => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${id}/`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!response.ok && response.status !== 204) {
      const text = await response.text();
      let msg = text;
      try {
        const j = JSON.parse(text) as unknown;
        msg = messageFromApiError(j) || text;
      } catch {
        /* usar texto cru */
      }
      throw new Error(msg || `HTTP ${response.status}`);
    }
  },

  startShopeeOAuth: async (lojaId: number) => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/oauth/start/`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json", Accept: "application/json" },
      body: "{}",
    });
    return readJsonOrThrow(response) as Promise<{
      auth_url: string;
      loja_id: number;
      ambiente: string;
      aviso_sandbox: boolean;
    }>;
  },

  getShopeeResumoLucro: async (
    periodo: ShopeePeriodoLucro = "dia",
    params?: { data_inicio?: string; data_fim?: string; loja_id?: number | null }
  ): Promise<ShopeeResumoLucro> => {
    const qs = new URLSearchParams({ periodo });
    if (params?.data_inicio) qs.set("data_inicio", params.data_inicio);
    if (params?.data_fim) qs.set("data_fim", params.data_fim);
    if (params?.loja_id) qs.set("loja_id", String(params.loja_id));
    const response = await fetch(`${API_BASE_URL}/shopee/resumo-lucro/?${qs}`, {
      headers: authHeaders(),
    });
    return readJsonOrThrow(response) as Promise<ShopeeResumoLucro>;
  },

  sincronizarShopee: async (
    lojaId: number,
    dataInicio: string,
    dataFim: string
  ): Promise<ShopeeSyncResultado> => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/sincronizar/`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ periodo: "intervalo", data_inicio: dataInicio, data_fim: dataFim }),
    });
    return readJsonOrThrow(response) as Promise<ShopeeSyncResultado>;
  },

  getShopeePedidos: async (
    lojaId: number,
    periodo: ShopeePeriodoLucro,
    params?: { data_inicio?: string; data_fim?: string; status?: string }
  ): Promise<ShopeePedido[]> => {
    const qs = new URLSearchParams({ periodo });
    if (params?.data_inicio) qs.set("data_inicio", params.data_inicio);
    if (params?.data_fim) qs.set("data_fim", params.data_fim);
    if (params?.status) qs.set("status", params.status);
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/pedidos/?${qs}`, {
      headers: authHeaders(),
    });
    const data = await readJsonOrThrow(response);
    return Array.isArray(data) ? (data as ShopeePedido[]) : [];
  },

  getShopeeVinculos: async (
    lojaId: number,
    periodo?: { periodo: ShopeePeriodoLucro; data_inicio?: string; data_fim?: string }
  ): Promise<ShopeeVinculo[]> => {
    const qs = new URLSearchParams();
    if (periodo) {
      qs.set("periodo", periodo.periodo);
      if (periodo.data_inicio) qs.set("data_inicio", periodo.data_inicio);
      if (periodo.data_fim) qs.set("data_fim", periodo.data_fim);
    }
    const sufixo = qs.toString() ? `?${qs}` : "";
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/vinculos/${sufixo}`, {
      headers: authHeaders(),
    });
    const data = await readJsonOrThrow(response);
    return Array.isArray(data) ? (data as ShopeeVinculo[]) : [];
  },

  refazerCustosShopee: async (
    lojaId: number,
    params: { periodo: ShopeePeriodoLucro; data_inicio?: string; data_fim?: string }
  ): Promise<{ pedidos: number; data_inicio: string; data_fim: string }> => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/custos/refazer/`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    return readJsonOrThrow(response) as Promise<{ pedidos: number; data_inicio: string; data_fim: string }>;
  },

  getShopeeExtratoTaxas: async (
    lojaId: number,
    params: { periodo: ShopeePeriodoLucro; data_inicio?: string; data_fim?: string }
  ): Promise<ShopeeExtratoPeriodo> => {
    const qs = new URLSearchParams({ periodo: params.periodo });
    if (params.data_inicio) qs.set("data_inicio", params.data_inicio);
    if (params.data_fim) qs.set("data_fim", params.data_fim);
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/taxas/?${qs}`, { headers: authHeaders() });
    return readJsonOrThrow(response) as Promise<ShopeeExtratoPeriodo>;
  },

  getShopeeConferencia: async (
    lojaId: number,
    params: { periodo: ShopeePeriodoLucro; data_inicio?: string; data_fim?: string; precificacao_id?: number | null }
  ): Promise<ShopeeConferencia> => {
    const qs = new URLSearchParams({ periodo: params.periodo });
    if (params.data_inicio) qs.set("data_inicio", params.data_inicio);
    if (params.data_fim) qs.set("data_fim", params.data_fim);
    if (params.precificacao_id) qs.set("precificacao_id", String(params.precificacao_id));
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/conferencia/?${qs}`, { headers: authHeaders() });
    return readJsonOrThrow(response) as Promise<ShopeeConferencia>;
  },

  getShopeePrecificacaoLinhas: async (
    precificacaoId: number,
    vinculoId?: number
  ): Promise<{
    id: number;
    nome: string;
    linhas: { indice: number; descricao: string; unidade: number; custo: number; pecas: number; insumos: number; imposto: number; venda: number }[];
    sugerida: { indice: number; exata: boolean } | null;
  }> => {
    const qs = vinculoId ? `?vinculo_id=${vinculoId}` : "";
    const response = await fetch(`${API_BASE_URL}/shopee/precificacoes/${precificacaoId}/linhas/${qs}`, {
      headers: authHeaders(),
    });
    return readJsonOrThrow(response);
  },

  updateShopeeVinculo: async (
    id: number,
    body: {
      produto_id?: number | null;
      quantidade_por_venda?: number;
      custo_origem?: string;
      custo_unitario?: number | null;
      materiais?: { material_id: number; quantidade: number; principal?: boolean }[];
      precificacao_linha?: { precificacao_id: number; indice: number };
    }
  ): Promise<ShopeeVinculo> => {
    const response = await fetch(`${API_BASE_URL}/shopee/vinculos/${id}/`, {
      method: "PATCH",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<ShopeeVinculo>;
  },

  getShopeePrecificacoes: async (): Promise<ShopeePrecificacaoOpcao[]> => {
    const response = await fetch(`${API_BASE_URL}/shopee/precificacoes/`, { headers: authHeaders() });
    const data = await readJsonOrThrow(response);
    return Array.isArray(data) ? (data as ShopeePrecificacaoOpcao[]) : [];
  },

  previaCustosShopee: async (lojaId: number, precificacaoId: number) => {
    const response = await fetch(
      `${API_BASE_URL}/shopee/lojas/${lojaId}/custos/importar/?precificacao_id=${precificacaoId}`,
      { headers: authHeaders() }
    );
    return readJsonOrThrow(response) as Promise<{
      precificacao: { id: number; nome: string; nf_percent: string; imposto_percent: string };
      linhas: ShopeePreviaCusto[];
    }>;
  },

  importarCustosShopee: async (
    lojaId: number,
    body: { precificacao_id: number; somente_sem_custo?: boolean; ids?: number[] }
  ) => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/custos/importar/`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<{
      atualizados: number;
      sem_linha: number;
      estimados: number;
      loja: ShopeeLoja;
    }>;
  },

  updateShopeeImposto: async (lojaId: number, body: { nf_percent: number; imposto_percent: number }) => {
    const response = await fetch(`${API_BASE_URL}/shopee/lojas/${lojaId}/imposto/`, {
      method: "PATCH",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<ShopeeLoja>;
  },

  getShopeeGruposMateriais: async (lojaId?: number | null): Promise<ShopeeGrupoMaterial[]> => {
    const qs = lojaId ? `?loja_id=${lojaId}` : "";
    const response = await fetch(`${API_BASE_URL}/shopee/materiais/grupos/${qs}`, { headers: authHeaders() });
    const data = await readJsonOrThrow(response);
    return Array.isArray(data) ? (data as ShopeeGrupoMaterial[]) : [];
  },

  aplicarMaterialGrupoShopee: async (body: { grupo: string; material_id: number; loja_id?: number | null }) => {
    const response = await fetch(`${API_BASE_URL}/shopee/materiais/grupos/`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<{ atualizadas: number }>;
  },

  getShopeeConsumoMateriais: async (params: {
    data_inicio?: string;
    data_fim?: string;
    /** Dia de envio (pedidos pagos que saem neste dia). */
    dia?: string;
    loja_id?: number | null;
  }): Promise<ShopeeConsumo> => {
    const qs = new URLSearchParams();
    if (params.dia) qs.set("dia", params.dia);
    if (params.data_inicio) qs.set("data_inicio", params.data_inicio);
    if (params.data_fim) qs.set("data_fim", params.data_fim);
    if (params.loja_id) qs.set("loja_id", String(params.loja_id));
    const response = await fetch(`${API_BASE_URL}/shopee/materiais/consumo/?${qs}`, { headers: authHeaders() });
    return readJsonOrThrow(response) as Promise<ShopeeConsumo>;
  },

  getShopeeResumoLojas: async (
    periodo: ShopeePeriodoLucro,
    params?: { data_inicio?: string; data_fim?: string }
  ): Promise<{ lojas: ShopeeResumoLoja[]; data_inicio: string; data_fim: string }> => {
    const qs = new URLSearchParams({ periodo });
    if (params?.data_inicio) qs.set("data_inicio", params.data_inicio);
    if (params?.data_fim) qs.set("data_fim", params.data_fim);
    const response = await fetch(`${API_BASE_URL}/shopee/resumo-lojas/?${qs}`, { headers: authHeaders() });
    return readJsonOrThrow(response) as Promise<{ lojas: ShopeeResumoLoja[]; data_inicio: string; data_fim: string }>;
  },

  getTerceirizacaoControle: async (
    status: "no_terceiro" | "retornada" | "todos" = "no_terceiro",
    terceiroId?: number | string
  ) => {
    const qs = new URLSearchParams({ status });
    if (terceiroId) qs.set("terceiro_id", String(terceiroId));
    const response = await fetch(`${API_BASE_URL}/terceirizacao/?${qs}`, {
      headers: authHeaders(),
    });
    if (!response.ok) return [];
    const data = await response.json().catch(() => null);
    return Array.isArray(data) ? data : [];
  },

  getTerceirizacaoTerceiro: async (terceiroId: string | number) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/terceiro/${terceiroId}/`, {
      headers: authHeaders(),
    });
    return readJsonOrThrow(response) as Promise<{
      terceiro_id: number;
      terceiro_nome: string;
      resumo: {
        qtd_enviada: number;
        qtd_no_terceiro: number;
        qtd_retornada: number;
        valor_mao_obra: number;
        romaneios: number;
        romaneios_abertos: number;
        romaneios_concluidos: number;
      };
      fechamento: {
        qtd_enviada: number;
        qtd_retornada: number;
        qtd_pendente: number;
        total_mao_obra: number;
        romaneios_abertos: number;
        romaneios_concluidos: number;
      };
      romaneios: unknown[];
      romaneios_abertos: {
        compra_id: number | null;
        numero_venda_fornecedor: string;
        fornecedor_compra_nome: string;
        compra_data: string | null;
        qtd_enviada: number;
        qtd_no_terceiro: number;
        qtd_retornada: number;
        valor_mao_obra: number;
        concluido: boolean;
        pecas: {
          id: number;
          produto_id?: number;
          produto_nome: string;
          quantidade: number;
          quantidade_retornada: number;
          quantidade_no_terceiro: number;
          valor_mao_obra: number;
          status: string;
          status_label: string;
          data_envio: string | null;
          observacao: string;
          compra_id: number | null;
        }[];
      }[];
      romaneios_concluidos: {
        compra_id: number | null;
        numero_venda_fornecedor: string;
        fornecedor_compra_nome: string;
        compra_data: string | null;
        qtd_enviada: number;
        qtd_no_terceiro: number;
        qtd_retornada: number;
        valor_mao_obra: number;
        concluido: boolean;
        pecas: {
          id: number;
          produto_id?: number;
          produto_nome: string;
          quantidade: number;
          quantidade_retornada: number;
          quantidade_no_terceiro: number;
          valor_mao_obra: number;
          status: string;
          status_label: string;
          data_envio: string | null;
          observacao: string;
          compra_id: number | null;
        }[];
      }[];
    }>;
  },

  retornarTerceirizacao: async (body: {
    peca_id: number;
    quantidade: number;
    data_retorno?: string;
    observacao?: string;
    /** Quando volta outro SKU (ex.: enviou 45x10, veio 40x10). */
    produto_recebido_id?: number | string | null;
  }) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/retornar/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<{
      ok: boolean;
      aplicado: number;
      excedente: number;
      avisos: string[];
      distribuicao: { peca_id: number; compra_id: number | null; quantidade: number; produto_nome: string }[];
      romaneios_concluidos: number[];
      disponivel_romaneio: number;
      disponivel_total_produto: number;
    }>;
  },

  getTerceirizacaoHistorico: async (params?: {
    terceiro_id?: number | string;
    compra_id?: number | string;
    peca_id?: number | string;
    data_inicio?: string;
    data_fim?: string;
    pago?: "all" | "aberto" | "pago" | boolean;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.terceiro_id) qs.set("terceiro_id", String(params.terceiro_id));
    if (params?.compra_id) qs.set("compra_id", String(params.compra_id));
    if (params?.peca_id) qs.set("peca_id", String(params.peca_id));
    if (params?.data_inicio) qs.set("data_inicio", params.data_inicio);
    if (params?.data_fim) qs.set("data_fim", params.data_fim);
    if (params?.pago === true || params?.pago === "pago") qs.set("pago", "1");
    if (params?.pago === false || params?.pago === "aberto") qs.set("pago", "0");
    if (params?.limit) qs.set("limit", String(params.limit));
    const response = await fetch(`${API_BASE_URL}/terceirizacao/historico/?${qs}`, {
      headers: authHeaders(),
    });
    // Falha precisa virar erro: devolver zeros mostraria "R$ 0,00" a pagar.
    const data = (await readJsonOrThrow(response)) as any;
    // Compatível com resposta antiga (lista) e nova (objeto com resumo)
    if (Array.isArray(data)) {
      const itens = data as Array<{
        quantidade?: number;
        valor_mao_obra?: number;
        valor_mao_obra_total?: number;
        terceiro_id?: number | null;
        terceiro_nome?: string;
        pago?: boolean;
      }>;
      const porMap = new Map<
        string | number,
        { terceiro_id: number | null; terceiro_nome: string; quantidade: number; valor_mao_obra_total: number }
      >();
      let totalQ = 0;
      let totalMo = 0;
      let qtdAberto = 0;
      let valorAberto = 0;
      let qtdPago = 0;
      let valorPago = 0;
      for (const i of itens) {
        const q = Number(i.quantidade || 0);
        const mo =
          i.valor_mao_obra_total != null
            ? Number(i.valor_mao_obra_total)
            : Number(i.valor_mao_obra || 0) * q;
        totalQ += q;
        totalMo += mo;
        if (i.pago) {
          qtdPago += q;
          valorPago += mo;
        } else {
          qtdAberto += q;
          valorAberto += mo;
          const key = i.terceiro_id ?? i.terceiro_nome ?? "—";
          const cur = porMap.get(key) || {
            terceiro_id: i.terceiro_id ?? null,
            terceiro_nome: i.terceiro_nome || "—",
            quantidade: 0,
            valor_mao_obra_total: 0,
          };
          cur.quantidade += q;
          cur.valor_mao_obra_total = Math.round((cur.valor_mao_obra_total + mo) * 100) / 100;
          porMap.set(key, cur);
        }
      }
      return {
        itens,
        resumo: {
          quantidade: totalQ,
          valor_mao_obra_total: Math.round(valorAberto * 100) / 100,
          quantidade_em_aberto: qtdAberto,
          valor_em_aberto: Math.round(valorAberto * 100) / 100,
          quantidade_pago: qtdPago,
          valor_pago: Math.round(valorPago * 100) / 100,
          por_terceiro: [...porMap.values()],
        },
      };
    }
    return {
      itens: Array.isArray(data?.itens) ? data.itens : [],
      resumo: data?.resumo || {
        quantidade: 0,
        valor_mao_obra_total: 0,
        quantidade_em_aberto: 0,
        valor_em_aberto: 0,
        quantidade_pago: 0,
        valor_pago: 0,
        por_terceiro: [],
      },
    };
  },

  marcarTerceirizacaoHistoricoPago: async (body: {
    ids?: Array<number | string>;
    compra_id?: number | string;
    terceiro_id?: number | string;
    data_inicio?: string;
    data_fim?: string;
    pago?: boolean;
  }) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/historico/marcar-pago/`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({
        ids: body.ids,
        compra_id: body.compra_id,
        terceiro_id: body.terceiro_id,
        data_inicio: body.data_inicio,
        data_fim: body.data_fim,
        pago: body.pago !== false,
      }),
    });
    return readJsonOrThrow(response) as Promise<{
      ok: boolean;
      pago: boolean;
      afetados: number;
      compra_id: number | null;
    }>;
  },

  updateTerceirizacaoHistorico: async (
    id: number | string,
    body: {
      quantidade?: number;
      data_retorno?: string;
      observacao?: string;
      produto_recebido_id?: number | string | null;
    }
  ) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/historico/${id}/`, {
      method: "PATCH",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  deleteTerceirizacaoHistorico: async (id: number | string) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/historico/${id}/`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    return readJsonOrThrow(response) as Promise<{ ok: boolean }>;
  },

  getTerceirizacaoCompra: async (compraId: string | number) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/compra/${compraId}/`, {
      headers: authHeaders(),
    });
    return readJsonOrThrow(response) as Promise<{
      id: number;
      fornecedor_id: number;
      fornecedor_nome: string;
      numero_venda_fornecedor: string;
      data: string | null;
      cancelada: boolean;
      itens: {
        id: number;
        produto_id: number;
        produto_nome: string;
        quantidade: number;
        quantidade_no_terceiro: number;
        quantidade_disponivel: number;
        terceirizacoes_ativas: {
          id: number;
          quantidade: number;
          quantidade_no_terceiro?: number;
          terceiro_nome: string;
          valor_mao_obra?: number;
          data_envio: string | null;
          observacao: string;
        }[];
      }[];
    }>;
  },

  marcarTerceirizacao: async (body: {
    compra_id: number;
    terceiro_id: number;
    data_envio?: string;
    observacao?: string;
    valor_mao_obra?: number | string;
    itens: {
      compra_produto_id: number;
      quantidade: number;
      valor_mao_obra?: number | string;
      observacao?: string;
    }[];
  }) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/marcar/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response) as Promise<{
      ok: boolean;
      criadas: unknown[];
      avisos?: string[];
    }>;
  },

  patchTerceirizacao: async (
    id: number,
    body: {
      status?: "no_terceiro" | "retornada";
      retornar_quantidade?: number;
      quantidade_retornada?: number;
      data_retorno?: string;
      observacao?: string;
      quantidade?: number;
      valor_mao_obra?: number | string;
      terceiro_id?: number | null;
      /** Troca o produto só na terceirização (null = volta ao da compra). */
      produto_id?: number | string | null;
    }
  ) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/${id}/`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
    return readJsonOrThrow(response);
  },

  deleteTerceirizacao: async (id: number) => {
    const response = await fetch(`${API_BASE_URL}/terceirizacao/${id}/`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (response.status === 204) return;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(messageFromApiError(body) || `HTTP ${response.status}`);
    }
  },
};
