import { Link } from 'react-router-dom';
import { Button, ErrorState, Field } from '@cep/ui';
import { auth } from '@cep/validation';
import { api } from '../api';
import { useForm } from '../forms';
import { PlannedPage } from '../components/PlannedPage';

export function LoginPage() {
  const { errors, submitError, pending, submit } = useForm(auth.LoginBody, async (body) => {
    await api.request('POST', '/v1/auth/login', { body, schema: auth.SessionTokens });
    // TODO(module 01): store the session via useAuth().setSession and redirect by role.
  });
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h1>Sign in</h1>
      <Field label="College email" name="email" type="email" autoComplete="username" error={errors.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" error={errors.password} />
      {submitError && <ErrorState title="Sign-in failed" message={submitError} />}
      <Button type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</Button>
      <p><Link to="/forgot-password">Forgot password?</Link> · <Link to="/register">Create account</Link></p>
    </form>
  );
}

export function RegisterPage() {
  const { errors, submitError, pending, submit } = useForm(auth.RegisterBody, async (body) => {
    await api.request('POST', '/v1/auth/register', { body, schema: auth.UserSummary });
  });
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h1>Create account</h1>
      <Field label="Display name" name="displayName" error={errors.displayName} />
      <Field label="College email" name="email" type="email" error={errors.email} />
      <Field label="Password (12+ characters)" name="password" type="password" autoComplete="new-password" error={errors.password} />
      {submitError && <ErrorState title="Registration failed" message={submitError} />}
      <Button type="submit" disabled={pending}>{pending ? 'Creating…' : 'Create account'}</Button>
    </form>
  );
}

export const VerifyEmailPage = () => (
  <PlannedPage title="Verify email" module="auth" endpoints={['POST /v1/auth/verify-email', 'POST /v1/auth/resend-verification']} />
);
export const ForgotPasswordPage = () => (
  <PlannedPage title="Reset password" module="auth" endpoints={['POST /v1/auth/password-reset/request', 'POST /v1/auth/password-reset/confirm']} />
);
