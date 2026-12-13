import type { ModuleDefinition } from '../shared';
import { administrationModule } from './administration';
import { analyticsModule } from './analytics';
import { authModule } from './auth';
import { eventAssistantModule } from './event-assistant';
import { eventsModule } from './events';
import { gatesModule } from './gates';
import { notificationsModule } from './notifications';
import { organizersModule } from './organizers';
import { posterAiModule } from './poster-ai';
import { ticketingModule } from './ticketing';
import { platformModule } from './platform';

/** Module registry. Order follows the module numbers 01-11. */
export const modules: readonly ModuleDefinition[] = [
  authModule, organizersModule, eventsModule, posterAiModule, ticketingModule, gatesModule,
  notificationsModule, eventAssistantModule, analyticsModule, administrationModule, platformModule,
];
