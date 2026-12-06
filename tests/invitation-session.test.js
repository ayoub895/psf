import test from 'node:test'
import assert from 'node:assert/strict'

import {
  invitationErrorCodeForCallback,
  isInvitationCallbackUrl,
  needsImplicitInvitationFlow,
  parseAuthCallback,
  resolveAuthFlow,
  withoutAuthCallback
} from '../src/lib/supabase/authCallback.js'
import {
  acceptExistingSessionInvitation,
  acceptInvitationWithSession,
  resolveInvitationSession
} from '../src/lib/supabase/authService.js'

const TOKEN = 'a'.repeat(64)
const INVITEE = { id: 'user-invitee', email: 'Invitee@Example.com' }

function makeClient(overrides = {}) {
  const context = overrides.context ?? {
    active: true,
    role: 'coach',
    institution_ids: ['inst-1']
  }
  const calls = {
    getSession: 0,
    updateUser: [],
    verifyOtp: [],
    setSession: [],
    exchangeCode: [],
    rpc: []
  }
  const client = {
    auth: {
      async getSession() {
        calls.getSession += 1
        return { data: { session: overrides.storedSession ?? null }, error: null }
      },
      async updateUser({ password }) {
        calls.updateUser.push(password)
        return {
          data: { user: overrides.updateUser ?? INVITEE },
          error: overrides.updateError ?? null
        }
      },
      async verifyOtp(args) {
        calls.verifyOtp.push(args)
        return {
          data: { session: overrides.verifiedSession ?? null },
          error: overrides.verifyError ?? null
        }
      },
      async setSession(args) {
        calls.setSession.push(args)
        return {
          data: { session: overrides.implicitSession ?? null },
          error: overrides.setSessionError ?? null
        }
      },
      async exchangeCodeForSession(code) {
        calls.exchangeCode.push(code)
        return {
          data: { session: overrides.exchangedSession ?? null },
          error: overrides.exchangeError ?? null
        }
      }
    },
    schema(schema) {
      assert.equal(schema, 'app')
      return {
        async rpc(name, args) {
          calls.rpc.push({ name, args })
          if (name === 'accept_invitation') {
            return {
              data: overrides.institutionId ?? 'inst-1',
              error: overrides.rpcError ?? null
            }
          }
          if (name === 'my_context') {
            return { data: context, error: overrides.contextError ?? null }
          }
          return { data: null, error: null }
        }
      }
    }
  }
  return { client, calls }
}

function implicitUrl(extra = '') {
  return `https://app.example/?invite=${TOKEN}#access_token=access&refresh_token=refresh&expires_in=3600&token_type=bearer&type=invite${extra}`
}

test('invitation callback parser recognises implicit, token_hash, PKCE and error links', () => {
  const implicit = parseAuthCallback(implicitUrl())
  assert.equal(implicit.kind, 'implicit')
  assert.equal(implicit.accessToken, 'access')
  assert.equal(implicit.refreshToken, 'refresh')
  assert.equal(implicit.type, 'invite')
  assert.equal(resolveAuthFlow(implicitUrl()), 'implicit')
  assert.equal(needsImplicitInvitationFlow(implicitUrl()), true)
  assert.equal(isInvitationCallbackUrl(implicitUrl()), true)

  const tokenHash = parseAuthCallback(`https://app.example/?invite=${TOKEN}&token_hash=hashed&type=invite`)
  assert.equal(tokenHash.kind, 'token_hash')
  assert.equal(tokenHash.tokenHash, 'hashed')
  assert.equal(resolveAuthFlow(`https://app.example/?invite=${TOKEN}&token_hash=hashed&type=invite`), 'pkce')

  const pkce = parseAuthCallback(`https://app.example/?invite=${TOKEN}&code=abc`)
  assert.equal(pkce.kind, 'pkce')
  assert.equal(resolveAuthFlow(`https://app.example/?invite=${TOKEN}&code=abc`), 'pkce')

  const expired = parseAuthCallback(
    `https://app.example/?invite=${TOKEN}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`
  )
  assert.equal(expired.kind, 'error')
  assert.equal(invitationErrorCodeForCallback(expired), 'invitation_link_expired')
  assert.equal(resolveAuthFlow(
    `https://app.example/?invite=${TOKEN}#error=access_denied&error_code=otp_expired`
  ), 'implicit')
})

test('normal application URLs keep PKCE and are not treated as invitation callbacks', () => {
  assert.equal(parseAuthCallback('https://app.example/').kind, 'none')
  assert.equal(parseAuthCallback('https://app.example/#/dashboard').kind, 'none')
  assert.equal(isInvitationCallbackUrl('https://app.example/'), false)
  assert.equal(needsImplicitInvitationFlow('https://app.example/#/dashboard'), false)
  assert.equal(resolveAuthFlow('https://app.example/#/dashboard'), 'pkce')
  assert.equal(resolveAuthFlow('https://app.example/?invite=' + TOKEN), 'pkce')
})

test('auth callback parameters are removed while the invitation token and hash route stay', () => {
  const cleaned = withoutAuthCallback(implicitUrl('&error_code=otp_expired'))
  assert.match(cleaned, new RegExp(`\\?invite=${TOKEN}`))
  assert.equal(cleaned.includes('access_token'), false)
  assert.equal(cleaned.includes('refresh_token'), false)
  assert.equal(cleaned.includes('error_code'), false)

  assert.equal(
    withoutAuthCallback(`https://app.example/?invite=${TOKEN}#/dashboard`),
    `https://app.example/?invite=${TOKEN}#/dashboard`
  )
})

test('resolveInvitationSession restores an implicit invite hash with setSession', async () => {
  const { client, calls } = makeClient({ implicitSession: { user: INVITEE } })
  const session = await resolveInvitationSession(client, implicitUrl())
  assert.equal(session.user.email, 'Invitee@Example.com')
  assert.equal(calls.setSession.length, 1)
  assert.deepEqual(calls.setSession[0], { access_token: 'access', refresh_token: 'refresh' })
})

test('resolveInvitationSession verifies token_hash links against the actual type', async () => {
  const { client, calls } = makeClient({ verifiedSession: { user: INVITEE } })
  const url = `https://app.example/?invite=${TOKEN}&token_hash=hashed&type=invite`
  const session = await resolveInvitationSession(client, url)
  assert.equal(session.user.id, 'user-invitee')
  assert.deepEqual(calls.verifyOtp[0], { token_hash: 'hashed', type: 'invite' })
})

test('resolveInvitationSession still exchanges a PKCE code when the project sends one', async () => {
  const { client, calls } = makeClient({ exchangedSession: { user: INVITEE } })
  const session = await resolveInvitationSession(
    client,
    `https://app.example/?invite=${TOKEN}&code=pkce-code`
  )
  assert.equal(session.user.id, 'user-invitee')
  assert.deepEqual(calls.exchangeCode, ['pkce-code'])
})

test('resolveInvitationSession reports expired or reused Auth links without a session', async () => {
  const { client, calls } = makeClient()
  await assert.rejects(
    resolveInvitationSession(client, `https://app.example/?invite=${TOKEN}#error=access_denied&error_code=otp_expired`),
    error => error.code === 'invitation_link_expired'
  )
  assert.equal(calls.setSession.length, 0)
  assert.equal(calls.verifyOtp.length, 0)
})

test('acceptInvitationWithSession refuses to invent a session when the link was not opened', async () => {
  const { client, calls } = makeClient()
  const result = await acceptInvitationWithSession(
    'invitee@example.com',
    'strong-password',
    TOKEN,
    { client, url: `https://app.example/?invite=${TOKEN}` }
  )
  assert.equal(result.needsInvitationSession, true)
  assert.equal(calls.updateUser.length, 0)
  assert.equal(calls.rpc.length, 0)
})

test('acceptInvitationWithSession updates the password, redeems once and verifies the active membership', async () => {
  const { client, calls } = makeClient({
    implicitSession: { user: INVITEE },
    context: { active: true, role: 'coach', institution_ids: ['inst-1'] }
  })
  const result = await acceptInvitationWithSession(
    'invitee@example.com',
    'strong-password',
    TOKEN,
    { client, url: implicitUrl() }
  )
  assert.equal(result.institutionId, 'inst-1')
  assert.equal(result.user.email, 'Invitee@Example.com')
  assert.deepEqual(calls.updateUser, ['strong-password'])
  assert.deepEqual(calls.rpc.map(item => item.name), ['accept_invitation', 'my_context'])
  assert.deepEqual(calls.rpc[0].args, { p_token: TOKEN })
})

test('acceptInvitationWithSession rejects an email mismatch before changing the password', async () => {
  const { client, calls } = makeClient({ implicitSession: { user: INVITEE } })
  await assert.rejects(
    acceptInvitationWithSession(
      'someone-else@example.com',
      'strong-password',
      TOKEN,
      { client, url: implicitUrl() }
    ),
    error => error.code === 'invitation_email_mismatch'
  )
  assert.equal(calls.updateUser.length, 0)
  assert.equal(calls.rpc.length, 0)
})

test('a retry tolerates an already-saved password instead of blocking redemption', async () => {
  const { client, calls } = makeClient({
    implicitSession: { user: INVITEE },
    updateError: { code: 'same_password', message: 'New password should be different from the old password.' }
  })
  const result = await acceptInvitationWithSession(
    'invitee@example.com',
    'strong-password',
    TOKEN,
    { client, url: implicitUrl() }
  )
  assert.equal(result.institutionId, 'inst-1')
  assert.deepEqual(calls.rpc.map(item => item.name), ['accept_invitation', 'my_context'])
})

test('RPC failures never produce a success result', async () => {
  const { client } = makeClient({
    implicitSession: { user: INVITEE },
    rpcError: { message: 'invalid, expired or already used invitation', code: '42501' }
  })
  await assert.rejects(
    acceptInvitationWithSession(
      'invitee@example.com',
      'strong-password',
      TOKEN,
      { client, url: implicitUrl() }
    ),
    error => error.code === 'invitation_expired_or_used'
  )

  const expired = makeClient({
    implicitSession: { user: INVITEE },
    rpcError: { message: 'invitation expired', code: '42501' }
  })
  await assert.rejects(
    acceptInvitationWithSession(
      'invitee@example.com',
      'strong-password',
      TOKEN,
      { client: expired.client, url: implicitUrl() }
    ),
    error => error.code === 'invitation_expired'
  )
})

test('a network failure while re-reading the context is reported as retryable', async () => {
  const { client } = makeClient({
    implicitSession: { user: INVITEE },
    contextError: { name: 'TypeError', message: 'Failed to fetch' }
  })
  await assert.rejects(
    acceptInvitationWithSession(
      'invitee@example.com',
      'strong-password',
      TOKEN,
      { client, url: implicitUrl() }
    ),
    error => error.code === 'invitation_network'
  )
})

test('membership activation is verified against app.my_context before success is shown', async () => {
  const { client } = makeClient({
    implicitSession: { user: INVITEE },
    context: { active: false, role: 'coach', institution_ids: [] }
  })
  await assert.rejects(
    acceptInvitationWithSession(
      'invitee@example.com',
      'strong-password',
      TOKEN,
      { client, url: implicitUrl() }
    ),
    error => error.code === 'invitation_verification_failed'
  )
})

test('weak passwords, malformed tokens and network failures have stable codes', async () => {
  const stored = makeClient({
    storedSession: { user: INVITEE }
  })
  await assert.rejects(
    acceptInvitationWithSession(
      'invitee@example.com',
      '123',
      TOKEN,
      { client: stored.client, url: `https://app.example/?invite=${TOKEN}` }
    ),
    error => error.code === 'invitation_password_weak'
  )

  await assert.rejects(
    acceptInvitationWithSession(
      'invitee@example.com',
      'strong-password',
      'not-a-valid-token',
      { client: stored.client, url: `https://app.example/?invite=${TOKEN}` }
    ),
    error => error.code === 'invitation_invalid'
  )

  const offline = makeClient({
    storedSession: { user: INVITEE },
    updateError: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' }
  })
  await assert.rejects(
    acceptInvitationWithSession(
      'invitee@example.com',
      'strong-password',
      TOKEN,
      { client: offline.client, url: `https://app.example/?invite=${TOKEN}` }
    ),
    error => error.code === 'invitation_network'
  )
})

test('acceptExistingSessionInvitation uses a stored session and never requires a second Auth account', async () => {
  const { client, calls } = makeClient({
    storedSession: { user: INVITEE },
    context: { active: true, role: 'admin', institution_ids: ['inst-1'] }
  })
  const result = await acceptExistingSessionInvitation(TOKEN, 'strong-password', {
    client,
    url: `https://app.example/?invite=${TOKEN}`
  })
  assert.equal(result.context.role, 'admin')
  assert.equal(calls.updateUser.length, 1)
  assert.deepEqual(calls.rpc.map(item => item.name), ['accept_invitation', 'my_context'])
})
