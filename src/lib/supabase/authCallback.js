// Supabase Auth callback parsing for the invitation landing page.
//
// Supabase's admin `inviteUserByEmail()` and the server-side magic-link helper
// always return implicit-flow links: the session tokens arrive in the URL hash
// (`#access_token=...&refresh_token=...`). The rest of this application keeps
// PKCE, but the invitation landing must accept those hash tokens. A project may
// alternatively customise the email template to send `token_hash` + `type`;
// both shapes are recognised here. No token is ever logged or stored by this
// module.

const INVITATION_CALLBACK_TYPES = new Set(['invite', 'magiclink', 'email'])

const AUTH_PARAM_NAMES = [
  'access_token',
  'refresh_token',
  'expires_in',
  'expires_at',
  'token_type',
  'provider_token',
  'provider_refresh_token',
  'code',
  'token_hash',
  'type',
  'error',
  'error_code',
  'error_description',
  'sb_flow_id'
]

function parseUrl(value) {
  try {
    return new URL(String(value || ''))
  } catch {
    return null
  }
}

function hashParams(parsed) {
  return new URLSearchParams(String(parsed.hash || '').replace(/^#/, ''))
}

function firstValue(query, hash, name) {
  return query.get(name) || hash.get(name) || ''
}

/**
 * Classify the Auth parameters present in a URL without consuming or storing
 * them. `kind` is one of: none, implicit, pkce, token_hash, error.
 */
export function parseAuthCallback(value) {
  const parsed = parseUrl(value)
  if (!parsed) return { kind: 'none', type: '' }

  const query = parsed.searchParams
  const hash = hashParams(parsed)

  const error = firstValue(query, hash, 'error')
  const errorCode = firstValue(query, hash, 'error_code')
  const errorDescription = firstValue(query, hash, 'error_description')
  const type = firstValue(query, hash, 'type')

  if (error || errorCode || errorDescription) {
    return { kind: 'error', error, errorCode, errorDescription, type }
  }

  const tokenHash = firstValue(query, hash, 'token_hash')
  if (tokenHash && INVITATION_CALLBACK_TYPES.has(type)) {
    return { kind: 'token_hash', tokenHash, type }
  }

  const code = firstValue(query, hash, 'code')
  if (code) return { kind: 'pkce', code, type }

  const accessToken = firstValue(query, hash, 'access_token')
  const refreshToken = firstValue(query, hash, 'refresh_token')
  if (accessToken && refreshToken) {
    return { kind: 'implicit', accessToken, refreshToken, type }
  }

  return { kind: 'none', type }
}

/** True when the URL belongs to an invitation or invitation magic-link landing. */
export function isInvitationCallbackUrl(value) {
  const parsed = parseUrl(value)
  if (!parsed) return false
  const invite = parsed.searchParams.get('invite')
  const callback = parseAuthCallback(value)
  if (invite) return true
  return INVITATION_CALLBACK_TYPES.has(callback.type) && callback.kind !== 'none'
}

/**
 * Only an invite URL carrying implicit hash tokens (or an Auth error hash)
 * needs the implicit flow. PKCE and token_hash landings keep the application
 * default so PKCE is not disabled globally.
 */
export function needsImplicitInvitationFlow(value) {
  if (!isInvitationCallbackUrl(value)) return false
  const callback = parseAuthCallback(value)
  return callback.kind === 'implicit' || callback.kind === 'error'
}

/** Select the Supabase client flow for this page load. */
export function resolveAuthFlow(value, defaultFlow = 'pkce') {
  return needsImplicitInvitationFlow(value) ? 'implicit' : defaultFlow
}

/** Stable UI code for an Auth redirect error (expired/reused link, etc.). */
export function invitationErrorCodeForCallback(callback) {
  const code = String(callback?.errorCode || callback?.error || '').toLowerCase()
  const description = String(callback?.errorDescription || '').toLowerCase()
  if (code.includes('expired') || description.includes('expired')) {
    return 'invitation_link_expired'
  }
  if (code === 'access_denied' || code.includes('otp') || description.includes('invalid')) {
    return 'invitation_link_invalid'
  }
  return 'invitation_session_required'
}

/**
 * Remove one-time Auth parameters from a URL while preserving the application
 * token (`?invite=`) and any non-Auth hash route. Used only after a session has
 * been established, so tokens do not stay in history.
 */
export function withoutAuthCallback(value) {
  const parsed = parseUrl(value)
  if (!parsed) return String(value || '')
  for (const name of AUTH_PARAM_NAMES) parsed.searchParams.delete(name)
  if (parsed.hash) {
    const hash = hashParams(parsed)
    const hasAuthHash = AUTH_PARAM_NAMES.some(name => hash.has(name))
    if (hasAuthHash) {
      for (const name of AUTH_PARAM_NAMES) hash.delete(name)
      const remaining = hash.toString()
      parsed.hash = remaining ? `#${remaining}` : ''
    }
  }
  return parsed.toString()
}
