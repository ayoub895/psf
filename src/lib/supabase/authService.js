// Supabase Auth integration for sign-in, invitations and membership context.
// supabase-js takes the schema separately from the function name: every app
// function is invoked through a schema selector followed by rpc with a plain
// (undotted) function name. Passing a dotted name such as "app.my_context" to
// rpc is incorrect and must not be used. App functions use an empty search_path.
//
// Invitation links from Supabase Auth (`inviteUserByEmail` and server-side
// `signInWithOtp`) are implicit-flow links: the session tokens arrive in the URL
// hash. The rest of the application keeps PKCE; this service consumes the
// invitation callback first, then the database RPC activates the membership.

import {
  getSupabase
} from '../supabaseClient.js'
import {
  MembershipNotActiveError,
  requireClient
} from './errors.js'
import {
  invitationErrorCodeForCallback,
  parseAuthCallback,
  withoutAuthCallback
} from './authCallback.js'

const INVITATION_TOKEN_RE = /^[a-f0-9]{64}$/i
const MIN_PASSWORD_LENGTH = 6

function invitationError(code, cause) {
  const error = new Error(code)
  error.name = 'InvitationError'
  error.code = code
  if (cause) {
    error.cause = cause
    if (Number.isInteger(cause.status)) error.status = cause.status
  }
  return error
}

function currentUrl() {
  if (typeof window === 'undefined' || !window.location) return ''
  return window.location.href
}

function clearAuthCallbackUrl() {
  if (typeof window === 'undefined' || !window.location) return
  try {
    const next = withoutAuthCallback(window.location.href)
    if (next && next !== window.location.href) {
      window.history.replaceState({}, document.title, next)
    }
  } catch {
    /* URL cleanup is best-effort; the session is already established. */
  }
}

function isNetworkError(error) {
  const name = String(error?.name || '')
  const message = String(error?.message || '').toLowerCase()
  return name === 'AuthRetryableFetchError'
    || /failed to fetch|fetch failed|load failed|networkerror|network error|timed out|timeout/.test(message)
}

function isSamePasswordError(error) {
  const code = String(error?.code || '').toLowerCase()
  const message = String(error?.message || '').toLowerCase()
  return code === 'same_password'
    || message.includes('should be different from the old password')
    || message.includes('same password')
}

function mapAuthError(error, callback = null) {
  if (error?.code && /^invitation_/.test(error.code)) return error
  if (isNetworkError(error)) return invitationError('invitation_network', error)
  if (callback?.kind === 'error') {
    return invitationError(invitationErrorCodeForCallback(callback), error)
  }
  const code = String(error?.code || '').toLowerCase()
  const message = String(error?.message || '').toLowerCase()
  if (code === 'otp_expired' || message.includes('expired')) {
    return invitationError('invitation_link_expired', error)
  }
  if (code === 'invalid_token' || message.includes('invalid token')) {
    return invitationError('invitation_link_invalid', error)
  }
  return invitationError('invitation_session_required', error)
}

function mapPasswordError(error) {
  if (isNetworkError(error)) return invitationError('invitation_network', error)
  const code = String(error?.code || '').toLowerCase()
  const message = String(error?.message || '').toLowerCase()
  if (code === 'weak_password' || message.includes('weak password') || message.includes('password should be at least')) {
    return invitationError('invitation_password_weak', error)
  }
  return invitationError('invitation_password_failed', error)
}

function mapRpcError(error) {
  if (isNetworkError(error)) return invitationError('invitation_network', error)
  const message = String(error?.message || '').toLowerCase()
  if (message.includes('invitation expired')) {
    return invitationError('invitation_expired', error)
  }
  if (message.includes('invalid, expired or already used invitation')) {
    return invitationError('invitation_expired_or_used', error)
  }
  if (message.includes('authenticated email does not match') || message.includes('profile email does not match')) {
    return invitationError('invitation_email_mismatch', error)
  }
  if (message.includes('authentication required')) {
    return invitationError('invitation_session_expired', error)
  }
  if (message.includes('already belongs to another account')) {
    return invitationError('invitation_email_conflict', error)
  }
  if (message.includes('active membership already exists')) {
    return invitationError('invitation_already_active', error)
  }
  return invitationError('invitation_accept_failed', error)
}

export async function getContext(clientOverride) {
  const client = requireClient(clientOverride || getSupabase())
  const { data, error } = await client.schema('app').rpc('my_context')
  if (error) throw error
  return data
}

export async function assertActiveMembership() {
  const context = await getContext()
  if (!context?.active) throw new MembershipNotActiveError()
  return context
}

export async function signInWithPassword(email, password) {
  const client = requireClient(getSupabase())
  const { data, error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw error
  return {
    user: data.user,
    session: data.session,
    context: await getContext(client)
  }
}

/**
 * Consume the Auth callback that the invitation e-mail returned, if any.
 *
 * Supabase's invite/magic links carry implicit hash tokens. A customised
 * project template may instead carry `token_hash` + `type`; both are supported.
 * A PKCE `code` is still exchanged when present. Returns the restored session,
 * or null when the visitor has not opened a valid invitation link yet.
 */
export async function resolveInvitationSession(clientOverride, urlOverride) {
  const client = requireClient(clientOverride || getSupabase())
  const callback = parseAuthCallback(urlOverride || currentUrl())

  if (callback.kind === 'error') {
    throw invitationError(invitationErrorCodeForCallback(callback))
  }

  if (callback.kind === 'token_hash') {
    const { data, error } = await client.auth.verifyOtp({
      token_hash: callback.tokenHash,
      type: callback.type
    })
    if (error) throw mapAuthError(error, callback)
    if (!data?.session?.user) throw invitationError('invitation_session_required')
    clearAuthCallbackUrl()
    return data.session
  }

  if (callback.kind === 'implicit') {
    const { data, error } = await client.auth.setSession({
      access_token: callback.accessToken,
      refresh_token: callback.refreshToken
    })
    if (error) throw mapAuthError(error, callback)
    if (!data?.session?.user) throw invitationError('invitation_session_required')
    clearAuthCallbackUrl()
    return data.session
  }

  if (callback.kind === 'pkce') {
    const { data, error } = await client.auth.exchangeCodeForSession(callback.code)
    if (error) throw mapAuthError(error, callback)
    if (!data?.session?.user) throw invitationError('invitation_session_required')
    clearAuthCallbackUrl()
    return data.session
  }

  const { data, error } = await client.auth.getSession()
  if (error) throw mapAuthError(error)
  return data?.session?.user ? data.session : null
}

async function completeInvitation(client, session, { token, password, expectedEmail }) {
  if (!session?.user) {
    return {
      needsInvitationSession: true,
      user: null,
      session: null,
      institutionId: null,
      context: null
    }
  }

  const normalizedToken = String(token || '').trim()
  if (!INVITATION_TOKEN_RE.test(normalizedToken)) {
    throw invitationError('invitation_invalid')
  }
  if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
    throw invitationError('invitation_password_weak')
  }

  const sessionEmail = String(session.user.email || '').trim().toLowerCase()
  const invitedEmail = String(expectedEmail || '').trim().toLowerCase()
  if (invitedEmail && sessionEmail !== invitedEmail) {
    throw invitationError('invitation_email_mismatch')
  }
  if (!sessionEmail) throw invitationError('invitation_session_required')

  const { error: passwordError } = await client.auth.updateUser({ password })
  // A retry after a network failure may find the password already saved. That
  // is success, not a reason to block the one-time redemption below.
  if (passwordError && !isSamePasswordError(passwordError)) {
    throw mapPasswordError(passwordError)
  }

  const { data: institutionId, error: rpcError } = await client.schema('app').rpc('accept_invitation', {
    p_token: normalizedToken
  })
  if (rpcError) throw mapRpcError(rpcError)
  if (!institutionId) throw invitationError('invitation_verification_failed')

  let context = null
  try {
    context = await getContext(client)
  } catch (error) {
    throw isNetworkError(error)
      ? invitationError('invitation_network', error)
      : invitationError('invitation_verification_failed', error)
  }
  if (
    !context?.active
    || !Array.isArray(context.institution_ids)
    || !context.institution_ids.includes(institutionId)
  ) {
    throw invitationError('invitation_verification_failed')
  }

  return { user: session.user, session, institutionId, context, email: sessionEmail }
}

/**
 * Redeems an invitation after the recipient has opened the Supabase Auth link.
 * The email link establishes the session; the recipient chooses their password
 * here, then the database atomically activates the invited membership. Never
 * call signUp here: invitation-email already creates/invites the Auth user, and
 * a second signup causes the real-world "User already registered" failure.
 */
export async function acceptInvitationWithSession(email, password, token, options = {}) {
  const client = requireClient(options.client || getSupabase())
  const session = await resolveInvitationSession(client, options.url)
  if (!session?.user) {
    return {
      needsInvitationSession: true,
      user: null,
      session: null,
      institutionId: null,
      context: null
    }
  }
  return completeInvitation(client, session, { token, password, expectedEmail: email })
}

export async function acceptExistingSessionInvitation(token, password) {
  // The optional third argument is used by tests and never by the UI. Keeping
  // the public two-argument call stable preserves the invitation contract.
  const options = arguments.length > 2 ? arguments[2] : {}
  const client = requireClient(options.client || getSupabase())
  const session = await resolveInvitationSession(client, options.url)
  if (!session?.user) {
    return {
      needsInvitationSession: true,
      user: null,
      session: null,
      institutionId: null,
      context: null
    }
  }
  return completeInvitation(client, session, { token, password, expectedEmail: '' })
}

export async function signOut() {
  const client = requireClient(getSupabase())
  const { error } = await client.auth.signOut()
  if (error) throw error
}

export async function changePassword(newPassword) {
  const client = requireClient(getSupabase())
  const { data, error } = await client.auth.updateUser({ password: newPassword })
  if (error) throw error
  return data
}

export function onAuthStateChange(callback) {
  const client = requireClient(getSupabase())
  const { data } = client.auth.onAuthStateChange(callback)
  return () => data?.subscription?.unsubscribe?.()
}
