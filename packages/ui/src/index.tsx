import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

export function Button({ variant = 'primary', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' }) {
  return <button {...props} className={`cep-btn cep-btn-${variant} ${props.className ?? ''}`} />;
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="cep-card">
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

export function Field({ label, error, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string }) {
  const id = input.id ?? `f-${input.name}`;
  return (
    <div className="cep-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} {...input} />
      {error && <p id={`${id}-err`} role="alert" className="cep-error-text">{error}</p>}
    </div>
  );
}

export const LoadingState = ({ label = 'Loading…' }: { label?: string }) => (
  <p role="status" aria-live="polite" className="cep-state">{label}</p>
);

export const ErrorState = ({ title = 'Something went wrong', message, onRetry }: { title?: string; message: string; onRetry?: () => void }) => (
  <div role="alert" className="cep-state cep-state-error">
    <strong>{title}</strong>
    <p>{message}</p>
    {onRetry && <Button variant="ghost" onClick={onRetry}>Retry</Button>}
  </div>
);

export const EmptyState = ({ title, hint }: { title: string; hint?: string }) => (
  <div className="cep-state">
    <strong>{title}</strong>
    {hint && <p>{hint}</p>}
  </div>
);

/** Marks UI whose backing feature is specified but not built yet. */
export const PlannedBanner = ({ children }: { children: ReactNode }) => (
  <aside className="cep-planned" role="note"><strong>Not implemented yet.</strong> {children}</aside>
);
