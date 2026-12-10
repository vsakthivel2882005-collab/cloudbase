import type { D1Database } from "../types";
import { json } from "../lib/response";
import { currentUser } from "./auth";

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

function validName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function projectsRoute(request: Request, db?: D1Database): Promise<Response> {
  if (!db) return json({ error: "Database is not configured." }, 503);
  if (request.method !== "GET" && request.headers.get("Origin") &&
      request.headers.get("Origin") !== new URL(request.url).origin) {
    return json({ error: "Invalid request origin." }, 403);
  }

  const user = await currentUser(db, request);
  if (!user) return json({ error: "Not authenticated." }, 401);

  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
  const projectId = match ? decodeURIComponent(match[1]) : null;

  if (url.pathname === "/api/projects" && request.method === "GET") {
    const result = await db.prepare(
      "SELECT id, name, description, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY created_at DESC"
    ).bind(user.id).all<ProjectRow>();
    return json({ projects: result.results || [] });
  }

  if (url.pathname === "/api/projects" && request.method === "POST") {
    let body: { name?: unknown; description?: unknown };
    try {
      const raw = await request.text();
      if (raw.length > 10_000) return json({ error: "Request is too large." }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }
    const name = validName(body.name);
    const description = typeof body.description === "string" ? body.description.trim() : "";
    if (!name || name.length > 80) return json({ error: "Project name must be 1 to 80 characters." }, 400);
    if (description.length > 500) return json({ error: "Description must be 500 characters or fewer." }, 400);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      "INSERT INTO projects (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, user.id, name, description, now, now).run();
    return json({ project: { id, name, description, created_at: now, updated_at: now } }, 201);
  }

  if (projectId && request.method === "PATCH") {
    let body: { name?: unknown; description?: unknown };
    try {
      const raw = await request.text();
      if (raw.length > 10_000) return json({ error: "Request is too large." }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON request." }, 400);
    }
    const existing = await db.prepare(
      "SELECT id, name, description, created_at, updated_at FROM projects WHERE id = ? AND user_id = ?"
    ).bind(projectId, user.id).first<ProjectRow>();
    if (!existing) return json({ error: "Project not found." }, 404);

    const name = body.name === undefined ? existing.name : validName(body.name);
    const description = body.description === undefined ? existing.description :
      (typeof body.description === "string" ? body.description.trim() : "");
    if (!name || name.length > 80) return json({ error: "Project name must be 1 to 80 characters." }, 400);
    if (description.length > 500) return json({ error: "Description must be 500 characters or fewer." }, 400);
    const updatedAt = new Date().toISOString();
    await db.prepare(
      "UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ? AND user_id = ?"
    ).bind(name, description, updatedAt, projectId, user.id).run();
    return json({ project: { ...existing, name, description, updated_at: updatedAt } });
  }

  if (projectId && request.method === "DELETE") {
    const result = await db.prepare(
      "DELETE FROM projects WHERE id = ? AND user_id = ?"
    ).bind(projectId, user.id).run();
    if (!result.meta || result.meta.changes !== 1) return json({ error: "Project not found." }, 404);
    return json({ message: "Project deleted successfully." });
  }

  return json({ error: "Project route not found." }, 404);
}
