export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export function getEventraReply(query: string, history: ChatTurn[] = []): string {
  const q = query.toLowerCase().trim();

  if (/^(hi|hello|hey|yo|hola|good\s+(morning|afternoon|evening))\b/.test(q)) {
    return 'Hey! I’m **Eventra AI**. Ask me anything—whether it’s about campus events, why students participate, how Eventra handles QR ticketing and gate check-in, or how the AWS backend works.';
  }

  if (q.includes('who are you') || q.includes('what are you') || q.includes('what can you do') || q === 'help') {
    return [
      'I’m **Eventra AI**—the assistant for the **Eventra** Campus Events & Smart Entry Platform.',
      'I can help you with:',
      '- **Event strategy & participation** (hosting, engagement, and campus turnout)',
      '- **AI Poster Scanner** (extracting event details with Amazon Textract)',
      '- **Smart QR Ticketing & Gate Check-in** (KMS signing, SES emails, offline scanning)',
      '- **Architecture & Tech Stack** (Fastify, TypeScript, DynamoDB, Cognito, Vitest)',
    ].join('\n\n');
  }

  // "Why" questions about events / participation
  if (/\bwhy\b/.test(q) && (q.includes('participate') || q.includes('join') || q.includes('attend'))) {
    return [
      'Students and attendees participate in campus events because they offer:',
      '- **Hands-on learning & skill building:** Hackathons, workshops, and tech talks turn classroom theory into real projects.',
      '- **Networking & mentorship:** Connecting with peers, alumni, and industry speakers opens up internships and collaborations.',
      '- **Campus culture & recognition:** Events create shared experiences, certificates, and portfolio milestones—and **Eventra** makes discovering, registering, and checking in effortless.',
    ].join('\n\n');
  }

  if (/\bwhy\b/.test(q) && (q.includes('event') || q.includes('host') || q.includes('doing'))) {
    return [
      'Campuses and student organizations run events to bring people together around learning, innovation, and community—whether it’s a **tech fest, hackathon, workshop, or cultural night**.',
      'The challenge is usually the logistics: messy poster-to-form entry, oversold seats, fake screenshots at the door, and manual attendance sheets. **Eventra** solves that end-to-end with AI poster scanning, KMS-signed QR tickets, and instant gate check-in.',
    ].join('\n\n');
  }

  if (q.includes('poster') || q.includes('textract') || (q.includes('scan') && q.includes('upload'))) {
    return [
      'With **AI Poster Scanning**, you just upload a flyer or poster image and **Amazon Textract** extracts the event title, venue, date/time, and description automatically.',
      'Before publishing, Eventra validates the extracted fields with strict Zod schemas (`validate-extraction.ts`) so organizers can review and go live in seconds.',
    ].join('\n\n');
  }

  if (q.includes('qr') || q.includes('ticket') || q.includes('kms') || q.includes('ses') || q.includes('email')) {
    return [
      'Eventra’s **Smart QR Ticketing** handles registration without overselling or forged passes:',
      '- **Atomic capacity claims** in DynamoDB prevent race conditions during high-traffic sign-ups.',
      '- **AWS KMS & Ed25519 signatures** cryptographically sign every QR token.',
      '- **Amazon SES** automatically dispatches MIME emails with the inline QR ticket.',
    ].join('\n\n');
  }

  if (q.includes('gate') || q.includes('offline') || q.includes('check-in') || q.includes('scanner')) {
    return [
      'At the door, **Smart Gate Scanning** keeps lines moving even if campus Wi-Fi drops:',
      '- Scanners verify KMS/Ed25519 QR signatures **locally offline** and sync when back online.',
      '- Each ticket is **single-use**—duplicate scans are blocked immediately.',
      '- Organizers see **live headcounts** per gate in real time.',
    ].join('\n\n');
  }

  if (q.includes('csv') || q.includes('export') || q.includes('analytics') || q.includes('report')) {
    return 'Eventra tracks gate-by-gate entry throughput and live attendance, and lets organizers export **formula-safe, properly escaped attendance CSVs** (`csv.ts`) as soon as the event wraps up.';
  }

  if (q.includes('publish') || q.includes('create') || q.includes('how') && q.includes('event')) {
    return 'To publish an event in Eventra, you can either **upload a poster** (and let Textract pre-fill the details) or create it directly—then configure your entry gates, import participants via CSV if needed, and issue signed QR tickets.';
  }

  if (q.includes('auth') || q.includes('cognito') || q.includes('security') || q.includes('role')) {
    return 'Eventra uses **Amazon Cognito** JWT access tokens for identity and role-based access control, paired with per-resource ownership checks, rate limiting, and audit logging.';
  }

  if (q.includes('stack') || q.includes('architecture') || q.includes('backend') || q.includes('aws') || q.includes('database')) {
    return 'Eventra is built on a **TypeScript Fastify modular monolith** (11 domain modules, Zod + OpenAPI 3.1, PostgreSQL) paired with an **AWS Serverless Gate Flow** (Lambda, DynamoDB single-table, Cognito, KMS, SES, and Textract).';
  }

  const lastTopic = [...history].reverse().find(m => m.role === 'user')?.content;
  return [
    `Good question about **"${query.trim()}"**.`,
    lastTopic
      ? `Building on our conversation, **Eventra** is designed to make campus events seamless—from AI poster extraction and signed QR tickets to offline-ready gate scanning and live analytics.`
      : `**Eventra** is designed to make campus events seamless—from AI poster extraction and signed QR tickets to offline-ready gate scanning and live analytics.`,
    'Could you share a bit more about what you’d like to know (e.g., hosting an event, ticketing, gate scanning, or the AWS architecture)?',
  ].join('\n\n');
}
