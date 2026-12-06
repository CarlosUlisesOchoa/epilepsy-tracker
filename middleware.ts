import { NextResponse, type NextRequest } from 'next/server'

/**
 * Navigation-only convenience: sends visitors without any session cookie to /login. It is NOT
 * a security boundary (it cannot see revoked/expired sessions); pages and API routes verify
 * the session in Node on every request.
 */
const SESSION_COOKIES = ['__Secure-authjs.session-token', 'authjs.session-token']

export function middleware(req: NextRequest) {
  const hasCookie = SESSION_COOKIES.some((name) => req.cookies.has(name) || req.cookies.has(`${name}.0`))
  if (!hasCookie) return NextResponse.redirect(new URL('/login', process.env.APP_URL || req.url))
  return NextResponse.next()
}

export const config = { matcher: ['/crisis/:path*'] }
