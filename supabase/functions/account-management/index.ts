import {
  adminClient, bearer, fail, handle, readBody, requireContext, respond, rpcError, userClient
} from '../_shared/server.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const OWNER_ID = 'daf76198-448d-43c9-924a-6445178d429a'

Deno.serve(async (req: Request): Promise<Response> => handle(req, async () => {
  const jwt = bearer(req)
  const client = userClient(jwt)
  const context = await requireContext(client)
  if (context.role !== 'platform_owner' || context.user_id !== OWNER_ID) {
    throw Object.assign(new Error('forbidden'), { status: 403 })
  }

  const body = await readBody(req)
  const userId = String(body.userId || '').trim()
  const action = String(body.action || '').trim()
  const reason = String(body.reason || '').trim().slice(0, 500)
  if (!UUID_RE.test(userId) || userId === OWNER_ID) return fail(req, 'invalid_target_account', 400)
  const status = action === 'suspend' ? 'suspended'
    : action === 'restore' ? 'active'
      : action === 'delete' ? 'deleted' : ''
  if (!status) return fail(req, 'invalid_account_action', 400)

  // Verify the target is attached to at least one institution in the Owner's
  // database-authoritative scope before using the Auth Admin API.
  const { data: memberships, error: membershipError } = await client
    .from('institution_memberships').select('institution_id')
    .eq('user_id', userId)
  if (membershipError) throw rpcError(membershipError)
  const allowed = new Set(context.institution_ids || [])
  if (!(memberships || []).some(row => allowed.has(row.institution_id))) {
    return fail(req, 'target_outside_owner_scope', 403)
  }

  const admin = adminClient()
  const { data: authData, error: authReadError } = await admin.auth.admin.getUserById(userId)
  if (authReadError || !authData?.user) {
    throw Object.assign(new Error('auth_user_not_found'), { status: 404 })
  }
  const authUser = authData.user
  const priorEmail = authUser.email || null
  const tombstoneEmail = `deleted+${userId}@deleted.invalid`
  const authPatch = status === 'active'
    ? { ban_duration: 'none' }
    : status === 'deleted'
      ? { email: tombstoneEmail, email_confirm: true, ban_duration: '876000h' }
      : { ban_duration: '876000h' }

  const { error: authUpdateError } = await admin.auth.admin.updateUserById(userId, authPatch)
  if (authUpdateError) throw Object.assign(new Error('auth_account_update_failed'), { status: 502, details: authUpdateError.message })

  const { data, error } = await client.schema('app').rpc('set_account_status', {
    p_user_id: userId, p_status: status, p_reason: reason
  })
  if (error) {
    // Best-effort compensation: return Auth to its prior state if the audited
    // database transition fails. The profile status remains authoritative.
    const rollback = status === 'active'
      ? { ban_duration: '876000h' }
      : status === 'deleted'
        ? { ...(priorEmail ? { email: priorEmail, email_confirm: true } : {}), ban_duration: 'none' }
        : { ban_duration: 'none' }
    await admin.auth.admin.updateUserById(userId, rollback)
    throw rpcError(error)
  }

  return respond(req, { ok: true, userId, status, result: data })
}))
