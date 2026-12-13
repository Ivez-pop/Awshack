import { useEffect } from 'react';

interface UpcomingEventsModalProps {
  open: boolean;
  onClose: () => void;
}

export function UpcomingEventsModal({ open, onClose }: UpcomingEventsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Upcoming Events — E-Labs Registration System"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: '#0d0c11',
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Back to Eventra"
        style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          zIndex: 110,
          padding: '10px 18px',
          borderRadius: '999px',
          border: '1px solid rgba(255,255,255,0.25)',
          background: '#6c3cff',
          color: '#ffffff',
          fontSize: '13px',
          fontWeight: 600,
          cursor: 'pointer',
          boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
        }}
      >
        Back to Eventra
      </button>
      <iframe
        src="/elabs/index.html"
        title="E-Labs Registration System"
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
        }}
      />
    </div>
  );
}
