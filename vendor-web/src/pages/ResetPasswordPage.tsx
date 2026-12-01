import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth, useToast } from '../App';

export default function ResetPasswordPage({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { logout } = useAuth();
  const { showToast } = useToast();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) { setError('Passwords must match.'); return; }
    setBusy(true);
    setError('');
    try {
      await api.resetPassword(token, password);
      logout();
      showToast('Password updated. Sign in with your new password.', 'success');
      onDone();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to change password.'); }
    finally { setBusy(false); }
  }

  return <div className="auth-wrap"><form className="auth-card" onSubmit={submit}>
    <h1>Set a new password</h1>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <label className="form-group">New password<input className="form-input" type="password" autoComplete="new-password" minLength={10} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} /></label>
    <label className="form-group">Confirm password<input className="form-input" type="password" autoComplete="new-password" required value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
    <div className="vendor-tools"><button className="btn btn-primary" disabled={busy}>Save password</button><button type="button" className="btn btn-secondary" onClick={onDone}>Back to sign in</button></div>
  </form></div>;
}
