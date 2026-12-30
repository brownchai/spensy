import { useEffect, useState } from 'react'
import { api, useSaveOnce } from '../api.ts'
import { Button, ErrorNote, Field } from '../ui.tsx'

/** The first page of a new copy: who is it for? Shown until there is a person. */
export function Welcome() {
  const [v, setV] = useState({ one: '', oneAccount: '', two: '', twoAccount: '' })
  const set = (part: Partial<typeof v>) => setV({ ...v, ...part })
  const second = Boolean(v.two.trim())
  const save = useSaveOnce(() => api('/setup', 'POST', { people: [{ name: v.one, account: v.oneAccount }, ...(second ? [{ name: v.two, account: v.twoAccount }] : [])] }))
  useEffect(() => { document.title = 'Welcome · Spensy' }, [])
  return (
    <main className="mx-auto max-w-[520px] px-4 py-10 md:py-16">
      <img src="/icon.svg" alt="" width="48" height="48" className="mb-4" />
      <h1>Welcome to Spensy</h1>
      <p className="mt-2 mb-6 text-muted">See where the money goes, for you or for the two of you. Your records stay on this computer.</p>
      <form className="panel space-y-4 p-5" onSubmit={e => { e.preventDefault(); save.mutate(undefined) }}>
        <Field label="Your name"><input className="field" autoFocus required maxLength={100} value={v.one} onChange={e => set({ one: e.target.value })} /></Field>
        <Field label="Your main bank account" hint="Any name you like. You can add more accounts and cards later."><input className="field" required maxLength={100} placeholder="HDFC Bank" value={v.oneAccount} onChange={e => set({ oneAccount: e.target.value })} /></Field>
        <Field label="Second person (optional)" hint="Someone you share money with. You can add them later too."><input className="field" maxLength={100} value={v.two} onChange={e => set({ two: e.target.value })} /></Field>
        {second && <Field label={`Main bank account of ${v.two.trim()}`}><input className="field" required maxLength={100} placeholder="SBI" value={v.twoAccount} onChange={e => set({ twoAccount: e.target.value })} /></Field>}
        <ErrorNote error={save.error} />
        <Button look="main" type="submit" disabled={save.isPending}>Start</Button>
      </form>
    </main>
  )
}
