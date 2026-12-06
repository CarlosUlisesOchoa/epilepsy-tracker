'use client'

import { useState } from 'react'
import { TextLink, inputClass, labelClass, primaryButtonClass } from '@/app/ui'

const MIN_CHARS = 15
const MAX_BYTES = 72

function clientPasswordError(password: string): string | null {
  if ([...password].length < MIN_CHARS) return `La contraseña debe tener al menos ${MIN_CHARS} caracteres.`
  if (new TextEncoder().encode(password).length > MAX_BYTES) {
    return `La contraseña no puede superar ${MAX_BYTES} bytes (los acentos y emojis ocupan más de uno).`
  }
  return null
}

export default function SignUpForm() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '')
    const password = String(form.get('password') ?? '') // never trimmed
    const localError = !email.trim() ? 'Introduce un correo electrónico.' : clientPasswordError(password)
    if (localError) {
      setError(localError)
      return
    }
    setPending(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const data = (await res.json().catch(() => null)) as { message?: string; error?: { message?: string } } | null
      if (res.ok) {
        setDone(data?.message ?? 'Puedes intentar iniciar sesión con tus credenciales')
      } else {
        setError(data?.error?.message ?? 'No se pudo crear la cuenta. Inténtalo de nuevo.')
      }
    } catch {
      setError('No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.')
    }
    setPending(false)
  }

  if (done) {
    return (
      <div role="status" className="space-y-4">
        <p className="text-base">{done}</p>
        <p>
          <TextLink href="/login">Ir a Iniciar sesión</TextLink>
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <div>
        <label htmlFor="email" className={labelClass}>
          Correo electrónico
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} className={inputClass} />
      </div>
      <div>
        <label htmlFor="password" className={labelClass}>
          Contraseña
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          aria-describedby="password-hint"
          className={inputClass}
        />
        <p id="password-hint" className="mt-1 text-sm text-muted">
          Mínimo 15 caracteres. Puedes usar espacios y pegar una frase.
        </p>
      </div>
      <p role="alert" className="min-h-5 text-sm font-medium text-danger">
        {error}
      </p>
      <button type="submit" disabled={pending} aria-busy={pending} className={primaryButtonClass}>
        {pending ? 'Creando cuenta…' : 'Crear cuenta'}
      </button>
    </form>
  )
}
