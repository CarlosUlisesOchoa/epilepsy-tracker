'use client'

import { signOut } from 'next-auth/react'
import { useState } from 'react'

/** POST /api/auth/signout with Auth.js' CSRF token; the server bumps the session version. */
export default function LogoutButton() {
  const [pending, setPending] = useState(false)
  return (
    <button
      type="button"
      disabled={pending}
      onClick={async () => {
        setPending(true)
        try {
          await signOut({ redirectTo: '/login' })
        } catch {
          setPending(false)
        }
      }}
      className="rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:bg-bg disabled:opacity-60"
    >
      {pending ? 'Cerrando sesión…' : 'Cerrar sesión'}
    </button>
  )
}
