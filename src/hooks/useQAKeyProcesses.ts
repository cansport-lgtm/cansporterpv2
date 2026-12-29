import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const QA_KEY_PROCESSES_QUERY_KEY = ["qa-key-processes"];

// The shared key process list, set by a super admin on the QA Dashboard.
export function useQAKeyProcesses() {
  return useQuery({
    queryKey: QA_KEY_PROCESSES_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await (supabase.from("qa_key_processes" as any) as any)
        .select("process_id, qa_processes(code)");
      if (error) throw error;
      return ((data || []) as { process_id: string; qa_processes: { code: string | null } | null }[])
        .map((row) => ({ processId: row.process_id, code: row.qa_processes?.code || "" }));
    },
  });
}
