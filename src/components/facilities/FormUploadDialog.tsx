import { useRef, useState } from "react";
import { CheckCircle2, FileText, Loader2, Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/facilities";
import {
  FORM_CATEGORIES, FORM_DEPARTMENTS, FORM_FILE_ACCEPT, addForm, fileProblem, fmtFileSize, titleFromFileName,
} from "@/lib/facilitiesForms";

type Row = {
  key: string;
  file: File;
  title: string;
  department: string;
  category: string;
  state: "ready" | "saving" | "done" | "failed";
  error?: string;
};

/** Upload one or several forms (Excel, Word, PDF). Each file becomes a form with its own title. */
export function FormUploadDialog({
  open, onOpenChange, onUploaded,
}: { open: boolean; onOpenChange: (o: boolean) => void; onUploaded: () => void }) {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [department, setDepartment] = useState<string>(FORM_DEPARTMENTS[0]);
  const [category, setCategory] = useState<string>(FORM_CATEGORIES[0]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  const reset = () => { setRows([]); setBusy(false); setOver(false); };
  const close = (o: boolean) => { if (busy) return; if (!o) reset(); onOpenChange(o); };

  const addFiles = (list: FileList | File[]) => {
    const rejected: string[] = [];
    const next: Row[] = [];
    Array.from(list).forEach((file) => {
      const problem = fileProblem(file);
      if (problem) { rejected.push(`${file.name}: ${problem}`); return; }
      next.push({
        key: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
        file, title: titleFromFileName(file.name), department, category, state: "ready",
      });
    });
    if (rejected.length) toast({ title: "Some files were skipped", description: rejected.join("\n"), variant: "destructive" });
    if (next.length) setRows((r) => [...r, ...next]);
  };

  const patch = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const pending = rows.filter((r) => r.state === "ready" || r.state === "failed");
  const canSubmit = pending.length > 0 && pending.every((r) => r.title.trim()) && !busy;

  const submit = async () => {
    setBusy(true);
    let ok = 0;
    for (const row of pending) {
      patch(row.key, { state: "saving", error: undefined });
      try {
        await addForm(row.file, {
          title: row.title.trim(), form_code: "", department: row.department, category: row.category, notes: "",
        });
        patch(row.key, { state: "done" });
        ok += 1;
      } catch (e) {
        patch(row.key, { state: "failed", error: errorMessage(e) });
      }
    }
    setBusy(false);
    if (ok) {
      onUploaded();
      toast({ title: ok === 1 ? "Form uploaded" : `${ok} forms uploaded` });
    }
    // Everything went through: close. Otherwise leave the failed rows to retry.
    setRows((rs) => {
      if (rs.every((r) => r.state === "done")) { setTimeout(() => { reset(); onOpenChange(false); }, 0); }
      return rs;
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Upload forms</DialogTitle>
          <DialogDescription>
            Excel, Word or PDF, up to 20 MB each. Several files can be added at once; each becomes its own form.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label>Department for new files</Label>
            <Select value={department} onValueChange={setDepartment}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{FORM_DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Category for new files</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{FORM_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>

        <div
          role="button" tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") inputRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}
          className={`flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-sm cursor-pointer transition-colors ${over ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"}`}
        >
          <Upload className="h-5 w-5 text-muted-foreground" />
          <span className="font-medium">Drop files here or click to choose</span>
          <span className="text-xs text-muted-foreground">.xlsx · .xls · .docx · .doc · .pdf</span>
          <input
            ref={inputRef} type="file" multiple accept={FORM_FILE_ACCEPT} className="hidden"
            onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }}
          />
        </div>

        {rows.length > 0 && (
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.key} className="rounded-md border p-3 space-y-2">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <FileText className="h-4 w-4 shrink-0" />
                  <span className="truncate">{r.file.name}</span>
                  <span className="shrink-0">· {fmtFileSize(r.file.size)}</span>
                  <span className="ml-auto flex items-center gap-1 shrink-0">
                    {r.state === "saving" && <Loader2 className="h-4 w-4 animate-spin" />}
                    {r.state === "done" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                    {(r.state === "ready" || r.state === "failed") && !busy && (
                      <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Remove ${r.file.name}`}
                        onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_10rem_10rem] gap-2">
                  <Input value={r.title} disabled={r.state === "saving" || r.state === "done"} aria-label="Title"
                    onChange={(e) => patch(r.key, { title: e.target.value })} placeholder="Form title" />
                  <Select value={r.department} disabled={r.state === "saving" || r.state === "done"} onValueChange={(v) => patch(r.key, { department: v })}>
                    <SelectTrigger aria-label="Department"><SelectValue /></SelectTrigger>
                    <SelectContent>{FORM_DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
                  </Select>
                  <Select value={r.category} disabled={r.state === "saving" || r.state === "done"} onValueChange={(v) => patch(r.key, { category: v })}>
                    <SelectTrigger aria-label="Category"><SelectValue /></SelectTrigger>
                    <SelectContent>{FORM_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {r.error && <p className="text-xs text-destructive">{r.error}</p>}
              </div>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={!canSubmit}>
            {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Upload{pending.length > 1 ? ` ${pending.length} forms` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
