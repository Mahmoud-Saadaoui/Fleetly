# Fleetly - Deployment & Recovery Guide

## Prerequisites
- Node.js 24+
- MongoDB Atlas cluster or managed MongoDB
- Reverse proxy with HTTPS (nginx/Cloudflare/ALB)
- Domain for frontend and backend

## Environment Configuration

### Backend (.env)
Required in production:
- `NODE_ENV=production`
- `PORT`
- `MONGO_URI` (MongoDB Atlas with auth)
- `JWT_SECRET` (>=32 chars, rotate regularly)
- `JWT_EXPIRES_IN`
- `CLIENT_PRODUCTION_DOMAIN` (HTTPS)
- `CLIENT_ALLOWED_ORIGINS` (comma-separated HTTPS origins)
- `TRUST_PROXY_HOPS` (set behind proxy/load balancer)

Rate limiting (optional, per IP per 15 minutes; `/health` and `/ready` are never limited):
- `RATE_LIMIT_API_MAX` (default 1000, all `/api` routes)
- `RATE_LIMIT_AUTH_MAX` (default 10, failed login/register/invitation attempts only)

OAuth (if enabled):
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` (HTTPS)
- `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_CALLBACK_URL` (HTTPS)

Invitations:
- `INVITATION_WEBHOOK_URL` (optional HTTPS mail adapter endpoint). Invitation
  tokens are hashed in MongoDB and are never returned by the API.

See `backend/.env.example` for full list.

### Frontend (.env)
- `VITE_API_URL` (backend API URL)

## MongoDB Atlas Setup
1. Create cluster and database user
2. Whitelist IPs or use VPC peering
3. Use connection string with TLS
4. Enable backups/snapshots

## CORS Configuration
CORS is enforced via `CLIENT_ALLOWED_ORIGINS`. In production:
- Origins must be HTTPS
- No wildcards
- Only production domains

## OAuth Callbacks
Update OAuth provider redirect URIs to production HTTPS callbacks:
- Google: `https://api.example.com/api/auth/google/callback`
- Facebook: `https://api.example.com/api/auth/facebook/callback`

## Seeding Staging
```bash
cd backend
NODE_ENV=staging SEED_PASSWORD='<Strong-Passw0rd>' node seed/demo.js
```
The seed is idempotent (upserts on branch code, user email, vehicle registration
number and booking idempotency key) and never deletes anything. It refuses to run
when `NODE_ENV=production`. Demo accounts: `admin@demo.com`, `fleet@demo.com`,
`client@demo.com`, all with `SEED_PASSWORD`.

## Deployment
1. Install dependencies: `npm ci` (backend and frontend)
2. Run checks: `npm run check` (backend), `npm run lint` (frontend)
3. Run tests: `npm test` (both)
4. Build frontend: `npm run build`
5. Apply data migrations: `npm run migrate` (backend, see [Data migrations](#data-migrations))
6. Start backend: `NODE_ENV=production node server.js`

## Health Checks
- Liveness: `GET /health/live` - process alive
- Readiness: `GET /health/ready` or `GET /ready` - DB connected
- Health: `GET /health` - combined check

## Logging & Rotation
- Logs written to `backend/logs/` with rotation (5-10MB, maxFiles)
- In production, logs go to stdout for log aggregation
- Request IDs tracked via `X-Request-ID` header
- No sensitive data logged (redacted)

## Secrets Rotation
1. Generate new secrets (JWT_SECRET >=32 chars)
2. Update environment variables
3. Restart services with zero-downtime if possible
4. Invalidate old tokens if needed

## Backups
- MongoDB Atlas automated backups enabled
- Test restore procedures regularly
- Document backup retention policy

## Data migrations

Schema and data changes ship as migrations in `backend/migrations/` (`NNN-description.js`, applied in file-name order). Apply them with the new release's code, before routing traffic to it:

```bash
cd backend
MONGO_URI='<production uri>' npm run migrate
```

- Each applied migration is recorded in the `migrations` collection and never runs again; rerunning the command with nothing pending prints `No pending migration`.
- A failed migration stops the run with exit code 1 and is not recorded: fix it and run the command again.
- A lock in `migrations_lock` refuses a second concurrent run. If a run crashed and left it behind, remove it with `db.migrations_lock.deleteOne({ _id: 'lock' })`.
- Migrations must be safe to rerun and must not require the new code to be live (old and new versions may serve traffic around the run).

Current migrations:

| File | Effect |
| --- | --- |
| `001-drop-legacy-booking-idempotency-index.js` | Drops the old bookings index `customer_1_idempotencyKey_1` if present. It refused a customer's second booking without an idempotency key; Mongoose creates its replacement `customer_idempotency_unique` at startup. |
| `002-migrate-legacy-roles.js` | Maps legacy roles to the current model: `agent`, `fleet_manager` → `agency_manager`; `finance_manager`, `support`, `customer` → `user` (formerly `scripts/migrate-roles.js`). |

## Rollback
1. Identify previous working version
2. Deploy previous build/artifacts
3. Restore database from backup if schema changed
4. Verify health checks
5. Monitor logs for errors
