'use client'

import { useState } from 'react'

const LOGOUT_ERROR = 'No se pudo cerrar la sesión. Inténtalo de nuevo.'

/**
 * POST /api/auth/signout with Auth.js' CSRF token (the browser also sends Origin, which the
 * server checks). The server revokes every session (session_version++) before clearing the
 * cookie; if that fails it answers 500 and we stay here showing the error instead of
 * pretending the logout worked.
 */
export default function LogoutButton() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function logout() {
    setPending(true)
    setError(null)
    try {
      const csrf = await fetch('/api/auth/csrf', { cache: 'no-store' })
      const { csrfToken } = (await csrf.json()) as { csrfToken: string }
      const res = await fetch('/api/auth/signout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1' },
        body: new URLSearchParams({ csrfToken, callbackUrl: '/login' }),
      })
      if (!res.ok) throw new Error('logout failed')
      window.location.assign('/login')
      return
    } catch {
      setError(LOGOUT_ERROR)
    }
    setPending(false)
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={logout}
        className="rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:bg-bg disabled:opacity-60"
      >
        {pending ? 'Cerrando sesión…' : 'Cerrar sesión'}
      </button>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
