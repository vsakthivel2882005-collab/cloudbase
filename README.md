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
