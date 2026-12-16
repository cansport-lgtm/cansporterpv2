import { useEffect, useState } from "react";
import { Loader2, Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** An Excel form with several sheets: choose which sheets to print. */
export function SheetPickerDialog({
  title, sheets, busy, onPrint, onClose,
}: { title: string; sheets: string[]; busy: boolean; onPrint: (names: string[]) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => { setPicked(sheets.slice(0, 1)); }, [sheets]);
  const toggle = (n: string) => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Print {title}</DialogTitle>
          <DialogDescription>This file has {sheets.length} sheets. Choose the ones to print, one page set each.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-3 text-sm">
          <button type="button" className="text-primary hover:underline" onClick={() => setPicked(sheets)}>Select all</button>
          <button type="button" className="text-primary hover:underline" onClick={() => setPicked([])}>Clear</button>
        </div>
        <ul className="divide-y rounded-md border">
          {sheets.map((n, i) => (
            <li key={n} className="flex items-center gap-3 px-3 py-2">
              <Checkbox id={`sheet-${i}`} checked={picked.includes(n)} onCheckedChange={() => toggle(n)} />
              <Label htmlFor={`sheet-${i}`} className="flex-1 cursor-pointer font-normal">{n.trim() || `Sheet ${i + 1}`}</Label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => onPrint(sheets.filter((n) => picked.includes(n)))} disabled={busy || picked.length === 0}>
            {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Printer className="h-4 w-4 mr-1" />}
            Print{picked.length > 1 ? ` ${picked.length} sheets` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
