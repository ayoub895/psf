// Shared server-only helpers for the invitation Edge Functions.
//
// SECURITY INVARIANTS
//  - The service-role key is read only from server environment variables.
//  - Every request carries the signed-in user's JWT, which is used with the
//    anon key so RLS and app.* RPC authorization see auth.uid() of the caller.
//  - No raw invitation token, e-mail address or secret is ever logged.
//  - A missing secret fails closed: no synthetic success is ever returned.
//  - CORS uses the official public origin as a fallback and never accepts a wildcard.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

export const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store'
}

export type AppContext = {
  user_id: string
  role: string
  active: boolean
  institution_ids: string[]
  permissions: string[]
}

export type HttpError = Error & { status?: number; details?: unknown }

function error(message: string, status: number, details?: unknown): HttpError {
  return Object.assign(new Error(message), { status, details }) as HttpError
}

export function requireEnv(name: string): string {
  const value = Deno.env.get(name)
  if (!value || !value.trim()) throw error(`missing_server_config:${name}`, 500)
  return value.trim()
}

export const OFFICIAL_APP_URL = 'https://performance-sportive.ayoubmalleh772.workers.dev'
const CORS_ALLOW_METHODS = 'POST, OPTIONS'
const CORS_ALLOW_HEADERS = 'authorization, content-type'

function appUrl(): string {
  const configured = Deno.env.get('APP_URL')
  if (configured && configured.trim()) return configured.trim().replace(/\/+$/, '')
  return configuredOrigins()[0] || OFFICIAL_APP_URL
}

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function configuredOrigins(): string[] {
  const configured = Deno.env.get('ALLOWED_ORIGINS') || Deno.env.get('APP_URL') || OFFICIAL_APP_URL
  return configured
    .split(',')
    .map(normalizeOrigin)
    .filter(value => value && value !== '*')
}

export function isOriginAllowed(req: Request): boolean {
  const raw = req.headers.get('origin')
  // No Origin means a non-browser invocation; the JWT/RPC gates still apply.
  if (!raw) return true
  const origin = normalizeOrigin(raw)
  return Boolean(origin) && configuredOrigins().includes(origin)
}

export function corsHeaders(req: Request): Record<string, string> {
  const raw = req.headers.get('origin') || ''
  const origin = raw ? normalizeOrigin(raw) : ''
  const configured = configuredOrigins()
  const allowed = !origin
    ? (configured[0] || OFFICIAL_APP_URL)
    : (configured.includes(origin) ? origin : 'null')
  return {
    ...JSON_HEADERS,
    'access-control-allow-origin': allowed,
    'access-control-allow-methods': CORS_ALLOW_METHODS,
    'access-control-allow-headers': CORS_ALLOW_HEADERS,
    'access-control-max-age': '600',
    vary: 'Origin'
  }
}

export function respond(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(req) })
}

export function fail(req: Request, code: string, status = 400, details?: unknown): Response {
  return respond(req, {
    error: code,
    ...(details === undefined ? {} : { details })
  }, status)
}

/** Uniform entry point: CORS, method check, fail-closed error mapping. */
export async function handle(req: Request, action: () => Promise<Response>): Promise<Response> {
  if (!isOriginAllowed(req)) return fail(req, 'origin_not_allowed', 403)
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) })
  if (req.method !== 'POST') return fail(req, 'method_not_allowed', 405)
  try {
    return await action()
  } catch (caught) {
    const err = caught as HttpError
    const status = Number.isInteger(err?.status) ? Number(err.status) : 500
    const code = typeof err?.message === 'string' && err.message ? err.message : 'internal_error'
    // Only a stable error code is logged. Bodies, tokens and keys are never logged.
    if (status >= 500) console.error('edge_function_error', code)
    return fail(req, code, status, err?.details)
  }
}

/** Extract the JWT already validated by the gateway (verify_jwt = true). */
export function bearer(req: Request): string {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') || '')
  if (!match) throw error('authentication_required', 401)
  return match[1].trim()
}

/** Service role is used ONLY for auth.admin; it never reads/writes app tables. */
export function adminClient(): SupabaseClient {
  return createClient(
    requireEnv('SUPABASE_URL'),
    requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  )
}

/** Public Auth client used only to send magic links to already-registered users. */
export function publicAuthClient(): SupabaseClient {
  return createClient(
    requireEnv('SUPABASE_URL'),
    requireEnv('SUPABASE_ANON_KEY'),
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  )
}

/** Anon key + user JWT: every RPC sees the real caller for RLS/audit. */
export function userClient(jwt: string): SupabaseClient {
  return createClient(
    requireEnv('SUPABASE_URL'),
    requireEnv('SUPABASE_ANON_KEY'),
    {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    }
  )
}

export async function requireContext(client: SupabaseClient): Promise<AppContext> {
  const { data, error: rpcError } = await client.schema('app').rpc('my_context')
  if (rpcError) throw error(rpcError.message || 'context_unavailable', 403, rpcError.details)
  const context = data as AppContext | null
  if (!context?.user_id) throw error('authentication_required', 401)
  if (!context.active) throw error('membership_not_active', 403)
  return context
}

export function requirePermission(context: AppContext, permission: string): void {
  if (!Array.isArray(context.permissions) || !context.permissions.includes(permission)) {
    throw error('forbidden', 403)
  }
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const value = await req.json()
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value as Record<string, unknown>
  } catch {
    throw error('invalid_body', 400)
  }
}

/** Map PostgREST/RPC errors to stable, non-secret client codes. */
export function rpcError(caught: unknown): HttpError {
  const message = String((caught as { message?: unknown })?.message || 'rpc_failed')
  let status = 400
  if (/not authorized|forbidden|permission|authentication required|scope violation|invalid, expired|does not match/i.test(message)) {
    status = 403
  } else if (/already exists|duplicate|live invitation/i.test(message)) {
    status = 409
  } else if (/not pending|only a live/i.test(message)) {
    status = 409
  }
  const details = (caught as { details?: unknown })?.details
  return error(message, status, typeof details === 'string' ? details : undefined)
}

/** Invitation redirect carries the raw application token once, in the URL. */
export function invitationRedirect(token: string): string {
  const url = new URL('/', appUrl())
  url.searchParams.set('invite', token)
  return url.toString()
}
