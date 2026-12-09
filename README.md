# CloudBase

CloudBase is an independent Backend-as-a-Service (BaaS) platform project.

## Current status

This repository currently contains the first static project website. Database, authentication, API, storage, realtime, and observability modules are planned and are not yet production services.

## Deploy with Cloudflare Workers

The static website is served from the `public/` directory. Wrangler configuration is in `wrangler.jsonc`.

Deploy command:

```bash
npx wrangler deploy
```

## Local preview

Run:

```bash
npx wrangler dev
```

## Security

Never commit credentials, API tokens, private keys, or `.env` files.
