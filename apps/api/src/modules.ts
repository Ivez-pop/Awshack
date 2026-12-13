import type { ModuleDefinition } from '@cep/shared';
import { administrationModule } from '@cep/administration';
import { analyticsModule } from '@cep/analytics';
import { authModule } from '@cep/auth';
import { eventAssistantModule } from '@cep/event-assistant';
import { eventsModule } from '@cep/events';
import { gatesModule } from '@cep/gates';
import { notificationsModule } from '@cep/notifications';
import { organizersModule } from '@cep/organizers';
import { posterAiModule } from '@cep/poster-ai';
import { ticketingModule } from '@cep/ticketing';
import { platformModule } from './platform/module';

/** Module registry. Order follows the module numbers 01-11. */
export const modules: readonly ModuleDefinition[] = [
  authModule, organizersModule, eventsModule, posterAiModule, ticketingModule, gatesModule,
  notificationsModule, eventAssistantModule, analyticsModule, administrationModule, platformModule,
];
