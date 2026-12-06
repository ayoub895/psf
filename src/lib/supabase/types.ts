// Hand-written TypeScript types for the Supabase schema chain (0001-0047).
// They are prepared for review; regenerate from a live database only after an
// explicitly authorised deployment. No secrets are present here.

export type AppRole = 'platform_owner' | 'director' | 'admin' | 'coach'
export type MembershipStatus = 'pending' | 'active' | 'rejected'
export type InvitationStatus = 'sent' | 'accepted' | 'expired' | 'cancelled' | 'revoked'
export type YearStatus = 'planning' | 'active' | 'closed' | 'archived'
export type ResultStatus = 'pending' | 'performed' | 'exempt'
export type AttendanceStatus = 'present' | 'absent' | 'late'
export type AbsenceReason = 'permission' | 'duty' | 'maladie' | 'exempt' | 'ordinary'
export type Gender = 'male' | 'female'
export type HooperClassification = 'excellent' | 'good' | 'moderate' | 'poor' | 'very_poor'

export interface ProfileRow {
  id: string
  email: string
  full_name: string
  platform_role: AppRole | null
  phone: string | null
  avatar_path: string | null
  preferred_language: string
  account_status: string
  suspended_at: string | null
  deleted_at: string | null
  legacy_role: string | null
  role_normalized_from: string | null
  role_normalized_at: string | null
  created_at: string
  updated_at: string
}

export interface MembershipRow {
  id: string
  user_id: string
  institution_id: string
  status: MembershipStatus
  email_verified_at: string | null
  approved_by: string | null
  approved_at: string | null
  rejected_by: string | null
  rejected_at: string | null
  rejection_reason: string | null
}

export interface InvitationRow {
  id: string
  email: string
  name: string
  role: AppRole
  institution_id: string | null
  status: InvitationStatus
  expires_at: string
  accepted_at: string | null
  cancelled_at: string | null
  last_sent_at: string
  resend_count: number
}

export interface StudentRow {
  id: string
  institution_id: string
  training_year_id: string | null
  section_id: string | null
  code: string
  first_name_ar: string
  last_name_ar: string
  first_name_fr: string
  last_name_fr: string
  gender: Gender
  birth_date: string | null
  status: 'active' | 'archived'
}

export interface ResultRow {
  id: string
  institution_id: string
  student_id: string
  training_year_id: string
  test_key: 'hold' | 'forearm' | 'abs' | 'navette'
  result_date: string
  raw: number | null
  score: number | null
  mark: number | null
  barme_system: 'sur20' | 'legacy' | 'status_only'
  barme_id: string | null
  barme_version: number | null
  barme_snapshot: Record<string, unknown>
  status: ResultStatus
  excluded: boolean
  navette: Record<string, unknown> | null
  source: 'manual' | 'bulk' | 'status_entry'
}

export interface HooperRow {
  id: string
  institution_id: string
  student_id: string
  training_year_id: string | null
  hooper_date: string
  sleep: number
  fatigue: number
  pain: number
  stress: number
  total: number
  classification: HooperClassification
}

export interface MeasurementRow {
  id: string
  institution_id: string
  student_id: string
  training_year_id: string | null
  measurement_date: string
  weight_kg: number
  height_cm: number
  bmi: number
  bmi_category: string | null
  age_years: number | null
}

export interface AuditLogRow {
  id: string
  institution_id: string | null
  actor_id: string | null
  actor_name: string | null
  actor_context_missing: boolean
  action: string
  entity_type: string
  entity_id: string | null
  old_value: Record<string, unknown> | null
  new_value: Record<string, unknown> | null
  occurred_at: string
  request_id: string | null
}

export interface InstitutionRow {
  id: string
  code: string
  name_ar: string
  name_fr: string
  name_en: string
  logo_path: string | null
  is_active: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface SectionRow {
  id: string
  institution_id: string
  name_ar: string
  name_fr: string
  name_en: string
  created_at: string
  created_by: string | null
  updated_at: string
}

export interface TrainingYearRow {
  id: string
  institution_id: string
  label: string
  start_date: string | null
  end_date: string | null
  status: YearStatus
  archived: boolean
  deletion_pending: boolean
  deletion_requested_by: string | null
  deletion_requested_at: string | null
  created_at: string
  created_by: string | null
  updated_at: string
}

export interface TestDefinitionRow {
  id: string
  institution_id: string
  key: 'hold' | 'forearm' | 'abs' | 'navette'
  name_ar: string
  name_fr: string
  name_en: string
  unit: string | null
  canonical_unit: string | null
  seconds: boolean
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface Sur20BarmeRow {
  id: string
  institution_id: string
  gender: Gender
  version: number
  label: string
  scale: 'integer' | 'quarter'
  levels: Record<string, unknown>
  warnings: unknown[]
  active: boolean
  archived: boolean
  created_at: string
  created_by: string | null
  replaced_version_id: string | null
}

export interface AttendanceRow {
  id: string
  institution_id: string
  student_id: string
  training_year_id: string
  section_id: string | null
  attendance_date: string
  status: AttendanceStatus
  absence_reason: AbsenceReason | null
  minutes_late: number
  note: string | null
  recorded_by: string | null
  coach_name: string
  created_at: string
  updated_at: string
}

export interface SessionRow {
  id: string
  institution_id: string
  training_year_id: string
  section_id: string | null
  coach_id: string | null
  coach_name: string
  session_date: string
  start_time: string
  end_time: string
  duration_min: number
  created_at: string
  updated_at: string
}

export type MessageAttachmentKind = 'image' | 'video' | 'audio'

export interface ConversationRow {
  id: string
  institution_id: string
  title: string
  type: 'direct' | 'group'
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface MessageRow {
  id: string
  institution_id: string
  conversation_id: string
  sender_id: string
  sender_name: string
  body: string
  attachment_kind: MessageAttachmentKind | null
  attachment_path: string | null
  attachment_name: string | null
  attachment_mime_type: string | null
  attachment_size: number | null
  created_at: string
  edited_at: string | null
}

export interface ConversationHideRow {
  id: string
  institution_id: string
  conversation_id: string
  user_id: string
  hidden_at: string
}

export interface MessageHideRow {
  id: string
  institution_id: string
  conversation_id: string
  message_id: string
  user_id: string
  hidden_at: string
}

export interface ProgramRow {
  id: string
  institution_id: string
  training_year_id: string | null
  title: string
  description: string
  file_name: string
  mime_type: string
  size_bytes: number
  storage_path: string
  version: number
  archived: boolean
  supersedes_id: string | null
  uploaded_by: string | null
  uploaded_by_name: string
  uploaded_at: string
  archived_at: string | null
  updated_at: string
}

export interface CoachNotebookRow {
  id: string
  owner_id: string
  institution_id: string
  student_id: string | null
  title: string
  body: string
  created_at: string
  updated_at: string
}

export interface ClientContext {
  user_id: string | null
  role: AppRole | null
  active: boolean
  institution_ids: string[]
  permissions: string[]
}

export interface Database {
  public: {
    Tables: {
      profiles: { Row: ProfileRow }
      institutions: { Row: InstitutionRow }
      institution_memberships: { Row: MembershipRow }
      invitations: { Row: InvitationRow }
      sections: { Row: SectionRow }
      training_years: { Row: TrainingYearRow }
      test_definitions: { Row: TestDefinitionRow }
      sur20_barmes: { Row: Sur20BarmeRow }
      students: { Row: StudentRow }
      results: { Row: ResultRow }
      result_status_history: { Row: Record<string, unknown> }
      attendance: { Row: AttendanceRow }
      sessions: { Row: SessionRow }
      hooper: { Row: HooperRow }
      measurements: { Row: MeasurementRow }
      conversations: { Row: ConversationRow }
      messages: { Row: MessageRow }
      conversation_hides: { Row: ConversationHideRow }
      message_hides: { Row: MessageHideRow }
      programs: { Row: ProgramRow }
      coach_notebook: { Row: CoachNotebookRow }
      audit_log: { Row: AuditLogRow }
    }
  }
}
