import type { D1Database } from "../types";
import { json } from "../lib/response";

const SESSION_COOKIE = "__Host-cb_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;
export const PBKDF2_ITERATIONS = 100_000;

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  created_at: string;
}

export interface SessionUser {
  id: string;
  email: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function randomToken(bytes = 32): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return toBase64Url(data);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(digest));
}

async function hashPassword(password: string, salt: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromBase64Url(salt), iterations },
    key,
    256
  );
  return toBase64Url(new Uint8Array(bits));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get("Cookie") || "";
  for (const part of cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

function setSessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

function originAllowed(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return !origin || origin === new URL(request.url).origin;
}

async function createSession(db: D1Database, userId: string): Promise<string> {
  const token = randomToken();
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  await db.prepare(
    "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), userId, tokenHash, expiresAt, new Date().toISOString()).run();
  return token;
}

export async function currentUser(db: D1Database, request: Request): Promise<SessionUser | null> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    "SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?"
  ).bind(tokenHash, new Date().toISOString()).first<SessionUser>();
  return row;
}

export async function authRoute(request: Request, db?: D1Database): Promise<Response> {
  if (!db) return json({ error: "Authentication database is not configured. Create the CloudBase D1 database and bind it as DB." }, 503);

  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "POST" && !originAllowed(request)) {
    return json({ error: "Invalid request origin." }, 403);
  }

  if (path === "/api/auth/signup" && request.method === "POST") {
    let body: { email?: string; password?: string };
    try {
      const raw = await request.text();
      if (raw.length > 10_000) return json({ error: "Request is too large." }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }

    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return json({ error: "Enter a valid email address." }, 400);
    }
    if (password.length < 10 || password.length > 128) {
      return json({ error: "Password must contain 10 to 128 characters." }, 400);
    }

    const existing = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
    if (existing) return json({ error: "An account with this email already exists." }, 409);

    const id = crypto.randomUUID();
    const salt = randomToken(16);
    const passwordHash = await hashPassword(password, salt);
    try {
      await db.prepare(
        "INSERT INTO users (id, email, password_hash, password_salt, password_iterations, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(id, email, passwordHash, salt, PBKDF2_ITERATIONS, new Date().toISOString()).run();
    } catch {
      return json({ error: "Could not create account. The email may already be registered." }, 409);
    }

    const token = await createSession(db, id);
    return json({ user: { id, email }, message: "Account created successfully." }, 201, {
      "Set-Cookie": setSessionCookie(token)
    });
  }

  if (path === "/api/auth/login" && request.method === "POST") {
    let body: { email?: string; password?: string };
    try {
      const raw = await request.text();
      if (raw.length > 10_000) return json({ error: "Request is too large." }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }

    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const user = await db.prepare(
      "SELECT id, email, password_hash, password_salt, password_iterations, created_at FROM users WHERE email = ?"
    ).bind(email).first<UserRow>();

    if (!user || password.length > 128) return json({ error: "Invalid email or password." }, 401);
    const candidate = await hashPassword(password, user.password_salt, user.password_iterations);
    if (!safeEqual(candidate, user.password_hash)) return json({ error: "Invalid email or password." }, 401);

    const token = await createSession(db, user.id);
    return json({ user: { id: user.id, email: user.email }, message: "Login successful." }, 200, {
      "Set-Cookie": setSessionCookie(token)
    });
  }

  if (path === "/api/auth/me" && request.method === "GET") {
    const user = await currentUser(db, request);
    if (!user) return json({ error: "Not authenticated." }, 401);
    return json({ user });
  }

  if (path === "/api/auth/logout" && request.method === "POST") {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) {
      await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    }
    return json({ message: "Logged out successfully." }, 200, {
      "Set-Cookie": clearSessionCookie()
    });
  }

  return json({ error: "Authentication route not found." }, 404);
}
