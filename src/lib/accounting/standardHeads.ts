/**
 * Standard heads for the balance sheet reports.
 *
 * Every chart-of-accounts line is mapped to ONE standard head, automatically,
 * from its sub_category (falling back to the account name). Nothing is stored
 * in the database: the mapping lives here and is shared by the Standard
 * Balance Sheet and the Balance Sheet Analysis pages.
 */

export type Section = "nca" | "ca" | "eq" | "ncl" | "cl";

// Display order of heads inside each section.
export const HEADS: Record<Section, string[]> = {
  nca: ["Property, Plant & Equipment", "Intangible Assets", "Long-term Investments & Deposits"],
  ca: ["Inventories", "Trade Receivables", "Loans, Advances & Prepayments", "Cash & Bank Balances", "Other Current Assets"],
  eq: ["Owners' Capital", "Owners' Drawings", "Reserves", "Retained Earnings"],
  ncl: ["Long-term Borrowings"],
  cl: ["Trade & Other Payables", "Accrued Liabilities", "Taxes Payable", "Advances from Customers", "Short-term Borrowings", "Other Current Liabilities"],
};

export function mapAsset(sub: string, name: string): { section: Section; head: string } {
  const t = `${sub} ${name}`.toLowerCase();
  if (/intangible|goodwill|software|licen[cs]e/.test(t)) return { section: "nca", head: "Intangible Assets" };
  if (/long.?term (invest|deposit|advance)|security deposit|investment/.test(t)) return { section: "nca", head: "Long-term Investments & Deposits" };
  if (/fixed|non.?current|property|plant|machin|building|vehicle|furniture|equipment|depreciation|land/.test(t))
    return { section: "nca", head: "Property, Plant & Equipment" };
  if (/inventor|stock|raw material|finished|work in progress|wip/.test(t)) return { section: "ca", head: "Inventories" };
  if (/receivable|debtor/.test(t)) return { section: "ca", head: "Trade Receivables" };
  if (/cash|bank|cheque|petty/.test(t)) return { section: "ca", head: "Cash & Bank Balances" };
  if (/advance|loan|prepaid|prepayment|deposit|staff/.test(t)) return { section: "ca", head: "Loans, Advances & Prepayments" };
  return { section: "ca", head: "Other Current Assets" };
}

export function mapLiability(sub: string, name: string): { section: Section; head: string } {
  const t = `${sub} ${name}`.toLowerCase();
  if (/short.?term|overdraft|running finance/.test(t)) return { section: "cl", head: "Short-term Borrowings" };
  if (/long.?term|non.?current|loan|lease/.test(t)) return { section: "ncl", head: "Long-term Borrowings" };
  if (/tax|wht|withholding/.test(t)) return { section: "cl", head: "Taxes Payable" };
  if (/customer advance|advances? from customer/.test(t)) return { section: "cl", head: "Advances from Customers" };
  if (/accru|wage|salar|utilit/.test(t)) return { section: "cl", head: "Accrued Liabilities" };
  if (/payable|creditor|supplier|vendor/.test(t)) return { section: "cl", head: "Trade & Other Payables" };
  return { section: "cl", head: "Other Current Liabilities" };
}

export function mapEquity(sub: string, name: string): { section: Section; head: string } {
  const t = `${sub} ${name}`.toLowerCase();
  if (/drawing|withdraw/.test(t)) return { section: "eq", head: "Owners' Drawings" };
  if (/retained|accumulated profit|current year/.test(t)) return { section: "eq", head: "Retained Earnings" };
  if (/reserve|surplus/.test(t)) return { section: "eq", head: "Reserves" };
  return { section: "eq", head: "Owners' Capital" };
}

/** Negative amounts print in brackets: (1,234.00). */
export const fmt = (n: number) => {
  const s = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${s})` : s;
};

export type TotalsById = Record<string, { dr: number; cr: number }>;
export type HeadAccount = { id: string; code: string; name: string; net: number };
export type HeadRow = { section: Section; head: string; total: number; accounts: HeadAccount[] };

export type StandardSheet = {
  heads: Map<string, HeadRow>; // key = `${section}|${head}`
  profitForYear: number;
  totalAssets: number;
  totalEquity: number;
  totalLiabilities: number;
  currentAssets: number;
  currentLiabilities: number;
  inventories: number;
  receivables: number;
};

/**
 * Builds the standard-head balance sheet from the chart of accounts and the
 * debit/credit totals per account. Same maths as the existing Balance Sheet
 * page: assets Dr-Cr, liabilities & equity Cr-Dr, profit = revenue - expense.
 */
export function computeStandardSheet(accounts: any[], totals: TotalsById): StandardSheet {
  const heads = new Map<string, HeadRow>();
  const add = (section: Section, head: string, acc: any, net: number) => {
    const key = `${section}|${head}`;
    if (!heads.has(key)) heads.set(key, { section, head, total: 0, accounts: [] });
    const h = heads.get(key)!;
    h.total += net;
    h.accounts.push({ id: acc.id, code: acc.code, name: acc.name, net });
  };

  let revenue = 0;
  let expense = 0;
  accounts.forEach((a: any) => {
    const t = totals[a.id] || { dr: 0, cr: 0 };
    const sub = a.sub_category || "";
    if (a.account_type === "revenue") revenue += t.cr - t.dr;
    else if (a.account_type === "expense") expense += t.dr - t.cr;
    else if (a.account_type === "asset") {
      const net = t.dr - t.cr;
      if (net !== 0) { const m = mapAsset(sub, a.name); add(m.section, m.head, a, net); }
    } else if (a.account_type === "liability") {
      const net = t.cr - t.dr;
      if (net !== 0) { const m = mapLiability(sub, a.name); add(m.section, m.head, a, net); }
    } else if (a.account_type === "equity") {
      const net = t.cr - t.dr;
      if (net !== 0) { const m = mapEquity(sub, a.name); add(m.section, m.head, a, net); }
    }
  });
  const profitForYear = revenue - expense;

  const sec = (s: Section) =>
    HEADS[s].reduce((x, h) => x + (heads.get(`${s}|${h}`)?.total || 0), 0);
  const nca = sec("nca");
  const ca = sec("ca");
  const ncl = sec("ncl");
  const cl = sec("cl");

  return {
    heads,
    profitForYear,
    totalAssets: nca + ca,
    totalEquity: sec("eq") + profitForYear,
    totalLiabilities: ncl + cl,
    currentAssets: ca,
    currentLiabilities: cl,
    inventories: heads.get("ca|Inventories")?.total || 0,
    receivables: heads.get("ca|Trade Receivables")?.total || 0,
  };
}
