-- Bounded hourly housekeeping deletes by expiry, so each table needs the
-- leading column the sweep orders by.
create index if not exists "verification_expiresAt_idx" on "verification" ("expiresAt");

create index if not exists "session_expiresAt_idx" on "session" ("expiresAt");

create index if not exists "rateLimit_lastRequest_idx" on "rateLimit" ("lastRequest");
