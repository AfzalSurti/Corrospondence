// Admin: add people, change their role, reset passwords, deactivate accounts.
import { useCallback, useEffect, useState } from 'react';
import { api, formatDateTime } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

export function AdminUsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'user' });
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');

  const reload = useCallback(() => api('/admin/users').then(setUsers).catch(setError), []);
  useEffect(() => {
    reload();
  }, [reload]);

  async function run(action, message) {
    setError(null);
    setNotice('');
    try {
      await action();
      setNotice(message);
      reload();
      return true;
    } catch (err) {
      setError(err);
      return false;
    }
  }

  async function addUser(e) {
    e.preventDefault();
    const ok = await run(() => api('/admin/users', { method: 'POST', body: form }), `${form.name} can now log in.`);
    if (ok) setForm({ name: '', email: '', password: '', role: 'user' });
  }

  const update = (u, body, message) => run(() => api(`/admin/users/${u.id}`, { method: 'PATCH', body }), message);

  function resetPassword(u) {
    const password = window.prompt(`New password for ${u.name} (at least 10 characters):`);
    if (password) update(u, { password }, `Password changed for ${u.name}. Give it to them privately.`);
  }

  return (
    <>
      <h1>Users</h1>
      <ErrorMessage error={error} />
      {notice && <div className="notice">{notice}</div>}

      <form className="card" onSubmit={addUser}>
        <h2>Add a person</h2>
        <div className="grid">
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
          <label>
            First password (at least 10 characters)
            <input type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={10} required autoComplete="off" />
          </label>
          <label>
            Role
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="user">User – sees only their own projects</option>
              <option value="admin">Admin – sees everything</option>
            </select>
          </label>
        </div>
        <button type="submit">Add person</button>
      </form>

      <table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Projects</th><th>Status</th><th>Added</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className={u.is_active ? '' : 'inactive'}>
              <td>{u.name}</td>
              <td>{u.email}</td>
              <td>{u.role}</td>
              <td>{u.project_count}</td>
              <td>{u.is_active ? 'Active' : 'Deactivated'}</td>
              <td>{formatDateTime(u.created_at)}</td>
              <td className="row-actions">
                {u.id !== me.id && (
                  <>
                    <button className="link" onClick={() => update(u, { role: u.role === 'admin' ? 'user' : 'admin' }, `${u.name} is now ${u.role === 'admin' ? 'a user' : 'an admin'}.`)}>
                      Make {u.role === 'admin' ? 'user' : 'admin'}
                    </button>
                    <button className="link" onClick={() => update(u, { is_active: !u.is_active }, `${u.name} ${u.is_active ? 'deactivated' : 'activated'}.`)}>
                      {u.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </>
                )}
                <button className="link" onClick={() => resetPassword(u)}>Reset password</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
