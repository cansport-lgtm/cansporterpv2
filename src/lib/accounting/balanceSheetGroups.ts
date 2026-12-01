// Groups balance-sheet account rows into Group (Current / Non-current) > Sub-category > Account.
// sub_category is free text on the Chart of Accounts, so everything here is defensive:
// blanks, spelling variants and unknown values must never drop an account out of the totals.

export type BsKind = "asset" | "liability" | "equity";

export interface BsAccountRow {
  id: string;
  code: string;
  name: string;
  sub_category: string | null;
  net: number;
  [k: string]: unknown;
}

export interface BsSubCategory {
  key: string;
  name: string;
  rows: BsAccountRow[];
  total: number;
}

export interface BsGroup {
  key: string;
  name: string;
  subCategories: BsSubCategory[];
  total: number;
}

// Spelling variants found in live data → one canonical heading.
const ALIASES: Record<string, string> = {
  "owners equity": "Owner Equity",
  "owner equity": "Owner Equity",
  "sales returns": "Sales Return",
};

// Generic catch-all values that really mean "not further classified".
const GENERIC: Record<BsKind, Record<string, string>> = {
  asset: { "current assets": "Other Current Assets" },
  liability: { "current liabilities": "Other Current Liabilities" },
  equity: {},
};

const PREFERRED_ORDER: Record<BsKind, string[]> = {
  asset: ["Cash", "Bank", "Receivables", "Inventory", "Advances", "Prepaid", "Other Current Assets", "Fixed Assets"],
  liability: ["Payables", "Tax Payables", "Customer Advances", "Other Current Liabilities", "Long-term"],
  equity: ["Owner Equity", "Retained Earnings"],
};

const NON_CURRENT_RE = /fixed|non.?current|intangible|long.?term/i;

export function normalizeSubCategory(kind: BsKind, raw: string | null | undefined): string {
  const s = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) return "Other";
  const k = s.toLowerCase();
  return GENERIC[kind][k] ?? ALIASES[k] ?? s;
}

function groupNameFor(kind: BsKind, sub: string): string {
  if (kind === "equity") return "Equity";
  const nonCurrent = NON_CURRENT_RE.test(sub);
  if (kind === "asset") return nonCurrent ? "Non-current Assets" : "Current Assets";
  return nonCurrent ? "Non-current Liabilities" : "Current Liabilities";
}

const GROUP_ORDER = ["Current Assets", "Non-current Assets", "Current Liabilities", "Non-current Liabilities", "Equity"];

export function groupBalanceSheetRows(kind: BsKind, rows: BsAccountRow[]): BsGroup[] {
  const groups = new Map<string, Map<string, BsAccountRow[]>>();
  rows.forEach((r) => {
    const sub = normalizeSubCategory(kind, r.sub_category);
    const g = groupNameFor(kind, sub);
    if (!groups.has(g)) groups.set(g, new Map());
    const subs = groups.get(g)!;
    if (!subs.has(sub)) subs.set(sub, []);
    subs.get(sub)!.push(r);
  });

  const pref = PREFERRED_ORDER[kind];
  const rank = (name: string) => {
    if (name === "Other") return 1000;
    const i = pref.indexOf(name);
    return i === -1 ? 500 : i;
  };

  return [...groups.entries()]
    .sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]))
    .map(([gName, subs]) => {
      const subCategories: BsSubCategory[] = [...subs.entries()]
        .sort((a, b) => rank(a[0]) - rank(b[0]))
        .map(([name, rs]) => ({
          key: `${kind}:${gName}:${name}`,
          name,
          rows: rs,
          total: rs.reduce((s, r) => s + r.net, 0),
        }));
      return {
        key: `${kind}:${gName}`,
        name: gName,
        subCategories,
        total: subCategories.reduce((s, c) => s + c.total, 0),
      };
    });
}
