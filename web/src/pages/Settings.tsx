import { useState, type ReactNode } from 'react'
import type { Account, Bootstrap, Category, Person } from '../../../shared/types.ts'
import { api, badly, showTime, useApp, useData, useSaveOnce } from '../api.ts'
import { CategoryIcon, Icon } from '../icons.tsx'
import { Button, ErrorNote, List, Page, Row, Section, useToast } from '../ui.tsx'
import { EditSheet, type Edit } from './settings/EditSheet.tsx'

type Call = { path: string; method: string; body?: object }

/** Undo for something with a name: only while it is still as it was saved. */
async function putBack(path: string, find: (b: Bootstrap) => object | undefined, saved: object, before: object) {
  const now = find(await api<Bootstrap>('/bootstrap')) as Record<string, unknown> | undefined
  if (!now || Object.entries(saved).some(([k, v]) => now[k] !== v)) throw new Error('This was changed again since, so nothing was undone.')
  return api(path, 'PUT', before)
}

export function Settings() {
  const app = useApp()
  const toast = useToast()
  const save = useSaveOnce((c: Call) => api<{ group?: string | null }>(c.path, c.method, c.body), c => JSON.stringify(c))
  const run = (path: string, method: string, body: object | undefined, text: string) =>
    save.mutate({ path, method, body }, { onSuccess: r => { toast({ text, group: r?.group }) }, onError: e => toast({ text: e.message, bad: badly(e) }) })
  const { data: variants } = useData<{ payee: string; n: number }[][]>('/payees/variants')
  const { data: backups } = useData<{ name: string; size: number; at: string }[]>('/backups')
  const [edit, setEdit] = useState<Edit | null>(null)
  const editAccount = (a: Account) => setEdit({ title: a.name, label: 'Account name', value: a.name, kind: a.kind, active: Boolean(a.active), done: 'Account saved', hideNote: a.active ? 'A hidden account keeps its records but is not offered for new ones.' : 'This account is hidden, so it is not offered for new records.',
    save: v => api(`/accounts/${a.id}`, 'PUT', { name: v.value, kind: v.kind, active: v.active }), undo: v => putBack(`/accounts/${a.id}`, b => b.accounts.find(x => x.id === a.id), { name: v.value, kind: v.kind, active: Number(v.active) }, { name: a.name, kind: a.kind, active: Boolean(a.active) }) })
  const editCategory = (c: Category) => setEdit({ title: c.label, label: 'Category name', value: c.label, active: Boolean(c.active), done: 'Category saved', hideNote: c.active ? 'A hidden category keeps its records but is not offered for new ones.' : 'This category is hidden, so it is not offered for new records.',
    save: v => api(`/categories/${c.id}`, 'PUT', { label: v.value, active: v.active }), undo: v => putBack(`/categories/${c.id}`, b => b.categories.find(x => x.id === c.id), { label: v.value, active: Number(v.active) }, { label: c.label, active: Boolean(c.active) }) })

  // Adding opens the same sheet as editing.
  const addAccount = (p: Person) => setEdit({ title: `Add account for ${p.name}`, label: 'Account name', value: '', kind: 'bank', add: true, done: 'Account added', save: v => api('/accounts', 'POST', { name: v.value, kind: v.kind, person_id: p.id, active: true }) })
  const addPerson = () => setEdit({ title: 'Add a second person', label: 'Name', value: '', hint: 'They start with one account, called Bank. You can rename it below.', add: true, done: 'Person added', save: v => api('/people', 'POST', { name: v.value, account: 'Bank' }) })
  const addCategory = () => setEdit({ title: 'Add category', label: 'Category name', value: '', add: true, done: 'Category added', save: v => api('/categories', 'POST', { label: v.value }) })
  const addRule = () => setEdit({ title: 'Add rule', label: 'Text to match', value: '', minLength: 2, hint: 'Part of the payee’s name, in capitals or not.', category: app.categories.find(c => c.active)?.id ?? '', add: true, done: 'Rule added', save: v => api('/rules', 'POST', { pattern: v.value, category_id: v.category }) })

  return (
    <Page title="Settings">
      <div className="max-w-[720px]">
        <Section title="People and currency">
          <List label="People and currency">
            {app.people.map(p => <Item key={p.id} name={`Person ${p.id}`} value={p.name} onClick={() => setEdit({ title: 'Change name', label: `Name of person ${p.id}`, value: p.name, hint: 'Every record stays with this person.', done: 'Name saved', save: v => api(`/people/${p.id}`, 'PUT', { name: v.value }), undo: v => putBack(`/people/${p.id}`, b => b.people.find(x => x.id === p.id), { name: v.value }, { name: p.name }) })} />)}
            {app.people.length === 1 && <Add onClick={addPerson}>Add a second person</Add>}
            <Item name="Currency symbol" value={app.currency} onClick={() => setEdit({ title: 'Change currency symbol', label: 'Currency symbol', value: app.currency, hint: 'Only the symbol changes. No amount is converted.', done: 'Currency saved', save: v => api('/settings', 'PUT', { currency: v.value }) })} />
          </List>
        </Section>
        {app.people.length > 0 && <Section title="Accounts">
          <div className="space-y-4">{app.people.map(p => <div key={p.id}><h3 className="mb-2 text-sm font-medium text-muted">{p.name}</h3>
            <List label={`Accounts of ${p.name}`}>
              {app.accounts.filter(a => a.person_id === p.id).sort((a, b) => b.active - a.active).map(a => <Item key={a.id} name={a.name} hidden={!a.active} value={a.kind === 'card' ? 'Card' : 'Bank'} onClick={() => editAccount(a)} />)}
              <Add label={`Add account for ${p.name}`} onClick={() => addAccount(p)}>Add account</Add>
            </List></div>)}</div>
        </Section>}
        <Section title="Categories">
          <List label="Categories">
            {[...app.categories].sort((a, b) => b.active - a.active).map(c => <Item key={c.id} icon={<CategoryIcon category={c} size={28} />} name={c.label} hidden={!c.active} onClick={() => editCategory(c)} />)}
            <Add onClick={addCategory}>Add category</Add>
          </List>
        </Section>
        <Section title="Category rules" note="They suggest a category for new and imported payments. Existing records do not change.">
          <List label="Category rules">
            {app.rules.map(r => <Row key={r.id} icon={<CategoryIcon category={app.category(r.category_id)} size={32} />} title={`Contains “${r.pattern}”`} note={app.category(r.category_id)?.label}
              action={<Button look="quiet" aria-label={`Remove rule ${r.pattern}`} onClick={() => run(`/rules/${r.id}`, 'DELETE', undefined, 'Rule removed')}>Remove</Button>} />)}
            <Add onClick={addRule}>Add rule</Add>
          </List>
        </Section>
        {variants && variants.length > 0 && <Section title="Tidy payee names" note={`${variants.length} ${variants.length === 1 ? 'name is' : 'names are'} spelled more than one way. Merging can be undone.`}>
          <details className="group panel"><summary className="flex min-h-12 list-none items-center gap-3 px-4 font-medium hover:bg-sunken focus-visible:outline-offset-[-3px] md:px-5 [&::-webkit-details-marker]:hidden"><span className="flex-1">See the names</span><Icon name="down" size={18} className="text-muted group-open:rotate-180" /></summary>
            <div className="border-t border-line"><List label="Names to tidy" bare>{variants.map(v => <Row key={v[0].payee} title={v[0].payee} note={`Also ${v.slice(1).map(x => `${x.payee} (${x.n})`).join(', ')}`}
              action={<Button look="quiet" aria-label={`Use “${v[0].payee}” for all`} onClick={() => run('/payees/merge', 'POST', { from: v.map(x => x.payee), to: v[0].payee }, `Merged into “${v[0].payee}”`)}>Use for all</Button>} />)}</List></div></details>
        </Section>}
        <Section title="Data and backup" note="Backups are made daily while the app runs, and before every import. They are on this computer only.">
          <List label="Data and backup">
            <Row title="Backups" note={backups ? `${backups.length} kept${backups[0] ? `, latest ${showTime(backups[0].at)}` : ''}` : ' '} action={<Button disabled={save.isPending} onClick={() => run('/backups', 'POST', {}, 'Backup made')}>Back up now</Button>} />
            <Row title="Transactions" note="A CSV file, for a spreadsheet" action={<Download href="/api/export/csv" label="Transactions (CSV)" />} />
            <Row title="Everything" note="A JSON file with all records and their history" action={<Download href="/api/export/json" label="Everything (JSON)" />} />
          </List>
          <p className="mt-3 text-sm text-muted">To restore a backup, quit Spensy and follow “Restore a backup” in the guide book.</p>
        </Section>
        <div className="mt-4 empty:hidden"><ErrorNote error={save.error} /></div>
      </div>
      {edit && <EditSheet edit={edit} onClose={() => setEdit(null)} onDone={(text, undo) => toast({ text, undo })} />}
    </Page>
  )
}

/** One setting on one line: its name, its value, and the way in. */
const Item = ({ icon, name, value, hidden, onClick }: { icon?: ReactNode; name: string; value?: string; hidden?: boolean; onClick: () => void }) => (
  <li className="row"><button type="button" onClick={onClick} className="row-main flex min-h-12 w-full items-center gap-3 py-1.5 pr-3 pl-4 text-left md:pr-4 md:pl-5">{icon}
    <span className={`min-w-0 flex-1 wrap-anywhere ${hidden ? 'text-muted' : 'font-medium'}`}>{name}</span><span className="max-w-1/2 text-right text-muted wrap-anywhere">{[hidden && 'Hidden', value].filter(Boolean).join(' · ')}</span><Icon name="right" size={18} className="text-muted" /></button></li>
)
/** The last line of a list that can grow. */
const Add = ({ label, onClick, children }: { label?: string; onClick: () => void; children: ReactNode }) => (
  <li><button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 text-left font-medium text-accent hover:bg-sunken focus-visible:outline-offset-[-3px] md:px-5" aria-label={label} onClick={onClick}><Icon name="plus" size={18} />{children}</button></li>
)
const Download = ({ href, label }: { href: string; label: string }) => (
  <a href={href} download aria-label={`Download ${label}`} className="control inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-surface pr-3.5 pl-2.5 font-medium hover:bg-sunken"><Icon name="download" size={18} />Download</a>
)
