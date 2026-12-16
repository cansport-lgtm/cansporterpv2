// Manual Forms library (Admin & Facilities): Excel / Word / PDF forms that are
// uploaded once and printed or downloaded whenever needed. Files sit in the
// private storage bucket `facilities-forms` and are reached with short-lived
// signed links; every write goes through a facilities_form_* database function.
// See docs/MANUAL_FORMS.md.

import { supabase } from "@/integrations/supabase/client";
import { fcDb, rpc } from "@/lib/facilities";

export const FORMS_BUCKET = "facilities-forms";
export const MAX_FORM_FILE_BYTES = 20 * 1024 * 1024;
/** What the file picker offers. The database checks the extension again. */
export const FORM_FILE_ACCEPT = ".pdf,.xls,.xlsx,.xlsm,.doc,.docx";

export const FORM_DEPARTMENTS = [
  "Press", "Jorr", "Fancy", "Packing", "Local Final", "Store", "Quality", "Admin", "Other",
] as const;
export const FORM_CATEGORIES = ["Production", "Store", "Quality", "Admin", "Other"] as const;

export type FormFileType = "pdf" | "excel" | "word";

export const FILE_TYPE_LABEL: Record<FormFileType, string> = { pdf: "PDF", excel: "Excel", word: "Word" };

export type FacilitiesForm = {
  id: string;
  form_number: string;
  title: string;
  form_code: string | null;
  department: string;
  category: string;
  notes: string | null;
  file_path: string;
  file_name: string;
  file_type: FormFileType;
  file_size: number | null;
  version_no: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  print_count: number;
  last_printed_at: string | null;
  uploaded_by_name: string | null;
};

export type FormVersion = {
  id: string;
  form_id: string;
  version_no: number;
  file_path: string;
  file_name: string;
  file_type: FormFileType;
  file_size: number | null;
  uploaded_at: string;
  replaced_at: string;
  replace_note: string | null;
  replacer?: { full_name: string | null } | null;
};

export type FormPrintRow = {
  id: string;
  form_id: string;
  version_no: number;
  action: "print" | "download" | "open";
  created_at: string;
  form?: { form_number: string; title: string } | null;
  actor?: { full_name: string | null } | null;
};

export async function loadForms(): Promise<FacilitiesForm[]> {
  const { data, error } = await fcDb.from("v_facilities_forms").select("*").order("title");
  if (error) throw error;
  return data ?? [];
}

export async function loadFormVersions(formId: string): Promise<FormVersion[]> {
  const { data, error } = await fcDb
    .from("facilities_form_versions")
    .select("*, replacer:app_users!facilities_form_versions_replaced_by_fkey(full_name)")
    .eq("form_id", formId)
    .order("version_no", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function loadPrintLog(limit = 200): Promise<FormPrintRow[]> {
  const { data, error } = await fcDb
    .from("facilities_form_prints")
    .select(
      "id, form_id, version_no, action, created_at, form:facilities_forms(form_number, title), actor:app_users!facilities_form_prints_created_by_fkey(full_name)",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

export const fileExtension = (name: string) => (name.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? "").toLowerCase();

/** Type of a file by its extension, or null when it cannot be uploaded. */
export function formFileType(name: string): FormFileType | null {
  const ext = fileExtension(name);
  if (ext === "pdf") return "pdf";
  if (["xls", "xlsx", "xlsm"].includes(ext)) return "excel";
  if (["doc", "docx"].includes(ext)) return "word";
  return null;
}

/** Why a file cannot be uploaded, or null when it can. */
export function fileProblem(file: File): string | null {
  if (!formFileType(file.name)) return "Only Excel, Word and PDF files can be uploaded.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_FORM_FILE_BYTES) return "The file is larger than 20 MB.";
  return null;
}

/** "Fancy Die quality report.xlsx" → "Fancy Die quality report" */
export const titleFromFileName = (name: string) =>
  name.replace(/\.[A-Za-z0-9]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();

export const fmtFileSize = (bytes: number | null | undefined) => {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const safeFileName = (name: string) =>
  name.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(-120) || "form";

/** Upload a file to the bucket; returns the storage path to register with the database. */
export async function uploadFormFile(file: File): Promise<string> {
  const path = `forms/${crypto.randomUUID()}/${safeFileName(file.name)}`;
  const { error } = await supabase.storage.from(FORMS_BUCKET).upload(path, file, {
    contentType: file.type || undefined,
    upsert: false,
  });
  if (error) throw error;
  return path;
}

const removeUploaded = (path: string) => supabase.storage.from(FORMS_BUCKET).remove([path]).catch(() => undefined);

/** Upload the file, then add the form. The file is removed again if the form is refused. */
export async function addForm(
  file: File,
  d: { title: string; form_code: string; department: string; category: string; notes: string },
): Promise<string> {
  const path = await uploadFormFile(file);
  try {
    return await rpc<string>("facilities_form_save", {
      p_id: null,
      p_data: { ...d, file_path: path, file_name: file.name, file_size: file.size },
    });
  } catch (e) {
    await removeUploaded(path);
    throw e;
  }
}

/** Upload a new file and put it in place of the form's current one. */
export async function replaceFormFile(formId: string, file: File, note: string): Promise<number> {
  const path = await uploadFormFile(file);
  try {
    return await rpc<number>("facilities_form_replace", {
      p_id: formId,
      p_data: { file_path: path, file_name: file.name, file_size: file.size, note },
    });
  } catch (e) {
    await removeUploaded(path);
    throw e;
  }
}

export const saveFormDetails = (
  id: string,
  d: { title: string; form_code: string; department: string; category: string; notes: string },
) => rpc<string>("facilities_form_save", { p_id: id, p_data: d });

export const setFormActive = (id: string, active: boolean) =>
  rpc<void>("facilities_form_set_active", { p_id: id, p_active: active });

/** Never blocks the user: the print log is a record, not a gate. */
export const logFormUse = (id: string, action: "print" | "download" | "open", version?: number) =>
  rpc<void>("facilities_form_log_print", { p_id: id, p_action: action, p_version: version ?? null }).catch(() => undefined);

/** A short-lived link to a stored file. `download` makes the browser save it under that name. */
export async function signedFileUrl(path: string, downloadAs?: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(FORMS_BUCKET)
    .createSignedUrl(path, 300, downloadAs ? { download: downloadAs } : undefined);
  if (error || !data?.signedUrl) throw error ?? new Error("Could not open the file.");
  return data.signedUrl;
}

/** The stored file's bytes (for drawing an Excel / Word form before printing it). */
export async function downloadFormBlob(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(FORMS_BUCKET).download(path);
  if (error || !data) throw error ?? new Error("Could not open the file.");
  return data;
}

/** The PDF as a same-origin blob URL (so it can be shown and printed from the page). */
export async function pdfBlobUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(FORMS_BUCKET).download(path);
  if (error || !data) throw error ?? new Error("Could not open the file.");
  return URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
}

/**
 * Print a PDF straight away: load it into a hidden frame and open the print
 * dialog. Resolves false when the browser would not print from a frame (some
 * mobile browsers) — the caller then opens the PDF in a tab instead.
 */
export async function printPdf(path: string): Promise<boolean> {
  const url = await pdfBlobUrl(path);
  return new Promise<boolean>((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    Object.assign(iframe.style, {
      position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden",
    });
    let settled = false;
    const cleanup = () => {
      setTimeout(() => { iframe.remove(); URL.revokeObjectURL(url); }, 60000);
    };
    iframe.onload = () => {
      if (settled) return;
      settled = true;
      // Give the built-in PDF viewer a moment to render the pages.
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          resolve(true);
        } catch {
          resolve(false);
        }
        cleanup();
      }, 600);
    };
    iframe.src = url;
    document.body.appendChild(iframe);
  });
}

/** Open a signed link in a new tab (PDF viewer) or download it. */
export async function openFile(path: string, fileName: string, mode: "view" | "download") {
  const url = await signedFileUrl(path, mode === "download" ? fileName : undefined);
  if (mode === "view") window.open(url, "_blank", "noopener");
  else {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}
