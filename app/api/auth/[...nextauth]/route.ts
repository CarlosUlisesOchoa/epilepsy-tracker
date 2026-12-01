import { NextRequest } from 'next/server'
import { handlers } from '@/auth'
import { classifyAuthPost } from '@/lib/auth/auth-path'
import { guardCredentialsLogin } from '@/lib/auth/login-guard'
import { revokeSessionForLogout } from '@/lib/auth/logout'
import { jsonError } from '@/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = handlers.GET

/** Rebuilds the request with the (already size-limited, decoded) body; Content-Length is
 *  dropped because the text may differ in bytes from the original (e.g. a stripped BOM). */
function withBody(req: NextRequest, body: string): NextRequest {
  const headers = new Headers(req.headers)
  headers.delete('content-length')
  return new NextRequest(req.url, { method: 'POST', headers, body })
}

export async function POST(req: NextRequest) {
  // Decide on the action as Auth.js parses it (extra slashes ignored), not on the raw path.
  switch (classifyAuthPost(req.nextUrl.pathname)) {
    case 'credentials': {
      // The only credentials entry point; there is no second, unthrottled path.
      const guard = await guardCredentialsLogin(req)
      if (!guard.ok) return guard.response
      return handlers.POST(withBody(req, guard.body))
    }
    case 'signout': {
      // CSRF verified and session revoked first (fails visibly); then Auth.js re-validates its
      // CSRF token and clears the cookie.
      const revoked = await revokeSessionForLogout(req)
      if (!revoked.ok) return revoked.response
      return handlers.POST(withBody(req, revoked.body))
    }
    default:
      return jsonError(404, 'not_found', 'No encontrado.')
  }
}
