import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, FileSpreadsheet, FileText, FileType2, Loader2, Pencil, Plus, Printer, Search } from "lucide-react";

import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { FormUploadDialog } from "@/components/facilities/FormUploadDialog";
import { FormDetailsDialog } from "@/components/facilities/FormDetailsDialog";
import { SheetPickerDialog } from "@/components/facilities/SheetPickerDialog";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { errorMessage, facilitiesCan, fmtDate, fmtDateTime } from "@/lib/facilities";
import {
  FILE_TYPE_LABEL, downloadFormBlob, fileExtension, fmtFileSize, loadForms, loadPrintLog, logFormUse, openFile, printPdf,
  type FacilitiesForm, type FormFileType,
} from "@/lib/facilitiesForms";
import { parseExcel, printDocx, printExcelSheets, type ParsedExcel } from "@/lib/formPrint";

const ALL = "all";
const TYPE_ICON: Record<FormFileType, typeof FileText> = { pdf: FileText, excel: FileSpreadsheet, word: FileType2 };
const TYPE_BADGE: Record<FormFileType, "destructive" | "success" | "info"> = { pdf: "destructive", excel: "success", word: "info" };
const isOldWord = (f: FacilitiesForm) => f.file_type === "word" && fileExtension(f.file_name) === "doc";
const ACTION_LABEL = { print: "Printed", download: "Downloaded", open: "Opened" } as const;

/** Admin & Facilities → Manual Forms: upload Excel / Word / PDF forms once; print or download them whenever needed. */
export default function FormsLibraryPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { roles } = useAuth();
  const canView = facilitiesCan(roles, "forms");
  const canManage = facilitiesCan(roles, "manage");

  const [tab, setTab] = useState<"forms" | "log">("forms");
  const [search, setSearch] = useState("");
  const [dept, setDept] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [type, setType] = useState(ALL);
  const [showInactive, setShowInactive] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [details, setDetails] = useState<FacilitiesForm | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ form: FacilitiesForm; parsed: ParsedExcel } | null>(null);

  const { data: forms = [], isLoading } = useQuery<FacilitiesForm[]>({
    queryKey: ["facilities-forms"], queryFn: loadForms, enabled: canView,
  });
  const { data: log = [], isLoading: logLoading } = useQuery({
    queryKey: ["facilities-form-print-log"], queryFn: () => loadPrintLog(), enabled: canManage && tab === "log",
  });

  const departments = useMemo(() => [...new Set(forms.map((f) => f.department))].sort(), [forms]);
  const categories = useMemo(() => [...new Set(forms.map((f) => f.category))].sort(), [forms]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return forms.filter((f) => {
      if (!f.is_active && !(canManage && showInactive)) return false;
      if (dept !== ALL && f.department !== dept) return false;
      if (category !== ALL && f.category !== category) return false;
      if (type !== ALL && f.file_type !== type) return false;
      if (!q) return true;
      return [f.title, f.form_code, f.form_number, f.department, f.category, f.file_name, f.notes]
        .some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [forms, search, dept, category, type, showInactive, canManage]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["facilities-forms"] });
    queryClient.invalidateQueries({ queryKey: ["facilities-form-print-log"] });
  };

  const run = async (f: FacilitiesForm, job: () => Promise<void>, failTitle: string) => {
    setBusyId(f.id);
    try { await job(); } catch (e) {
      toast({ title: failTitle, description: errorMessage(e), variant: "destructive" });
    } finally { setBusyId(null); }
  };

  // Direct print. PDF: straight to the print dialog (a tab when the browser won't print from a frame).
  // Excel / Word: the file is drawn on the page first (src/lib/formPrint.ts), then printed.
  const print = (f: FacilitiesForm) => run(f, async () => {
    if (f.file_type === "pdf") {
      const printed = await printPdf(f.file_path);
      if (!printed) {
        await openFile(f.file_path, f.file_name, "view");
        toast({ title: "Opened in a new tab", description: "Use the print button of the PDF viewer." });
      }
    } else if (f.file_type === "word") {
      await printDocx(await downloadFormBlob(f.file_path), f.title);
    } else {
      const blob = await downloadFormBlob(f.file_path);
      const parsed = await parseExcel(await blob.arrayBuffer(), fileExtension(f.file_name));
      if (parsed.sheets.length === 0) throw new Error("The workbook has no visible sheets.");
      if (parsed.sheets.length > 1) { setPicker({ form: f, parsed }); return; } // logged when the sheets are chosen
      if (!(await printExcelSheets(parsed, parsed.sheets, f.title))) throw new Error("The sheet is empty.");
    }
    await logFormUse(f.id, "print", f.version_no);
    refresh();
  }, "Could not print");

  const printPicked = async (names: string[]) => {
    if (!picker) return;
    const { form, parsed } = picker;
    setBusyId(form.id);
    try {
      if (!(await printExcelSheets(parsed, names, form.title))) throw new Error("The chosen sheets are empty.");
      await logFormUse(form.id, "print", form.version_no);
      refresh();
      setPicker(null);
    } catch (e) {
      toast({ title: "Could not print", description: errorMessage(e), variant: "destructive" });
    } finally { setBusyId(null); }
  };

  const view = (f: FacilitiesForm) => run(f, async () => {
    await openFile(f.file_path, f.file_name, "view");
    await logFormUse(f.id, "open", f.version_no);
    refresh();
  }, "Could not open the file");

  const download = (f: FacilitiesForm) => run(f, async () => {
    await openFile(f.file_path, f.file_name, "download");
    await logFormUse(f.id, "download", f.version_no);
    refresh();
  }, "Could not download the file");

  if (!canView) {
    return (
      <ERPLayout>
        <PageHeader title="Manual Forms" description="Forms to print and fill by hand" icon={FileText} />
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
          The Manual Forms library is available to Admin & Facilities staff.
        </CardContent></Card>
      </ERPLayout>
    );
  }

  return (
    <ERPLayout>
      <div className="w-full max-w-full overflow-x-hidden space-y-4">
        <PageHeader title="Manual Forms" description="Upload Excel, Word or PDF forms once — print or download them whenever they are needed" icon={FileText}>
          {canManage && <Button onClick={() => setUploadOpen(true)}><Plus className="h-4 w-4 mr-1" /> Upload forms</Button>}
        </PageHeader>

        {canManage && (
          <Tabs value={tab} onValueChange={(v) => setTab(v as "forms" | "log")}>
            <TabsList>
              <TabsTrigger value="forms">Forms ({forms.filter((f) => f.is_active).length})</TabsTrigger>
              <TabsTrigger value="log">Print log</TabsTrigger>
            </TabsList>
          </Tabs>
        )}

        {tab === "forms" ? (
          <>
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, form code, department…" aria-label="Search forms" />
              </div>
              <div className="grid grid-cols-3 gap-2 lg:flex">
                <Select value={dept} onValueChange={setDept}>
                  <SelectTrigger className="lg:w-40" aria-label="Department"><SelectValue placeholder="Department" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All departments</SelectItem>
                    {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="lg:w-40" aria-label="Category"><SelectValue placeholder="Category" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All categories</SelectItem>
                    {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger className="lg:w-32" aria-label="File type"><SelectValue placeholder="Type" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All types</SelectItem>
                    {(Object.keys(FILE_TYPE_LABEL) as FormFileType[]).map((t) => <SelectItem key={t} value={t}>{FILE_TYPE_LABEL[t]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {canManage && (
                <div className="flex items-center gap-2 shrink-0">
                  <Switch id="fm-inactive" checked={showInactive} onCheckedChange={setShowInactive} />
                  <Label htmlFor="fm-inactive" className="text-sm">Show inactive</Label>
                </div>
              )}
            </div>

            <Card>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Form</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead className="hidden md:table-cell">File</TableHead>
                      <TableHead className="hidden lg:table-cell">Updated</TableHead>
                      <TableHead className="hidden lg:table-cell text-right">Prints</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Loading…</TableCell></TableRow>}
                    {!isLoading && rows.length === 0 && (
                      <TableRow><TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                        {forms.length === 0
                          ? (canManage ? "No forms yet. Use “Upload forms” to add the first one." : "No forms have been uploaded yet.")
                          : "No forms match the filters."}
                      </TableCell></TableRow>
                    )}
                    {rows.map((f) => {
                      const Icon = TYPE_ICON[f.file_type];
                      const busy = busyId === f.id;
                      return (
                        <TableRow key={f.id} className={f.is_active ? "" : "opacity-60"}>
                          <TableCell>
                            <div className="flex items-start gap-2">
                              <Icon className="h-5 w-5 mt-0.5 shrink-0 text-muted-foreground" />
                              <div className="min-w-0">
                                <p className="font-medium leading-tight">{f.title}</p>
                                <p className="text-xs text-muted-foreground">
                                  {f.form_number}{f.form_code ? ` · ${f.form_code}` : ""}{f.version_no > 1 ? ` · v${f.version_no}` : ""}
                                  {!f.is_active ? " · inactive" : ""}
                                </p>
                                {f.notes && <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{f.notes}</p>}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="text-sm">
                            {f.department}
                            <p className="text-xs text-muted-foreground">{f.category}</p>
                          </TableCell>
                          <TableCell className="hidden md:table-cell text-sm">
                            <Badge variant={TYPE_BADGE[f.file_type]}>{FILE_TYPE_LABEL[f.file_type]}</Badge>
                            <span className="ml-2 text-xs text-muted-foreground">{fmtFileSize(f.file_size)}</span>
                          </TableCell>
                          <TableCell className="hidden lg:table-cell text-sm">
                            {fmtDate(f.updated_at)}
                            {f.uploaded_by_name && <p className="text-xs text-muted-foreground">{f.uploaded_by_name}</p>}
                          </TableCell>
                          <TableCell className="hidden lg:table-cell text-right text-sm">
                            {f.print_count}
                            {f.last_printed_at && <p className="text-xs text-muted-foreground">{fmtDate(f.last_printed_at)}</p>}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {f.is_active && (
                              <>
                                <Button size="sm" className="mr-1" disabled={busy || isOldWord(f)} onClick={() => print(f)}
                                  title={isOldWord(f) ? "Old .doc files cannot be printed from here — download it, or upload a .docx or PDF copy" : undefined}>
                                  {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Printer className="h-4 w-4 mr-1" />} Print
                                </Button>
                                {f.file_type === "pdf" && (
                                  <Button size="icon" variant="ghost" disabled={busy} onClick={() => view(f)} aria-label={`View ${f.title}`}><Eye className="h-4 w-4" /></Button>
                                )}
                                <Button size="icon" variant="ghost" disabled={busy} onClick={() => download(f)} aria-label={`Download ${f.title}`}><Download className="h-4 w-4" /></Button>
                              </>
                            )}
                            {canManage && (
                              <Button size="icon" variant="ghost" onClick={() => setDetails(f)} aria-label={`Manage ${f.title}`}><Pencil className="h-4 w-4" /></Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <p className="text-xs text-muted-foreground">
              Every form prints straight from here. Excel and Word forms are drawn on the page first, so pictures and logos inside
              them are not printed — upload a PDF copy where the exact layout matters. Every print and download is recorded.
            </p>
          </>
        ) : (
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Form</TableHead>
                    <TableHead>What</TableHead>
                    <TableHead>By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logLoading && <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">Loading…</TableCell></TableRow>}
                  {!logLoading && log.length === 0 && (
                    <TableRow><TableCell colSpan={4} className="py-10 text-center text-muted-foreground">Nothing printed or downloaded yet.</TableCell></TableRow>
                  )}
                  {log.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-sm whitespace-nowrap">{fmtDateTime(r.created_at)}</TableCell>
                      <TableCell className="text-sm">{r.form?.title ?? "—"}<p className="text-xs text-muted-foreground">{r.form?.form_number} · v{r.version_no}</p></TableCell>
                      <TableCell><Badge variant={r.action === "print" ? "info" : "secondary"}>{ACTION_LABEL[r.action]}</Badge></TableCell>
                      <TableCell className="text-sm">{r.actor?.full_name ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </div>

      <FormUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} onUploaded={refresh} />
      {picker && (
        <SheetPickerDialog title={picker.form.title} sheets={picker.parsed.sheets} busy={busyId === picker.form.id}
          onPrint={printPicked} onClose={() => setPicker(null)} />
      )}
      <FormDetailsDialog form={details} onClose={() => setDetails(null)} onChanged={refresh} />
    </ERPLayout>
  );
}
