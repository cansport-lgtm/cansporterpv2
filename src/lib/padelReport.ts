// Calculations for the Daily Padel Club Sales & Marketing Report.
// A "padel order" is the padel-product lines of a sales order (product name
// contains "Padel"); other lines on the same order are not counted.
// Dates are "yyyy-MM-dd" strings.

export interface PadelLine {
  order_id: string;
  product: string;
  quantity_dozens: number;
  quantity_dispatched: number;
  amount: number;
  order_number: string;
  order_date: string;
  status: string;
  customer: string;
}

export interface PadelOrderLine {
  product: string;
  dozens: number;
  sent: number;
  amount: number;
}

export interface PadelOrder {
  id: string;
  number: string;
  date: string;
  status: string;
  customer: string;
  products: string;
  dozens: number;
  sent: number;
  pending: number;
  amount: number;
  pendingAmount: number;
  lines: PadelOrderLine[];
}

export interface CustomerTotal {
  customer: string;
  orders: number;
  dozens: number;
  amount: number;
  last: string;
}

/** Statuses with nothing left to send. */
const CANCELLED = new Set(["cancelled", "auto_cancelled"]);
const CLOSED = new Set(["dispatched", "delivered", "completed", ...CANCELLED]);
const DAY_MS = 86400_000;

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export function buildOrders(lines: PadelLine[]): PadelOrder[] {
  const map = new Map<string, PadelOrder>();
  for (const l of lines) {
    let o = map.get(l.order_id);
    if (!o) {
      o = {
        id: l.order_id, number: l.order_number, date: l.order_date, status: l.status,
        customer: l.customer.trim(), products: "", dozens: 0, sent: 0, pending: 0, amount: 0, pendingAmount: 0, lines: [],
      };
      map.set(l.order_id, o);
    }
    const name = l.product.trim();
    if (!o.products.split(", ").includes(name)) o.products = o.products ? `${o.products}, ${name}` : name;
    const pending = Math.max(0, l.quantity_dozens - l.quantity_dispatched);
    o.lines.push({ product: name, dozens: l.quantity_dozens, sent: l.quantity_dispatched, amount: l.amount });
    o.dozens += l.quantity_dozens;
    o.sent += l.quantity_dispatched;
    o.pending += pending;
    o.amount += l.amount;
    if (l.quantity_dozens > 0) o.pendingAmount += (l.amount * pending) / l.quantity_dozens;
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
}

export function totals(orders: PadelOrder[]) {
  return {
    orders: orders.length,
    dozens: orders.reduce((s, o) => s + o.dozens, 0),
    amount: orders.reduce((s, o) => s + o.amount, 0),
  };
}

/** Same day range of the previous month; a month end compares with the whole previous month. */
export function previousPeriod(date: string): { from: string; to: string } {
  const [y, m, d] = date.split("-").map(Number);
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const prevLast = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  const isMonthEnd = d === new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from: iso(Date.UTC(y, m - 2, 1)),
    to: iso(Date.UTC(y, m - 2, isMonthEnd ? prevLast : Math.min(d, prevLast))),
  };
}

function byCustomer(orders: PadelOrder[]): CustomerTotal[] {
  const map = new Map<string, CustomerTotal>();
  for (const o of orders) {
    const c = map.get(o.customer) ?? { customer: o.customer, orders: 0, dozens: 0, amount: 0, last: o.date };
    c.orders += 1;
    c.dozens += o.dozens;
    c.amount += o.amount;
    if (o.date > c.last) c.last = o.date;
    map.set(o.customer, c);
  }
  return [...map.values()].sort((a, b) => b.dozens - a.dozens);
}

/** A customer's confirmed sales from `from` (or the start) to `to`. */
export function customerOrders(all: PadelOrder[], customer: string, to: string, from = ""): PadelOrder[] {
  return all.filter((o) =>
    o.customer === customer && o.date >= from && o.date <= to && o.status !== "draft" && !CANCELLED.has(o.status));
}

/**
 * Figures as of `date`. Orders dated after it are ignored; order status and
 * dispatched quantity are today's, as no history of them is kept.
 */
export function summarise(all: PadelOrder[], date: string) {
  const upTo = all.filter((o) => o.date <= date);
  const sales = upTo.filter((o) => o.status !== "draft" && !CANCELLED.has(o.status));
  const monthStart = `${date.slice(0, 7)}-01`;
  const prev = previousPeriod(date);
  const mtdOrders = sales.filter((o) => o.date >= monthStart);
  return {
    day: upTo.filter((o) => o.date === date && !CANCELLED.has(o.status)),
    current: upTo.filter((o) => o.status !== "draft" && !CLOSED.has(o.status) && o.pending > 0),
    drafts: upTo.filter((o) => o.status === "draft"),
    mtd: totals(mtdOrders),
    previous: totals(sales.filter((o) => o.date >= prev.from && o.date <= prev.to)),
    mtdCustomers: byCustomer(mtdOrders),
    quiet: byCustomer(sales).filter((c) => daysBetween(c.last, date) > 30),
  };
}
