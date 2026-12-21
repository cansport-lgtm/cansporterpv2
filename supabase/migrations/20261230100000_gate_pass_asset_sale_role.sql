-- Gate pass: approver role for Machine / Asset sale passes.
-- (An enum value cannot be used in the transaction that adds it, so the
-- functions that use it are in 20261230100100_gate_pass_asset_sale.sql.)
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'gate_pass_asset_manager';
