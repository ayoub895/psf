# Backup and recovery guide

Status: **documentation only — no remote backup or restore was performed**

## 1. What setup never removes

`MASTER_SETUP.sql` contains no destructive data statements. It never drops
application tables, truncates data or deletes historical rows. Archived BARÈME
versions, results, audit rows, status history and retention archives remain
untouched by a re-run.

## 2. Retention model

- `year_deletion_archive` and `program_deletion_archive` preserve metadata for
  records that were explicitly permanently deleted through the audited workflow.
- `result_status_history` keeps every status transition.
- `barme_cleanup_log` documents the scope of any authorised ambiguous-value
  cleanup; archived versions and historical results are never rewritten.
- `audit_log` is append-only and captures old/new values where relevant; the
  private coach notebook is deliberately excluded.

## 3. Before any authorised migration

1. Export a logical backup of the target database using owner-approved tooling.
2. Record the exact project reference and the SHA-256 of `MASTER_SETUP.sql`.
3. Record the current catalog and row counts for protected tables.
4. Apply to a disposable environment first and run `VALIDATION.md`.

## 4. Recovery limits

- Permanent year/program deletion preserves metadata lineage but there is no
  automatic restore RPC; recovery is metadata-only until an approved restore
  workflow exists.
- Storage byte deletion is intentionally not implemented; retained private
  objects may still exist after metadata archival.
- Browser `localStorage` data from the current application is the operational
  source today. No automatic migration of that data to Supabase exists.

## 5. Local working backups

The development pass kept a temporary file-level backup outside the project at
`C:\Users\Admin\AppData\Local\Temp\opencode\ps_final_backup_2026-11-22` and a
baseline manifest at `ps_final_baseline_2026-11-22.csv`. These are provenance
only and are not part of the distributable package.
