DROP FUNCTION IF EXISTS public.store_pass_return_cancel(uuid);
DROP FUNCTION IF EXISTS public.store_pass_return_receive(uuid, jsonb, text);
DROP FUNCTION IF EXISTS public.store_pass_return_create(uuid, jsonb, text, text, uuid);
DROP FUNCTION IF EXISTS public.store_pass_return_can_record();
DROP TABLE IF EXISTS public.store_pass_return_lines;
DROP TABLE IF EXISTS public.store_pass_returns;
DROP SEQUENCE IF EXISTS public.store_pass_return_number_seq;
