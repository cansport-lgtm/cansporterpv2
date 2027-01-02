/** Urdu wording for the score acknowledgement screen. Unknown text has no Urdu and shows in English only. */

const TEXT: Record<string, string> = {
  // KPI names
  "Attendance": "حاضری",
  "QA Total Inspections": "کیو اے کی کل انسپیکشنز",
  "Rejection and Wastage report submission": "ریجیکشن اور ویسٹیج رپورٹ جمع کرانا",
  // Reasons
  "On time": "وقت پر",
  "Late": "دیر سے آمد",
  "Absent": "غیر حاضر",
  "Absent (no attendance record)": "غیر حاضر (حاضری کا ریکارڈ نہیں)",
  "Half day without approved leave": "منظور شدہ چھٹی کے بغیر آدھا دن",
  "Approved half-day leave": "آدھے دن کی منظور شدہ چھٹی",
  "Half-day leave, absent for the rest": "آدھے دن کی چھٹی، باقی وقت غیر حاضر",
  "Check-out missing": "چیک آؤٹ درج نہیں",
  "No attendance recorded for anyone": "کسی کی بھی حاضری درج نہیں",
  "Unknown attendance status": "حاضری کی حالت معلوم نہیں",
  "Not entered": "اندراج نہیں ہوا",
  "No usable target": "کوئی قابلِ استعمال ہدف نہیں",
  "Daily tracking": "روزانہ ٹریکنگ",
  "QA inspections": "کیو اے انسپیکشنز",
  "No QA target": "کیو اے کا کوئی ہدف نہیں",
  "No inspections recorded": "کوئی انسپیکشن درج نہیں",
  "Report submitted by someone else": "رپورٹ کسی اور نے جمع کرائی",
  "Report not submitted": "رپورٹ جمع نہیں کرائی گئی",
  "Submitted on time": "وقت پر جمع کرائی",
};

export function urduOf(english: string): string | undefined {
  if (TEXT[english]) return TEXT[english];
  // "Submitted 20 min late" / "Submitted 1h 5m late"
  const minutes = english.match(/^Submitted (\d+) min late$/);
  if (minutes) return `${minutes[1]} منٹ دیر سے جمع کرائی`;
  const hours = english.match(/^Submitted (\d+)h (\d+)m late$/);
  if (hours) return `${hours[1]} گھنٹے ${hours[2]} منٹ دیر سے جمع کرائی`;
  return undefined;
}

export const urduDate = (d: string) =>
  new Intl.DateTimeFormat("ur-PK", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC", numberingSystem: "latn" })
    .format(new Date(`${d}T00:00:00Z`));
