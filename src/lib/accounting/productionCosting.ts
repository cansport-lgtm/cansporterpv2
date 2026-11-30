// Production Costing (report only). Conversion cost per ball = labour + staff
// + factory overhead, divided by balls produced. Material is excluded on
// purpose: it differs by grade/formulation. Nothing here writes to the ledger.

import { format, endOfMonth } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "./fetchAllRows";

const sb = supabase as any;

/** One production bag = 25 dozen = 300 balls. */
export const DOZENS_PER_BAG = 25;
export const BALLS_PER_DOZEN = 12;
/** Production departments that count as finished-ball output. */
export const OUTPUT_DEPARTMENTS = ["Local Final", "Fancy Final"];

export interface OverheadLine {
  accountId: string;
  code: string;
  name: string;
  amount: number;
}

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
  staffNet: number; // HR lock holds net payable only
  overhead: OverheadLine[];
  overheadTotal: number;
  dispatchedDozens: number;
  taggedAccountCount: number;
}

export async function loadCosting(month: number, year: number): Promise<CostingResult> {
  const start = new Date(year, month, 1);
  const from = format(start, "yyyy-MM-dd");
  const to = format(endOfMonth(start), "yyyy-MM-dd");
  // salary_locks.lock_month: Labour module writes 1-12, HR module writes 0-11.

  const [entries, labourLock, hrLock, tagged, dispatches] = await Promise.all([
    fetchAllRows<any>((a, b) =>
      sb.from("production_entries")
        .select("quantity_ok, production_departments(name)")
        .eq("status", "Posted")
        .gte("entry_date", from).lte("entry_date", to)
        .order("id").range(a, b)),
    sb.from("salary_locks").select("id").eq("module", "labour")
      .eq("lock_month", month + 1).eq("lock_year", year).maybeSingle(),
    sb.from("salary_locks").select("total_net_salary").eq("module", "hr")
      .eq("lock_month", month).eq("lock_year", year).maybeSingle(),
    sb.from("accounting_chart_of_accounts").select("id, code, name")
      .eq("costing_pool", "factory_overhead").eq("is_active", true),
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

  const taggedRows = (tagged.data || []) as { id: string; code: string; name: string }[];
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
  const overhead = taggedRows
    .map((r) => ({ accountId: r.id, code: r.code, name: r.name, amount: byAccount.get(r.id) || 0 }))
    .sort((x, y) => x.code.localeCompare(y.code));

  const dispatchedDozens = dispatches.reduce(
    (s: number, d: any) => s + (d.sales_dispatch_items || []).reduce((t: number, i: any) => t + Number(i.quantity_dozens || 0), 0), 0);

  return {
    month, year, from, to, bagsByDept, bags, dozens, balls: dozens * BALLS_PER_DOZEN,
    labourLocked: !!labourId, labourGross,
    staffLocked: !!hrLock.data, staffNet: Number(hrLock.data?.total_net_salary || 0),
    overhead, overheadTotal: overhead.reduce((s, o) => s + o.amount, 0),
    dispatchedDozens, taggedAccountCount: taggedRows.length,
  };
}

/** Derived numbers, kept pure so the page and any future export agree. */
export function summarize(r: CostingResult, staffPct: number) {
  const staff = r.staffNet * (staffPct / 100);
  const total = r.labourGross + staff + r.overheadTotal;
  const perDozen = r.dozens > 0 ? total / r.dozens : 0;
  const perBall = r.balls > 0 ? total / r.balls : 0;
  const dispatched = Math.min(r.dispatchedDozens, r.dozens);
  return {
    staff, total, perDozen, perBall,
    dispatchedCost: dispatched * perDozen,
    keptDozens: Math.max(r.dozens - r.dispatchedDozens, 0),
    keptCost: Math.max(r.dozens - r.dispatchedDozens, 0) * perDozen,
  };
}
