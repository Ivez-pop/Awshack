import { useNavigate, useLocation } from 'react-router-dom';
import { z } from 'zod';
import { Button, ErrorState, Field } from '@cep/ui';
import { setAccessToken } from '../api';
import { signIn } from '../auth/cognito';
import { useAuth } from '../auth/auth-context';
import { useForm } from '../forms';

const LoginBody = z.object({ email: z.email('Enter a valid email'), password: z.string().min(1, 'Enter your password') });

export function LoginPage() {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/organizer/events/new';
  const { errors, submitError, pending, submit } = useForm(LoginBody, async (body) => {
    const s = await signIn(body.email.trim(), body.password);
    setAccessToken(s.accessToken);
    setSession(s);
    navigate(from, { replace: true });
  });
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h1>Organiser sign in</h1>
      <Field label="Email" name="email" type="email" autoComplete="username" error={errors.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" error={errors.password} />
      {submitError && <ErrorState title="Sign-in failed" message={submitError} />}
      <Button type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</Button>
    </form>
  );
}
