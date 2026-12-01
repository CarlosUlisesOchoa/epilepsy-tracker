import 'server-only'
import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import { authConfig } from '@/auth.config'
import { checkCredentials } from '@/lib/auth/credentials'
import { resolveToken, type SessionClaims } from '@/lib/auth/token'
import { bumpSessionVersion, getSessionVersion } from '@/lib/auth/users'
import { getConfig } from '@/lib/config'

/**
 * Node-only Auth.js instance. Built lazily (per request) so `next build` needs no secrets.
 * SESSION_SECRET is passed explicitly; AUTH_URL is pinned to APP_URL by getConfig().
 */
export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const cfg = getConfig()
  return {
    ...authConfig,
    secret: cfg.SESSION_SECRET,
    // The origin comes from APP_URL (AUTH_URL), never from Host / X-Forwarded-Host headers.
    trustHost: true,
    // Secure cookies (and the __Secure- prefix) whenever APP_URL is https. HttpOnly,
    // SameSite=Lax, Path=/ and no Domain are Auth.js defaults for the session cookie.
    useSecureCookies: cfg.APP_URL.startsWith('https://'),
    providers: [
      Credentials({
        credentials: { email: {}, password: {} },
        async authorize(credentials) {
          const user = await checkCredentials(credentials)
          // The returned object only feeds the jwt callback below (id + version).
          return user ? { id: user.id, sessionVersion: user.sessionVersion } : null
        },
      }),
    ],
    callbacks: {
      ...authConfig.callbacks,
      // Runs on sign-in and on EVERY auth() call / session read in Node.
      async jwt({ token, user }) {
        const next = await resolveToken(
          { token: token as SessionClaims, user: user as { id?: string; sessionVersion?: number } | undefined },
          { lookupSessionVersion: getSessionVersion },
        )
        return next as typeof token | null
      },
      session({ session, token }) {
        return { expires: session.expires, user: { id: token.sub as string } } as unknown as typeof session
      },
    },
    events: {
      // Called after Auth.js validated the CSRF token of POST /api/auth/signout.
      async signOut(message) {
        const sub = 'token' in message ? message.token?.sub : undefined
        if (typeof sub === 'string') await bumpSessionVersion(sub)
      },
    },
    logger: {
      // Never log metadata (it can include request data); only the error class.
      error(error) {
        const e = error as { name?: string; type?: string }
        console.error('[auth]', e.type ?? e.name ?? 'AuthError')
      },
      warn(code) {
        console.warn('[auth] warning', code)
      },
      debug() {},
    },
  }
})
