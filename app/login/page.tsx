import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSessionUserId } from '@/lib/auth/session'
import { AuthCard, TextLink } from '@/app/ui'
import LoginForm from './login-form'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Iniciar sesión · Diario de crisis' }

export default async function LoginPage() {
  if (await getSessionUserId()) redirect('/crisis')
  return (
    <AuthCard
      title="Iniciar sesión"
      footer={
        <>
          ¿No tienes cuenta? <TextLink href="/sign-up">Crear cuenta</TextLink>
        </>
      }
    >
      <LoginForm />
    </AuthCard>
  )
}
