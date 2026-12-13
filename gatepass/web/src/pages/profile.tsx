import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, ErrorState, Field, LoadingState } from '@cep/ui';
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
    <form noValidate key={profile.name} onSubmit={(e) => { e.preventDefault(); setSaved(false); void submit(e.currentTarget); }}>
      <h1>Your profile</h1>
      <p>Email: <strong>{profile.email}</strong></p>
      <p>Roles: <strong>{session!.roles.join(', ') || 'none yet'}</strong></p>
      <Field label="Name" name="name" defaultValue={profile.name} autoComplete="name" error={errors.name} />
      {submitError && <ErrorState title="Could not save" message={submitError} />}
      {saved && <p role="status">Saved.</p>}
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save name'}</Button>
    </form>
  );
}
