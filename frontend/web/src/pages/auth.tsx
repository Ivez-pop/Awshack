import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { Button, ErrorState, Field } from '@cep/ui';
import { setAccessToken } from '../api';
import { AuthError, completeNewPassword, confirmForgotPassword, confirmSignUp, forgotPassword, resendCode, signIn, signUp } from '../auth/cognito';
import type { SignInResult } from '../auth/cognito';
import { useAuth } from '../auth/auth-context';
import type { Session } from '../auth/auth-context';
import { useForm } from '../forms';

const email = z.email('Enter a valid email');
// Mirrors the user pool password policy (the pool is the authority).
export const Password = z.string().min(12, 'At least 12 characters').regex(/[a-z]/, 'Add a lower case letter').regex(/[A-Z]/, 'Add an upper case letter').regex(/[0-9]/, 'Add a number');
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6 digit code');
const withConfirm = <T extends z.ZodRawShape>(shape: T) =>
  z.object({ ...shape, confirm: z.string() }).refine((v) => (v as { confirm: string; password?: string }).confirm === (v as { password?: string }).password, { path: ['confirm'], message: 'Passwords do not match' });

const LoginBody = z.object({ email, password: z.string().min(1, 'Enter your password') });
const SignUpBody = withConfirm({ name: z.string().trim().min(1, 'Enter your name').max(100), email, password: Password });
const VerifyBody = z.object({ email, code });
const ForgotBody = z.object({ email });
const ResetBody = withConfirm({ email, code, password: Password });
const NewPasswordBody = withConfirm({ password: Password });

const Notice = ({ children }: { children: string }) => <p role="status">{children}</p>;
const Submit = ({ pending, label }: { pending: boolean; label: string }) => <Button type="submit" disabled={pending}>{pending ? 'Please wait…' : label}</Button>;
const onSubmit = (submit: (f: HTMLFormElement) => Promise<void>) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); void submit(e.currentTarget); };

function useStartSession() {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/profile';
  return (s: Session) => { setAccessToken(s.accessToken); setSession(s); navigate(from, { replace: true }); };
}

function NewPasswordForm({ challenge, start }: { challenge: { session: string; email: string }; start: (s: Session) => void }) {
  const { errors, submitError, pending, submit } = useForm(NewPasswordBody, async (b) => start(await completeNewPassword(challenge, b.password)));
  return (
    <form noValidate onSubmit={onSubmit(submit)}>
      <h1>Choose a new password</h1>
      <p>Your temporary password must be replaced before you continue.</p>
      <Field label="New password" name="password" type="password" autoComplete="new-password" error={errors.password} />
      <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" error={errors.confirm} />
      {submitError && <ErrorState title="Could not set password" message={submitError} />}
      <Submit pending={pending} label="Set password" />
    </form>
  );
}

export function LoginPage() {
  const start = useStartSession();
  const navigate = useNavigate();
  const [challenge, setChallenge] = useState<Extract<SignInResult, { kind: 'new-password' }>['challenge'] | null>(null);
  const { errors, submitError, pending, submit } = useForm(LoginBody, async (body) => {
    const e = body.email.trim();
    try {
      const r = await signIn(e, body.password);
      if (r.kind === 'new-password') setChallenge(r.challenge); else start(r.session);
    } catch (err) {
      if (err instanceof AuthError && err.code === 'UserNotConfirmedException') { navigate(`/verify?email=${encodeURIComponent(e)}`); return; }
      throw err;
    }
  });
  if (challenge) return <NewPasswordForm challenge={challenge} start={start} />;
  return (
    <form noValidate onSubmit={onSubmit(submit)}>
      <h1>Sign in</h1>
      <Field label="Email" name="email" type="email" autoComplete="username" error={errors.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" error={errors.password} />
      {submitError && <ErrorState title="Sign-in failed" message={submitError} />}
      <Submit pending={pending} label="Sign in" />
      <p><Link to="/forgot-password">Forgot password?</Link> · <Link to="/signup">Create account</Link></p>
    </form>
  );
}

export function SignUpPage() {
  const navigate = useNavigate();
  const { errors, submitError, pending, submit } = useForm(SignUpBody, async (b) => {
    const e = b.email.trim();
    await signUp(e, b.password, b.name);
    navigate(`/verify?email=${encodeURIComponent(e)}`, { replace: true });
  });
  return (
    <form noValidate onSubmit={onSubmit(submit)}>
      <h1>Create account</h1>
      <p>Use your college email address. New accounts start as students.</p>
      <Field label="Name" name="name" autoComplete="name" error={errors.name} />
      <Field label="College email" name="email" type="email" autoComplete="username" error={errors.email} />
      <Field label="Password" name="password" type="password" autoComplete="new-password" error={errors.password} />
      <Field label="Confirm password" name="confirm" type="password" autoComplete="new-password" error={errors.confirm} />
      {submitError && <ErrorState title="Sign-up failed" message={submitError} />}
      <Submit pending={pending} label="Create account" />
      <p>Already registered? <Link to="/login">Sign in</Link></p>
    </form>
  );
}

export function VerifyPage() {
  const navigate = useNavigate();
  const initial = useSearchParams()[0].get('email') ?? '';
  const [info, setInfo] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [value, setValue] = useState(initial);
  const { errors, submitError, pending, submit } = useForm(VerifyBody, async (b) => {
    await confirmSignUp(b.email.trim(), b.code);
    navigate('/login', { replace: true });
  });
  async function resend() {
    setInfo(null); setResendError(null);
    if (!z.email().safeParse(value.trim()).success) { setResendError('Enter your email first.'); return; }
    try { await resendCode(value.trim()); setInfo('A new code was sent if the account is waiting for verification.'); } catch (e) { setResendError(e instanceof Error ? e.message : 'Could not resend.'); }
  }
  return (
    <form noValidate onSubmit={onSubmit(submit)}>
      <h1>Verify your email</h1>
      <p>Enter the 6 digit code we emailed you.</p>
      <Field label="Email" name="email" type="email" autoComplete="username" value={value} onChange={(e) => setValue(e.target.value)} error={errors.email} />
      <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" error={errors.code} />
      {submitError && <ErrorState title="Verification failed" message={submitError} />}
      {resendError && <ErrorState title="Could not resend" message={resendError} />}
      {info && <Notice>{info}</Notice>}
      <Submit pending={pending} label="Verify" />{' '}
      <Button type="button" variant="ghost" onClick={() => void resend()}>Resend code</Button>
    </form>
  );
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const request = useForm(ForgotBody, async (b) => { await forgotPassword(b.email.trim()); setSentTo(b.email.trim()); });
  const reset = useForm(ResetBody, async (b) => { await confirmForgotPassword(b.email.trim(), b.code, b.password); navigate('/login', { replace: true }); });
  if (!sentTo) {
    return (
      <form noValidate onSubmit={onSubmit(request.submit)}>
        <h1>Reset password</h1>
        <Field label="Email" name="email" type="email" autoComplete="username" error={request.errors.email} />
        {request.submitError && <ErrorState title="Could not send code" message={request.submitError} />}
        <Submit pending={request.pending} label="Send code" />
        <p><Link to="/login">Back to sign in</Link></p>
      </form>
    );
  }
  return (
    <form noValidate onSubmit={onSubmit(reset.submit)}>
      <h1>Set a new password</h1>
      <Notice>{`If an account exists for ${sentTo}, a code is on its way.`}</Notice>
      <Field label="Email" name="email" type="email" defaultValue={sentTo} autoComplete="username" error={reset.errors.email} />
      <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" error={reset.errors.code} />
      <Field label="New password" name="password" type="password" autoComplete="new-password" error={reset.errors.password} />
      <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" error={reset.errors.confirm} />
      {reset.submitError && <ErrorState title="Reset failed" message={reset.submitError} />}
      <Submit pending={reset.pending} label="Set password" />{' '}
      <Button type="button" variant="ghost" onClick={() => setSentTo(null)}>Send a new code</Button>
    </form>
  );
}
