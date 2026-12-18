// Each person can change their own password.
import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

export function AccountPage() {
  const { user } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (next !== repeat) return setError(new Error('The two new passwords are different'));
    try {
      await api('/me/password', { method: 'POST', body: { current_password: current, new_password: next } });
      setDone(true);
      setCurrent('');
      setNext('');
      setRepeat('');
    } catch (err) {
      setError(err);
    }
  }

  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>My account</h1>
      <p>{user.name} – {user.email}</p>
      <h2>Change password</h2>
      <label>Current password<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></label>
      <label>New password (at least 10 characters)<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required /></label>
      <label>New password again<input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required /></label>
      <ErrorMessage error={error} />
      {done && <div className="notice">Password changed.</div>}
      <button type="submit">Change password</button>
    </form>
  );
}
