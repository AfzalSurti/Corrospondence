// Create or edit a project. Nothing on this form is compulsory.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ConnectMail, MailAccounts, removeQuestion } from '../components/ConnectMail.jsx';
import { Icon, Loading, Modal, PageHead, useDialogs } from '../components/ui.jsx';
import { clearDraft, readDraft, useApi, useKeepDraft, useProject, useUnsavedWarning } from '../hooks.js';

const PROJECT_FIELDS = [
  ['code', 'Project code', 'e.g. GSAE2601R'],
  ['name', 'Project name', 'Short name, e.g. Sidhi–Singrauli'],
  ['name_of_work', 'Name of work', 'Full name of work as in the agreement', 'textarea'],
  ['nh_no', 'NH number', 'e.g. NH-39 (Old NH-75E)'],
  ['state', 'State'],
  ['chainage_from', 'Chainage from', 'e.g. 82+400'],
  ['chainage_to', 'Chainage to', 'e.g. 187+990'],
  ['length_km', 'Length (km)', 'e.g. 105.59'],
  ['contract_type', 'Contract type', 'e.g. Item Rate'],
  ['letter_no_format', 'Letter number pattern ({seq} = 001, 002…; {year} = year)', 'e.g. GSAE/SS/{seq}'],
];

const CONTRACT_FIELDS = [
  ['contract_price', 'Contract price (Rs.)', 'e.g. 3,43,20,28,332.00'],
  ['construction_months', 'Construction period (months)'],
  ['defect_liability_months', 'Defect liability period (months)'],
  ['retention_percent', 'Retention money (%)'],
];

const PARTIES = [
  ['authority', 'Authority (Client)', 'Used to address letters.'],
  ['contractor', 'Contractor', 'Used to address letters.'],
  ['ae_firm', 'Our firm (Authority Engineer)', 'The signatory appears at the end of each letter.'],
];

const PARTY_FIELDS = [
  ['name', 'Name'],
  ['addresses', 'Address(es)', '', 'textarea'],
  ['email', 'Email(s)'],
  ['contact_person', 'Contact person / signatory'],
  ['designation', 'Designation'],
];

const DATE_ROWS = [
  ['client_contractor', 'loa', 'Contractor – Letter of Acceptance'],
  ['client_contractor', 'agreement', 'Contractor – Contract Agreement'],
  ['client_contractor', 'commencement', 'Contractor – Commencement'],
  ['client_ae', 'loa', 'Authority Engineer – Letter of Award'],
  ['client_ae', 'agreement', 'Authority Engineer – Contract Agreement'],
  ['client_ae', 'commencement', 'Authority Engineer – Commencement'],
];

const emptyForm = () => ({
  ...Object.fromEntries([...PROJECT_FIELDS, ...CONTRACT_FIELDS].map(([k]) => [k, ''])),
  parties: Object.fromEntries(PARTIES.map(([type]) => [type, Object.fromEntries(PARTY_FIELDS.map(([k]) => [k, '']))])),
  dates: Object.fromEntries(DATE_ROWS.map(([a, k]) => [`${a}.${k}`, { date: '', reference_no: '' }])),
});

// Turns a project from the API into form values ('' instead of null).
function toForm(project) {
  const form = emptyForm();
  for (const key of Object.keys(form)) {
    if (key !== 'parties' && key !== 'dates') form[key] = project[key] ?? '';
  }
  for (const [type] of PARTIES) {
    for (const [k] of PARTY_FIELDS) form.parties[type][k] = project.parties?.[type]?.[k] ?? '';
  }
  for (const d of project.dates ?? []) {
    form.dates[`${d.agreement_type}.${d.kind}`] = { date: d.date ?? '', reference_no: d.reference_no ?? '' };
  }
  return form;
}

function toBody(form) {
  const { parties, dates, ...fields } = form;
  return {
    ...fields,
    parties,
    dates: Object.entries(dates).map(([key, v]) => {
      const [agreement_type, kind] = key.split('.');
      return { agreement_type, kind, ...v };
    }),
  };
}

export function ProjectFormPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const [, reloadProject] = useProject();
  const { confirm, toast } = useDialogs();
  const draftName = `project-${projectId ?? 'new'}`;
  const [base, setBase] = useState(projectId ? undefined : 'new'); // the saved values, as text
  const [form, setForm] = useState(projectId ? null : () => readDraft(draftName, 'new') ?? emptyForm());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Gmail accounts. On an existing project they are added at once. For a new project they wait in
  // newMail until it is created; with their app passwords, so never in the kept draft.
  const [mail, reloadMail, mailError] = useApi(projectId ? `/projects/${projectId}/mail` : '/mail-accounts');
  const [newMail, setNewMail] = useState([]); // { email, body }
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    api(`/projects/${projectId}`).then((p) => {
      const saved = JSON.stringify(toForm(p));
      const draft = readDraft(draftName, saved);
      setBase(saved);
      setForm(draft ?? toForm(p));
      if (draft) toast('Your unsaved changes are back');
    }).catch(setError);
  }, [projectId, draftName, toast]);
  const changed = Boolean(form) && JSON.stringify(form) !== (projectId ? base : JSON.stringify(emptyForm()));
  useKeepDraft(draftName, base, form, changed);
  useUnsavedWarning((changed || newMail.length > 0) && !busy);

  if (!form) return error ? <ErrorMessage error={error} /> : <Loading />;

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const setParty = (type, key) => (e) =>
    setForm({ ...form, parties: { ...form.parties, [type]: { ...form.parties[type], [key]: e.target.value } } });
  const setDate = (rowKey, key) => (e) =>
    setForm({ ...form, dates: { ...form.dates, [rowKey]: { ...form.dates[rowKey], [key]: e.target.value } } });

  // After saving, Back must not return to the finished form.
  function leave(to) {
    if (projectId && window.history.state?.idx > 0) navigate(-1);
    else navigate(to, { replace: true });
  }

  async function connectMail(body, email) {
    let result;
    if (projectId) {
      result = await api(`/projects/${projectId}/mail/accounts`, { method: 'POST', body });
      reloadMail();
    } else {
      if (body.app_password && newMail.some((m) => m.email === email)) throw new Error('This account is already in the list');
      if (body.app_password) result = await api('/mail-accounts/check', { method: 'POST', body });
      setNewMail((list) => [...list, { email, body }]);
    }
    setAdding(false);
    return result;
  }
  async function removeMail(a) {
    if (!projectId) return setNewMail((list) => list.filter((m) => m.email !== a.email));
    if (!(await confirm(removeQuestion(a.email)))) return undefined;
    await api(`/projects/${projectId}/mail/accounts/${a.id}`, { method: 'DELETE' }).catch(setError);
    return reloadMail();
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = projectId
        ? await api(`/projects/${projectId}`, { method: 'PATCH', body: toBody(form) })
        : await api('/projects', { method: 'POST', body: toBody(form) });
      clearDraft(draftName);
      const missed = [];
      for (const m of newMail) {
        await api(`/projects/${saved.id}/mail/accounts`, { method: 'POST', body: m.body }).catch(() => missed.push(m.email));
      }
      reloadProject();
      if (missed.length) toast(`The project is saved, but ${missed.join(', ')} could not be connected. Add it again here.`);
      leave(`/projects/${saved.id}${missed.length ? '/mail' : ''}`);
    } catch (err) {
      setError(err);
      setBusy(false);
      window.scrollTo(0, 0);
    }
  }

  const field = ([key, label, placeholder, kind], value, onChange) => (
    <label key={key} className={kind === 'textarea' ? 'span' : ''}>
      {label}
      {kind === 'textarea'
        ? <textarea value={value} onChange={onChange} placeholder={placeholder} rows={3} />
        : <input value={value} onChange={onChange} placeholder={placeholder} />}
    </label>
  );
  const section = (key, title, hint, children) => (
    <section key={key} className="card form-section">
      <div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>
      <div>{children}</div>
    </section>
  );

  const accounts = projectId ? mail?.accounts ?? [] : newMail;
  return (
    <>
    <form onSubmit={submit}>
      <PageHead
        title={projectId ? 'Edit project' : 'New project'}
        intro="Every field is optional. Fill in what you have and add the rest later."
        back={projectId ? { to: `/projects/${projectId}`, label: 'Project overview' } : { to: '/', label: 'Projects' }}
      />
      <ErrorMessage error={error} />
      {section('project', 'Project', 'The name and code appear in the project list.',
        <div className="grid">{PROJECT_FIELDS.map((f) => field(f, form[f[0]], set(f[0])))}</div>)}
      {section('mail', 'Gmail', 'Received letters are brought in from these accounts, and replies are sent from them. You can add more than one.',
        <div className="stack">
          <ErrorMessage error={mailError} />
          {accounts.length > 0 ? <MailAccounts accounts={accounts} onRemove={removeMail} /> : <p className="muted">No Gmail account yet.</p>}
          <div className="actions">
            <button type="button" className="secondary" disabled={!mail} onClick={() => setAdding(true)}><Icon name="plus" />{accounts.length ? 'Add another Gmail account' : 'Add Gmail account'}</button>
          </div>
          {!projectId && accounts.length > 0 && <p className="hint">Connected when you press “Create project”.</p>}
        </div>)}
      {section('contract', 'Contract', 'Main figures from the contractor agreement.',
        <div className="grid">{CONTRACT_FIELDS.map((f) => field(f, form[f[0]], set(f[0])))}</div>)}
      {PARTIES.map(([type, title, hint]) => section(type, title, hint,
        <div className="grid">{PARTY_FIELDS.map((f) => field(f, form.parties[type][f[0]], setParty(type, f[0])))}</div>))}
      {section('dates', 'Key dates', 'Dates and reference numbers of the main documents.',
        <div className="stack">
          {DATE_ROWS.map(([a, k, label]) => {
            const key = `${a}.${k}`;
            return (
              <div key={key} className="date-row">
                <span>{label}</span>
                <label>Date<input type="date" aria-label={`${label}: date`} value={form.dates[key].date} onChange={setDate(key, 'date')} /></label>
                <label>Reference no.<input aria-label={`${label}: reference number`} value={form.dates[key].reference_no} onChange={setDate(key, 'reference_no')} /></label>
              </div>
            );
          })}
        </div>)}
      <div className="save-bar">
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : projectId ? 'Save changes' : 'Create project'}</button>
        <button type="button" className="secondary" onClick={() => { clearDraft(draftName); leave(projectId ? `/projects/${projectId}` : '/'); }}>Cancel</button>
      </div>
    </form>
    {adding && (
      <Modal wide title="Add a Gmail account" onClose={() => setAdding(false)}>
        <ConnectMail state={{ ...mail, accounts }} connect={connectMail} onCancel={() => setAdding(false)} />
      </Modal>
    )}
    </>
  );
}
