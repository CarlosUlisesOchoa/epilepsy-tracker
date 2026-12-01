import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSessionUserId } from '@/lib/auth/session'
import CrisisDiary from './crisis-diary'
import LogoutButton from './logout-button'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Mis crisis · Diario de crisis' }

export default async function CrisisPage() {
  if (!(await getSessionUserId())) redirect('/login')
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-4">
        <p className="text-lg font-bold">Diario de crisis</p>
        <LogoutButton />
      </header>
      <CrisisDiary />
    </div>
  )
}
