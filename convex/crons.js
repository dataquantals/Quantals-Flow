import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

/**
 * Hourly scheduled backup evaluation tick.
 * Evaluates the admin-configured frequency (`hourly` | `6h` | `daily` | `weekly`)
 * in `backupConfig` and emits an immutable scheduled audit event when due.
 */
crons.interval(
  'scheduled backup check',
  { hours: 1 },
  internal.backups.recordScheduledTick
);

crons.interval(
  'purge expired sessions',
  { hours: 6 },
  internal.sessions.purgeExpired
);

export default crons;
