/** Guarda a conferência do fechamento para voltar depois de editar a ordem. */

export type ConferenciaSalva = {
  selectedIds: string[];
  periodo: string;
  dataInicio: string;
  dataFim: string;
  page: number;
  scrollY: number;
};

function chave(tipo: "fornecedor" | "cliente", id: string) {
  return `conferencia-${tipo}-${id}`;
}

export function salvarConferencia(
  tipo: "fornecedor" | "cliente",
  id: string,
  dados: ConferenciaSalva
) {
  try {
    sessionStorage.setItem(chave(tipo, id), JSON.stringify(dados));
  } catch {
    /* ignore */
  }
}

export function lerConferencia(tipo: "fornecedor" | "cliente", id: string): ConferenciaSalva | null {
  try {
    const raw = sessionStorage.getItem(chave(tipo, id));
    if (!raw) return null;
    const d = JSON.parse(raw) as ConferenciaSalva;
    if (!d || !Array.isArray(d.selectedIds)) return null;
    return {
      selectedIds: d.selectedIds.map(String),
      periodo: typeof d.periodo === "string" ? d.periodo : "todos",
      dataInicio: typeof d.dataInicio === "string" ? d.dataInicio : "",
      dataFim: typeof d.dataFim === "string" ? d.dataFim : "",
      page: Number(d.page) > 0 ? Number(d.page) : 1,
      scrollY: Number(d.scrollY) || 0,
    };
  } catch {
    return null;
  }
}

export function limparConferencia(tipo: "fornecedor" | "cliente", id: string) {
  try {
    sessionStorage.removeItem(chave(tipo, id));
  } catch {
    /* ignore */
  }
}

/** Só aceita retorno interno para o detalhe do fornecedor ou do cliente. */
export function retornoConferenciaSeguro(raw: string | null): string | null {
  if (!raw) return null;
  const path = raw.trim();
  if (/^\/fornecedores\/\d+$/.test(path) || /^\/clientes\/\d+$/.test(path)) return path;
  return null;
}
