import { pathToFileURL } from 'node:url';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { getTokenSecret } from './lib/token.js';
import { createAuthService } from './services/authService.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { createPostgresRepository } from './repositories/postgres.js';
import { createBookingService } from './services/bookingService.js';
import { createEventService } from './services/eventService.js';
import { createWaitlistService } from './services/waitlistService.js';
import { createSeatService } from './services/seatService.js';
import { createMaintenanceJob } from './jobs/maintenance.js';
import { MAINTENANCE_INTERVAL_MS, systemClock } from './lib/clock.js';
import { getTicketTokenSecret } from './lib/ticketToken.js';
import { createCheckinService } from './services/checkinService.js';
import { DATABASE_PATH, PORT } from './config.js';

// The one place where the layers are wired together. Tests call this too, and
// can pass in their own repository or payment gateway. With no repository, it
// uses an empty SQLite database in memory.
export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  clock = systemClock,
  rateLimits,
} = {}) {
  const authService = createAuthService({ repository });
  const eventService = createEventService({ repository });
  const waitlistService = createWaitlistService({ repository, clock });
  const seatService = createSeatService({ repository, waitlistService });
  const bookingService = createBookingService({ repository, paymentGateway, seatService, clock });
  const checkinService = createCheckinService({ repository, clock });
  const maintenance = createMaintenanceJob({ repository, seatService, waitlistService, clock });
  const router = registerApiRoutes(new Router(), {
    authService, eventService, bookingService, waitlistService, checkinService, rateLimits,
  });
  const server = createAppServer({ router, authService });
  server.runMaintenance = () => maintenance.run();
  return server;
}

// The real server keeps its data in a SQLite file, so it survives a restart.
export function startServer(port = PORT, databasePath = DATABASE_PATH) {
  getTokenSecret();
  getTicketTokenSecret();
  const repository = createSqliteRepository({ path: databasePath });
  const server = createTicketingServer({ repository });
  const maintenanceTimer = setInterval(() => {
    server.runMaintenance().catch((error) => console.error('Maintenance job failed:', error));
  }, MAINTENANCE_INTERVAL_MS);
  maintenanceTimer.unref?.();
  server.on('close', () => clearInterval(maintenanceTimer));
  server.on('close', () => repository.close());
  server.listen(port, () => {
    console.log(`DSA 2.0 Group 47 Event Ticketing listening on port ${port}`);
    console.log(`Data is stored in ${databasePath}`);
  });

  const shutDown = () => server.close(() => process.exit(0));
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  return server;
}

let vercelServerPromise;

function getVercelServer() {
  if (!vercelServerPromise) {
    if (process.env.VERCEL === '1' && !process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL must be configured for durable Vercel data storage');
    }

    const repository = process.env.DATABASE_URL
      ? createPostgresRepository()
      : createSqliteRepository();
    vercelServerPromise = Promise.resolve(repository.ready)
      .then(() => createTicketingServer({ repository }))
      .catch(async (error) => {
        vercelServerPromise = undefined;
        await repository.close?.();
        throw error;
      });
  }
  return vercelServerPromise;
}

export default async function vercelHandler(request, response) {
  const server = await getVercelServer();
  server.emit('request', request, response);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
