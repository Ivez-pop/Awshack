export { ticketingModule } from './routes';
export type { RegistrationRepository, TicketRepository, RegisterOutcome } from './repository';
export { KmsTicketSigner } from './kms-signer';
export { SesTicketMailer } from './ses-mailer';
export type { TicketingService, TicketSigner, TicketMailer, RegistrationDomainEvent } from './service';
