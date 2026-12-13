import { useEffect } from 'react';

interface HomeModalProps {
  open: boolean;
  onClose: () => void;
}

export function HomeModal({ open, onClose }: HomeModalProps) {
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
      aria-label="Home"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: '#0d0c11',
      }}
    >
      <div
        style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          zIndex: 110,
          display: 'flex',
          gap: '10px',
        }}
      >
        <button
          type="button"
          onClick={() => {
            onClose();
            window.location.hash = '#statement';
          }}
          style={{
            padding: '10px 18px',
            borderRadius: '999px',
            border: '1px solid rgba(255,255,255,0.25)',
            background: '#0d0c11',
            color: '#ffffff',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
          }}
        >
          About
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to Eventra"
          style={{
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
      </div>
      <iframe
        src="/bakery.html"
        title="Home"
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
