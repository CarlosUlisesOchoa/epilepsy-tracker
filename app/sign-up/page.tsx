import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSessionUserId } from '@/lib/auth/session'
import { AuthCard, TextLink } from '@/app/ui'
import SignUpForm from './sign-up-form'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Crear cuenta · Diario de crisis' }

export default async function SignUpPage() {
  if (await getSessionUserId()) redirect('/crisis')
  return (
    <AuthCard
      title="Crear cuenta"
      footer={
        <>
          ¿Ya tienes cuenta? <TextLink href="/login">Iniciar sesión</TextLink>
        </>
      }
    >
      <SignUpForm />
    </AuthCard>
  )
}
