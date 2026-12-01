import { NextRequest } from 'next/server'
import { handlers } from '@/auth'
import { CREDENTIALS_CALLBACK_PATH, guardCredentialsLogin } from '@/lib/auth/login-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = handlers.GET

export async function POST(req: NextRequest) {
  if (req.nextUrl.pathname !== CREDENTIALS_CALLBACK_PATH) return handlers.POST(req)

  // The only credentials entry point; there is no second, unthrottled path.
  const guard = await guardCredentialsLogin(req)
  if (!guard.ok) return guard.response
  // The body was consumed (size-limited) by the guard; hand Auth.js an identical request.
  const forwarded = new NextRequest(req.url, { method: 'POST', headers: req.headers, body: guard.body })
  return handlers.POST(forwarded)
}
