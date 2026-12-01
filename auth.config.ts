import type { NextAuthConfig } from 'next-auth'
import { SESSION_MAX_AGE_SECONDS } from '@/lib/auth/token'

/**
 * Edge-safe shared Auth.js options (no DB, no bcrypt). The full Node configuration lives in
 * auth.ts. Middleware does NOT use Auth.js: it is navigation-only (see middleware.ts).
 */
export const authConfig = {
  pages: { signIn: '/login', error: '/login' },
  session: {
    strategy: 'jwt',
    // Cookie/JWT lifetime. The absolute 8 h limit since authentication is enforced separately
    // (token.authTime) because Auth.js re-issues JWTs on activity.
    maxAge: SESSION_MAX_AGE_SECONDS,
    updateAge: 15 * 60,
  },
  callbacks: {
    // Never redirect outside our own origin.
    redirect({ url, baseUrl }) {
      if (url.startsWith('/') && !url.startsWith('//')) return `${baseUrl}${url}`
      try {
        if (new URL(url).origin === baseUrl) return url
      } catch {
        /* fall through */
      }
      return baseUrl
    },
  },
  providers: [],
} satisfies NextAuthConfig
