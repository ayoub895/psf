-- =============================================================================
-- Migration 0043 — BMI category contract alignment.
-- =============================================================================
-- The application (src/lib/calc.js) emits obesity_i / obesity_ii / obesity_iii,
-- while the original 0004 check only accepted obesity_1 / obesity_2 / obesity_3.
-- This migration makes the JavaScript values the canonical write contract and
-- keeps the numeric aliases accepted so historical rows remain valid. It does
-- not rewrite any measurement row and does not change age-based classification.
-- Prepared locally only; apply to a hosted project only after explicit review.
-- =============================================================================

begin;

alter table public.measurements
  drop constraint if exists measurements_category_allowed;

alter table public.measurements
  add constraint measurements_category_allowed check (
    bmi_category is null or bmi_category in (
      'underweight', 'normal', 'overweight',
      'obesity_i', 'obesity_ii', 'obesity_iii',
      'obesity_1', 'obesity_2', 'obesity_3'
    )
  );

comment on constraint measurements_category_allowed on public.measurements is
  'Canonical writes use obesity_i/obesity_ii/obesity_iii (matching src/lib/calc.js); obesity_1/obesity_2/obesity_3 remain accepted only for historical-row compatibility.';

commit;
