import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { initMotionKit } from './lib/motionKit';
import { ChatbotModal } from './components/ChatbotModal';

function ArrowIcon() {
  return (
    <svg className="m-link__arrow" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 8h11M9 3.5 13.5 8 9 12.5" />
    </svg>
  );
}

/** The Eventra web app (events, tickets, organiser tools); the landing page links into it. */
const APP_URL = ((import.meta.env.VITE_APP_URL as string | undefined) ?? '').replace(/\/$/, '') || 'http://localhost:5173';
const CONTACT_EMAIL = (import.meta.env.VITE_CONTACT_EMAIL as string | undefined) ?? '';

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [chatbotOpen, setChatbotOpen] = useState(false);
  const [contactStatus, setContactStatus] = useState('');
  const [newsNote, setNewsNote] = useState('No spam, one email a month, unsubscribe in one click.');
  const [heroOffscreen, setHeroOffscreen] = useState(false);
  const [footerOffscreen, setFooterOffscreen] = useState(false);

  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const contactFormRef = useRef<HTMLFormElement>(null);
  const newsFormRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const cleanup = initMotionKit();
    return cleanup;
  }, []);

  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const observers: IntersectionObserver[] = [];

    if (heroRef.current) {
      const heroObs = new IntersectionObserver(([entry]) => {
        setHeroOffscreen(!entry.isIntersecting);
      });
      heroObs.observe(heroRef.current);
      observers.push(heroObs);
    }

    if (footerRef.current) {
      const footerObs = new IntersectionObserver(([entry]) => {
        setFooterOffscreen(!entry.isIntersecting);
      });
      footerObs.observe(footerRef.current);
      observers.push(footerObs);
    }

    return () => observers.forEach((o) => o.disconnect());
  }, []);

  const openMenu = () => {
    setMenuOpen(true);
    window.motionKit?.wheel?.stop();
    requestAnimationFrame(() => closeRef.current?.focus());
  };

  const closeMenu = (restoreFocus = true) => {
    setMenuOpen(false);
    window.motionKit?.wheel?.start();
    if (restoreFocus) {
      requestAnimationFrame(() => toggleRef.current?.focus());
    }
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      closeMenu();
      return;
    }
    if (event.key !== 'Tab' || !menuRef.current) return;
    const items = [...menuRef.current.querySelectorAll<HTMLElement>('a, button')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleContactSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = contactFormRef.current;
    if (!form) return;
    const ok = form.checkValidity();
    if (ok) {
      // No contact backend exists: hand the message to the visitor's mail app instead of pretending it was sent.
      if (CONTACT_EMAIL) {
        const data = new FormData(form);
        const body = [...data.entries()].map(([k, v]) => `${k}: ${String(v)}`).join('\n');
        window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Hosting an event on Eventra')}&body=${encodeURIComponent(body)}`;
        setContactStatus('Your email app is opening with this message. Send it there to reach us.');
      } else {
        setContactStatus(`Contact by email is not set up yet. To host an event, create an organiser account at ${APP_URL}/signup.`);
      }
    } else {
      setContactStatus('Please add your name, a valid email and a few words about the project.');
      form.querySelector<HTMLElement>(':invalid')?.focus();
    }
  };

  const handleNewsSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = newsFormRef.current;
    if (!form) return;
    const ok = form.checkValidity();
    if (ok) {
      setNewsNote(`Release-note emails are not available yet. Follow organisers in the app (${APP_URL}/organizers) to get event updates.`);
    } else {
      setNewsNote('Please enter a valid email address.');
    }
  };

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>

      <header id="navigation" className="nav" data-8b-section="navigation">
        <a className="nav__brand" href="#hero" aria-label="Eventra, back to the top">
          Eventra<span className="m-dot" aria-hidden="true" />
        </a>
        <nav className="nav__links" aria-label="Main">
          <ul data-8b-items=":scope > li">
            <li><a className="m-link-2" href="#hero">Home</a></li>
            <li><a className="m-link-2" href="#statement">About</a></li>
            <li><a className="m-link-2" href={`${APP_URL}/events`}>Upcoming Events</a></li>
            <li><a className="m-link-2" href="#work" onClick={(e) => { e.preventDefault(); setChatbotOpen(true); }}>AI Chatbot</a></li>
          </ul>
        </nav>
        <a className="m-btn nav__cta" href={`${APP_URL}/organizer/events/new`}>
          <span className="m-btn__label">Host an event</span>
        </a>
        <button
          ref={toggleRef}
          className="m-btn-2 nav__menu"
          type="button"
          aria-expanded={menuOpen}
          aria-controls="menu"
          onClick={openMenu}
        >
          <span className="m-btn__label">Menu</span>
        </button>
        <div
          ref={menuRef}
          className="menu"
          id="menu"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          hidden={!menuOpen}
          onKeyDown={handleMenuKeyDown}
        >
          <div className="menu__top">
            <button
              ref={closeRef}
              className="m-icon menu__close"
              type="button"
              aria-label="Close the menu"
              onClick={() => closeMenu()}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 3l10 10M13 3 3 13" />
              </svg>
            </button>
          </div>
          <ul className="menu__list" data-8b-items=":scope > li">
            <li><a href="#hero" onClick={() => closeMenu(false)}>Home<span className="m-dot" aria-hidden="true" /></a></li>
            <li><a href="#statement" onClick={() => closeMenu(false)}>About<span className="m-dot" aria-hidden="true" /></a></li>
            <li><a href={`${APP_URL}/events`} onClick={() => closeMenu(false)}>Upcoming Events<span className="m-dot" aria-hidden="true" /></a></li>
            <li><a href="#work" onClick={(e) => { e.preventDefault(); closeMenu(false); setChatbotOpen(true); }}>AI Chatbot<span className="m-dot" aria-hidden="true" /></a></li>
          </ul>
          <p className="m-text menu__foot">events@Eventra.edu Â· AWS Serverless &amp; Fastify</p>
        </div>
      </header>

      <main id="main">
        <section
          ref={heroRef}
          id="hero"
          className={heroOffscreen ? 'is-offscreen' : undefined}
          data-8b-section="hero"
          aria-labelledby="hero-title"
        >
          <div className="hero__intro">
            <p className="m-text-5 hero__lead">
              Eventra is an intelligent campus event management and smart entry platform: AI poster scanning, KMS-signed QR ticketing, offline-capable gate scanning, and per-event AI assistants.
            </p>
            <a className="m-link hero__link" href="#work">
              <span className="m-link__label">Explore flows</span>
              <ArrowIcon />
            </a>
          </div>
          <h1 className="m-text-2 hero__title" id="hero-title" style={{ '--len': 7 } as React.CSSProperties}>
            <span className="hero__word">
              <span className="hero__mask">
                <span className="hero__glyphs">Eventra</span>
              </span>
            </span>
            <span className="hero__period" aria-hidden="true">
              <span className="hero__stage">
                <span className="hero__orbit">
                  <span className="hero__moon" />
                </span>
                <span className="hero__aperture">
                  <img
                    className="hero__img"
                    src="/images/photo-1754738381783-f9a2847bfef2"
                    width={1200}
                    height={1200}
                    alt=""
                    fetchPriority="high"
                  />
                  <span className="hero__tint" />
                </span>
              </span>
            </span>
          </h1>
        </section>

        <section id="statement" data-8b-section="statement" aria-labelledby="statement-title">
          <h2 className="m-text-3 statement__title" id="statement-title">
            <span className="statement__line">Every campus event,</span>
            <span className="statement__line">
              verified at the&nbsp;gate<span className="m-dot statement__dot" aria-hidden="true" />
            </span>
          </h2>
          <div className="statement__body">
            <p className="m-text-5 statement__lead" data-8b-motion="ink" data-8b-split="words">
              From uploading a poster to scanning a cryptographic QR ticket at the door, Eventra unifies event publishing, atomic capacity claims, offline-ready gate check-in, and real-time headcount analytics on AWS.
            </p>
            <nav className="statement__index" aria-label="On this page" data-8b-motion="arrive" data-8b-enter="85%">
              <ul data-8b-items=":scope > li">
                <li><a className="m-link" href="#work"><span className="m-link__label">Explore flows</span><ArrowIcon /></a></li>
                <li><a className="m-link" href="#capabilities"><span className="m-link__label">Platform modules</span><ArrowIcon /></a></li>
                <li><a className="m-link" href="#method"><span className="m-link__label">Gate pipeline</span><ArrowIcon /></a></li>
                <li><a className="m-link" href="#studio"><span className="m-link__label">AWS architecture</span><ArrowIcon /></a></li>
                <li><a className="m-link" href="#journal"><span className="m-link__label">Platform updates</span><ArrowIcon /></a></li>
                <li><a className="m-link" href="#contact"><span className="m-link__label">Host an event</span><ArrowIcon /></a></li>
              </ul>
            </nav>
          </div>
        </section>

        <section id="work" data-8b-section="work" aria-labelledby="work-title">
          <div className="work__plate" aria-hidden="true" />
          <div className="work__stage">
            <div className="work__head">
              <h2 className="m-text-3" id="work-title">
                Core workflows<span className="m-dot" aria-hidden="true" />
              </h2>
              <p className="m-text-5 work__lead">
                Five end-to-end campus event flows powered by Fastify, DynamoDB, KMS, and Cognito.
              </p>
            </div>
            <div className="work__window">
              <ul className="work__track" data-8b-items=":scope > .case" data-8b-fixed="5">
                <li className="case">
                  <div className="case__media">
                    <img className="case__img" src="/images/workflow-poster-ai.jpg" width={1600} height={1000} alt="AI Poster Scanner extracting campus event details" loading="lazy" />
                  </div>
                  <span className="m-badge case__tag">Module 04 Â· Textract</span>
                  <div className="case__text">
                    <h3 className="m-text-4 case__name">AI Poster Scanner</h3>
                    <p className="m-text-5 case__line">Extract event title, venue, and schedule from any uploaded poster automatically.</p>
                  </div>
                </li>
                <li className="case">
                  <div className="case__media">
                    <img className="case__img" src="/images/workflow-qr-ticketing.jpg" width={1600} height={1000} alt="Smart QR Ticketing verification on mobile" loading="lazy" />
                  </div>
                  <span className="m-badge case__tag">Module 05 Â· KMS + SES</span>
                  <div className="case__text">
                    <h3 className="m-text-4 case__name">Smart QR Ticketing</h3>
                    <p className="m-text-5 case__line">Atomic capacity claims, Ed25519 &amp; KMS-signed QR tokens, and MIME email delivery.</p>
                  </div>
                </li>
                <li className="case">
                  <div className="case__media">
                    <img className="case__img" src="/images/workflow-gate-scanning.jpg" width={1600} height={1000} alt="Smart Gate Scanning turnstile with QR verification" loading="lazy" />
                  </div>
                  <span className="m-badge case__tag">Module 06 Â· DynamoDB</span>
                  <div className="case__text">
                    <h3 className="m-text-4 case__name">Smart Gate Scanning</h3>
                    <p className="m-text-5 case__line">Offline-capable single-use ticket validation, live headcounts, and attendance CSVs.</p>
                  </div>
                </li>
                <li className="case">
                  <div className="case__media">
                    <img className="case__img" src="/images/workflow-ai-assistant.jpg" width={1600} height={1000} alt="Event AI Assistant Q&A on tablet" loading="lazy" />
                  </div>
                  <span className="m-badge case__tag">Module 08 Â· Knowledge Base</span>
                  <div className="case__text">
                    <h3 className="m-text-4 case__name">Event AI Assistant</h3>
                    <p className="m-text-5 case__line">Per-event Q&amp;A grounded in verified schedules, rules, and organizer knowledge.</p>
                  </div>
                </li>
                <li className="case">
                  <div className="case__media">
                    <img className="case__img" src="/images/workflow-live-telemetry.jpg" width={1600} height={1000} alt="Live Gate Telemetry dashboard showing real-time entries" loading="lazy" />
                  </div>
                  <span className="m-badge case__tag">Module 09 Â· Analytics</span>
                  <div className="case__text">
                    <h3 className="m-text-4 case__name">Live Gate Telemetry</h3>
                    <p className="m-text-5 case__line">Real-time entry throughput, gate-by-gate breakdown, and one-click CSV exports.</p>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section id="again" data-8b-section="again" aria-labelledby="again-title">
          <div className="again__stage">
            <div className="again__head">
              <h2 className="m-text-3" id="again-title">
                Built on AWS<span className="m-dot" aria-hidden="true" />
              </h2>
              <p className="m-text-5 again__lead">
                Eleven modular backend services backed by serverless AWS primitives and strict schema validation.
              </p>
            </div>
            <div className="again__swing">
              <ul className="again__wheel" data-8b-items=":scope > .partner">
                <li className="partner">
                  <div className="partner__card">
                    <img className="partner__img" src="/images/aws-cognito.jpg" width={900} height={1125} alt="Amazon Cognito authentication card" loading="lazy" />
                  </div>
                </li>
                <li className="partner">
                  <div className="partner__card">
                    <img className="partner__img" src="/images/aws-dynamodb.jpg" width={900} height={1125} alt="Amazon DynamoDB storage card" loading="lazy" />
                  </div>
                </li>
                <li className="partner">
                  <div className="partner__card">
                    <img className="partner__img" src="/images/aws-kms.jpg" width={900} height={1125} alt="AWS KMS cryptography card" loading="lazy" />
                  </div>
                </li>
                <li className="partner">
                  <div className="partner__card">
                    <img className="partner__img" src="/images/aws-ses.jpg" width={900} height={1125} alt="Amazon SES email delivery card" loading="lazy" />
                  </div>
                </li>
                <li className="partner">
                  <div className="partner__card">
                    <img className="partner__img" src="/images/aws-textract.jpg" width={900} height={1125} alt="Amazon Textract vision card" loading="lazy" />
                  </div>
                </li>
                <li className="partner">
                  <div className="partner__card">
                    <img className="partner__img" src="/images/aws-lambda.jpg" width={900} height={1125} alt="AWS Lambda compute card" loading="lazy" />
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section id="capabilities" data-8b-section="capabilities" aria-labelledby="capabilities-title">
          <div className="capabilities__head">
            <h2 className="m-text-3" id="capabilities-title" data-8b-motion="rise">
              Platform modules<span className="m-dot" aria-hidden="true" />
            </h2>
            <p className="m-text-5 capabilities__lead">
              Modular Fastify services and AWS Lambda handlers built for campus-scale events.
            </p>
          </div>
          <ol className="capabilities__deck" data-8b-items=":scope > .service" data-8b-fixed="5">
            <li className="service m-surface">
              <div className="service__text">
                <h3 className="m-text-4">Event Publishing &amp; Poster AI</h3>
                <p className="m-text-5 service__line">Create events manually or extract dates, venues, and descriptions directly from uploaded posters.</p>
                <ul className="service__tags" data-8b-items=":scope > li">
                  <li className="m-badge">Lifecycle</li>
                  <li className="m-badge">Textract</li>
                  <li className="m-badge">Zod validation</li>
                  <li className="m-badge">OpenAPI</li>
                </ul>
              </div>
              <div className="service__media" data-8b-motion="iris" data-8b-enter="86%">
                <img src="/images/photo-1617825295690-28ae56c56135" width={1200} height={900} alt="Pink and green printed boxes stacked together" loading="lazy" />
              </div>
              <span className="service__shade" aria-hidden="true" />
            </li>
            <li className="service m-surface">
              <div className="service__text">
                <h3 className="m-text-4">Smart QR Ticketing</h3>
                <p className="m-text-5 service__line">Atomic capacity claims, KMS-signed QR tokens, and automated MIME email delivery via Amazon SES.</p>
                <ul className="service__tags" data-8b-items=":scope > li">
                  <li className="m-badge">KMS Signer</li>
                  <li className="m-badge">Ed25519</li>
                  <li className="m-badge">SES Mailer</li>
                  <li className="m-badge">CSV Import</li>
                </ul>
              </div>
              <div className="service__media" data-8b-motion="iris" data-8b-enter="86%">
                <img src="/images/photo-1601972599720-36938d4ecd31" width={1200} height={900} alt="A hand holding a phone that shows a food ordering app" loading="lazy" />
              </div>
              <span className="service__shade" aria-hidden="true" />
            </li>
            <li className="service m-surface">
              <div className="service__text">
                <h3 className="m-text-4">Smart Gate Management</h3>
                <p className="m-text-5 service__line">Multi-gate check-in with single-scan enforcement, offline device support, and live headcount tracking.</p>
                <ul className="service__tags" data-8b-items=":scope > li">
                  <li className="m-badge">Gate Flow</li>
                  <li className="m-badge">Single-use</li>
                  <li className="m-badge">Offline sync</li>
                  <li className="m-badge">Headcount</li>
                </ul>
              </div>
              <div className="service__media" data-8b-motion="iris" data-8b-enter="86%">
                <img src="/images/photo-1720175646447-e37d994007fc" width={1200} height={900} alt="A large advertisement on the side of a city building" loading="lazy" />
              </div>
              <span className="service__shade" aria-hidden="true" />
            </li>
            <li className="service m-surface">
              <div className="service__text">
                <h3 className="m-text-4">Auth, Organizers &amp; Admin</h3>
                <p className="m-text-5 service__line">Cognito JWT verification, organizer profiles, ownership guards, rate limiting, and audit logging.</p>
                <ul className="service__tags" data-8b-items=":scope > li">
                  <li className="m-badge">Cognito</li>
                  <li className="m-badge">RBAC</li>
                  <li className="m-badge">Ownership</li>
                  <li className="m-badge">Audit log</li>
                </ul>
              </div>
              <div className="service__media" data-8b-motion="iris" data-8b-enter="86%">
                <img src="/images/photo-1512758017271-d7b84c2113f1" width={1200} height={900} alt="A wall of printed sticky notes from a research workshop" loading="lazy" />
              </div>
              <span className="service__shade" aria-hidden="true" />
            </li>
            <li className="service m-surface">
              <div className="service__text">
                <h3 className="m-text-4">Event AI Assistant &amp; Analytics</h3>
                <p className="m-text-5 service__line">Per-event knowledge-base Q&amp;A, live announcements, polls, and escaped attendance CSV exports.</p>
                <ul className="service__tags" data-8b-items=":scope > li">
                  <li className="m-badge">Knowledge Base</li>
                  <li className="m-badge">Polls</li>
                  <li className="m-badge">CSV Export</li>
                  <li className="m-badge">Telemetry</li>
                </ul>
              </div>
              <div className="service__media" data-8b-motion="iris" data-8b-enter="86%">
                <img src="/images/photo-1769675353367-e581059c7c43" width={1200} height={900} alt="Violet light trails curving across a dark background" loading="lazy" />
              </div>
              <span className="service__shade" aria-hidden="true" />
            </li>
          </ol>
        </section>

        <section id="method" data-8b-section="method" aria-labelledby="method-title">
          <div className="method__head">
            <h2 className="m-text-3" id="method-title" data-8b-motion="rise">
              Gate pipeline<span className="m-dot" aria-hidden="true" />
            </h2>
            <p className="m-text-5 method__lead" data-8b-motion="ink" data-8b-split="words">
              Every campus event runs the same four-stage serverless flowâ€”from poster upload to verified attendance export.
            </p>
          </div>
          <div className="method__body">
            <div className="method__ring" aria-hidden="true" data-8b-items=":scope > .method__station" data-8b-fixed="4">
              <svg className="method__svg" viewBox="0 0 400 400">
                <circle className="method__track" cx={200} cy={200} r={170} />
                <circle className="method__arc" cx={200} cy={200} r={170} pathLength={1} strokeDasharray="1 1" strokeDashoffset={0} />
              </svg>
              <span className="method__station" style={{ '--x': 0, '--y': -1 } as React.CSSProperties} />
              <span className="method__station" style={{ '--x': 1, '--y': 0 } as React.CSSProperties} />
              <span className="method__station" style={{ '--x': 0, '--y': 1 } as React.CSSProperties} />
              <span className="method__station" style={{ '--x': -1, '--y': 0 } as React.CSSProperties} />
              <span className="method__arm">
                <span className="method__runner" />
              </span>
            </div>
            <ol className="method__steps" data-8b-items=":scope > .step" data-8b-fixed="4">
              <li className="step">
                <h3 className="m-text-4">Create</h3>
                <p className="m-text-5 step__text">Publish events and gates, or upload a poster for Amazon Textract to extract title, venue, and schedule.</p>
              </li>
              <li className="step">
                <h3 className="m-text-4">Issue</h3>
                <p className="m-text-5 step__text">Import participant CSVs, claim capacity atomically, sign QR tokens with AWS KMS, and dispatch via SES.</p>
              </li>
              <li className="step">
                <h3 className="m-text-4">Scan</h3>
                <p className="m-text-5 step__text">Verify each QR ticket once at the gateâ€”even offlineâ€”with real-time headcounts and duplicate protection.</p>
              </li>
              <li className="step">
                <h3 className="m-text-4">Export</h3>
                <p className="m-text-5 step__text">Stream gate-level analytics, audit logs, and properly escaped attendance CSVs as soon as doors close.</p>
              </li>
            </ol>
          </div>
        </section>

        <section id="studio" data-8b-section="studio" aria-labelledby="studio-title">
          <div className="studio__head">
            <h2 className="m-text-3" id="studio-title">
              System architecture<span className="m-dot" aria-hidden="true" />
            </h2>
            <p className="m-text-5 studio__lead" data-8b-motion="ink" data-8b-split="words">
              A TypeScript Fastify modular monolith paired with an AWS SAM serverless gate flow: 11 domain modules, OpenAPI 3.1 contracts, PostgreSQL + DynamoDB single-table storage, Cognito JWT auth, and Vitest verification.
            </p>
          </div>
          <div className="studio__collage">
            <figure className="shot shot--wide">
              <img src="/images/photo-1787647559705-d2ad3322020e" width={1400} height={933} alt="A team working together around a desk in a colourful studio" loading="lazy" />
            </figure>
            <figure className="shot shot--tall">
              <img src="/images/photo-1643373977342-73cfc7cc0c5e" width={900} height={1200} alt="Two colleagues laughing together on a blue chair" loading="lazy" />
            </figure>
            <figure className="shot shot--tall">
              <img src="/images/photo-1745434159123-4908d0b9df94" width={900} height={1200} alt="A smiling designer standing in front of a warm wall" loading="lazy" />
            </figure>
            <figure className="shot shot--wide">
              <img src="/images/photo-1787647560262-ebfcf6c5f979" width={1400} height={933} alt="Four people collaborating around a table seen from above" loading="lazy" />
            </figure>
            <figure className="shot shot--wide">
              <img src="/images/photo-1623652653308-d49d335c92eb" width={1400} height={933} alt="A team discussing ideas in front of a wall of notes" loading="lazy" />
            </figure>
            <div className="studio__roles">
              <h3 className="m-text-7" data-8b-motion="rise">
                Core services<span className="m-dot" aria-hidden="true" />
              </h3>
              <ul data-8b-items=":scope > li">
                <li className="role"><span className="m-text-7">Gate Flow Lambda</span><span className="m-text-6 role__place">DynamoDB + KMS</span></li>
                <li className="role"><span className="m-text-7">Fastify Modular API</span><span className="m-text-6 role__place">11 Modules</span></li>
                <li className="role"><span className="m-text-7">Poster AI &amp; Assistant</span><span className="m-text-6 role__place">Textract + KB</span></li>
              </ul>
              <a data-8b-placeholder="email" className="m-link" href="mailto:events@Eventra.edu">
                <span className="m-link__label">events@Eventra.edu</span>
                <ArrowIcon />
              </a>
            </div>
          </div>
        </section>

        <section id="journal" data-8b-section="journal" aria-labelledby="journal-title">
          <div className="journal__head">
            <h2 className="m-text-3" id="journal-title" data-8b-motion="rise">
              Platform updates<span className="m-dot" aria-hidden="true" />
            </h2>
          </div>
          <div className="journal__body">
            <div className="journal__frame" data-8b-items=":scope > img" data-8b-fixed="4">
              <img className="journal__shot" src="/images/photo-1769755409781-9e8924c57362" width={1000} height={1250} alt="A speaker on a stage addressing a large audience in a dim hall" loading="lazy" />
              <img className="journal__shot" src="/images/photo-1783094269325-4ba186e8e01b" width={1000} height={1250} alt="A smiling woman working on a laptop at a bright desk" loading="lazy" />
              <img className="journal__shot" src="/images/photo-1581080247486-57989c1f14ab" width={1000} height={1250} alt="Bold yellow and blue type printed on a box" loading="lazy" />
              <img className="journal__shot" src="/images/photo-1542626991-cbc4e32524cc" width={1000} height={1250} alt="Handwritten sticky notes pinned to a corkboard after a research session" loading="lazy" />
            </div>
            <ol className="journal__list" data-8b-items=":scope > .story" data-8b-fixed="4">
              <li className="story">
                <p className="m-text-6 story__meta"><span>Release</span> Â· <time dateTime="2026-12-13">13 December 2026</time> Â· Gate Flow</p>
                <h3 className="m-text-7">Serverless gate flow tested against DynamoDB Local</h3>
                <p className="m-text story__text">14 operations covering event and gate creation, CSV participant import, KMS-signed QR tickets, SES email dispatch, and single-scan validation.</p>
              </li>
              <li className="story">
                <p className="m-text-6 story__meta"><span>Security</span> Â· <time dateTime="2026-12-10">10 December 2026</time> Â· Cryptography</p>
                <h3 className="m-text-7">Ed25519 &amp; AWS KMS ticket signing for offline gates</h3>
                <p className="m-text story__text">Every QR ticket is cryptographically signed so gate scanners can verify authenticity without trusting client-side claims.</p>
              </li>
              <li className="story">
                <p className="m-text-6 story__meta"><span>AI</span> Â· <time dateTime="2026-12-05">5 December 2026</time> Â· Poster Scanner</p>
                <h3 className="m-text-7">Poster-to-event extraction with Amazon Textract</h3>
                <p className="m-text story__text">Organizers upload a campus flyer and get validated event metadata ready for review and publishing.</p>
              </li>
              <li className="story">
                <p className="m-text-6 story__meta"><span>Contracts</span> Â· <time dateTime="2026-12-01">1 December 2026</time> Â· OpenAPI</p>
                <h3 className="m-text-7">Eleven modules unified under strict Zod &amp; OpenAPI schemas</h3>
                <p className="m-text story__text">Shared validation, ownership hooks, rate limiting, and error envelopes keep every route consistent.</p>
              </li>
            </ol>
          </div>
        </section>

        <section id="faq" data-8b-section="faq" aria-labelledby="faq-title">
          <h2 className="m-text-3 faq__title" id="faq-title" data-8b-motion="rise">
            Platform FAQ<span className="m-dot" aria-hidden="true" />
          </h2>
          <div className="faq__list" data-8b-items=":scope > details">
            <details className="faq__item">
              <summary className="m-text-7">How does offline gate scanning work?<span className="faq__mark" aria-hidden="true" /></summary>
              <p className="m-text faq__answer">Tickets are signed with AWS KMS / Ed25519, allowing scanner devices to verify signatures locally and sync single-use check-ins to DynamoDB when connectivity returns.</p>
            </details>
            <details className="faq__item">
              <summary className="m-text-7">What happens when a poster is uploaded?<span className="faq__mark" aria-hidden="true" /></summary>
              <p className="m-text faq__answer">The Poster AI module extracts structured fieldsâ€”title, date, venue, and descriptionâ€”and validates them before creating an event draft.</p>
            </details>
            <details className="faq__item">
              <summary className="m-text-7">How are ticket capacities enforced?<span className="faq__mark" aria-hidden="true" /></summary>
              <p className="m-text faq__answer">Registration capacity claims use atomic conditional writes so concurrent sign-ups never oversell an event.</p>
            </details>
            <details className="faq__item">
              <summary className="m-text-7">How is authentication handled?<span className="faq__mark" aria-hidden="true" /></summary>
              <p className="m-text faq__answer">Identity and roles come strictly from verified Amazon Cognito JWT access tokens, paired with per-resource ownership checks.</p>
            </details>
            <details className="faq__item">
              <summary className="m-text-7">Can organizers export attendance data?<span className="faq__mark" aria-hidden="true" /></summary>
              <p className="m-text faq__answer">Yes. The analytics and gate flow modules export formula-safe, properly escaped attendance CSVs with live headcounts.</p>
            </details>
          </div>
        </section>

        <section id="contact" data-8b-section="contact" aria-labelledby="contact-title">
          <h2 className="m-text-3 contact__title" id="contact-title" style={{ '--len': 12 } as React.CSSProperties}>
            <span className="contact__voice">Host an event</span>
            <span className="m-dot" aria-hidden="true" />
          </h2>
          <div className="contact__grid">
            <div className="contact__info">
              <p className="m-text-5 contact__lead">
                Planning a hackathon, symposium, or campus festival? Request organizer access and gate scanner provisioning.
              </p>
              <a data-8b-placeholder="email" className="contact__mail" href="mailto:events@Eventra.edu">
                <span>events@Eventra.edu</span>
              </a>
              <dl className="contact__places">
                <div>
                  <dt className="m-text-7">Backend API</dt>
                  <dd className="m-text">Fastify Modular Monolith<br />OpenAPI 3.1 + PostgreSQL</dd>
                  <dd className="m-text"><a data-8b-placeholder="phone" href="#capabilities">11 Core Modules</a></dd>
                </div>
                <div>
                  <dt className="m-text-7">Gate Flow</dt>
                  <dd className="m-text">AWS Lambda + DynamoDB<br />Cognito + KMS + SES</dd>
                  <dd className="m-text"><a data-8b-placeholder="phone" href="#method">14 Operations</a></dd>
                </div>
              </dl>
            </div>
            <form
              ref={contactFormRef}
              data-8b-placeholder="form"
              className="contact__form m-surface"
              noValidate
              onSubmit={handleContactSubmit}
            >
              <div className="contact__pair">
                <label className="m-text-6">
                  Your name
                  <input className="m-field" name="name" type="text" autoComplete="name" required />
                </label>
                <label className="m-text-6">
                  Email
                  <input className="m-field" name="email" type="email" autoComplete="email" required />
                </label>
              </div>
              <div className="contact__pair">
                <label className="m-text-6">
                  Organization / Club
                  <input className="m-field" name="company" type="text" autoComplete="organization" />
                </label>
                <label className="m-text-6">
                  What do you need?
                  <select className="m-field" name="topic" defaultValue="Smart QR Ticketing">
                    <option>Smart QR Ticketing</option>
                    <option>AI Poster Scanner</option>
                    <option>Smart Gate Scanning</option>
                    <option>Full Campus Deployment</option>
                  </select>
                </label>
              </div>
              <label className="m-text-6">
                A few words about the project
                <textarea className="m-field" name="message" rows={3} required />
              </label>
              <div className="contact__actions">
                <button className="m-btn" type="submit">
                  <span className="m-btn__label">Send message</span>
                </button>
                <p className="m-text contact__status" role="status" aria-live="polite">
                  {contactStatus}
                </p>
              </div>
            </form>
          </div>
        </section>
      </main>

      <footer
        ref={footerRef}
        id="footer"
        className={footerOffscreen ? 'is-offscreen' : undefined}
        data-8b-section="footer"
      >
        <p className="m-text-2 footer__bye" style={{ '--len': 3 } as React.CSSProperties}>
          <span className="footer__word">Bye</span>
          <span className="footer__period" aria-hidden="true">
            <span className="footer__aperture">
              <img className="footer__img" src="/images/photo-1754738381783-f9a2847bfef2" width={1200} height={1200} alt="" />
              <span className="footer__tint" />
            </span>
          </span>
        </p>
        <div className="footer__grid">
          <nav className="footer__col" aria-label="Footer">
            <p className="m-text-6 footer__label">Platform</p>
            <a className="m-link-2" href="#work">Flows</a>
            <a className="m-link-2" href="#capabilities">Modules</a>
            <a className="m-link-2" href="#method">Pipeline</a>
            <a className="m-link-2" href="#studio">Architecture</a>
            <a className="m-link-2" href="#journal">Updates</a>
          </nav>
          <div className="footer__col">
            <p className="m-text-6 footer__label">Contact</p>
            <a data-8b-placeholder="email" className="m-link-2" href="mailto:events@Eventra.edu">events@Eventra.edu</a>
            <a data-8b-placeholder="email" className="m-link-2" href="mailto:support@Eventra.edu">support@Eventra.edu</a>
            <a data-8b-placeholder="phone" className="m-link-2" href="#faq">Platform FAQ</a>
          </div>
          <div className="footer__col">
            <p className="m-text-6 footer__label">Stack</p>
            <a data-8b-placeholder="social" className="m-link-2" href="#again">AWS Serverless</a>
            <a data-8b-placeholder="social" className="m-link-2" href="#studio">Fastify + TypeScript</a>
            <a data-8b-placeholder="social" className="m-link-2" href="#capabilities">OpenAPI 3.1</a>
          </div>
          <form
            ref={newsFormRef}
            data-8b-placeholder="form"
            className="footer__news"
            noValidate
            onSubmit={handleNewsSubmit}
          >
            <label className="m-text-7" htmlFor="news-email">
              Eventra release notes in your inbox<span className="m-dot" aria-hidden="true" />
            </label>
            <div className="footer__field">
              <input className="m-field" id="news-email" name="email" type="email" autoComplete="email" placeholder="Your email" required />
              <button className="m-icon" type="submit" aria-label="Subscribe">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M2 8h11M9 3.5 13.5 8 9 12.5" />
                </svg>
              </button>
            </div>
            <p className="m-text-6 footer__note" role="status" aria-live="polite">
              {newsNote}
            </p>
          </form>
        </div>
        <div className="footer__legal m-text-6">
          <p>
            Â© 2026 Eventra Â· Campus Events &amp; Smart Entry Platform
          </p>
          <p>Built on AWS Serverless &amp; Fastify</p>
        </div>
      </footer>

      <ChatbotModal open={chatbotOpen} onClose={() => setChatbotOpen(false)} />
    </>
  );
}

