# CloudBase architecture

CloudBase is an independent multi-tenant Backend-as-a-Service (BaaS), inspired by Supabase capabilities.

## Target architecture
- Web console: static dashboard served by Cloudflare Workers Assets.
- API runtime: Cloudflare Worker (TypeScript).
- Platform database: managed PostgreSQL connected through Cloudflare Hyperdrive.
- SQL driver: node-postgres (pg), using Hyperdrive connection pooling.
- Authentication: email/password, secure cookie sessions and API keys.
- Project isolation: owner-scoped projects; project data-plane provisioning and PostgreSQL Row Level Security (RLS) are required before customer production use.
- Storage: object storage integration planned.
- Realtime: PostgreSQL change/event delivery planned.
- SDKs: JavaScript first; Flutter later.

## PostgreSQL migration status
The existing auth, project and API-key routes still use legacy D1. PostgreSQL is being introduced alongside D1 so the running service is not broken during setup.
- database/postgres/001_platform_core.sql is the PostgreSQL control-plane schema.
- GET /api/health/postgres checks the Hyperdrive connection.
- The Worker uses an optional HYPERDRIVE binding and the pg driver.
- Existing D1 records are not copied automatically; a deliberate data migration is required before switching routes.

## Setup sequence
1. Create a managed PostgreSQL database (Neon is the recommended initial provider).
2. Create a Cloudflare Hyperdrive configuration for that database.
3. Bind it to the Worker as HYPERDRIVE.
4. Apply database/postgres/001_platform_core.sql to PostgreSQL.
5. Verify /api/health/postgres.
6. Port auth, sessions, projects and API keys to PostgreSQL, then plan D1 data migration and retirement.

## Security and production requirements
- Keep database connection strings in Cloudflare-managed Hyperdrive only.
- Never put database credentials or secret API keys in browser code or Git.
- Enforce owner checks and tenant isolation for every project resource.
- Add PostgreSQL RLS policies before exposing project data to client SDKs.
- Add rate limiting, email verification, account recovery, audit logging, backups, monitoring and security review before public production use.


## Supabase + Firebase feature foundation

Migration `database/postgres/002_realtime_storage_functions.sql` adds control-plane metadata for:
- Storage buckets and object metadata (file bytes are stored in an object store such as Cloudflare R2).
- Realtime topics/events with a 24-hour default retention window.
- Edge Function deployment records and project-scoped encrypted-secret placeholders.
- Project audit logs.

These tables are metadata foundations, not finished public APIs. Every API operation must authenticate the caller and verify project ownership/membership. Do not expose `project_secrets.encrypted_value`; encrypt values using a Cloudflare Worker secret-managed encryption key. Realtime delivery (WebSocket/Durable Objects), R2 upload/download, function execution, and project data-plane RLS still require separate implementation and tests.

## Updated delivery order
1. Provision Neon PostgreSQL and connect Cloudflare Hyperdrive.
2. Apply migrations 001 and 002; verify PostgreSQL health.
3. Move auth, sessions, projects and API keys from D1 to PostgreSQL with a tested migration.
4. Implement project-scoped database/table APIs and enforce tenant isolation/RLS.
5. Implement Storage API backed by R2.
6. Implement Realtime subscriptions and event delivery.
7. Implement Edge Functions and secret management.
8. Add Flutter SDK, monitoring, backups, quotas and production security review.
