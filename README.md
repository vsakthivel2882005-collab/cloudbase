# CloudBase

CloudBase is an independent Backend-as-a-Service platform project.

## Current foundation

- Static landing page served through Cloudflare Workers Assets.
- Worker API router and health endpoint.
- Developer signup, login, logout and current-session endpoints.
- PBKDF2-SHA-256 password hashing using the Web Crypto API.
- Random opaque session tokens; only SHA-256 token hashes are stored in D1.
- HttpOnly, Secure, SameSite=Strict session cookie.
- Protected developer dashboard.
- D1 migration: `database/migrations/002_auth.sql`.

## Configure D1 before using authentication

1. In Cloudflare, open **Workers & Pages → D1 SQL Database**.
2. Create a database named `cloudbase-auth`.
3. Add a Worker binding with variable name `DB` and select `cloudbase-auth`.
4. In the D1 SQL console, execute the contents of `database/migrations/002_auth.sql`.
5. Redeploy the Worker.

Until the D1 binding and migration are configured, auth endpoints intentionally return HTTP 503. The public landing page remains available.

## API endpoints

- `GET /api` — API metadata.
- `GET /api/health` — health status.
- `POST /api/auth/signup` — create a developer account.
- `POST /api/auth/login` — sign in.
- `GET /api/auth/me` — return the signed-in developer.
- `POST /api/auth/logout` — revoke the current session.

Signup requires a valid email and a password of 10–128 characters.

## JavaScript SDK

A lightweight ES module is available at:

https://cloudbase.vsakthivel2882005.workers.dev/sdk/cloudbase.js

See docs/sdk.md for import, list-projects, create-project, and security examples. Keep API keys on a trusted server; never expose production keys in browser code.

## Local development

```bash
npm install
npm run dev
```

For local authentication, configure a local D1 database with Wrangler and apply the migration. Do not commit local secrets or database credentials.

## Security and production readiness

This is an early authentication implementation, not yet a production-ready identity service. Before public production use, add rate limiting, email verification, account recovery, abuse monitoring, session cleanup, security review, and privacy/legal documentation. Never commit credentials, API tokens, private keys, `.env`, or `.dev.vars`.


## Storage API preview (Backblaze B2)

The authenticated Storage API is implemented in `src/api/storage.ts`. It requires:
- PostgreSQL migration `database/postgres/002_realtime_storage_functions.sql` to be applied to Neon.
- A private Backblaze B2 bucket with S3-compatible API enabled.
- Cloudflare Worker secrets: `B2_KEY_ID`, `B2_APPLICATION_KEY`.
- Cloudflare Worker variables: `B2_BUCKET_NAME`, `B2_ENDPOINT` (for example, `https://s3.us-east-005.backblazeb2.com`).
- The existing `DB` (D1 auth) and `HYPERDRIVE` bindings.

Preview endpoints (all require a signed-in developer session):
- `GET /api/storage/projects/:projectId/buckets` — list project buckets.
- `POST /api/storage/projects/:projectId/buckets` — create a private bucket. JSON: `{"name":"uploads","fileSizeLimit":10485760,"allowedMimeTypes":["image/png","image/jpeg"]}`.
- `GET /api/storage/buckets/:bucketId/objects` — list object metadata.
- `PUT /api/storage/buckets/:bucketId/objects/:objectKey` — upload raw file bytes; set the request `Content-Type`.
- `GET /api/storage/buckets/:bucketId/objects/:objectKey` — download a private object.
- `DELETE /api/storage/buckets/:bucketId/objects/:objectKey` — delete a private object.

Uploads are limited to 10 MB, or the lower bucket limit. Buckets are private by default; public access and signed URLs are not implemented in this preview. The API verifies project ownership before accessing bucket metadata and object data. Do not enable production customer access until the B2 credentials, migration, authorization tests, and deployment are verified.
