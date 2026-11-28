import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fingerprint, Link2, Wand2, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DeviceStatusBadge } from "@/components/hr/DeviceStatusBadge";
import { EmployeePicker, type PickerEmployee } from "@/components/hr/EmployeePicker";
import {
  bioDb, dayStartIso, fmtDateTime, fmtHours, fmtTime, nextDayStartIso, todayKarachi, verifyLabel,
  type DailyRow, type DeviceUser, type PunchLog,
} from "@/lib/biometricAttendance";

const PAGE_SIZE = 50;

function useEmployees() {
  return useQuery({
    queryKey: ["bio-employees"],
    queryFn: async (): Promise<PickerEmployee[]> => {
      const { data, error } = await bioDb
        .from("employees").select("id, employee_code, full_name").eq("is_active", true).order("full_name");
      if (error) throw error;
      return data ?? [];
    },
  });
}

function useDeviceUsers() {
  return useQuery({
    queryKey: ["device-users"],
    queryFn: async (): Promise<DeviceUser[]> => {
      const { data, error } = await bioDb
        .from("device_users")
        .select("*, employee:employees(id, employee_code, full_name)")
        .order("user_id");
      if (error) throw error;
      return data ?? [];
    },
  });
}

const who = (name: string | null | undefined, userId: string) => name || `Device user ${userId}`;

// Who a device user id belongs to: a staff employee, a labour employee, or nobody
// registered ("Others", e.g. outsiders). Resolved by the v_device_identities view.
type Kind = "employee" | "labour" | "other";
type KindFilter = "all" | Kind;
type Identity = { kind: Kind; name: string; code: string | null };

const KIND_LABEL: Record<Kind, string> = { employee: "Employee", labour: "Labour", other: "Other" };
// One clearly different colour per group: purple / green / amber.
const KIND_CLASS: Record<Kind, string> = {
  employee: "bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-500/20 dark:text-purple-200 dark:border-purple-400/40",
  labour: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-400/40",
  other: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-400/40",
};

function useIdentities() {
  return useQuery({
    queryKey: ["device-identities"],
    queryFn: async () => {
      const [ids, emps, labs] = await Promise.all([
        bioDb.from("v_device_identities").select("user_id, name, kind, employee_id, labour_id"),
        bioDb.from("employees").select("id, employee_code, full_name"),
        bioDb.from("labour_employees").select("id, employee_code, full_name"),
      ]);
      for (const r of [ids, emps, labs]) if (r.error) throw r.error;
      const empById = new Map<string, { employee_code: string; full_name: string }>(
        (emps.data ?? []).map((e: any) => [e.id, e]));
      const labById = new Map<string, { employee_code: string; full_name: string }>(
        (labs.data ?? []).map((l: any) => [l.id, l]));
      const byUser = new Map<string, Identity>();
      const lists: Record<Kind, string[]> = { employee: [], labour: [], other: [] };
      for (const r of ids.data ?? []) {
        let kind: Kind = r.kind === "employee" ? "employee" : r.kind === "labour" ? "labour" : "other";
        const rec = kind === "employee" ? empById.get(r.employee_id) : kind === "labour" ? labById.get(r.labour_id) : undefined;
        if (kind !== "other" && !rec) kind = "other";
        byUser.set(r.user_id, { kind, name: rec?.full_name ?? r.name ?? "", code: rec?.employee_code ?? null });
        lists[kind].push(r.user_id);
      }
      return { byUser, lists };
    },
  });
}

const identityOf = (m: Map<string, Identity> | undefined, userId: string): Identity =>
  m?.get(userId) ?? { kind: "other", name: "", code: null };

function KindBadge({ kind }: { kind: Kind }) {
  return (
    <Badge variant="outline" className={`rounded-full px-3 py-0.5 text-xs font-semibold ${KIND_CLASS[kind]}`}>
      {KIND_LABEL[kind]}
    </Badge>
  );
}

/** Employees / Labours / Others dropdown with the number of device users in each. */
function TypeSelect({ value, onChange }: { value: KindFilter; onChange: (v: KindFilter) => void }) {
  const { data } = useIdentities();
  const n = (k: Kind) => (data ? ` (${data.lists[k].length})` : "");
  return (
    <div>
      <Label className="text-xs">Type</Label>
      <Select value={value} onValueChange={(v) => onChange(v as KindFilter)}>
        <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All</SelectItem>
          <SelectItem value="employee">Employees{n("employee")}</SelectItem>
          <SelectItem value="labour">Labours{n("labour")}</SelectItem>
          <SelectItem value="other">Others (not registered){n("other")}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

function Filters({
  from, to, employeeId, kind, setFrom, setTo, setEmployeeId, setKind, employees,
}: {
  from: string; to: string; employeeId: string | null; kind: KindFilter; employees: PickerEmployee[];
  setFrom: (v: string) => void; setTo: (v: string) => void; setEmployeeId: (v: string | null) => void;
  setKind: (v: KindFilter) => void;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-40" /></div>
      <div><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className="w-40" /></div>
      <TypeSelect value={kind} onChange={(k) => { setKind(k); if (k !== "all" && k !== "employee") setEmployeeId(null); }} />
      {(kind === "all" || kind === "employee") && (
      <div className="min-w-[240px]">
        <Label className="text-xs">Employee</Label>
        <EmployeePicker employees={employees} value={employeeId} onChange={setEmployeeId} placeholder="All employees" className="w-full" />
      </div>
      )}
    </div>
  );
}

function PunchLogsTab({ from, to, employeeId, kind }: { from: string; to: string; employeeId: string | null; kind: KindFilter }) {
  const [page, setPage] = useState(0);
  const { data: users = [] } = useDeviceUsers();
  const { data: idn } = useIdentities();
  const userIds = useMemo(
    () => (employeeId ? users.filter((u) => u.employee_id === employeeId).map((u) => u.user_id) : null),
    [employeeId, users],
  );
  // Type filter: employees / labours are listed; "others" is everyone who is neither.
  const kindIds = idn && kind === "employee" ? idn.lists.employee : idn && kind === "labour" ? idn.lists.labour : null;
  const registeredIds = idn ? [...idn.lists.employee, ...idn.lists.labour] : [];
  const noIds = (userIds !== null && userIds.length === 0) || (kindIds !== null && kindIds.length === 0);

  const { data, isLoading } = useQuery({
    queryKey: ["punch-logs", from, to, userIds, kind, kindIds, registeredIds.length, page],
    enabled: !noIds && (kind === "all" || Boolean(idn)),
    queryFn: async () => {
      let q = bioDb
        .from("attendance_logs")
        .select("id, user_id, punched_at, verify_mode, state, device_serial", { count: "exact" })
        .gte("punched_at", dayStartIso(from))
        .lt("punched_at", nextDayStartIso(to))
        .order("punched_at", { ascending: false })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (userIds) q = q.in("user_id", userIds);
      if (kindIds) q = q.in("user_id", kindIds);
      if (kind === "other" && registeredIds.length > 0) {
        q = q.not("user_id", "in", `(${registeredIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`);
      }
      const { data, count, error } = await q;
      if (error) throw error;
      return { rows: (data ?? []) as PunchLog[], count: count ?? 0 };
    },
  });
  const rows = noIds ? [] : data?.rows ?? [];
  const total = noIds ? 0 : data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-3">
      {userIds && userIds.length === 0 && (
        <p className="text-sm text-muted-foreground">This employee is not linked to any device user yet (see the Device Users tab).</p>
      )}
      <DataTable<PunchLog>
        data={rows}
        emptyMessage={isLoading ? "Loading..." : "No punches in this range"}
        columns={[
          { key: "punched_at", header: "Time (PKT)", render: (r) => fmtDateTime(r.punched_at) },
          {
            key: "user_id", header: "Person",
            render: (r) => {
              const i = identityOf(idn?.byUser, r.user_id);
              return (
                <div>
                  <div>{who(i.name, r.user_id)}</div>
                  <div className="text-xs text-muted-foreground">
                    Device ID {r.user_id}{i.code ? ` · ${i.code}` : i.kind === "other" ? " · not registered" : ""}
                  </div>
                </div>
              );
            },
          },
          { key: "kind", header: "Status", render: (r) => <KindBadge kind={identityOf(idn?.byUser, r.user_id).kind} /> },
          { key: "verify_mode", header: "Verified by", render: (r) => verifyLabel(r.verify_mode) },
          { key: "state", header: "Button", render: (r) => r.state },
        ]}
      />
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{total.toLocaleString()} punches · page {page + 1} of {pages}</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
          <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>
    </div>
  );
}

function DailyTab({ from, to, employeeId, kind }: { from: string; to: string; employeeId: string | null; kind: KindFilter }) {
  const { data: idn } = useIdentities();
  const { data: all = [], isLoading } = useQuery({
    queryKey: ["device-daily", from, to, employeeId],
    queryFn: async (): Promise<(DailyRow & { id: string })[]> => {
      const { data, error } = await bioDb.rpc("device_attendance_daily", {
        p_from: from, p_to: to, p_employee_id: employeeId,
      });
      if (error) throw error;
      return ((data ?? []) as DailyRow[]).map((r) => ({ ...r, id: `${r.day}_${r.user_id}` }));
    },
  });
  const data = useMemo(
    () => (kind === "all" ? all : all.filter((r) => identityOf(idn?.byUser, r.user_id).kind === kind)),
    [all, kind, idn],
  );
  return (
    <DataTable
      data={data}
      emptyMessage={isLoading ? "Loading..." : "No punches in this range"}
      columns={[
        { key: "day", header: "Date" },
        {
          key: "employee_name", header: "Person",
          render: (r) => {
            const i = identityOf(idn?.byUser, r.user_id);
            return (
              <div>
                <div>{who(i.name || r.employee_name || r.device_name, r.user_id)}</div>
                <div className="text-xs text-muted-foreground">
                  Device ID {r.user_id}{i.code ? ` · ${i.code}` : i.kind === "other" ? " · not registered" : ""}
                </div>
              </div>
            );
          },
        },
        { key: "kind", header: "Status", render: (r) => <KindBadge kind={identityOf(idn?.byUser, r.user_id).kind} /> },
        { key: "first_in", header: "First in", render: (r) => fmtTime(r.first_in) },
        { key: "last_out", header: "Last out", render: (r) => (r.punches > 1 ? fmtTime(r.last_out) : "—") },
        { key: "hours_worked", header: "Hours", render: (r) => fmtHours(r.hours_worked) },
        { key: "punches", header: "Punches" },
      ]}
    />
  );
}

function DeviceUsersTab({ employees }: { employees: PickerEmployee[] }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [onlyUnmatched, setOnlyUnmatched] = useState(false);
  const [kind, setKind] = useState<KindFilter>("all");
  const { data: users = [], isLoading } = useDeviceUsers();
  const { data: idn } = useIdentities();

  const setEmployee = useMutation({
    mutationFn: async ({ id, employeeId }: { id: string; employeeId: string | null }) => {
      const { error } = await bioDb.rpc("device_user_set_employee", { p_device_user_id: id, p_employee_id: employeeId });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["device-users"] }),
    onError: (e: any) => toast.error(e?.message ?? "Could not save the link"),
  });
  const autoMatch = useMutation({
    mutationFn: async () => {
      const { data, error } = await bioDb.rpc("device_users_auto_match");
      if (error) throw error;
      return data as number;
    },
    onSuccess: (n) => { toast.success(`${n} device user(s) linked`); qc.invalidateQueries({ queryKey: ["device-users"] }); },
    onError: (e: any) => toast.error(e?.message ?? "Auto-match failed"),
  });

  const unmatched = users.filter((u) => !u.employee_id).length;
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    return users
      .filter((u) => kind === "all" || identityOf(idn?.byUser, u.user_id).kind === kind)
      .filter((u) => !onlyUnmatched || !u.employee_id)
      .filter((u) => !s || u.user_id.toLowerCase().includes(s) || u.name.toLowerCase().includes(s))
      .slice(0, 200);
  }, [users, search, onlyUnmatched, kind, idn]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <TypeSelect value={kind} onChange={setKind} />
        <Input placeholder="Search device ID or name" value={search} onChange={(e) => setSearch(e.target.value)} className="w-64 self-end" />
        <Button variant={onlyUnmatched ? "default" : "outline"} size="sm" className="self-end" onClick={() => setOnlyUnmatched(!onlyUnmatched)}>
          {onlyUnmatched ? "Showing staff not linked only" : "Showing all"}
        </Button>
        <Button variant="outline" size="sm" className="self-end" onClick={() => autoMatch.mutate()} disabled={autoMatch.isPending}>
          <Wand2 className="mr-1 h-4 w-4" /> Auto-match by employee code
        </Button>
        <Badge variant="secondary" className="self-end">
          {idn ? `${idn.lists.employee.length} staff · ${idn.lists.labour.length} labour · ${idn.lists.other.length} others` : `${users.length} device users`}
        </Badge>
        {unmatched > 0 && idn && (
          <span className="self-end text-xs text-muted-foreground">{users.filter((u) => !u.employee_id && identityOf(idn.byUser, u.user_id).kind === "employee").length} staff not linked</span>
        )}
      </div>
      <DataTable<DeviceUser>
        data={shown}
        emptyMessage={isLoading ? "Loading..." : "No device users"}
        columns={[
          { key: "user_id", header: "Device ID" },
          {
            key: "kind", header: "Status",
            render: (u) => {
              const i = identityOf(idn?.byUser, u.user_id);
              return <span className="flex items-center gap-2"><KindBadge kind={i.kind} />{i.kind === "labour" && i.name ? <span className="text-xs text-muted-foreground">{i.name}</span> : null}</span>;
            },
          },
          { key: "name", header: "Name on device", render: (u) => u.name || <span className="text-muted-foreground">(blank)</span> },
          {
            key: "employee_id", header: "ERP employee (staff)",
            render: (u) => identityOf(idn?.byUser, u.user_id).kind === "labour" ? (
              <span className="text-xs text-muted-foreground">Matched as labour by code</span>
            ) : (
              <div className="flex items-center gap-2">
                <EmployeePicker
                  className="w-[260px]"
                  employees={employees}
                  value={u.employee_id}
                  placeholder="Not linked"
                  onChange={(employeeId) => setEmployee.mutate({ id: u.id, employeeId })}
                />
                {u.employee_id && <Link2 className="h-4 w-4 text-emerald-600" />}
              </div>
            ),
          },
        ]}
      />
      {shown.length >= 200 && (
        <p className="text-xs text-muted-foreground">Showing the first 200. Use the search box to narrow the list.</p>
      )}
    </div>
  );
}

export default function BiometricAttendancePage() {
  const [from, setFrom] = useState(todayKarachi(-6));
  const [to, setTo] = useState(todayKarachi());
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [kind, setKind] = useState<KindFilter>("all");
  const { data: employees = [] } = useEmployees();
  const filters = { from, to, employeeId, kind, setFrom, setTo, setEmployeeId, setKind, employees };

  return (
    <ERPLayout>
      <PageHeader
        title="Biometric Attendance"
        description="Punches from the attendance device, pushed by the office bridge. Times are Pakistan time."
        icon={Fingerprint}
      />
      <DeviceStatusBadge className="mb-4" />
      <Tabs defaultValue="logs" className="space-y-4">
        <TabsList>
          <TabsTrigger value="logs">Punch Logs</TabsTrigger>
          <TabsTrigger value="daily">Daily Summary</TabsTrigger>
          <TabsTrigger value="users">Device Users</TabsTrigger>
        </TabsList>
        <TabsContent value="logs" className="space-y-4">
          <Filters {...filters} />
          <PunchLogsTab key={`${from}${to}${employeeId}${kind}`} from={from} to={to} employeeId={employeeId} kind={kind} />
        </TabsContent>
        <TabsContent value="daily" className="space-y-4">
          <Filters {...filters} />
          <DailyTab from={from} to={to} employeeId={employeeId} kind={kind} />
        </TabsContent>
        <TabsContent value="users">
          <DeviceUsersTab employees={employees} />
        </TabsContent>
      </Tabs>
    </ERPLayout>
  );
}
