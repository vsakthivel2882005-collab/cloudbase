# CloudBase architecture

## Current foundation

- `public/`: static website and dashboard prototype.
- `src/`: Cloudflare Worker API entry point and route modules.
- `database/migrations/`: versioned PostgreSQL schema changes.
- `wrangler.jsonc`: Cloudflare Worker and static-assets configuration.

## Current API

- `GET /api`: API metadata.
- `GET /api/health`: health status.

## Planned modules

Authentication, project provisioning, tenant isolation, database management, storage, realtime events, usage metering and audit logs are planned. They are not implemented or production-ready yet.

## Security principles

- Never commit secrets or `.env` files.
- Hash passwords with a suitable password-hashing algorithm when authentication is implemented.
- Enforce owner/tenant authorization on every project resource.
- Keep database credentials server-side only.
