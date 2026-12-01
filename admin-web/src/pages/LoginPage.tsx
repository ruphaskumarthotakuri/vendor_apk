import { FormEvent, useState } from 'react';
import { ShoppingBasket } from 'lucide-react';
import { api, setToken } from '../api';

export function LoginPage({ onSuccess }: { onSuccess: (user: any, token: string) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api<{ token: string; user: any }>('/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(res.token);
      onSuccess(res.user, res.token);
    } catch (err: any) {
      setError(err.message || 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-shell">
      <form className="card login-card" onSubmit={handleSubmit}>
        <header className="login-intro">
          <div className="brand-badge" aria-hidden="true"><ShoppingBasket size={22} /></div>
          <h1>GramBasket Operations</h1>
          <p>Sign in to manage stores, stock, orders, and deliveries.</p>
        </header>
        {error && <div role="alert" className="alert alert-error">{error}</div>}
        <div className="field" style={{ marginBottom: 12 }}>
          <label htmlFor="login-email">Admin email</label>
          <input
            id="login-email"
            className="input"
            type="text"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="username"
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="admin@grambasket.in"
          />
        </div>
        <div className="field" style={{ marginBottom: 16 }}>
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </div>
        <button className="btn btn-primary" style={{ width: '100%', padding: '10px 14px' }} disabled={loading}>
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
