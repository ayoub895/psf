// 7-day application invitation expiry sweep.
//
// app.expire_invitations() marks sent invitations older than seven days as
// expired and appends an `expired` row to invitation_events. The RPC keeps its
// own clock and audit trail; this function only authorizes the trigger and
// reports how many invitations were expired. It does not fake a sweep result.

import {
  bearer,
  handle,
  requireContext,
  respond,
  rpcError,
  userClient
} from '../_shared/server.ts'

export const APPLICATION_INVITATION_VALIDITY_DAYS = 7

Deno.serve(async (req: Request): Promise<Response> => handle(req, async () => {
  const client = userClient(bearer(req))
  const context = await requireContext(client)
  if (context.role !== 'platform_owner') {
    throw Object.assign(new Error('forbidden'), { status: 403 })
  }

  const { data, error } = await client.schema('app').rpc('expire_invitations')
  if (error) throw rpcError(error)

  return respond(req, {
    ok: true,
    expired: Number(data) || 0,
    event: 'expired',
    validityDays: APPLICATION_INVITATION_VALIDITY_DAYS,
    message: 'expiry_sweep_complete'
  })
}))
