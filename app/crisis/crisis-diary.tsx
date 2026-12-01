'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { inputClass, labelClass } from '@/app/ui'

type CrisisItem = {
  id: string
  occurredAt: string
  possibleTrigger: string | null
  rescueMedication: string | null
  seizureType: string | null
  notes: string | null
}

type Fields = { possibleTrigger: string; rescueMedication: string; seizureType: string; notes: string }

const EMPTY: Fields = { possibleTrigger: '', rescueMedication: '', seizureType: '', notes: '' }

const FIELD_DEFS: { name: keyof Fields; label: string; max: number; multiline?: boolean }[] = [
  { name: 'possibleTrigger', label: 'Posible detonante', max: 200 },
  { name: 'rescueMedication', label: 'Medicamento de rescate', max: 200 },
  { name: 'seizureType', label: 'Tipo de convulsión', max: 100 },
  { name: 'notes', label: 'Notas adicionales', max: 2000, multiline: true },
]

const SAVE_ERROR = 'No se pudo guardar la crisis. Revisa tu conexión e inténtalo de nuevo.'
const LOAD_ERROR = 'No se pudieron cargar tus registros. Recarga la página para intentarlo de nuevo.'

function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const dateFormatter = new Intl.DateTimeFormat('es', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'short',
})

function Cell({ value }: { value: string | null }) {
  return value ? <span className="whitespace-pre-wrap break-words">{value}</span> : (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">Sin dato</span>
    </>
  )
}

export default function CrisisDiary() {
  const [fields, setFields] = useState<Fields>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [items, setItems] = useState<CrisisItem[] | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [timeZone, setTimeZone] = useState('')
  // Idempotency key of the action in flight / whose response was lost, with its exact payload.
  const pending = useRef<{ requestId: string; payload: string } | null>(null)
  const inFlight = useRef(false)

  const fetchPage = useCallback(async (cursor: string | null) => {
    const res = await fetch(cursor ? `/api/crisis?cursor=${encodeURIComponent(cursor)}` : '/api/crisis', {
      cache: 'no-store',
    })
    if (res.status === 401) {
      window.location.assign('/login')
      return null
    }
    if (!res.ok) throw new Error('load failed')
    return (await res.json()) as { items: CrisisItem[]; nextCursor: string | null }
  }, [])

  const reload = useCallback(async () => {
    try {
      const page = await fetchPage(null)
      if (!page) return
      setItems(page.items)
      setNextCursor(page.nextCursor)
      setLoadError(null)
    } catch {
      setLoadError(LOAD_ERROR)
    }
  }, [fetchPage])

  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    void reload()
  }, [reload])

  async function loadMore() {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const page = await fetchPage(nextCursor)
      if (page) {
        setItems((prev) => [...(prev ?? []), ...page.items])
        setNextCursor(page.nextCursor)
      }
    } catch {
      setLoadError(LOAD_ERROR)
    }
    setLoadingMore(false)
  }

  async function save() {
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setStatus('Guardando…')
    setSaveError(null)

    const payload = JSON.stringify(fields)
    // Reuse the key only to retry the very same action (lost response); new details → new key.
    if (!pending.current || pending.current.payload !== payload) {
      pending.current = { requestId: newRequestId(), payload }
    }
    const { requestId } = pending.current

    try {
      const res = await fetch('/api/crisis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, ...fields }),
      })
      if (res.status === 201 || res.status === 200) {
        pending.current = null
        setFields(EMPTY)
        setStatus('Crisis registrada')
        await reload()
      } else if (res.status === 401) {
        window.location.assign('/login')
      } else {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
        if (res.status === 400 || res.status === 409 || res.status === 413) pending.current = null
        setStatus('')
        setSaveError(res.status >= 500 ? SAVE_ERROR : (data?.error?.message ?? SAVE_ERROR))
      }
    } catch {
      // Response lost: keep the form and the key so a retry cannot create a duplicate.
      setStatus('')
      setSaveError(SAVE_ERROR)
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <main className="min-w-0">
      <h1 className="sr-only">Mis crisis</h1>
      <section aria-labelledby="register-heading" className="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-6">
        <h2 id="register-heading" className="sr-only">
          Registrar una crisis
        </h2>
        <details className="mb-5 group">
          <summary className="cursor-pointer select-none rounded-md py-1 text-base font-medium text-primary">
            Añadir detalles
            <span className="ml-1 text-sm font-normal text-muted">(opcional)</span>
          </summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {FIELD_DEFS.map((f) => (
              <div key={f.name} className={f.multiline ? 'sm:col-span-2' : undefined}>
                <label htmlFor={f.name} className={labelClass}>
                  {f.label}
                </label>
                {f.multiline ? (
                  <textarea
                    id={f.name}
                    name={f.name}
                    rows={3}
                    maxLength={f.max}
                    value={fields[f.name]}
                    onChange={(e) => setFields((prev) => ({ ...prev, [f.name]: e.target.value }))}
                    className={inputClass}
                  />
                ) : (
                  <input
                    id={f.name}
                    name={f.name}
                    type="text"
                    maxLength={f.max}
                    autoComplete="off"
                    value={fields[f.name]}
                    onChange={(e) => setFields((prev) => ({ ...prev, [f.name]: e.target.value }))}
                    className={inputClass}
                  />
                )}
              </div>
            ))}
          </div>
        </details>

        <button
          type="button"
          onClick={save}
          disabled={saving}
          aria-busy={saving}
          className="w-full rounded-xl bg-primary px-6 py-5 text-xl font-bold text-white shadow hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60 dark:text-black"
        >
          Registrar crisis ahora
        </button>

        <div role="status" aria-live="polite" className="mt-3 min-h-6 text-center text-base font-semibold text-success">
          {status}
        </div>
        <div role="alert" className="min-h-0 text-center text-base font-medium text-danger">
          {saveError}
        </div>
      </section>

      <section aria-labelledby="history-heading" className="mt-8 min-w-0">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="history-heading" className="text-xl font-bold">
            Registros
          </h2>
          {timeZone && <p className="text-sm text-muted">Horas en tu zona horaria: {timeZone}</p>}
        </div>

        {loadError && (
          <p role="alert" className="mb-3 text-danger">
            {loadError}
          </p>
        )}

        {items === null && !loadError && <p className="text-muted">Cargando…</p>}

        {items !== null && items.length === 0 && <p>Aún no has registrado crisis</p>}

        {items !== null && items.length > 0 && (
          <div
            role="region"
            aria-label="Tabla de crisis registradas"
            tabIndex={0}
            // `relative` makes this scroll box the containing block of the absolutely positioned
            // sr-only caption/cell texts; without it they are laid out against the page and
            // widen it on mobile (page overflowed to 644 px on a 412 px Pixel 7).
            className="relative w-full min-w-0 max-w-full overflow-x-auto rounded-xl border border-border bg-surface"
          >
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <caption className="sr-only">Crisis registradas, de la más reciente a la más antigua</caption>
              <thead className="bg-bg">
                <tr>
                  {['Fecha y hora', 'Posible detonante', 'Medicamento de rescate', 'Tipo de convulsión', 'Notas adicionales'].map(
                    (h) => (
                      <th key={h} scope="col" className="border-b border-border px-3 py-2 font-semibold">
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-border last:border-b-0 align-top">
                    <td className="whitespace-nowrap px-3 py-2">
                      <time dateTime={item.occurredAt}>{dateFormatter.format(new Date(item.occurredAt))}</time>
                    </td>
                    <td className="px-3 py-2">
                      <Cell value={item.possibleTrigger} />
                    </td>
                    <td className="px-3 py-2">
                      <Cell value={item.rescueMedication} />
                    </td>
                    <td className="px-3 py-2">
                      <Cell value={item.seizureType} />
                    </td>
                    <td className="max-w-xs px-3 py-2">
                      <Cell value={item.notes} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor && (
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="mt-4 rounded-lg border border-border bg-surface px-4 py-2 font-medium hover:bg-bg disabled:opacity-60"
          >
            {loadingMore ? 'Cargando…' : 'Ver más'}
          </button>
        )}
      </section>
    </main>
  )
}
