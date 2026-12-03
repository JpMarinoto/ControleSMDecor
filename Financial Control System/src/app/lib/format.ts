/**
 * Formata strings de data da API (YYYY-MM-DD ou YYYY-MM-DDTHH:MM:SS) como data local.
 * Evita o bug: new Date("YYYY-MM-DD") é interpretado como UTC meia-noite, gerando dia anterior em fusos como Brasil.
 */
export function formatDateOnly(dateStr: string | null | undefined): string {
  const s = (dateStr ?? "").trim().slice(0, 10);
  if (!s || s.length < 10) return "-";
  const [y, m, d] = s.split("-").map(Number);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return s;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString("pt-BR");
}

/** Retorna timestamp para ordenação; usa dados locais para não deslocar. */
export function parseDateOnlyToTime(dateStr: string | null | undefined): number {
  const s = (dateStr ?? "").trim().slice(0, 10);
  if (!s || s.length < 10) return 0;
  const [y, m, d] = s.split("-").map(Number);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return 0;
  return new Date(y, m - 1, d).getTime();
}

/** Ordenação do mais recente no sistema: ISO completo em data_lancamento, senão só a data. */
export function parseLancamentoToTime(
  dataLancamento: string | null | undefined,
  dataOperacao: string | null | undefined
): number {
  const dl = (dataLancamento ?? "").trim();
  if (dl.length > 10) {
    const t = Date.parse(dl);
    if (!isNaN(t)) return t;
  }
  return parseDateOnlyToTime(dataOperacao ?? dataLancamento);
}

/** Data de hoje no fuso do usuário, no formato YYYY-MM-DD (para enviar à API ao registrar pagamento). */
export function getTodayLocalISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** BRL: mínimo 2 casas (ex.: 10,50), até 5 quando necessário (ex.: 10,12345). */
export function formatCurrencyBrl(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 5,
  }).format(value);
}

/**
 * Parse pt-BR / JSON de número decimal.
 * Corrige o bug em que "0.032" era tratado como milhar → 32.
 *
 * - "0,032" / "0.032" → 0.032
 * - "1.234,56" → 1234.56
 * - "22.500" (qtd/milhar com 1 grupo de 3) → 22500
 * - "1.234.567" → 1234567
 * - "12.5" → 12.5
 */
export function parseBrNumber(raw: string | number | null | undefined): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
  const s = String(raw ?? "").trim().replace(/\s/g, "");
  if (!s) return NaN;

  // 1.234,56 → ponto = milhar, vírgula = decimal
  if (s.includes(",") && s.includes(".")) {
    return parseFloat(s.replace(/\./g, "").replace(",", "."));
  }
  // 0,032 ou 1,5
  if (s.includes(",")) {
    return parseFloat(s.replace(",", "."));
  }

  // Só pontos: "0.032" / "0.0185" são decimais (nunca milhar).
  if (/^0\.\d+$/.test(s)) {
    return parseFloat(s);
  }
  // 1.234.567 (2+ grupos de milhar)
  if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) {
    return parseFloat(s.replace(/\./g, ""));
  }
  // 22.500 / 1.234 — no BR de quantidade/valor inteiro, um único grupo de 3 = milhar
  if (/^\d{1,3}\.\d{3}$/.test(s)) {
    return parseFloat(s.replace(/\./g, ""));
  }
  // 12.5 / 639.36
  return parseFloat(s);
}

/** Quantidade inteira (>0). Aceita milhar pt-BR (22.500 → 22500). */
export function parseQtdInteira(raw: string | number | null | undefined): number | null {
  if (raw === "" || raw === null || raw === undefined) return null;
  const n = typeof raw === "number" && Number.isFinite(raw) ? raw : parseBrNumber(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const r = Math.round(n);
  return r > 0 ? r : null;
}

/** Preço/decimal (≥0 possível). Inválido → NaN. */
export function parsePrecoDecimal(raw: string | number | null | undefined): number {
  return parseBrNumber(raw);
}

/** Guarda preço no formulário sem reintroduzir o bug do ponto (0,032 em vez de 0.032). */
export function formatDecimalInput(value: number, maxFrac = 5): string {
  if (!Number.isFinite(value)) return "";
  return value.toLocaleString("pt-BR", {
    useGrouping: false,
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFrac,
  });
}
