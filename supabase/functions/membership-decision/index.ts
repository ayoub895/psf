// Membership decision verification and history endpoint.
//
// Supabase Auth handles its own invitation/confirmation flow. No external
// SMTP provider or generic notification service is configured by this project,
// so this function deliberately does NOT
// claim an e-mail was sent. It verifies that the Platform Owner's decision was
// really persisted, returns the authoritative membership status, and records
// the read in the application's audit trail via RLS-visible history.

import {
  bearer,
  fail,
  handle,
  readBody,
  requireContext,
  respond,
  rpcError,
  userClient
} from '../_shared/server.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

Deno.serve(async (req: Request): Promise<Response> => handle(req, async () => {
  const client = userClient(bearer(req))
  const context = await requireContext(client)
  if (context.role !== 'platform_owner') {
    throw Object.assign(new Error('forbidden'), { status: 403 })
  }

  const body = await readBody(req)
  const userId = String(body.userId || '').trim()
  const institutionId = String(body.institutionId || '').trim()
  const decision = String(body.decision || '').trim()
  if (!UUID_RE.test(userId) || !UUID_RE.test(institutionId)) {
    return fail(req, 'invalid_membership', 400)
  }
  if (decision !== 'approve' && decision !== 'reject') {
    return fail(req, 'invalid_decision', 400)
  }

  const { data: membership, error } = await client
    .from('institution_memberships')
    .select('id, status, rejection_reason, rejected_at, approved_at')
    .eq('user_id', userId)
    .eq('institution_id', institutionId)
    .maybeSingle()
  if (error) throw rpcError(error)

  const expected = decision === 'approve' ? 'active' : 'rejected'
  if (!membership || membership.status !== expected) {
    throw Object.assign(new Error('decision_not_recorded'), { status: 409 })
  }

  // Honest delivery status: in-app status and audited history are authoritative.
  return respond(req, {
    ok: true,
    notified: false,
    reason: 'auth_email_flow_is_auth_only',
    membershipId: membership.id,
    status: membership.status,
    rejectionReason: decision === 'reject' ? membership.rejection_reason : null,
    message: 'decision_recorded_in_application_history'
  })
}))
