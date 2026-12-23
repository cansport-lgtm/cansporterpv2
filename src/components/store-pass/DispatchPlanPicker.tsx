import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, subDays } from "date-fns";

import { SearchableSelect } from "@/components/shared/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { spDb } from "@/lib/storePass";

type Plan = {
  id: string; plan_no: string; dispatch_date: string; dispatch_time: string; status: string;
  dispatch_plan_lines: { customer_name: string; city: string }[];
};

const STATUS_LABEL: Record<string, string> = {
  confirmed: "Confirmed", store_ready: "Stock ready at store", at_dock: "Stock at DOCK",
};
const unique = (xs: string[]) => [...new Set(xs)].join(", ");

/**
 * Picks the Production Planning dispatch plan a store pass is made for. Only the
 * plan number is taken; items are typed by the store keeper. A plan already on
 * another (not cancelled) pass is not offered: one pass per plan.
 */
export function DispatchPlanPicker({ value, onChange, passId }: {
  value: string; onChange: (planNo: string) => void; passId?: string;
}) {
  const [typing, setTyping] = useState(false);

  const { data: plans = [], isLoading, isError } = useQuery<Plan[]>({
    queryKey: ["store-pass-plans", passId ?? null],
    queryFn: async () => {
      const [open, used] = await Promise.all([
        spDb.from("dispatch_plans")
          .select("id, plan_no, dispatch_date, dispatch_time, status, dispatch_plan_lines(customer_name, city)")
          .in("status", Object.keys(STATUS_LABEL))
          .gte("dispatch_date", format(subDays(new Date(), 7), "yyyy-MM-dd"))
          .order("dispatch_date", { ascending: false })
          .order("plan_no", { ascending: false }),
        spDb.from("store_passes").select("id, dispatch_plan_id").not("dispatch_plan_id", "is", null).neq("status", "cancelled"),
      ]);
      if (open.error) throw open.error;
      if (used.error) throw used.error;
      const taken = new Set(
        (used.data as { id: string; dispatch_plan_id: string }[]).filter((p) => p.id !== passId).map((p) => p.dispatch_plan_id),
      );
      return (open.data as Plan[]).filter((p) => !taken.has(p.id));
    },
  });

  const options = plans.map((p) => ({
    value: p.plan_no,
    label: `${p.plan_no} · ${format(new Date(`${p.dispatch_date}T00:00`), "d MMM")}, ${format(new Date(`2000-01-01T${p.dispatch_time.slice(0, 5)}`), "h:mm a")}`,
    secondary: `${unique(p.dispatch_plan_lines.map((l) => l.customer_name))} (${unique(p.dispatch_plan_lines.map((l) => l.city))}) · ${STATUS_LABEL[p.status]}`,
  }));
  // A draft pass may hold a number that is no longer in the list; keep it visible.
  if (value && !options.some((o) => o.value === value)) options.unshift({ value, label: value, secondary: "" });

  return (
    <div className="min-w-0">
      <Label htmlFor="sp-plan">{typing ? "Dispatch plan no. *" : "Dispatch plan *"}</Label>
      {typing ? (
        <Input id="sp-plan" value={value} className="h-11 text-lg" placeholder="e.g. 12"
          onChange={(e) => onChange(e.target.value.toUpperCase())} />
      ) : (
        <SearchableSelect value={value} onValueChange={onChange} options={options} sortAlpha={false}
          triggerClassName="w-full h-11"
          placeholder={isLoading ? "Loading plans…" : "Select a dispatch plan"}
          emptyText={isError ? "Could not load the dispatch plans." : "No open dispatch plan found."} />
      )}
      <p className="text-xs text-muted-foreground mt-1">
        {typing ? "Type the number on the dispatch plan." : "Plans from Production Planning. One store pass per plan."}{" "}
        <Button type="button" variant="link" className="h-auto p-0 text-xs"
          onClick={() => { setTyping(!typing); onChange(""); }}>
          {typing ? "Choose from the list" : "Plan not in the list? Type the number"}
        </Button>
      </p>
    </div>
  );
}
