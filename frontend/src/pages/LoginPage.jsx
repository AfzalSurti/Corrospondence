import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

export function LoginPage() {
  const { setUser } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    document.title = 'Log in · AE Correspondence';
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setUser(await api('/login', { method: 'POST', body: { email, password } }));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-scene"><Highway /></div>
      <form className="login" onSubmit={submit}>
        <div>
          <h1>AE Correspondence</h1>
          <p className="intro">Agreements, clauses and reply letters for your highway projects.</p>
        </div>
        <ErrorMessage error={error} />
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
        </label>
        <label htmlFor="password">Password
          <span className="password">
            <input id="password" type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            <button type="button" className="link" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? 'Hide' : 'Show'}</button>
          </span>
        </label>
        <button type="submit" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        <p className="hint">No login, or forgot your password? Ask your admin.</p>
      </form>
    </div>
  );
}

// A two-lane highway running to the hills, with a National Highway kilometre stone.
function Highway() {
  return (
    <svg viewBox="0 0 800 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7dbbd8" /><stop offset="1" stopColor="#e3f1ee" /></linearGradient>
        <linearGradient id="road" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#77827f" /><stop offset="1" stopColor="#3b4644" /></linearGradient>
      </defs>
      <rect width="800" height="900" fill="url(#sky)" />
      <circle cx="610" cy="300" r="46" fill="#fff6cf" />
      <path d="M0 450C90 380 170 350 260 400S420 330 520 370 690 330 800 400V620H0z" fill="#a3c8c3" />
      <path d="M0 500C110 430 220 470 330 460S560 400 660 440 760 430 800 450V640H0z" fill="#6fa697" />
      <path d="M0 540C150 490 300 520 420 515S680 480 800 510V900H0z" fill="#3f8465" />
      <path d="M0 600C160 555 300 560 400 540L330 900H0z" fill="#2c6f50" />
      <path d="M800 590C690 550 520 545 432 532L640 900H800z" fill="#33785a" />
      <path d="M412 520C396 560 330 590 250 690 190 765 130 840 90 900H730C650 780 500 640 455 585 435 560 426 540 424 520z" fill="#d9d4bd" />
      <path d="M414 520C400 562 345 596 275 690 218 768 165 840 130 900H685C612 785 485 650 446 588 430 560 424 540 422 520z" fill="url(#road)" />
      <path d="M417 545l3 0 1 14-5 0zM411 574l6 0 0 22-9 0zM402 616l10 0-2 34-14 0zM390 678l14 0-4 52-20 0zM372 768l21 0-8 90-31 0z" fill="#fff" />
      <g>
        <path d="M560 868c30-14 170-14 214 4v28H540z" fill="#1f583f" />
        <path d="M586 870V704a70 70 0 0 1 140 0v166z" fill="#fff" />
        <path d="M690 644a70 70 0 0 1 36 60v166h-30V704a90 90 0 0 0-6-60z" fill="#d8dfdb" />
        <path d="M586 720v-16a70 70 0 0 1 140 0v16z" fill="#f7c600" />
        <path d="M690 644a70 70 0 0 1 36 60v16h-30v-16a90 90 0 0 0-6-60z" fill="#d9a900" />
        <g textAnchor="middle" fill="#1b2a23" fontFamily="Overpass Variable, sans-serif" fontWeight="700">
          <text x="648" y="704" fontSize="30">NH</text>
          <text x="642" y="776" fontSize="42">AE</text>
          <text x="642" y="826" fontSize="26">0 km</text>
        </g>
      </g>
    </svg>
  );
}
