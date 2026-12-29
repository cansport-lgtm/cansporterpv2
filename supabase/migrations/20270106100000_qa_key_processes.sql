-- One shared list of QA key processes for all users. Only super admins change it.

CREATE TABLE public.qa_key_processes (
  process_id uuid PRIMARY KEY REFERENCES public.qa_processes(id) ON DELETE CASCADE,
  set_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL DEFAULT public.app_user_id(),
  set_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.qa_key_processes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can view key processes"
  ON public.qa_key_processes FOR SELECT
  USING (true);

CREATE POLICY "Super admins can add key processes"
  ON public.qa_key_processes FOR INSERT
  WITH CHECK (public.has_role(public.app_user_id(), 'super_admin'::app_role));

CREATE POLICY "Super admins can remove key processes"
  ON public.qa_key_processes FOR DELETE
  USING (public.has_role(public.app_user_id(), 'super_admin'::app_role));

-- Replace the whole list in one transaction.
CREATE OR REPLACE FUNCTION public.set_qa_key_processes(p_process_ids uuid[])
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(public.has_role(public.app_user_id(), 'super_admin'::app_role), false) THEN
    RAISE EXCEPTION 'Only a super admin can set key processes';
  END IF;

  DELETE FROM public.qa_key_processes WHERE process_id <> ALL (p_process_ids);

  INSERT INTO public.qa_key_processes (process_id)
  SELECT DISTINCT id FROM unnest(p_process_ids) AS id
  ON CONFLICT (process_id) DO NOTHING;
END;
$$;

INSERT INTO public.qa_key_processes (process_id)
SELECT id FROM public.qa_processes WHERE code IN ('016', '017', '059', '065')
ON CONFLICT (process_id) DO NOTHING;
