// Production Costing (report only). Cost is shown under nine heads in two
// layers: factory cost (÷ balls produced) and commercial cost (÷ balls
// dispatched). Material is excluded on purpose: it differs by grade/formulation.
// Labour and Staff come from the locked salary modules (by salary month) or from
// mapped ledger accounts (by posting date), per setting. Nothing here writes to the ledger.

import { format, endOfMonth } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "./fetchAllRows";

const sb = supabase as any;

/** One production bag = 25 dozen = 300 balls. */
export const DOZENS_PER_BAG = 25;
export const BALLS_PER_DOZEN = 12;
/** Production departments that count as finished-ball output. */
export const OUTPUT_DEPARTMENTS = ["Local Final", "Fancy Final"];

/** An expense account with its actual net posting (debit - credit) in the month. */
export interface AccountTotal {
  accountId: string;
  code: string;
  name: string;
  amount: number;
}

/**
 * Accounts that can never be a cost head: salary advances are payments that
 * are recovered from salary (not an expense in themselves), and COGS is the
 * output of costing, not an input.
 */
export const isLockedOutAccount = (name: string) => /advance|cost of goods/i.test(name);

export interface CostingResult {
  month: number; // 0-based
  year: number;
  from: string;
  to: string;
  bagsByDept: Record<string, number>;
  bags: number;
  dozens: number;
  balls: number;
  labourLocked: boolean;
  labourGross: number; // before advance recovery: the real cost
  staffLocked: boolean;
  staffNet: number; // HR net payable (after advance/loan deductions)
  staffGross: number | null; // HR gross, saved by newer locks only
  accounts: AccountTotal[]; // every active expense account, with its month total
  dispatchedDozens: number;
}

export async function loadCosting(month: number, year: number): Promise<CostingResult> {
  const start = new Date(year, month, 1);
  const from = format(start, "yyyy-MM-dd");
  const to = format(endOfMonth(start), "yyyy-MM-dd");
  // salary_locks.lock_month: Labour module writes 1-12, HR module writes 0-11.

  const [entries, labourLock, hrLock, expenseAccts, dispatches] = await Promise.all([
    fetchAllRows<any>((a, b) =>
      sb.from("production_entries")
        .select("quantity_ok, production_departments(name)")
        .eq("status", "Posted")
        .gte("entry_date", from).lte("entry_date", to)
        .order("id").range(a, b)),
    sb.from("salary_locks").select("id").eq("module", "labour")
      .eq("lock_month", month + 1).eq("lock_year", year).maybeSingle(),
    sb.from("salary_locks").select("total_net_salary, total_gross_salary").eq("module", "hr")
      .eq("lock_month", month).eq("lock_year", year).maybeSingle(),
    sb.from("accounting_chart_of_accounts").select("id, code, name")
      .eq("account_type", "expense").eq("is_active", true).order("code"),
    fetchAllRows<any>((a, b) =>
      sb.from("sales_dispatches")
        .select("sales_dispatch_items(quantity_dozens)")
        .gte("dispatch_date", from).lte("dispatch_date", to)
        .order("id").range(a, b)),
  ]);

  const bagsByDept: Record<string, number> = {};
  for (const e of entries) {
    const dept = e.production_departments?.name;
    if (!OUTPUT_DEPARTMENTS.includes(dept)) continue;
    bagsByDept[dept] = (bagsByDept[dept] || 0) + Number(e.quantity_ok || 0);
  }
  const bags = Object.values(bagsByDept).reduce((s, n) => s + n, 0);
  const dozens = bags * DOZENS_PER_BAG;

  let labourGross = 0;
  const labourId = labourLock.data?.id;
  if (labourId) {
    const snaps = await fetchAllRows<any>((a, b) =>
      sb.from("labour_salary_snapshots").select("gross_salary")
        .eq("lock_id", labourId).order("id").range(a, b));
    labourGross = snaps.reduce((s, r) => s + Number(r.gross_salary || 0), 0);
  }

  const taggedRows = (expenseAccts.data || []) as { id: string; code: string; name: string }[];
  const byAccount = new Map<string, number>();
  if (taggedRows.length) {
    const lines = await fetchAllRows<any>((a, b) =>
      sb.from("accounting_voucher_lines")
        .select("account_id, debit_amount, credit_amount, voucher:accounting_vouchers!inner(voucher_date, status)")
        .in("account_id", taggedRows.map((r) => r.id))
        .eq("voucher.status", "posted")
        .gte("voucher.voucher_date", from).lte("voucher.voucher_date", to)
        .order("id").range(a, b));
    for (const l of lines) {
      byAccount.set(l.account_id,
        (byAccount.get(l.account_id) || 0) + Number(l.debit_amount || 0) - Number(l.credit_amount || 0));
    }
  }
  const accounts: AccountTotal[] = taggedRows
    .map((r) => ({ accountId: r.id, code: r.code, name: r.name, amount: byAccount.get(r.id) || 0 }))
    .sort((x, y) => x.code.localeCompare(y.code));

  const dispatchedDozens = dispatches.reduce(
    (s: number, d: any) => s + (d.sales_dispatch_items || []).reduce((t: number, i: any) => t + Number(i.quantity_dozens || 0), 0), 0);

  return {
    month, year, from, to, bagsByDept, bags, dozens, balls: dozens * BALLS_PER_DOZEN,
    labourLocked: !!labourId, labourGross,
    staffLocked: !!hrLock.data, staffNet: Number(hrLock.data?.total_net_salary || 0),
    staffGross: hrLock.data?.total_gross_salary == null ? null : Number(hrLock.data.total_gross_salary),
    accounts, dispatchedDozens,
  };
}

/* ------------------------------------------------------------------ heads */

export type HeadCode =
  | "labour" | "staff" | "maintenance" | "general_mfg" | "electricity" | "gas" | "transportation"
  | "marketing" | "selling" | "office";
export type MapValue = HeadCode | "exclude";

export interface Head {
  code: HeadCode;
  name: string;
  layer: "factory" | "commercial";
  source: "Ledger";
}

export const HEADS: Head[] = [
  { code: "labour",      name: "Labour cost",             layer: "factory",    source: "Ledger" },
  { code: "staff",       name: "Overhead cost (staff)",   layer: "factory",    source: "Ledger" },
  { code: "maintenance", name: "Maintenance cost",        layer: "factory",    source: "Ledger" },
  { code: "general_mfg", name: "General manufacturing cost", layer: "factory", source: "Ledger" },
  { code: "electricity", name: "Electricity cost",        layer: "factory",    source: "Ledger" },
  { code: "gas",         name: "Gas cost",                layer: "factory",    source: "Ledger" },
  { code: "transportation", name: "Transportation cost",   layer: "factory",    source: "Ledger" },
  { code: "marketing",   name: "Marketing cost",          layer: "commercial", source: "Ledger" },
  { code: "selling",     name: "Selling cost",            layer: "commercial", source: "Ledger" },
  { code: "office",      name: "Office overhead cost",    layer: "commercial", source: "Ledger" },
];

export const headName = (code: string) => HEADS.find((h) => h.code === code)?.name ?? code;

/** Suggested head for an account name, or null when there is no safe guess. */
export function suggestHead(name: string): MapValue | null {
  // Freight in and out are factory cost, shown on their own head.
  if (/transportation-?\s*(in|out)\b/i.test(name)) return "transportation";
  if (/security|sweeper/i.test(name)) return "staff";
  if (/electric/i.test(name)) return "electricity";
  if (/\bgas\b/i.test(name)) return "gas";
  if (/market|advertis|promotion/i.test(name)) return "marketing";
  if (/selling/i.test(name)) return "selling";
  if (/maint|building/i.test(name)) return "maintenance";
  if (/general manufact|clipper|carton|labour (case|tea)|medical|water/i.test(name)) return "general_mfg";
  if (/office|staff tea|mobile|stationery|travel/i.test(name)) return "office";
  return null;
}

export type SalarySource = "module" | "ledger";
export interface SalarySources { labour: SalarySource; staff: SalarySource }
export const DEFAULT_SOURCES: SalarySources = { labour: "module", staff: "module" };
const SOURCES_KEY = "production_costing_sources";

export async function loadSources(): Promise<SalarySources> {
  const { data, error } = await sb.from("app_settings").select("value").eq("key", SOURCES_KEY).maybeSingle();
  if (error || !data?.value) return DEFAULT_SOURCES;
  return { ...DEFAULT_SOURCES, ...data.value };
}

export async function saveSources(v: SalarySources): Promise<void> {
  const { error } = await sb.from("app_settings")
    .upsert({ key: SOURCES_KEY, value: v }, { onConflict: "key" });
  if (error) throw error;
}

/** Saved account → head map. `available` is false until the map table exists. */
export async function loadSavedMap(): Promise<{ map: Record<string, MapValue>; available: boolean }> {
  const { data, error } = await sb.from("production_costing_account_map").select("account_id, head_code");
  if (error) return { map: {}, available: false };
  const map: Record<string, MapValue> = {};
  for (const r of data || []) map[r.account_id] = r.head_code;
  return { map, available: true };
}

/** Apply changes: a head code upserts, "" removes the mapping. */
export async function saveMap(changes: Record<string, MapValue | "">): Promise<void> {
  const up = Object.entries(changes).filter(([, v]) => v !== "")
    .map(([account_id, head_code]) => ({ account_id, head_code, updated_at: new Date().toISOString() }));
  const del = Object.entries(changes).filter(([, v]) => v === "").map(([id]) => id);
  if (up.length) {
    const { error } = await sb.from("production_costing_account_map").upsert(up, { onConflict: "account_id" });
    if (error) throw error;
  }
  if (del.length) {
    const { error } = await sb.from("production_costing_account_map").delete().in("account_id", del);
    if (error) throw error;
  }
}

export interface HeadRow extends Head {
  amount: number;
  /** Where the amount comes from. Only Labour and Staff can be "module". */
  basis: "module" | "ledger";
  /** The other source for Labour/Staff, to compare. null = not available (month not locked / no accounts). */
  compare: { label: string; amount: number | null } | null;
  /** Staff from an HR lock that saved net payable only (understated). */
  netOnly?: boolean;
  perDozen: number | null;
  perBall: number | null;
  accounts: AccountTotal[];
}

/** Derived numbers, kept pure so the page and any future export agree. */
export function summarize(r: CostingResult, map: Record<string, MapValue>, sources: SalarySources = DEFAULT_SOURCES) {
  const factoryDozens = r.dozens;
  const soldDozens = r.dispatchedDozens;

  const rows: HeadRow[] = HEADS.map((h) => {
    const accounts = r.accounts.filter((a) => map[a.accountId] === h.code && !isLockedOutAccount(a.name));
    const ledgerAmount = accounts.reduce((t, a) => t + a.amount, 0);
    const salaryHead = h.code === "labour" || h.code === "staff";
    const fromModule = salaryHead && sources[h.code as "labour" | "staff"] === "module";
    let amount = ledgerAmount;
    let compare: HeadRow["compare"] = null;
    let netOnly = false;
    if (h.code === "labour") {
      const mod = r.labourLocked ? r.labourGross : null;
      if (fromModule) { amount = mod ?? 0; compare = { label: "Ledger accounts", amount: accounts.length ? ledgerAmount : null }; }
      else compare = { label: "Labour module (gross)", amount: mod };
    } else if (h.code === "staff") {
      const mod = !r.staffLocked ? null : (r.staffGross ?? r.staffNet);
      netOnly = r.staffLocked && r.staffGross === null;
      if (fromModule) { amount = mod ?? 0; compare = { label: "Ledger accounts", amount: accounts.length ? ledgerAmount : null }; }
      else compare = { label: netOnly ? "HR module (net payable)" : "HR module (gross)", amount: mod };
    }
    const dz = h.layer === "factory" ? factoryDozens : soldDozens;
    return {
      ...h, amount, accounts, compare, netOnly,
      basis: (fromModule ? "module" : "ledger") as "module" | "ledger",
      perDozen: dz > 0 ? amount / dz : null,
      perBall: dz > 0 ? amount / (dz * BALLS_PER_DOZEN) : null,
    };
  });

  const sum = (layer: Head["layer"]) => rows.filter((x) => x.layer === layer).reduce((t, x) => t + x.amount, 0);
  const factoryTotal = sum("factory");
  const commercialTotal = sum("commercial");
  const factoryPerDozen = factoryDozens > 0 ? factoryTotal / factoryDozens : 0;
  const commercialPerDozen = soldDozens > 0 ? commercialTotal / soldDozens : 0;

  // Ledger reconciliation: every expense account lands in exactly one bucket.
  let mapped = 0, excluded = 0, lockedOut = 0, unmappedTotal = 0, moduleSourced = 0;
  const unmapped: AccountTotal[] = [];
  for (const a of r.accounts) {
    const m = map[a.accountId];
    if (isLockedOutAccount(a.name)) lockedOut += a.amount;
    else if (m === "exclude") excluded += a.amount;
    else if ((m === "labour" || m === "staff") && sources[m] === "module") moduleSourced += a.amount;
    else if (m) mapped += a.amount;
    else if (a.amount !== 0) { unmapped.push(a); unmappedTotal += a.amount; }
  }
  const ledgerTotal = r.accounts.reduce((t, a) => t + a.amount, 0);

  const dispatched = Math.min(soldDozens, factoryDozens);
  const keptDozens = Math.max(factoryDozens - soldDozens, 0);
  return {
    rows, factoryTotal, commercialTotal, factoryPerDozen, commercialPerDozen,
    factoryPerBall: factoryPerDozen / BALLS_PER_DOZEN,
    commercialPerBall: commercialPerDozen / BALLS_PER_DOZEN,
    fullPerBall: (factoryPerDozen + commercialPerDozen) / BALLS_PER_DOZEN,
    fullPerDozen: factoryPerDozen + commercialPerDozen,
    dispatchedCost: dispatched * factoryPerDozen,
    keptDozens, keptCost: keptDozens * factoryPerDozen,
    recon: { ledgerTotal, mapped, excluded, lockedOut, moduleSourced, unmapped, unmappedTotal },
  };
}
