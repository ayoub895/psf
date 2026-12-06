-- Migration 0035 — persist the BARÈME SUR20 scale.
--
-- Additive and idempotent. Existing versions keep the approved integer grid
-- (21 levels); new versions may opt into the quarter-point grid (81 levels).
-- The `levels` JSONB already stores the numeric marks, including 1.25, 1.50
-- and 1.75. This migration only adds the missing scale discriminator so the
-- application can reload a quarter-point version without silently treating it
-- as an integer grid.
--
-- Safety:
--   - ADD COLUMN IF NOT EXISTS only; existing rows default to 'integer'.
--   - Constraint is added only when absent.
--   - No data rewrite, no row deletion, no policy or role change.

alter table public.sur20_barmes
  add column if not exists scale text not null default 'integer';

do $scale$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.sur20_barmes'::regclass
      and conname = 'sur20_barmes_scale_check'
  ) then
    alter table public.sur20_barmes
      add constraint sur20_barmes_scale_check
      check (scale in ('integer', 'quarter'));
  end if;
end;
$scale$;

comment on column public.sur20_barmes.scale is
  'BARÈME grid scale: integer (21 levels) or quarter (81 levels). Historical versions default to integer and are never rewritten.';
