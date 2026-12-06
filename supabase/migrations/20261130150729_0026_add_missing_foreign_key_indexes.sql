-- Migration 0026 - add missing foreign-key indexes (reconstructed from the live schema on 2026-11-30; not the original historical SQL body).
-- Reconstructed from live index definitions on 2026-11-30.
-- The live database contains these 38 valid FK-supporting indexes.
-- IF NOT EXISTS makes this safe when indexes are already present.
begin;
create index if not exists fkidx_99902cbb09ef_attendance on public.attendance using btree (recorded_by);
create index if not exists fkidx_accfa48229d5_barme_cleanup_log on public.barme_cleanup_log using btree (removed_by);
create index if not exists fkidx_3956e73a4cd7_coach_notebook on public.coach_notebook using btree (student_id);
create index if not exists fkidx_6d6939faffc4_coach_notebook on public.coach_notebook using btree (institution_id);
create index if not exists fkidx_5db6fd27df33_conversation_participants on public.conversation_participants using btree (institution_id);
create index if not exists fkidx_7603e4f7cbb2_conversation_participants on public.conversation_participants using btree (conversation_id, institution_id);
create index if not exists fkidx_9bf92b3daaa2_conversations on public.conversations using btree (created_by);
create index if not exists fkidx_f6d5e1d3d876_hooper on public.hooper using btree (recorded_by);
create index if not exists fkidx_09cb03a38b6a_institution_logo_history on public.institution_logo_history using btree (created_by);
create index if not exists fkidx_814fdba22356_institution_memberships on public.institution_memberships using btree (rejected_by);
create index if not exists fkidx_87953bf2f26d_institution_memberships on public.institution_memberships using btree (approved_by);
create index if not exists fkidx_f41dba11ce23_invitations on public.invitations using btree (invited_by);
create index if not exists fkidx_5e7418e89d30_legacy_barmes on public.legacy_barmes using btree (created_by);
create index if not exists fkidx_6da787815039_measurements on public.measurements using btree (recorded_by);
create index if not exists fkidx_20fbe5ba8149_message_reads on public.message_reads using btree (user_id);
create index if not exists fkidx_5155ec59bd56_messages on public.messages using btree (conversation_id, institution_id);
create index if not exists fkidx_8a584fcd3beb_messages on public.messages using btree (sender_id);
create index if not exists fkidx_eb96282c65f2_profiles on public.profiles using btree (deleted_by);
create index if not exists fkidx_efeb0c0590b3_profiles on public.profiles using btree (suspended_by);
create index if not exists fkidx_abca4d161c54_program_deletion_archive on public.program_deletion_archive using btree (deleted_by);
create index if not exists fkidx_1523e552dee9_programs on public.programs using btree (uploaded_by);
create index if not exists fkidx_6a1f01243e2f_rehab_handled on public.rehab_handled using btree (institution_id);
create index if not exists fkidx_7f089343e2a8_rehab_handled on public.rehab_handled using btree (marked_by);
create index if not exists fkidx_bd34148f1e4a_result_status_history on public.result_status_history using btree (student_id);
create index if not exists fkidx_a0bd3f70a84d_results on public.results using btree (status_updated_by);
create index if not exists fkidx_a24a70523a11_results on public.results using btree (recorded_by);
create index if not exists fkidx_6aa81f955d14_sections on public.sections using btree (created_by);
create index if not exists fkidx_d552a0ea2b14_sessions on public.sessions using btree (section_id);
create index if not exists fkidx_e28f3198adff_sessions on public.sessions using btree (coach_id);
create index if not exists fkidx_a170ec4badf2_student_notes on public.student_notes using btree (author_id);
create index if not exists fkidx_5e6ca42a4603_students on public.students using btree (created_by);
create index if not exists fkidx_84989956577e_students on public.students using btree (section_id);
create index if not exists fkidx_0f656c350943_sur20_barmes on public.sur20_barmes using btree (replaced_version_id);
create index if not exists fkidx_1e57c8d55c09_sur20_barmes on public.sur20_barmes using btree (created_by);
create index if not exists fkidx_05b708e2f087_test_cancellations on public.test_cancellations using btree (cancelled_by);
create index if not exists fkidx_36e35e20a44d_training_years on public.training_years using btree (deletion_requested_by);
create index if not exists fkidx_78645856428d_training_years on public.training_years using btree (created_by);
create index if not exists fkidx_d226d0ffbfe2_year_deletion_archive on public.year_deletion_archive using btree (deleted_by);
commit;
