// Repository layer for the Supabase schema.
// Every read is explicitly institution-scoped where the table has an
// institution_id column. Repository methods surface real Supabase errors and
// never fabricate success.

import {
  requireClient,
  requireInstitutionId,
  unwrap
} from './errors.js'

function scoped(client, table, institutionId) {
  return client.from(table).select('*').eq('institution_id', requireInstitutionId(institutionId))
}

function firstInvitation(response) {
  const data = unwrap(response)
  const row = Array.isArray(data) ? data[0] : data
  if (!row || !row.token) throw new Error('invitation_token_missing')
  return row
}

export function createRepositories(client) {
  requireClient(client)

  return {
  async selectTable(table, columns = '*') {
  return unwrap(await client.from(table).select(columns))
},
    async upsertRows(table, rows) {
      if (!Array.isArray(rows) || rows.length === 0) return []
      return unwrap(await client.from(table).upsert(rows).select())
    },
    async insertRows(table, rows) {
      if (!Array.isArray(rows) || rows.length === 0) return []
      return unwrap(await client.from(table).insert(rows).select())
    },
    async updateRows(table, rows) {
      if (!Array.isArray(rows) || rows.length === 0) return []
      const updated = []
      for (const row of rows) {
        if (!row?.id) throw new Error('id_required')
        updated.push(...unwrap(await client.from(table).update(row).eq('id', row.id).select()))
      }
      return updated
    },
    async deleteRows(table, ids) {
      if (!Array.isArray(ids) || ids.length === 0) return []
      return unwrap(await client.from(table).delete().in('id', ids).select())
    },

    // Institution creation is one atomic security-definer RPC. The database
    // checks the caller's platform_owner role and platform.institutions.write,
    // writes created_by from auth.uid(), derives creator access from that
    // relationship, and seeds defaults in the same transaction.
    async createInstitution({ code, nameAr, nameFr = '', nameEn = '' }) {
      const data = unwrap(await client.schema('app').rpc('create_institution', {
        p_code: code,
        p_name_ar: nameAr,
        p_name_fr: nameFr || '',
        p_name_en: nameEn || ''
      }))
      const row = Array.isArray(data) ? data[0] : data
      if (!row?.id) throw new Error('institution_create_failed')
      return row
    },

    async listStudents(institutionId) {
      return unwrap(await scoped(client, 'students', institutionId).order('last_name_ar'))
    },
    async getStudent(institutionId, studentId) {
      return unwrap(
        await client.from('students').select('*')
          .eq('institution_id', requireInstitutionId(institutionId))
          .eq('id', studentId).maybeSingle()
      )
    },
    async saveStudent(row) {
      return unwrap(await client.from('students').upsert(row).select().single())
    },
    async archiveStudent(institutionId, studentId) {
      return unwrap(await client.from('students')
        .update({ status: 'archived' })
        .eq('institution_id', requireInstitutionId(institutionId))
        .eq('id', studentId).select().single())
    },

    async listResults(institutionId, trainingYearId = null) {
      let q = scoped(client, 'results', institutionId).order('result_date', { ascending: false })
      if (trainingYearId) q = q.eq('training_year_id', trainingYearId)
     return unwrap(await q)
    },
    async saveResult(row) {
      return unwrap(await client.from('results').upsert(row).select().single())
    },
    async setResultStatus(resultId, status, reason) {
      return unwrap(await client.schema('app').rpc('set_result_status', {
        p_result_id: resultId, p_status: status, p_reason: reason || ''
      }))
    },
    async yearCleanupCounts(yearId) {
      return unwrap(await client.schema('app').rpc('year_cleanup_counts', {
        p_year_id: yearId
      }))
    },
    async yearProgramStoragePaths(yearId) {
      return unwrap(await client.schema('app').rpc('year_program_storage_paths', {
        p_year_id: yearId
      })) || []
    },
    async removeProgramStorageFiles(paths) {
      const safePaths = Array.isArray(paths) ? paths.filter(path => typeof path === 'string' && path.trim()) : []
      if (!safePaths.length) return []
      const { data, error } = await client.storage.from('training-programs').remove(safePaths)
      if (error) throw error
      return data || []
    },
    async archiveTrainingYear(yearId, reason = '') {
      return unwrap(await client.schema('app').rpc('archive_training_year', {
        p_year_id: yearId, p_reason: reason || ''
      }))
    },
    async requestYearDeletion(yearId) {
      return unwrap(await client.schema('app').rpc('request_year_deletion', {
        p_year_id: yearId
      }))
    },
    async permanentlyDeleteYear(yearId, confirmation, reason = '') {
      return unwrap(await client.schema('app').rpc('permanently_delete_year', {
        p_year_id: yearId, p_confirmation: confirmation, p_reason: reason || ''
      }))
    },
    async permanentlyDeleteProgram(programId, confirmation) {
      return unwrap(await client.schema('app').rpc('permanently_delete_program', {
        p_program_id: programId, p_confirmation: confirmation
      }))
    },
    async markRehabHandled(studentId, triggeredAt) {
      return unwrap(await client.schema('app').rpc('mark_rehab_handled', {
        p_student_id: studentId, p_triggered_at: triggeredAt
      }))
    },
    async listResultStatusHistory(resultId) {
      return unwrap(await client.from('result_status_history').select('*')
        .eq('result_id', resultId).order('occurred_at'))
    },

    async listAttendance(institutionId, trainingYearId, from, to) {
      let q = scoped(client, 'attendance', institutionId)
      if (trainingYearId) q = q.eq('training_year_id', trainingYearId)
      if (from) q = q.gte('attendance_date', from)
      if (to) q = q.lte('attendance_date', to)
     return unwrap(await q.order('attendance_date'))
    },
    async saveAttendance(rows) {
      if (!Array.isArray(rows) || rows.length === 0) return []
      return unwrap(await client.from('attendance').upsert(rows).select())
    },

    async addHooper(row) {
      return unwrap(await client.from('hooper').upsert(row).select().single())
    },
    async addMeasurement(row) {
      return unwrap(await client.from('measurements').upsert(row).select().single())
    },

    async listPrograms(institutionId) {
      return unwrap(await scoped(client, 'programs', institutionId).order('uploaded_at', { ascending: false }))
    },
    async registerProgram(row) {
      return unwrap(await client.from('programs').insert(row).select().single())
    },
    async archiveProgram(institutionId, programId) {
      return unwrap(await client.from('programs')
        .update({ archived: true, archived_at: new Date().toISOString() })
        .eq('institution_id', requireInstitutionId(institutionId))
        .eq('id', programId).select().single())
    },
    async uploadProgramFile(institutionId, fileName, bytes, contentType) {
      const id = requireInstitutionId(institutionId)
      if (!fileName || !bytes) throw new Error('file_required')
      const safeName = String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120)
      const objectPath = `${id}/${Date.now()}-${safeName}`
      const { error } = await client.storage.from('training-programs')
        .upload(objectPath, bytes, { contentType, upsert: false })
      if (error) throw error
      return objectPath
    },
    async programDownloadUrl(objectPath) {
      if (!objectPath) return null
      const { data, error } = await client.storage.from('training-programs')
        .createSignedUrl(objectPath, 600)
      if (error) throw error
      return data?.signedUrl || null
    },

    async listNotebook(ownerId) {
      if (!ownerId) throw new Error('owner_required')
      return unwrap(await client.from('coach_notebook').select('*')
        .eq('owner_id', ownerId).order('updated_at', { ascending: false }))
    },
    async saveNotebookEntry(row) {
      if (!row.owner_id) throw new Error('owner_required')
      return unwrap(await client.from('coach_notebook').upsert(row).select().single())
    },
    async deleteNotebookEntry(ownerId, entryId) {
      if (!ownerId) throw new Error('owner_required')
      return unwrap(await client.from('coach_notebook').delete()
        .eq('owner_id', ownerId).eq('id', entryId).select())
    },

    async listInvitations(institutionId) {
      return unwrap(await client.from('invitations').select(
        'id,email,name,role,institution_id,status,created_at,expires_at,accepted_at,cancelled_at,last_sent_at,resend_count'
      ).eq('institution_id', requireInstitutionId(institutionId)).order('created_at', { ascending: false }))
    },
    async createInvitation(email, name, role, institutionId) {
      return firstInvitation(await client.schema('app').rpc('create_invitation', {
        p_email: email, p_name: name, p_role: role, p_institution_id: requireInstitutionId(institutionId)
      }))
    },
    async resendInvitation(invitationId) {
      return unwrap(await client.schema('app').rpc('resend_invitation', { p_invitation_id: invitationId }))
    },
    async cancelInvitation(invitationId, reason = '') {
      return unwrap(await client.schema('app').rpc('cancel_invitation', {
        p_invitation_id: invitationId, p_reason: reason
      }))
    },
    async approveMembership(membershipId) {
      return unwrap(await client.schema('app').rpc('approve_membership', { p_membership_id: membershipId }))
    },
    async rejectMembership(membershipId, reason) {
      return unwrap(await client.schema('app').rpc('reject_membership', {
        p_membership_id: membershipId, p_reason: reason
      }))
    },
    async expireInvitations() {
      return unwrap(await client.schema('app').rpc('expire_invitations'))
    },
    async conversationMembers() {
      return unwrap(await client.schema('app').rpc('conversation_members')) || []
    },
    async updateMyProfile(fullName, phone = null) {
      return unwrap(await client.schema('app').rpc('update_my_profile', {
        p_full_name: fullName, p_phone: phone
      }))
    }
  }
}
