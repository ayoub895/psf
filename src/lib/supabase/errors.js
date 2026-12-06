// Explicit, fail-closed error handling for the prepared Supabase integration.
// No function in this directory returns a synthetic success value.

export class SupabaseNotConfiguredError extends Error {
  constructor() {
    super('supabase_not_configured')
    this.name = 'SupabaseNotConfiguredError'
    this.code = 'supabase_not_configured'
  }
}

export class InstitutionScopeError extends Error {
  constructor(message = 'institution_scope_required') {
    super(message)
    this.name = 'InstitutionScopeError'
    this.code = 'institution_scope_required'
  }
}

export class MembershipNotActiveError extends Error {
  constructor() {
    super('membership_not_active')
    this.name = 'MembershipNotActiveError'
    this.code = 'membership_not_active'
  }
}

export function requireClient(client) {
  if (!client) throw new SupabaseNotConfiguredError()
  return client
}

export function requireInstitutionId(institutionId) {
  if (!institutionId) throw new InstitutionScopeError()
  return institutionId
}

export function unwrap(response) {
  if (response?.error) throw response.error
  return response?.data ?? null
}

export function toMessage(error) {
  if (!error) return 'unknown_error'
  return error.message || error.code || String(error)
}
