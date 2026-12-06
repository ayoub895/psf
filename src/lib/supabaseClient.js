// Supabase client for the running application.
//
// This module is the single browser-side client boundary. It never contains a
// service-role key, secret key or SMTP credential. Configuration is read from
// Vite environment variables at build time. With no usable configuration the
// application stays in an explicit local-demo mode and never claims sync.

import {
  createClient
} from '@supabase/supabase-js'
import {
  resolveAuthFlow
} from './supabase/authCallback.js'

const env = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : {}

function readEnv(...names) {
  for (const name of names) {
    const value = env[name]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

const configuredUrl = readEnv('VITE_SUPABASE_URL', 'VITE_PUBLIC_SUPABASE_URL')
const configuredKey = readEnv(
  'VITE_SUPABASE_ANON_KEY',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
  'VITE_PUBLIC_SUPABASE_ANON_KEY'
)
const configuredFunctionsUrl = readEnv('VITE_SUPABASE_FUNCTIONS_URL', 'VITE_SUPABASE_URL', 'VITE_PUBLIC_SUPABASE_URL')
const forcedMode = readEnv('VITE_DATA_MODE').toLowerCase()
const isProductionBuild = env.PROD === true || env.MODE === 'production'
// Invitation e-mails from Supabase Auth use the implicit flow by design. Keep
// PKCE for the rest of the application and switch only on the invite callback.
const authFlow = resolveAuthFlow(
  typeof window !== 'undefined' && window.location ? window.location.href : ''
)

function hasUsableConfiguration() {
  if (!configuredUrl || !configuredKey) return false
  // The documented example placeholder must never activate a remote client.
  if (/^replace_with/i.test(configuredKey)) return false
  return /^https:\/\/[a-z0-9.-]+\.supabase\.co\/?$/i.test(configuredUrl)
}

function createConfiguredClient() {
  if (!hasUsableConfiguration()) return null
  try {
    return createClient(configuredUrl, configuredKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: authFlow,
        storageKey: 'ps_supabase_auth'
      },
      global: {
        headers: { 'x-application-name': 'performance-sportive' }
      }
    })
  } catch (error) {
    console.error('Supabase client configuration failed:', error)
    return null
  }
}

/** The actual client used by persistence. Null means local-demo mode. */
export const supabase = forcedMode === 'local' ? null : createConfiguredClient()

export function isSupabaseMode() {
  return Boolean(supabase) && forcedMode !== 'local'
}

/** Production must never silently fall back to seeded local demo accounts. */
export function isProductionConfigurationError() {
  return isProductionBuild && !isSupabaseMode()
}

export function getSupabase() {
  return supabase
}

export function getSupabaseFunctionsUrl() {
  if (!configuredFunctionsUrl) return ''
  const base = configuredFunctionsUrl.replace(/\/+$/, '')
  return base.includes('/functions/v1') ? base : `${base}/functions/v1`
}

/** Synchronous configuration facts. No field here claims a live connection. */
export const verifyConfig = () => Object.freeze({
  urlValid: /^https:\/\/[a-z0-9.-]+\.supabase\.co\/?$/i.test(configuredUrl),
  keyValid: Boolean(configuredKey) && !/^replace_with/i.test(configuredKey),
  configured: hasUsableConfiguration(),
  clientCreated: Boolean(supabase),
  authenticated: false,
  connected: false,
  mode: supabase ? 'supabase' : (isProductionBuild ? 'configuration_error' : 'local_demo')
})

/**
 * Asynchronous, real runtime status. `connected` becomes true only after a real
 * authenticated `app.my_context()` call succeeds.
 */
export async function getBackendStatus() {
  const base = verifyConfig()
  if (!supabase) return base
  try {
    const { data: authData, error: authError } = await supabase.auth.getUser()
    if (authError || !authData?.user) {
      return Object.freeze({ ...base, authenticated: false, connected: false, mode: 'supabase_unauthenticated' })
    }
    const { data: context, error: contextError } = await supabase.schema('app').rpc('my_context')
    if (contextError) throw contextError
    return Object.freeze({
      ...base,
      authenticated: true,
      connected: Boolean(context),
      mode: context?.active ? 'supabase_connected' : 'supabase_membership_inactive',
      labelKey: context?.active ? 'settings.backendConnected' : 'settings.backendMembershipInactive',
      context
    })
  } catch (error) {
    return Object.freeze({
      ...base,
      authenticated: true,
      connected: false,
      mode: 'supabase_error',
      labelKey: 'settings.backendError',
      error: error?.message || String(error)
    })
  }
}

export async function getCurrentUserId() {
  if (!supabase) return null
  const { data, error } = await supabase.auth.getUser()
  return error ? null : (data?.user?.id || null)
}

export async function signIn(email, password) {
  if (!supabase) throw new Error('backend_unavailable')
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
  return data
}

export async function signOut() {
  if (!supabase) return
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export default supabase
