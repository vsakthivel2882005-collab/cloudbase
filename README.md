# CloudBase

CloudBase is an independent Backend-as-a-Service (BaaS) platform project.

## Repository structure

```text
cloudbase/
├── public/
│   ├── index.html
│   └── dashboard/
│       └── index.html
├── src/
│   ├── api/
│   │   └── health.ts
│   ├── lib/
│   │   └── response.ts
│   ├── index.ts
│   └── types.ts
├── database/
│   └── migrations/
│       └── 001_initial.sql
├── docs/
│   └── architecture.md
├── .dev.vars.example
├── .gitignore
├── package.json
├── tsconfig.json
└── wrangler.jsonc
```

## Current status

This is the CloudBase foundation prototype. The landing page, dashboard shell, Worker API routing and health endpoint are present. Authentication, tenant isolation, project provisioning, managed PostgreSQL, storage, realtime and billing are planned and are not production-ready services yet.

## API endpoints

- `GET /api` — API metadata.
- `GET /api/health` — health status JSON.

## Local development

Install dependencies:

```bash
npm install
```

Run the Worker locally:

```bash
npm run dev
```

Type-check:

```bash
npm run typecheck
```

Deploy:

```bash
npm run deploy
```

## Cloudflare configuration

Wrangler serves static files from `public/` through the `ASSETS` binding and routes API requests through `src/index.ts`.

## Security

Never commit real credentials, API tokens, private keys, `.env`, or `.dev.vars` files. The SQL migration is a starting schema only; authentication and authorization must be implemented and reviewed before production use.
