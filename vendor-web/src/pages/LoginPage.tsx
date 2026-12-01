import { useState, type FormEvent } from 'react';
import { Store } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../App';

export default function LoginPage({ onRegister }: { onRegister: () => void }) {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { token, user } = await api.login(email, password);
      login(token, user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <header className="login-intro">
          <div className="brand-badge" aria-hidden="true"><Store size={22} /></div>
          <h1>GramBasket Vendor</h1>
          <p>Sign in to manage your shop, stock, and orders.</p>
        </header>
        <form onSubmit={handleLogin}>
          {error && <p role="alert" className="text-sm" style={{ color: 'var(--danger, #b42318)', marginBottom: 12 }}>{error}</p>}
          <div className="form-group">
            <label className="form-label" htmlFor="vendor-email">Email</label>
            <input id="vendor-email" className="form-input" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="vendor-password">Password</label>
            <input id="vendor-password" className="form-input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
          </div>
          <button className="btn btn-primary w-full" style={{ justifyContent: 'center', minHeight: 44 }} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <div className="text-center mt-4">
          <p className="text-muted text-sm">Forgot your password? Ask your GramBasket administrator for a one-time reset link.</p>
          <button type="button" className="btn btn-secondary w-full" style={{ justifyContent: 'center' }} onClick={onRegister}>Register your shop</button>
        </div>
      </div>
    </div>
  );
}
