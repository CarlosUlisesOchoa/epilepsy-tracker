'use client'

import { signIn } from 'next-auth/react'
import { useState } from 'react'
import { inputClass, labelClass, primaryButtonClass } from '@/app/ui'

const INVALID = 'Correo o contraseña incorrectos'
const UNAVAILABLE = 'El servicio no está disponible en este momento. Inténtalo de nuevo en unos minutos.'
const RATE_LIMITED = 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'
const NETWORK = 'No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.'

export default function LoginForm() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    setPending(true)
    setError(null)
    try {
      const res = await signIn('credentials', {
        email: String(form.get('email') ?? ''),
        password: String(form.get('password') ?? ''),
        redirect: false,
      })
      if (res?.ok && !res.error) {
        window.location.assign('/crisis')
        return
      }
      if (res?.status === 429) setError(RATE_LIMITED)
      else if (res && res.status >= 500) setError(UNAVAILABLE)
      else setError(INVALID)
    } catch {
      setError(NETWORK)
    }
    setPending(false)
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-describedby={error ? 'login-error' : undefined}>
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
        <input id="password" name="password" type="password" autoComplete="current-password" required className={inputClass} />
      </div>
      <p id="login-error" role="alert" className="min-h-5 text-sm font-medium text-danger">
        {error}
      </p>
      <button type="submit" disabled={pending} aria-busy={pending} className={primaryButtonClass}>
        {pending ? 'Iniciando sesión…' : 'Iniciar sesión'}
      </button>
    </form>
  )
}
