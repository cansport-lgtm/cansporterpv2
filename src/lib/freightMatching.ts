/**
 * Suggestions for the "Match old petty cash entries" screen: which unpaid freight vouchers add up
 * to exactly what is left of a petty cash entry. Pure, no I/O.
 */

export type MatchEntry = {
  entry_date: string;
  description: string;
  paid_to: string | null;
  remaining: number;
};

export type MatchVoucher = {
  id: string;
  voucher_number: string;
  voucher_date: string;
  transporter_name: string;
  amount: number | string;
};

export type MatchSuggestion = { ids: string[]; labels: string[]; amount: number };

const DAY = 86_400_000;
/** Vouchers further than this before the entry, or after it, are not considered for a suggestion. */
const WINDOW_BEFORE_DAYS = 45;
const WINDOW_AFTER_DAYS = 3;
const MAX_CANDIDATES = 22;
const MAX_SIZE = 4;

const paise = (n: number | string) => Math.round(Number(n) * 100);

/** Up to `limit` sets of vouchers (at most MAX_SIZE) whose amounts add up to the entry's remaining amount. */
export function suggestMatches(entry: MatchEntry, vouchers: MatchVoucher[], limit = 3): MatchSuggestion[] {
  const target = paise(entry.remaining);
  if (target <= 0) return [];
  const at = new Date(entry.entry_date).getTime();
  const text = `${entry.description} ${entry.paid_to ?? ""}`.toLowerCase();

  const candidates = vouchers
    .filter((v) => {
      const d = new Date(v.voucher_date).getTime();
      return d >= at - WINDOW_BEFORE_DAYS * DAY && d <= at + WINDOW_AFTER_DAYS * DAY && paise(v.amount) > 0 && paise(v.amount) <= target;
    })
    .map((v) => ({
      v,
      named: v.transporter_name.trim().length > 2 && text.includes(v.transporter_name.trim().toLowerCase()),
      gap: Math.abs(new Date(v.voucher_date).getTime() - at),
    }))
    // Vouchers whose transporter is named on the entry first, then the closest in date.
    .sort((a, b) => Number(b.named) - Number(a.named) || a.gap - b.gap)
    .slice(0, MAX_CANDIDATES);

  const out: MatchSuggestion[] = [];
  const pick: number[] = [];

  const walk = (size: number, start: number, sum: number) => {
    if (out.length >= limit) return;
    if (pick.length === size) {
      if (sum === target) {
        const chosen = pick.map((i) => candidates[i].v);
        out.push({
          ids: chosen.map((v) => v.id),
          labels: chosen.map((v) => `${v.voucher_number} (${v.transporter_name}, Rs ${Number(v.amount).toLocaleString("en-US")})`),
          amount: sum / 100,
        });
      }
      return;
    }
    for (let i = start; i < candidates.length && out.length < limit; i++) {
      const a = paise(candidates[i].v.amount);
      if (sum + a > target) continue;
      pick.push(i);
      walk(size, i + 1, sum + a);
      pick.pop();
    }
  };
  // Fewest vouchers first: one voucher is a likelier match than three that happen to add up.
  for (let size = 1; size <= MAX_SIZE && out.length < limit; size++) walk(size, 0, 0);
  return out;
}
