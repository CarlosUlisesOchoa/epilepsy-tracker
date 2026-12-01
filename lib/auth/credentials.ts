import 'server-only'
import { z } from 'zod'
import { DUMMY_HASH, verifyPassword } from '@/lib/auth/password'
import { findCredentialsByEmail } from '@/lib/auth/users'
import { EMAIL_MAX_LENGTH, PASSWORD_MAX_BYTES, normalizeEmail, utf8ByteLength } from '@/lib/validation/auth'

// Login accepts any non-empty password up to the bcrypt limit; the signup policy is not
// re-checked here (it would only leak which rule failed).
const loginSchema = z.object({
  email: z.string().transform(normalizeEmail).pipe(z.string().min(1).max(EMAIL_MAX_LENGTH)),
  password: z.string().min(1).refine((v) => utf8ByteLength(v) <= PASSWORD_MAX_BYTES),
})

export type AuthenticatedUser = { id: string; sessionVersion: number }

/**
 * Framework-free core of the Credentials provider. Always performs one bcrypt comparison
 * (against a dummy hash of the same cost when the email is unknown) so the response does not
 * reveal whether the account exists. Malformed input returns null without bcrypt: its shape
 * does not depend on account existence.
 */
export async function checkCredentials(credentials: unknown): Promise<AuthenticatedUser | null> {
  const parsed = loginSchema.safeParse(credentials)
  if (!parsed.success) return null
  const { email, password } = parsed.data
  const user = await findCredentialsByEmail(email)
  if (!user) {
    await verifyPassword(password, DUMMY_HASH)
    return null
  }
  if (!(await verifyPassword(password, user.password_hash))) return null
  return { id: user.id, sessionVersion: user.session_version }
}
