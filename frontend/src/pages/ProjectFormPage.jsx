// Create or edit a project. Nothing on this form is compulsory.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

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
  ['letter_no_format', 'Letter number pattern', 'e.g. GSAE/SS/{seq}  ({seq} becomes 001, 002…; {year} the year)'],
];

const CONTRACT_FIELDS = [
  ['contract_price', 'Contract price (Rs.)', 'e.g. 3,43,20,28,332.00'],
  ['construction_months', 'Construction period (months)'],
  ['defect_liability_months', 'Defect liability period (months)'],
  ['retention_percent', 'Retention money (%)'],
];

const PARTIES = [
  ['authority', 'Authority (Client)'],
  ['contractor', 'Contractor'],
  ['ae_firm', 'Our firm (Authority Engineer)'],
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
  const [form, setForm] = useState(projectId ? null : emptyForm());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (projectId) api(`/projects/${projectId}`).then((p) => setForm(toForm(p))).catch(setError);
  }, [projectId]);

  if (!form) return error ? <ErrorMessage error={error} /> : <p className="muted">Loading…</p>;

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const setParty = (type, key) => (e) =>
    setForm({ ...form, parties: { ...form.parties, [type]: { ...form.parties[type], [key]: e.target.value } } });
  const setDate = (rowKey, key) => (e) =>
    setForm({ ...form, dates: { ...form.dates, [rowKey]: { ...form.dates[rowKey], [key]: e.target.value } } });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = projectId
        ? await api(`/projects/${projectId}`, { method: 'PATCH', body: toBody(form) })
        : await api('/projects', { method: 'POST', body: toBody(form) });
      navigate(`/projects/${saved.id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
      window.scrollTo(0, 0);
    }
  }

  const field = ([key, label, placeholder, kind], value, onChange) => (
    <label key={key}>
      {label}
      {kind === 'textarea'
        ? <textarea value={value} onChange={onChange} placeholder={placeholder} rows={3} />
        : <input value={value} onChange={onChange} placeholder={placeholder} />}
    </label>
  );

  return (
    <form onSubmit={submit} className="project-form">
      <div className="page-head">
        <h1>{projectId ? 'Edit project' : 'New project'}</h1>
        <span className="muted">Every field is optional. Fill in what you have; add the rest later.</span>
      </div>
      <ErrorMessage error={error} />

      <fieldset>
        <legend>Project</legend>
        <div className="grid">{PROJECT_FIELDS.map((f) => field(f, form[f[0]], set(f[0])))}</div>
      </fieldset>

      <fieldset>
        <legend>Contract</legend>
        <div className="grid">{CONTRACT_FIELDS.map((f) => field(f, form[f[0]], set(f[0])))}</div>
      </fieldset>

      {PARTIES.map(([type, title]) => (
        <fieldset key={type}>
          <legend>{title}</legend>
          <div className="grid">{PARTY_FIELDS.map((f) => field(f, form.parties[type][f[0]], setParty(type, f[0])))}</div>
        </fieldset>
      ))}

      <fieldset>
        <legend>Key dates and references</legend>
        <table className="dates">
          <thead><tr><th></th><th>Date</th><th>Letter / reference no.</th></tr></thead>
          <tbody>
            {DATE_ROWS.map(([a, k, label]) => {
              const key = `${a}.${k}`;
              return (
                <tr key={key}>
                  <td>{label}</td>
                  <td><input type="date" value={form.dates[key].date} onChange={setDate(key, 'date')} /></td>
                  <td><input value={form.dates[key].reference_no} onChange={setDate(key, 'reference_no')} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </fieldset>

      <div className="actions">
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save project'}</button>
        <Link to={projectId ? `/projects/${projectId}` : '/'}>Cancel</Link>
      </div>
    </form>
  );
}
