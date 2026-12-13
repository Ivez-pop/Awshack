import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, Card, ErrorState, Field, LoadingState } from '@cep/ui';
import { UpdateProfileBody } from '@contracts/modules/auth/schemas';
import { api } from '../api';
import { usersApi } from '../api/users';
import { useAsync } from '../api/use-async';
import { getProfile, updateName } from '../auth/cognito';
import { useAuth } from '../auth/auth-context';
import { useForm } from '../forms';

const NameBody = z.object({ name: z.string().trim().min(1, 'Enter your name').max(100) });

export function ProfilePage() {
  const { session, setSession } = useAuth();
  const [profile, setProfile] = useState<{ email: string; name: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const token = session!.accessToken;
  useEffect(() => { getProfile(token).then(setProfile, (e: Error) => setLoadError(e.message)); }, [token]);
  const { errors, submitError, pending, submit } = useForm(NameBody, async ({ name }) => {
    await updateName(token, name);
    setProfile((p) => p && { ...p, name });
    setSession({ ...session!, displayName: name });
    setSaved(true);
  });
  if (loadError) return <ErrorState title="Could not load your profile" message={loadError} />;
  if (!profile) return <LoadingState />;
  return (
    <>
    <form noValidate key={profile.name} onSubmit={(e) => { e.preventDefault(); setSaved(false); void submit(e.currentTarget); }}>
      <h1>Your profile</h1>
      <p>Email: <strong>{profile.email}</strong></p>
      <p>Roles: <strong>{session!.roles.join(', ') || 'none yet'}</strong></p>
      <p>User id (an admin needs it to grant you a role): <code>{session!.userId}</code></p>
      <Field label="Name" name="name" defaultValue={profile.name} autoComplete="name" error={errors.name} />
      {submitError && <ErrorState title="Could not save" message={submitError} />}
      {saved && <p role="status">Saved.</p>}
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save name'}</Button>
    </form>
    <CampusDetails />
    </>
  );
}

const users = usersApi(api);
const CampusBody = z.preprocess((v) => {
  const o = v as Record<string, unknown>;
  const s = (k: string) => (String(o[k] ?? '').trim() || undefined);
  return { department: s('department'), enrollmentNo: s('enrollmentNo'), yearOfStudy: s('yearOfStudy') && Number(o.yearOfStudy) };
}, UpdateProfileBody.omit({ displayName: true }));

/** Department and year decide which events and ticket types you can register for. */
function CampusDetails() {
  const load = useCallback((s: AbortSignal) => users.me(s), []);
  const { state, reload } = useAsync(load);
  const [saved, setSaved] = useState(false);
  const { errors, submitError, pending, submit } = useForm(CampusBody, async (b) => { await users.updateMe(b); setSaved(true); reload(); });
  return (
    <Card title="Campus details">
      <p>Some events are open only to certain departments or years. Keep these up to date to register.</p>
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load your campus details" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && (
        <form noValidate key={JSON.stringify(state.data)} onSubmit={(e) => { e.preventDefault(); setSaved(false); void submit(e.currentTarget); }}>
          <Field label="Department" name="department" defaultValue={state.data.department ?? ''} error={errors.department} />
          <Field label="Year of study" name="yearOfStudy" type="number" min={1} max={8} defaultValue={state.data.yearOfStudy ?? ''} error={errors.yearOfStudy} />
          <Field label="Enrolment number" name="enrollmentNo" defaultValue={state.data.enrollmentNo ?? ''} error={errors.enrollmentNo} />
          {submitError && <ErrorState title="Could not save" message={submitError} />}
          {saved && <p role="status">Saved.</p>}
          <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save campus details'}</Button>
        </form>
      )}
    </Card>
  );
}
