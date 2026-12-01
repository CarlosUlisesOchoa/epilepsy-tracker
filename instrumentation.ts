export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { enforceConfigAtBoot } = await import('./lib/config')
    enforceConfigAtBoot()
  }
}
