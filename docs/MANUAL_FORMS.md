# Manual Forms (Admin & Facilities)

Library of the company's print-and-fill forms (production sheets, store in/out
sheets, quality reports …). Facilities staff upload an **Excel, Word or PDF**
file once; it is found again and printed or downloaded whenever it is needed.
Page: **Admin & Facilities → Manual Forms** (`/facilities/forms`).

Database: `supabase/migrations/20261228100000_facilities_forms.sql`
(rollback: `supabase/rollbacks/20261228100000_facilities_forms_down.sql`).
Code: `src/lib/facilitiesForms.ts`, `src/pages/facilities/forms/FormsLibraryPage.tsx`,
`src/components/facilities/FormUploadDialog.tsx`, `FormDetailsDialog.tsx`.

## Who can do what

| Role | Can |
|---|---|
| `super_admin`, `facilities_manager` | Upload, edit details, replace the file, deactivate / restore, see the **Print log** |
| `facilities_officer`, `facilities_viewer` | Find, view, print and download |
| `facilities_forms_printer` | The same, and **nothing else**: the app confines this role to `/facilities/forms`, so it sees no other Admin & Facilities page. Give it to people (e.g. production supervisors) who only print forms. Assign it in Settings → Users, module "Admin & Facilities" |
| Everyone else (including technicians and cleaning supervisors) | No access |

`facilities_forms_can('view' | 'manage')` is the database check; the page and the
storage bucket both use it.

## How it works

* **Upload** — drag in one or several files (`.xlsx .xls .docx .doc .pdf`, up to
  20 MB each). Each file becomes a form (`FRM-000001`, …); the title is taken from
  the file name and can be edited, with its department and category.
* **Find** — search (title, form code, department, notes) and filter by
  department, category and file type. Inactive forms are hidden unless a manager
  turns on *Show inactive*.
* **Print** — every active form has a **Print** button and prints straight from the page:
  * **PDF** prints as it is (if the browser will not print from a hidden frame, the PDF opens
    in a tab instead). The eye button views it.
  * **Excel** (`.xlsx`, `.xlsm`, `.xls`) is drawn on the page first (`src/lib/formPrint.ts`, read with
    `exceljs`): cell text, merged cells, column widths, row heights, borders, fills, fonts and the
    sheet's *print area* are kept. A workbook with several sheets asks which sheets to print. The
    sheet's own orientation is used and the width is fitted to the A4 page; a blank form that is
    only a little taller than a page is shrunk to a single page, while a long log runs over as
    many pages as it needs. Old `.xls` files lose their borders and fills in reading, so a plain
    grid is drawn.
  * **Word** (`.docx`) is drawn with `docx-preview`. Old `.doc` files cannot be read in the
    browser: **Print** is disabled for them — download the file, or upload a `.docx` / PDF copy.
  * Not printed from Excel / Word: pictures and logos, charts, headers and footers, text boxes.
    For a form where the exact layout matters, upload a PDF copy.
  * The download button (arrow) saves the original file under every form.
* **Replace the file** (manager, form details) — the new file becomes the current
  version; the old one stays under *Previous versions* (download only), so a new
  revision never loses the old one. Nothing is ever deleted; **Deactivate** hides a
  form.
* **Print log** (manager) — every print, download and view: form, version, user,
  time. The list also shows each form's print count and last printed date.

## How access is checked

The app has its own login (no Supabase Auth), so every request reaches the database as
role `anon` with an `x-app-user-id` header; `facilities_forms_can()` reads it. This is the
same model as the rest of Admin & Facilities. The header is set by the browser, so the
checks are only as strong as that header: the bucket is private and never has a public
link, but anyone able to send another user's id could read the files. Treat forms as
internal, not confidential.

## Storage

Private bucket `facilities-forms` (20 MB per file); files are opened with signed
links that expire after 5 minutes. Storage policies: read = `view`, upload and
clean-up delete = `manage`. A file whose form could not be saved is removed again.

## Database

`facilities_forms` (current file), `facilities_form_versions` (replaced files),
`facilities_form_prints` (print log), view `v_facilities_forms` (list with print
counts). Tables are read-only to the app; writes go through
`facilities_form_save`, `facilities_form_replace`, `facilities_form_set_active`
and `facilities_form_log_print`. Uploads, edits, replacements and (de)activations
are logged in `facilities_events` (`document_type = 'form'`).

The department and category lists live in `src/lib/facilitiesForms.ts`
(`FORM_DEPARTMENTS`, `FORM_CATEGORIES`); the database accepts any non-empty value,
so changing the lists needs no migration.
