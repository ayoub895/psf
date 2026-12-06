# RLS and permissions matrix — historical reconciled state (2026-12-01)

> **HISTORICAL / NOT VERIFIED FOR THE NEW TARGET:** This document records the previous hosted project's state (inspected 2026-12-01) and was retargeted to `sfgoqejvbyrbboxluult` for reference only. The new project's live schema, data counts, RLS/RPC, owner session and migration ledger were **not verified**. Migration `0035` is local/additive and **not applied** to the new project. Do not use this document as a current production status.

The active hosted role catalog contains exactly four roles. `programs.write` belongs to Director/Admin only; it is not a Platform Owner permission.

## 1. Effective permission catalog

| Permission | platform_owner | director | admin | coach |
|---|:--:|:--:|:--:|:--:|
| `platform.institutions.write` | ✓ | — | — | — |
| `platform.users.write` | ✓ | — | — | — |
| `platform.invitations.write` | ✓ | — | — | — |
| `platform.audit.read` | ✓ | — | — | — |
| `institutions.write` | — | ✓ | — | — |
| `years.write` | — | ✓ | — | — |
| `years.view` | ✓ | ✓ | ✓ | ✓ |
| `tests.cancel` | — | ✓ | — | — |
| `students.write` | — | ✓ | ✓ | — |
| `students.delete` | — | ✓ | ✓ | — |
| `sections.write` | — | ✓ | ✓ | — |
| `attendance.write` | — | ✓ | ✓ | ✓ |
| `sessions.write` | — | ✓ | ✓ | ✓ |
| `tests.write` | — | ✓ | ✓ | — |
| `barme.write` | — | ✓ | ✓ | — |
| `results.write` | — | ✓ | ✓ | — |
| `bulk.write` | — | ✓ | ✓ | — |
| `hooper.write` | — | ✓ | ✓ | ✓ |
| `measurements.write` | — | ✓ | ✓ | — |
| `programs.write` | — | ✓ | ✓ | — |
| `notes.write` | — | ✓ | ✓ | — |
| `conversations.write` | — | ✓ | ✓ | ✓ |
| `reports.view` | ✓ | ✓ | ✓ | ✓ |
| `reports.export` | — | ✓ | ✓ | — |
| `users.write` | — | ✓ | ✓ | — |
| `invitations.write` | — | ✓ | ✓ | — |
| `notebook.write` | — | — | — | ✓ |

## 2. Institution access

| Actor | Rule |
|---|---|
| Platform Owner | Exact fixed identity; all institutions returned by `accessible_institution_ids()` while account is active |
| Director/Admin/Coach | Only institution(s) with active membership rows; institution-scoped permissions apply |
| Pending/Rejected | No institution access or effective permissions |
| Unauthenticated | No application data access |

No active `supervisor_institution_access` or `platform_owner_institution_access` table is used by the hosted schema. The frontend must not query or write either table.

## 3. Table operation summary

| Table family | Access rule |
|---|---|
| institutions | Platform Owner platform permission; Director institution-scoped permission |
| profiles/memberships | Self, Platform Owner, or scoped institutional user with `users.write`; mutations through RPC |
| invitations/events | Platform Owner, inviter, or scoped `invitations.write`; mutations through RPC |
| sections/years/tests/BARÈME/students/notes/cancellations | Institution-scoped and permission checked |
| results | Scoped `results.write`; no direct DELETE |
| result history | Append-only |
| attendance/sessions/rehab/Hooper/measurements | Scoped permissions; Coach writes limited to approved operational actions |
| conversations/messages | Same institution and participant-only |
| programs | Director/Admin only; no Coach or Platform Owner `programs.write` |
| coach notebook | Owner-only |
| audit and archives | Scoped; Platform Owner audit is metadata-only via `app.platform_owner_audit` |

## 4. Storage

Private buckets: `institution-logos` and `training-programs`. Object paths are institution-prefixed. No public read and no client program-object DELETE policy.

## 5. RPC workflows

Invitation create/accept/resend/cancel, membership approval/rejection, institution creation, result status, rehab handling, BARÈME activation, year/program archive-deletion, profile update, account status and Platform Owner audit use schema-scoped `app.*` RPCs. All authorization is rechecked in PostgreSQL.
