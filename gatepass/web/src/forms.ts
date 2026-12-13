import { useState } from 'react';
import type { ZodType } from 'zod';

export type FieldErrors = Record<string, string>;
export type FormResult<T> = { ok: true; data: T } | { ok: false; errors: FieldErrors };

/** Validates form values against the same zod schema the API uses; first message per field wins. */
export function validateForm<T>(schema: ZodType<T>, values: unknown): FormResult<T> {
  const r = schema.safeParse(values);
  if (r.success) return { ok: true, data: r.data };
  const errors: FieldErrors = {};
  for (const issue of r.error.issues) errors[issue.path.join('.') || '_form'] ??= issue.message;
  return { ok: false, errors };
}

/** Minimal form state: values, field errors, submit-level error and pending flag. */
export function useForm<T>(schema: ZodType<T>, onValid: (data: T) => Promise<void>) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(form: HTMLFormElement) {
    const result = validateForm(schema, Object.fromEntries(new FormData(form)));
    setErrors(result.ok ? {} : result.errors);
    setSubmitError(null);
    if (!result.ok) return;
    setPending(true);
    try { await onValid(result.data); } catch (e) { setSubmitError(e instanceof Error ? e.message : 'Request failed.'); } finally { setPending(false); }
  }
  return { errors, submitError, pending, submit };
}
