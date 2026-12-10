import type { D1Database } from "../types";
import { json } from "../lib/response";
import { currentUser } from "./auth";

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function hashKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return encodeBase64Url(new Uint8Array(digest));
}

function makeSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return "cb_live_" + encodeBase64Url(bytes);
}

export async function authenticateApiKey(db: D1Database, request: Request): Promise<{ id: string; email: string } | null> {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer (cb_live_[A-Za-z0-9_-]{40,})$/);
  if (!match) return null;
  const keyHash = await hashKey(match[1]);
  const row = await db.prepare(
    "SELECT users.id, users.email, api_keys.id AS api_key_id FROM api_keys JOIN users ON users.id = api_keys.user_id WHERE api_keys.key_hash = ? AND api_keys.revoked_at IS NULL"
  ).bind(keyHash).first<{ id: string; email: string; api_key_id: string }>();
  if (!row) return null;
  await db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").bind(new Date().toISOString(), row.api_key_id).run();
  return { id: row.id, email: row.email };
}

export async function apiKeysRoute(request: Request, db?: D1Database): Promise<Response> {
  if (!db) return json({ error: "Database is not configured." }, 503);
  if (request.method !== "GET" && request.headers.get("Origin") &&
      request.headers.get("Origin") !== new URL(request.url).origin) {
    return json({ error: "Invalid request origin." }, 403);
  }

  const user = await currentUser(db, request);
  if (!user) return json({ error: "Not authenticated." }, 401);

  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/keys\/([^/]+)$/);
  const keyId = match ? decodeURIComponent(match[1]) : null;

  if (url.pathname === "/api/keys" && request.method === "GET") {
    const result = await db.prepare(
      "SELECT id, name, key_prefix, created_at, last_used_at, revoked_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC"
    ).bind(user.id).all<ApiKeyRow>();
    return json({ keys: result.results || [] });
  }

  if (url.pathname === "/api/keys" && request.method === "POST") {
    let body: { name?: unknown };
    try {
      const raw = await request.text();
      if (raw.length > 5_000) return json({ error: "Request is too large." }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 60) {
      return json({ error: "Key name must be 1 to 60 characters." }, 400);
    }

    const count = await db.prepare(
      "SELECT COUNT(*) AS total FROM api_keys WHERE user_id = ? AND revoked_at IS NULL"
    ).bind(user.id).first<{ total: number }>();
    if ((count?.total || 0) >= 10) {
      return json({ error: "You can have up to 10 active API keys. Revoke one before creating another." }, 409);
    }

    const id = crypto.randomUUID();
    const secret = makeSecret();
    const prefix = secret.slice(0, 16);
    const secretHash = await hashKey(secret);
    const createdAt = new Date().toISOString();
    await db.prepare(
      "INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, user.id, name, prefix, secretHash, createdAt).run();

    return json({
      key: { id, name, key_prefix: prefix, created_at: createdAt },
      secret,
      warning: "Copy this key now. It will not be shown again."
    }, 201);
  }

  if (keyId && request.method === "DELETE") {
    const revokedAt = new Date().toISOString();
    const result = await db.prepare(
      "UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL"
    ).bind(revokedAt, keyId, user.id).run();
    if (!result.meta || result.meta.changes !== 1) {
      return json({ error: "Active API key not found." }, 404);
    }
    return json({ message: "API key revoked successfully." });
  }

  return json({ error: "API key route not found." }, 404);
}
