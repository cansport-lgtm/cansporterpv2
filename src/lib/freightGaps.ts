// Gate out / Bykea petty cash entries with no freight voucher (from 1 Dec 2026). A warning only.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const FREIGHT_MATCH_ROLES = [
  "super_admin", "pettycash_handler", "expenses_manager", "expenses_officer", "gate_pass_manager",
  "accounting_poster", "accounting_officer", "accounting_manager",
];
/** Who may mark "no voucher needed" (same as petty_cash_set_no_voucher). */
export const NO_VOUCHER_ROLES = ["super_admin", "pettycash_handler", "expenses_manager", "expenses_officer", "gate_pass_manager"];

export type FreightGap = {
  entry_id: string;
  entry_number: string;
  entry_date: string;
  fund_id: string;
  description: string;
  amount: number;
  unlinked: number;
  no_voucher_reason: string | null;
  marked_by_name: string | null;
};

/** Entries still to be linked: everything not excused. */
export const openGaps = (rows: FreightGap[]) => rows.filter((r) => !r.no_voucher_reason);
export const gapTotal = (rows: FreightGap[]) => rows.reduce((s, r) => s + Number(r.unlinked), 0);
export const gapAmount = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function useFreightGaps() {
  return useQuery<FreightGap[]>({
    // Under "petty-cash-entries" so that whatever refreshes the entries refreshes this too.
    queryKey: ["petty-cash-entries", "freight-gaps"],
    staleTime: 0,
    queryFn: async () => {
      const all: FreightGap[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.rpc("petty_cash_freight_gaps").range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if ((data ?? []).length < 1000) return all;
      }
    },
  });
}
