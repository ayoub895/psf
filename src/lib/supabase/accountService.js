import {
  getSupabase,
  getSupabaseFunctionsUrl
} from '../supabaseClient.js'

export async function manageAccount({ userId, action, reason = '' }) {
  const client = getSupabase()
  if (!client) throw new Error('backend_unavailable')
  const { data: sessionData, error: sessionError } = await client.auth.getSession()
  if (sessionError) throw sessionError
  const token = sessionData?.session?.access_token
  if (!token) throw new Error('authentication_required')
  const base = getSupabaseFunctionsUrl()
  if (!base) throw new Error('functions_url_missing')
  const response = await fetch(`${base}/account-management`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ userId, action, reason })
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(payload.error || `edge_function_${response.status}`)
    error.code = payload.error || `edge_function_${response.status}`
    throw error
  }
  return payload
}
