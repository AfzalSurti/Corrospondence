// Admin: add people, change their role, reset passwords, deactivate accounts.
import { useCallback, useEffect, useState } from 'react';
import { api, formatDateTime } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Icon, Loading, Menu, Modal, PageHead, useDialogs } from '../components/ui.jsx';

export function AdminUsersPage() {
  const { user: me } = useAuth();
  const { confirm, toast } = useDialogs();
  const [users, setUsers] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);

  const reload = useCallback(() => api('/admin/users').then(setUsers).catch(setError), []);
  useEffect(() => {
    reload();
  }, [reload]);

  async function update(u, body, message) {
    setError(null);
    try {
      await api(`/admin/users/${u.id}`, { method: 'PATCH', body });
      toast(message);
      reload();
    } catch (err) {
      setError(err);
    }
  }

  async function resetPassword(u) {
    const password = await confirm({
      title: `New password for ${u.name}`,
      text: 'The old password stops working at once. Give the new one to them privately.',
      action: 'Set password',
      input: { label: 'New password (at least 10 characters)', minLength: 10 },
    });
    if (password) update(u, { password }, `Password changed for ${u.name}`);
  }

  async function changeRole(u) {
    const toAdmin = u.role !== 'admin';
    if (await confirm({
      title: toAdmin ? `Make ${u.name} an admin?` : `Remove admin rights from ${u.name}?`,
      text: toAdmin ? 'An admin sees every project and can manage people.' : 'They will see only the projects they are added to.',
      action: toAdmin ? 'Make admin' : 'Remove admin rights',
    })) update(u, { role: toAdmin ? 'admin' : 'user' }, `${u.name} is now ${toAdmin ? 'an admin' : 'a user'}`);
  }

  async function changeActive(u) {
    if (u.is_active && !(await confirm({ title: `Deactivate ${u.name}?`, text: 'They are logged out and cannot log in. Their work is kept, and you can activate them again.', action: 'Deactivate', danger: true }))) return;
    update(u, { is_active: !u.is_active }, `${u.name} ${u.is_active ? 'deactivated' : 'activated'}`);
  }

  return (
    <>
      <PageHead title="People" intro="Users see only the projects they are added to. Admins see everything.">
        <button onClick={() => setAdding(true)}><Icon name="plus" />Add person</button>
      </PageHead>
      <ErrorMessage error={error} />
      {!users && !error && <Loading />}
      {users && (
        <section className="card flush">
          <table>
            <thead><tr><th>Name</th><th>Role</th><th className="num">Projects</th><th>Status</th><th>Added</th><th><span className="muted" /></th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.is_active ? '' : 'inactive'}>
                  <td className="main"><strong>{u.name}</strong>{u.id === me.id && ' (you)'}<div className="muted small">{u.email}</div></td>
                  <td data-l="Role">{u.role === 'admin' ? 'Admin' : 'User'}</td>
                  <td data-l="Projects" className="num">{u.project_count}</td>
                  <td data-l="Status"><span><span className={`status ${u.is_active ? 'good' : ''}`}>{u.is_active ? 'Active' : 'Deactivated'}</span></span></td>
                  <td data-l="Added" className="nowrap">{formatDateTime(u.created_at).split(',')[0]}</td>
                  <td className="act">
                    <Menu label={`Actions for ${u.name}`} items={[
                      { label: 'Reset password', onClick: () => resetPassword(u) },
                      u.id !== me.id && { label: u.role === 'admin' ? 'Remove admin rights' : 'Make admin', onClick: () => changeRole(u) },
                      u.id !== me.id && { label: u.is_active ? 'Deactivate' : 'Activate', danger: u.is_active, onClick: () => changeActive(u) },
                    ]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {adding && <AddPerson onClose={() => setAdding(false)} onAdded={(name) => { setAdding(false); toast(`${name} can now log in`); reload(); }} />}
    </>
  );
}

function AddPerson({ onClose, onAdded }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'user' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/admin/users', { method: 'POST', body: form });
      onAdded(form.name);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Modal title="Add person" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label>Name<input value={form.name} onChange={set('name')} required autoFocus /></label>
        <label>Email<input type="email" value={form.email} onChange={set('email')} required autoComplete="off" /></label>
        <label>First password<input value={form.password} onChange={set('password')} minLength={10} required autoComplete="off" /><span className="hint">At least 10 characters. They can change it under My account.</span></label>
        <label>Role
          <select value={form.role} onChange={set('role')}>
            <option value="user">User: sees only their own projects</option>
            <option value="admin">Admin: sees everything</option>
          </select>
        </label>
        <ErrorMessage error={error} />
        <div className="actions end">
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add person'}</button>
        </div>
      </form>
    </Modal>
  );
}
