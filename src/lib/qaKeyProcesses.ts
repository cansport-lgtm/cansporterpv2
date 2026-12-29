// Key processes are chosen on the QA Dashboard and saved in this browser.
export const KEY_PROCESS_STORAGE_KEY = "qa-key-process-codes";

const DEFAULT_KEY_PROCESS_CODES = ["016", "017", "065", "059"];

export function loadKeyProcessCodes(): string[] {
  try {
    const stored = localStorage.getItem(KEY_PROCESS_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore unreadable or invalid stored values
  }
  return DEFAULT_KEY_PROCESS_CODES;
}
