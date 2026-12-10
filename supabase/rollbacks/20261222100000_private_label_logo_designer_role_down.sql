-- Rollback for 20261222100000_private_label_logo_designer_role.sql
-- Postgres cannot drop an enum value. Remove assignments instead; the unused value is harmless.
DELETE FROM public.user_roles WHERE role = 'private_label_logo_designer';
