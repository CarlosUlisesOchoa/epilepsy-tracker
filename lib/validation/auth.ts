import { z } from 'zod'

export const EMAIL_MAX_LENGTH = 254
export const PASSWORD_MIN_CHARS = 15
/** bcrypt only uses the first 72 bytes; longer passwords are rejected, never truncated. */
export const PASSWORD_MAX_BYTES = 72

/** Canonical form stored in users.email: trimmed and lowercased. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

/** Length in Unicode code points (what PostgreSQL char_length counts). */
export function codePointLength(value: string): number {
  return Array.from(value).length
}

// ASCII-only email shape (Zod's default pattern) so JS toLowerCase and PostgreSQL lower() agree.
export const emailSchema = z
  .string({ error: 'Introduce un correo electrónico.' })
  .transform(normalizeEmail)
  .pipe(
    z
      .string()
      .min(1, 'Introduce un correo electrónico.')
      .max(EMAIL_MAX_LENGTH, `El correo no puede superar ${EMAIL_MAX_LENGTH} caracteres.`)
      .pipe(z.email({ error: 'Introduce un correo electrónico válido.' })),
  )

/** Password is validated as-is: spaces allowed, never trimmed or truncated. */
export const passwordSchema = z
  .string({ error: 'Introduce una contraseña.' })
  .refine((v) => codePointLength(v) >= PASSWORD_MIN_CHARS, {
    message: `La contraseña debe tener al menos ${PASSWORD_MIN_CHARS} caracteres.`,
  })
  .refine((v) => utf8ByteLength(v) <= PASSWORD_MAX_BYTES, {
    message: `La contraseña no puede superar ${PASSWORD_MAX_BYTES} bytes (los acentos y emojis ocupan más de uno).`,
  })
  .refine((v) => !v.includes('\u0000'), { message: 'La contraseña contiene caracteres no válidos.' })

export const signUpSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
})

export type SignUpInput = z.infer<typeof signUpSchema>
