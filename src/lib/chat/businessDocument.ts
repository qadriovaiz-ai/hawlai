export const MAX_TABLE_ROWS = 501;
export const MAX_TABLE_COLUMNS = 24;
export const MAX_PDF_BYTES = 960_000;
export const MAX_TABLE_BYTES = 2_000_000;

export type BusinessDocument =
  | { kind: "table"; name: string; rows: string[][]; sheet?: string }
  | { kind: "pdf"; name: string; data: string };
export type BusinessField = { label: string; value: string; href?: string };

export function readBusinessDocument(value: unknown): BusinessDocument | null {
  if (!value || typeof value !== "object") return null;
  const input = value as { kind: unknown; name: unknown; rows: unknown; sheet?: unknown; data?: unknown };
  if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 160 || /[\p{Cc}\p{Cf}]/u.test(input.name)) return null;
  if (input.kind === "pdf" && /\.pdf$/i.test(input.name) && typeof input.data === "string" &&
      input.data.length <= Math.ceil(MAX_PDF_BYTES / 3) * 4 && input.data.startsWith("JVBERi0") &&
      input.data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(input.data)) {
    return { kind: "pdf", name: input.name, data: input.data };
  }
  if (input.kind !== "table" || !/\.(csv|xlsx)$/i.test(input.name) || !Array.isArray(input.rows) ||
      input.rows.length < 2 || input.rows.length > MAX_TABLE_ROWS ||
      !input.rows.every((row) => Array.isArray(row) && row.length <= MAX_TABLE_COLUMNS &&
        row.every((cell) => typeof cell === "string" && cell.length <= 300)) ||
      input.rows.reduce((size, row) => size + row.reduce((cells: number, cell: string) => cells + cell.length, 0), 0) > 250_000) return null;
  return { kind: "table", name: input.name, rows: input.rows,
    sheet: typeof input.sheet === "string" ? input.sheet.slice(0, 80) : undefined };
}

export function decimalMinor(input: unknown): number | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  const value = String(input).trim().replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x966));
  if (!/^-?(?:\d{1,10}|\d{1,3}(?:,\d{3})+|\d{1,3}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.replace(/^-|,/g, "").split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(minor) && minor <= 999_999_999_999 ? (value.startsWith("-") ? -minor : minor) : null;
}

export function formatMinor(minor: number, currency: string) {
  return currency + " " + (minor / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function tabularEvidence(document: Extract<BusinessDocument, { kind: "table" }>) {
  const [headers, ...body] = document.rows;
  const rows = body.map((cells, i) => ({ cells, row: i + 2 })).filter(({ cells }) => cells.some((cell) => cell.trim()));
  const headersNormalized = headers.map((value) => value.trim().toLocaleLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " "));
  const column = (names: string[]) => {
    const matches = headersNormalized.map((label, i) => names.includes(label) ? i : -1).filter((i) => i >= 0);
    return matches.length === 1 ? matches[0] : -1;
  };
  const amount = column(["amount", "amount inr", "amount (inr)", "amount ₹", "राशि", "कुल राशि", "total", "total inr", "line total", "expense amount", "balance due", "quoted total"]);
  const group = column(["category", "expense category", "श्रेणी"]);
  const status = column(["status", "payment status", "स्थिति", "भुगतान स्थिति"]);
  const currency = column(["currency", "मुद्रा"]);
  const reference = column(["invoice", "invoice number", "invoice no", "invoice id", "expense id", "reference", "order id", "संदर्भ"]);
  const label = column(["supplier", "vendor", "supplier name", "आपूर्तिकर्ता"]);
  const product = column(["item", "product", "description", "वस्तु"]);
  const quantity = column(["quantity", "qty", "मात्रा"]);
  const unit = column(["unit", "इकाई"]);
  const terms = column(["terms", "payment terms", "delivery terms", "शर्तें"]);
  const valueAt = (row: string[], index: number) => index < 0 ? "" : (row[index] ?? "").trim();
  const defaultCurrency = amount >= 0 && /₹|\binr\b/i.test(headersNormalized[amount]) ? "INR" : "";
  const totals = new Map<string, { currency: string; category: string; minor: number; count: number }>();
  let omitted = 0;
  const counts = new Map<string, number>();
  if (reference >= 0) for (const { cells } of rows) {
    const key = valueAt(cells, reference).toLowerCase();
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const quotes: { row: number; supplier: string; product: string; quantity: string; unit: string; currency: string; minor: number; total: string; terms: string }[] = [];
  for (const { cells, row } of rows) {
    const code = valueAt(cells, currency).toUpperCase() || defaultCurrency;
    const minor = decimalMinor(valueAt(cells, amount));
    if (minor === null || !/^[A-Z]{3}$/.test(code) || (counts.get(valueAt(cells, reference).toLowerCase()) ?? 0) > 1) {
      omitted++;
      continue;
    }
    const paymentState = valueAt(cells, status);
    const expenseGroup = valueAt(cells, group);
    const category = Array.from(new Set([expenseGroup, paymentState].filter(Boolean))).join(" / ") || "Uncategorised";
    if (label < 0) {
      const key = JSON.stringify([code, category]);
      const tally = totals.get(key) ?? { currency: code, category, minor: 0, count: 0 };
      tally.minor += minor;
      tally.count++;
      totals.set(key, tally);
    } else if (minor >= 0 && valueAt(cells, label)) {
      quotes.push({ row, supplier: valueAt(cells, label), product: valueAt(cells, product), quantity: valueAt(cells, quantity),
        unit: valueAt(cells, unit), currency: code, minor, total: formatMinor(minor, code), terms: valueAt(cells, terms) });
    } else {
      omitted++;
    }
  }
  const fields: BusinessField[] = [
    { label: "Source", value: document.sheet ? document.name + " · " + document.sheet : document.name },
    { label: "Records", value: String(rows.length) },
    { label: "Excluded from money calculations", value: String(amount < 0 ? rows.length : omitted) },
  ];
  if (amount < 0) fields.push({ label: "Amount", value: "One identifiable amount column is required for totals." });
  const totalsList = [...totals.values()];
  for (const { currency: code, category, minor, count } of totalsList.slice(0, 12)) {
    fields.push({ label: category, value: formatMinor(minor, code) + " · " + count + (count === 1 ? " row" : " rows") });
  }
  for (const quote of quotes.slice(0, 12)) {
    fields.push({ label: quote.supplier + " · row " + quote.row, value: [quote.product, [quote.quantity, quote.unit].filter(Boolean).join(" "), quote.total, quote.terms].filter(Boolean).join(" · ") });
  }
  if (quotes.length > 1 && quotes.length <= 12) {
    const first = quotes[0];
    const normalise = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
    if (first.product && first.unit && Number(first.quantity) > 0 && first.terms &&
        quotes.every((quote) => quote.currency === first.currency && Number(quote.quantity) === Number(first.quantity) &&
          normalise(quote.product) === normalise(first.product) && normalise(quote.unit) === normalise(first.unit) &&
          normalise(quote.terms) === normalise(first.terms))) {
      const lowest = Math.min(...quotes.map(({ minor }) => minor));
      const matching = quotes.filter(({ minor }) => minor === lowest);
      fields.push({ label: "Lowest listed comparable total", value: matching.map(({ supplier }) => supplier).join(", ") + " · " + formatMinor(lowest, first.currency) });
    } else {
      fields.push({ label: "Comparison unavailable", value: "The item, quantity, unit, currency or stated terms differ or are missing." });
    }
  }
  if (quotes.length) fields.push({ label: "Comparison", value: "Quoted totals as supplied. Check matching specifications, quantities, tax, freight and terms before choosing." });
  if (totalsList.length > 12 || quotes.length > 12) fields.push({ label: "Display limit", value: "First 12 groups or supplier rows shown." });
  return { fields, headers, sample: rows.slice(0, 16), totals: totalsList.slice(0, 12), quotes: quotes.slice(0, 12) };
}
