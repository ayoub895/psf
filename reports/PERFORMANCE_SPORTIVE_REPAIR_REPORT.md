# PERFORMANCE SPORTIVE — REPAIR REPORT (2026-12-06, local audit/repair/cleanup round)

Backup before edits: `C:\Users\Admin\AppData\Local\Temp\opencode\performance-sportive-pre-cleanup-20261206-170626` (308 files, outside the app folder).

## Repairs executed

1. **Conversation picker (root-cause fix)** — new narrow directory RPC `app.conversation_members()` (migration 0047, local only) returns active director/admin/coach members of the caller's accessible institutions (id, name, role, institution, avatar path, account status — no e-mail/secrets). `repositories.conversationMembers()` calls it through the app schema; `dbAdapter.loadSnapshot` enriches peer users (institution/role/avatar/membership) and degrades gracefully to loaded memberships until 0047 is applied. Domain fallbacks: `usersForInstitution` also recognizes existing conversation participants, and `eligibleConversationMember` honors `conversationInstitutionId`/`institutionAccess`. UI adds member search + e-mail display. Cross-institution/PO exclusion preserved.
2. **Session ↔ attendance link** — migration 0048 adds optional `attendance.session_id` (FK, `ON DELETE SET NULL`), `sessions.topic/training_type/note`. Domain: `saveAttendance(..., sessionId)` validates institution/section/date/year and coach ownership, stores the link on the single per-day record (no duplicates); `addSession/updateSession` persist topic/type/note with length validation. UI: Sessions table shows topic/type/note and an attendance shortcut (`#/attendance/:sessionId`); Attendance page has a session picker that sets date/section/year; student detail attendance history now shows the per-student note. The unique student+date+year key still prevents conflicting double records.
3. **Attendance integrity** — out-of-scope rows abort the batch (`student_scope`), over-long notes abort (`note_too_long`) instead of truncating; page error mapping fixed (`minutes_late`, training-year codes, session scope).
4. **Analysis/export contracts** — `eligible`, `nonQuarterScores`, bucket `key`, top-level direction (+`directionByGender`, `protocolSource`), missing section averages stay `null`; datasets consume the same fields.
5. **Section filters** — `listStudents` honors `sectionId`/`status`/`includeArchived` everywhere it is called.
6. **Pending memberships UI** — approve/reject card for legacy pending members on the Platform Invitations page (reason required to reject), reusing existing domain/RPC paths.
7. **BMI naming (issue 8 only)** — migration 0043 aligns the DB check with the JS canonical `obesity_i/ii/iii` values while retaining legacy aliases. Age classification untouched (exception honored).
8. **Message editing** — migration 0044 trigger touches `conversations.updated_at` on edit; domain sets it locally and conversation ordering uses last activity.
9. **Media/voice/calls** — attachments (image/video/audio) end-to-end (domain validation, adapter upload to `conversation-media`, signed playback URLs, UI picker/preview), voice recording via `MediaRecorder`, 1:1 audio/video calls via Realtime broadcast signaling + WebRTC/STUN, CSP camera/microphone `(self)` + media origins. TURN remains a manual production requirement (see pending-actions report).
10. **Invitation password** — recipient-chosen password mandatory in both modes; known-default fallback removed from the acceptance path.
11. **Signed URLs** — program view/download mint fresh URLs on click.
12. **Avatars** — `avatars` bucket/policies + `app.set_my_avatar` (migration 0046), Settings upload UI, snapshot `avatarUrl` population, initials fallback.
13. **Realtime** — institution filters on hide-table subscriptions (publication ensured by 0042/0045).
14. **Translations** — password-change strings and all new surfaces (404, avatar, media/calls, error details, BMI age header, Donut total) added in ar/fr/en.
15. **Results cancel** — prompt cancel aborts; empty reason rejected.
16. **BMI export toasts** — errors propagate to the single `ExportMenu` toast owner.
17. **404 routing** — `NotFoundPage` for unknown hashes with back-to-dashboard.
18. **Adapter saga (from previous round, retained)** — journaled compensation + reload-on-failure; still honestly not a single DB transaction.

## Files changed in this round

Modified: `src/lib/db.js`, `src/lib/supabase/dbAdapter.js`, `src/lib/supabase/repositories.js`, `src/pages/ConversationsPage.jsx`, `src/pages/SessionsPage.jsx`, `src/pages/AttendancePage.jsx`, `src/pages/StudentDetailPage.jsx`, `src/pages/PlatformInvitationsPage.jsx`, `src/lib/i18n.js`, `supabase/tests/run-static-checks.mjs`, `tests/supabase-rpc-schema.test.js`, `package.json`, `supabase/README.md` (range text), `supabase/CURRENT_STATUS.md` (status text).

Added: `supabase/migrations/20261206090000_0047_conversation_members_rpc.sql`, `supabase/migrations/20261206100000_0048_session_attendance_link.sql`, `scripts/verify-dist.mjs`, `.github/workflows/verify.yml`, `tests/local-release-2026-12-06.test.js`, the five delivery reports in `reports/`. `supabase/MASTER_SETUP.sql` regenerated through 0048.

Moved (not deleted) to `C:\Users\Admin\Documents\Default Project\PERFORMANCE-SPORTIVE-ARCHIVE-2026-12-06\`: `DELIVERIES/` (whole duplicate app copy), `FINAL-VERIFIED-DELIVERY/`, `reference/`, all root ZIPs/sidecars/verification JSONs, old root reports, and old `reports/*` except the retained final set. `FINAL-COMPREHENSIVE-DELIVERY/` contents were moved file-by-file; its now-empty directory shell is locked by another process and remains as an empty folder (contents are fully archived).

Deleted in app: nothing in this round beyond the previous round's verified-unused `_shared/http.ts` (already archived in the pre-cleanup backup).

## Exceptions confirmed untouched

- Platform Owner: no permission/policy/UI/Edge change.
- BMI age rule: no change.
- Supervisor: no migration, no behavior change.
- BARÈME values: none created or seeded; only structure verified (save/edit/activate/quarter scoring tested with synthetic fixtures clearly marked as test data).

## Test evidence (executed)

See `PERFORMANCE_SPORTIVE_FINAL_VALIDATION.md` for the exact counts from this run.
