-- Removes the score acknowledgement step, including recorded acknowledgements.
DROP FUNCTION IF EXISTS public.performance_acknowledge_scores(date[], text);
DROP FUNCTION IF EXISTS public.performance_my_pending_scores();
DROP TABLE IF EXISTS public.performance_score_acknowledgements;
DROP TABLE IF EXISTS public.performance_score_ack_settings;
