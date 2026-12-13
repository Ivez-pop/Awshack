import { useState, useEffect } from 'react';
import { ChatSidebar } from './ChatSidebar';
import { ChatInterface } from './ChatInterface';
import '../styles/chatbot.css';

interface ChatbotModalProps {
  open: boolean;
  onClose: () => void;
}

export function ChatbotModal({ open, onClose }: ChatbotModalProps) {
  const [activeTab, setActiveTab] = useState<'chat' | 'procedures' | 'phrases'>('chat');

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
      className="chatbot-root"
      role="dialog"
      aria-modal="true"
      aria-label="Eventra AI Chatbot"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        display: 'flex',
        background: '#0f1117',
        color: '#f3f4f6',
      }}
    >
      <ChatSidebar activeTab={activeTab} onTabChange={setActiveTab} onBack={onClose} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, position: 'relative' }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Chatbot"
          style={{
            position: 'absolute',
            top: '14px',
            right: '18px',
            zIndex: 20,
            padding: '8px 14px',
            borderRadius: '999px',
            border: '1px solid rgba(255,255,255,0.2)',
            background: 'rgba(15, 17, 23, 0.85)',
            color: '#ffffff',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Close
        </button>
        {activeTab === 'chat' && <ChatInterface />}
        {activeTab === 'procedures' && (
          <div style={{ padding: '72px 40px 40px', overflowY: 'auto', maxWidth: '880px', margin: '0 auto', width: '100%' }}>
            <div style={{ marginBottom: '28px' }}>
              <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: '999px', background: 'rgba(108, 60, 255, 0.18)', color: '#a78bfa', fontSize: '12px', fontWeight: 600, marginBottom: '10px' }}>
                AWS Serverless Gate Flow · 14 Operations
              </span>
              <h2 style={{ fontSize: '30px', fontWeight: 700, marginBottom: '8px', color: '#ffffff' }}>Gate &amp; Entry Guide</h2>
              <p style={{ color: '#9ca3af', lineHeight: 1.6, fontSize: '15px' }}>
                End-to-end campus event entry pipeline powered by AWS Lambda, DynamoDB, Cognito, KMS, and Amazon SES.
              </p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px' }}>
              <div style={{ padding: '22px', borderRadius: '16px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#a78bfa', marginBottom: '8px' }}>STEP 01</div>
                <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px', color: '#ffffff' }}>Create Event &amp; Gates</h3>
                <p style={{ color: '#d1d5db', lineHeight: 1.55, fontSize: '14px' }}>Configure the event, capacity limits, and entry gates, or extract details from a poster via Amazon Textract.</p>
              </div>
              <div style={{ padding: '22px', borderRadius: '16px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#a78bfa', marginBottom: '8px' }}>STEP 02</div>
                <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px', color: '#ffffff' }}>Issue KMS-Signed QR Tickets</h3>
                <p style={{ color: '#d1d5db', lineHeight: 1.55, fontSize: '14px' }}>Import participant CSVs, claim capacity atomically in DynamoDB, sign QR tokens with AWS KMS / Ed25519, and email via SES.</p>
              </div>
              <div style={{ padding: '22px', borderRadius: '16px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#a78bfa', marginBottom: '8px' }}>STEP 03</div>
                <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px', color: '#ffffff' }}>Scan Once at the Gate</h3>
                <p style={{ color: '#d1d5db', lineHeight: 1.55, fontSize: '14px' }}>Scanner devices validate signatures (even offline) and enforce single-use redemption with live headcount updates.</p>
              </div>
              <div style={{ padding: '22px', borderRadius: '16px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#a78bfa', marginBottom: '8px' }}>STEP 04</div>
                <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px', color: '#ffffff' }}>Export Attendance CSV</h3>
                <p style={{ color: '#d1d5db', lineHeight: 1.55, fontSize: '14px' }}>Download formula-safe, properly escaped attendance CSVs and gate-level telemetry after the event.</p>
              </div>
            </div>
          </div>
        )}
        {activeTab === 'phrases' && (
          <div style={{ padding: '64px 32px', overflowY: 'auto', maxWidth: '820px', margin: '0 auto', width: '100%' }}>
            <h2 style={{ fontSize: '28px', fontWeight: 700, marginBottom: '12px' }}>FAQ &amp; Support</h2>
            <p style={{ color: '#9ca3af', marginBottom: '28px', lineHeight: 1.6 }}>
              Quick answers about Eventra&apos;s architecture, security, and offline capabilities.
            </p>
            <div style={{ display: 'grid', gap: '16px' }}>
              <div style={{ padding: '20px', borderRadius: '14px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '6px' }}>How does offline gate scanning work?</h3>
                <p style={{ color: '#d1d5db', lineHeight: 1.5 }}>Tickets are signed with AWS KMS / Ed25519 so scanners can verify authenticity locally and sync check-ins to DynamoDB when online.</p>
              </div>
              <div style={{ padding: '20px', borderRadius: '14px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '6px' }}>How is authentication handled?</h3>
                <p style={{ color: '#d1d5db', lineHeight: 1.5 }}>Identity and roles come strictly from verified Amazon Cognito JWT access tokens with per-resource ownership checks.</p>
              </div>
              <div style={{ padding: '20px', borderRadius: '14px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '6px' }}>Need organizer support?</h3>
                <p style={{ color: '#d1d5db', lineHeight: 1.5 }}>Contact <a href="mailto:events@eventra.edu" style={{ color: '#a78bfa' }}>events@eventra.edu</a> or <a href="mailto:support@eventra.edu" style={{ color: '#a78bfa' }}>support@eventra.edu</a>.</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
