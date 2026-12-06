// Invitation creation / resend with Supabase Auth's built-in email delivery.
// No external SMTP provider is used. Existing Auth users receive a passwordless
// sign-in link without creating a duplicate account. Failed delivery cancels
// the newly created/rotated application token so an unsent invitation is not live.

import {
  adminClient,
  bearer,
  fail,
  handle,
  invitationRedirect,
  publicAuthClient,
  readBody,
  requireContext,
  respond,
  rpcError,
  userClient
} from '../_shared/server.ts'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const INVITABLE_ROLES = new Set(['coach', 'director', 'admin'])

type InvitationRow = {
  invitation_id?: string
  token?: string
  expires_at?: string
}

async function deliver(
  email: string,
  redirectTo: string,
  metadata: Record<string, string>
): Promise<'invitation' | 'magiclink'> {
  const admin = adminClient()
  const { error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo,
    data: metadata
  })
  if (!error) return 'invitation'

  const message = String(error.message || '')
  const code = String((error as { code?: string }).code || '')
  const alreadyRegistered = code === 'email_exists'
    || /already registered|already exists|user already/i.test(message)
  if (!alreadyRegistered) {
    throw Object.assign(new Error('email_delivery_failed'), {
      status: 502,
      details: message
    })
  }

  const auth = publicAuthClient()
  const { error: otpError } = await auth.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: redirectTo
    }
  })
  if (otpError) {
    throw Object.assign(new Error('email_delivery_failed'), {
      status: 502,
      details: String(otpError.message || 'auth_magic_link_failed')
    })
  }
  return 'magiclink'
}

Deno.serve(async (req: Request): Promise<Response> => handle(req, async () => {
  const client = userClient(bearer(req))
  await requireContext(client)
  // PostgreSQL enforces the institution-scoped inviter matrix. Directors and
  // Admins remain valid inviters within their own institution.

  const body = await readBody(req)
  const action = body.action === 'resend' ? 'resend' : 'create'

  if (action === 'create') {
    const email = String(body.email || '').trim().toLowerCase()
    const name = String(body.name || '').trim()
    const role = String(body.role || '').trim()
    const institutionId = String(body.institutionId || '').trim()

    if (!EMAIL_RE.test(email)) return fail(req, 'invalid_email', 400)
    if (!name) return fail(req, 'name_required', 400)
    if (!INVITABLE_ROLES.has(role)) return fail(req, 'invalid_role', 400)
    if (!UUID_RE.test(institutionId)) return fail(req, 'invalid_institution', 400)

    const { data, error } = await client.schema('app').rpc('create_invitation', {
      p_email: email,
      p_name: name,
      p_role: role,
      p_institution_id: institutionId
    })
    if (error) throw rpcError(error)
    const invitation = (Array.isArray(data) ? data[0] : data) as InvitationRow | null
    if (!invitation?.token || !invitation.invitation_id) {
      throw Object.assign(new Error('invitation_create_failed'), { status: 502 })
    }

    let deliveryMethod: 'invitation' | 'magiclink'
    try {
      deliveryMethod = await deliver(email, invitationRedirect(invitation.token), {
        invitation_id: invitation.invitation_id,
        institution_id: institutionId,
        invited_name: name,
        invited_role: role
      })
    } catch (deliveryError) {
      const { error: cleanupError } = await client.schema('app').rpc('cancel_invitation', {
        p_invitation_id: invitation.invitation_id,
        p_reason: 'email_delivery_failed'
      })
      if (cleanupError) {
        throw Object.assign(new Error('invitation_delivery_failed_cleanup_failed'), { status: 500 })
      }
      throw deliveryError
    }

    return respond(req, {
      ok: true,
      action: 'create',
      invitationId: invitation.invitation_id,
      token: invitation.token,
      expiresAt: invitation.expires_at || null,
      emailSent: true,
      deliveryMethod,
      message: 'invitation_sent'
    })
  }

  const invitationId = String(body.invitationId || '').trim()
  if (!UUID_RE.test(invitationId)) return fail(req, 'invalid_invitation', 400)

  // Read first; a failed read leaves the current invitation token untouched.
  const { data: invitation, error: readError } = await client
    .from('invitations')
    .select('email, name, role, institution_id, expires_at')
    .eq('id', invitationId)
    .maybeSingle()
  if (readError) throw rpcError(readError)
  if (!invitation?.email) throw Object.assign(new Error('invitation_not_found'), { status: 404 })

  const { data: rotated, error: rotateError } = await client.schema('app').rpc('resend_invitation', {
    p_invitation_id: invitationId
  })
  if (rotateError) throw rpcError(rotateError)
  const token = typeof rotated === 'string' ? rotated : ''
  if (!token) throw Object.assign(new Error('invitation_resend_failed'), { status: 502 })

  let deliveryMethod: 'invitation' | 'magiclink'
  try {
    deliveryMethod = await deliver(invitation.email, invitationRedirect(token), {
      invitation_id: invitationId,
      institution_id: String(invitation.institution_id || ''),
      invited_name: String(invitation.name || ''),
      invited_role: String(invitation.role || '')
    })
  } catch (deliveryError) {
    const { error: cleanupError } = await client.schema('app').rpc('cancel_invitation', {
      p_invitation_id: invitationId,
      p_reason: 'resend_email_delivery_failed'
    })
    if (cleanupError) {
      throw Object.assign(new Error('invitation_resend_failed_cleanup_failed'), { status: 500 })
    }
    throw deliveryError
  }

  return respond(req, {
    ok: true,
    action: 'resend',
    invitationId,
    token,
    expiresAt: invitation.expires_at || null,
    emailSent: true,
    deliveryMethod,
    message: 'invitation_resent'
  })
}))
