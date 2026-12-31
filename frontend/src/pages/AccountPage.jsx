// Each person can change their own password.
import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { PageHead, useDialogs } from '../components/ui.jsx';

export function AccountPage() {
  const { user } = useAuth();
  const { toast } = useDialogs();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    if (next !== repeat) return setError(new Error('The two new passwords are different'));
    try {
      await api('/me/password', { method: 'POST', body: { current_password: current, new_password: next } });
      toast('Password changed');
      setCurrent('');
      setNext('');
      setRepeat('');
    } catch (err) {
      setError(err);
    }
  }

  return (
    <>
      <PageHead title="My account" intro={`${user.name}, ${user.email}`} />
      <form className="card narrow stack" onSubmit={submit}>
        <h2>Change password</h2>
        <label>Current password<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></label>
        <label>New password<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required /><span className="hint">At least 10 characters</span></label>
        <label>New password again<input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required /></label>
        <ErrorMessage error={error} />
        <div className="actions"><button type="submit">Change password</button></div>
      </form>
    </>
  );
}
