import type { D1Database } from "../types";
import { json } from "../lib/response";
import { authenticateApiKey } from "./keys";

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export async function v1Route(request: Request, db?: D1Database): Promise<Response> {
  if (!db) return json({ error: "Database is not configured." }, 503);
  const user = await authenticateApiKey(db, request);
  if (!user) return json({ error: "Invalid or revoked API key. Send Authorization: Bearer YOUR_API_KEY." }, 401);

  const url = new URL(request.url);
  if (url.pathname === "/api/v1/projects" && request.method === "GET") {
    const result = await db.prepare(
      "SELECT id, name, description, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY created_at DESC"
    ).bind(user.id).all<ProjectRow>();
    return json({ data: result.results || [] });
  }

  if (url.pathname === "/api/v1/projects" && request.method === "POST") {
    let body: { name?: unknown; description?: unknown };
    try {
      const raw = await request.text();
      if (raw.length > 10_000) return json({ error: "Request is too large." }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    if (!name || name.length > 80) return json({ error: "Project name must be 1 to 80 characters." }, 400);
    if (description.length > 500) return json({ error: "Description must be 500 characters or fewer." }, 400);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      "INSERT INTO projects (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, user.id, name, description, now, now).run();
    return json({ data: { id, name, description, created_at: now, updated_at: now } }, 201);
  }

  return json({ error: "API v1 route not found." }, 404);
}
