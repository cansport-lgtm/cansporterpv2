import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errorMessage, fmtDateTime } from "@/lib/facilities";
import {
  FILE_TYPE_LABEL, FORM_CATEGORIES, FORM_DEPARTMENTS, FORM_FILE_ACCEPT, fileProblem, fmtFileSize, loadFormVersions,
  logFormUse, openFile, replaceFormFile, saveFormDetails, setFormActive, type FacilitiesForm,
} from "@/lib/facilitiesForms";

/** Edit a form's details, replace its file, see the earlier files, deactivate it (managers). */
export function FormDetailsDialog({
  form, onClose, onChanged,
}: { form: FacilitiesForm | null; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [d, setD] = useState({ title: "", form_code: "", department: "", category: "", notes: "" });
  const [note, setNote] = useState("");

  useEffect(() => {
    if (form) {
      setD({ title: form.title, form_code: form.form_code ?? "", department: form.department, category: form.category, notes: form.notes ?? "" });
      setNote("");
    }
  }, [form]);

  const { data: versions = [] } = useQuery({
    queryKey: ["facilities-form-versions", form?.id],
    enabled: !!form,
    queryFn: () => loadFormVersions(form!.id),
  });

  const refresh = () => {
    onChanged();
    queryClient.invalidateQueries({ queryKey: ["facilities-form-versions", form?.id] });
  };
  const fail = (title: string) => (e: unknown) => toast({ title, description: errorMessage(e), variant: "destructive" });

  const save = useMutation({
    mutationFn: () => saveFormDetails(form!.id, d),
    onSuccess: () => { toast({ title: "Details saved" }); refresh(); },
    onError: fail("Not saved"),
  });
  const replace = useMutation({
    mutationFn: (file: File) => replaceFormFile(form!.id, file, note),
    onSuccess: (v) => { toast({ title: `File replaced — now version ${v}` }); setNote(""); refresh(); onClose(); },
    onError: fail("File not replaced"),
  });
  const toggle = useMutation({
    mutationFn: () => setFormActive(form!.id, !form!.is_active),
    onSuccess: () => { toast({ title: form!.is_active ? "Form deactivated" : "Form restored" }); refresh(); onClose(); },
    onError: fail("Not changed"),
  });

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) { toast({ title: "File not accepted", description: problem, variant: "destructive" }); return; }
    replace.mutate(file);
  };

  const download = (path: string, name: string, version: number) =>
    openFile(path, name, "download")
      .then(() => logFormUse(form!.id, "download", version))
      .catch(fail("Could not open the file"));

  if (!form) return null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{form.form_number} · {form.title}</DialogTitle>
          <DialogDescription>
            Current file: {form.file_name} ({FILE_TYPE_LABEL[form.file_type]}, {fmtFileSize(form.file_size)}) · version {form.version_no}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="fm-title">Title</Label>
            <Input id="fm-title" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fm-code">Form code (optional)</Label>
            <Input id="fm-code" value={d.form_code} placeholder="CS/FM-016-11" onChange={(e) => setD({ ...d, form_code: e.target.value })} /></div>
          <div className="space-y-1">
            <Label>Department</Label>
            <Select value={d.department} onValueChange={(v) => setD({ ...d, department: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {[...new Set([...FORM_DEPARTMENTS, d.department])].filter(Boolean).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Category</Label>
            <Select value={d.category} onValueChange={(v) => setD({ ...d, category: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {[...new Set([...FORM_CATEGORIES, d.category])].filter(Boolean).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="fm-notes">Notes</Label>
            <Textarea id="fm-notes" rows={2} value={d.notes} placeholder="Who fills it, how many copies, where it goes…" onChange={(e) => setD({ ...d, notes: e.target.value })} /></div>
        </div>
        <div className="flex justify-end">
          <Button onClick={() => save.mutate()} disabled={save.isPending || !d.title.trim()}>
            {save.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Save details
          </Button>
        </div>

        <div className="rounded-md border p-3 space-y-2">
          <p className="text-sm font-medium">Replace the file</p>
          <p className="text-xs text-muted-foreground">
            Upload the new revision. The current file stays in the list below as a previous version.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed? (optional)" />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={replace.isPending} className="shrink-0">
              {replace.isPending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Upload className="h-4 w-4 mr-1" />} Choose new file
            </Button>
            <input ref={fileRef} type="file" accept={FORM_FILE_ACCEPT} className="hidden"
              onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Previous versions</p>
          {versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">None — this is the first version.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {versions.map((v) => (
                <li key={v.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <Badge variant="secondary">v{v.version_no}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{v.file_name}</p>
                    <p className="text-xs text-muted-foreground">
                      Replaced {fmtDateTime(v.replaced_at)}{v.replacer?.full_name ? ` by ${v.replacer.full_name}` : ""}
                      {v.replace_note ? ` · ${v.replace_note}` : ""}
                    </p>
                  </div>
                  <Button size="icon" variant="ghost" aria-label={`Download version ${v.version_no}`}
                    onClick={() => download(v.file_path, v.file_name, v.version_no)}><Download className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button variant={form.is_active ? "destructive" : "outline"} onClick={() => toggle.mutate()} disabled={toggle.isPending}>
            {form.is_active ? "Deactivate form" : "Restore form"}
          </Button>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
