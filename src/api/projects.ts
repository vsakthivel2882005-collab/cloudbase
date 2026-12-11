import { Client } from "pg";
import type { D1Database, HyperdriveBinding } from "../types";
import { json } from "../lib/response";
import { currentUser } from "./auth";

interface ProjectRow {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

interface UserAuthRow {
  id: string;
  email: string;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  created_at: string;
}

interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

function validName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function projectsRoute(
  request: Request,
  db?: D1Database,
  hyperdrive?: HyperdriveBinding
): Promise<Response> {
  if (!db) return json({ error: "Authentication database is not configured." }, 503);
  if (!hyperdrive?.connectionString) {
    return json({ error: "PostgreSQL is not configured. Check the HYPERDRIVE binding." }, 503);
  }
  if (request.method !== "GET" && request.headers.get("Origin") &&
      request.headers.get("Origin") !== new URL(request.url).origin) {
    return json({ error: "Invalid request origin." }, 403);
  }

  // Keep the existing D1 session cookie authentication while project data moves to Neon.
  const user = await currentUser(db, request);
  if (!user) return json({ error: "Not authenticated." }, 401);

  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
  const projectId = match ? decodeURIComponent(match[1]) : null;
  const client = new Client({ connectionString: hyperdrive.connectionString });

  try {
    await client.connect();

    // Mirror the authenticated user's existing password verifier into Neon.
    // Authentication remains on D1 in this rollout; no plaintext password is transferred.
    const authUser = await db.prepare(
      "SELECT id, email, password_hash, password_salt, password_iterations, created_at FROM users WHERE id = ?"
    ).bind(user.id).first<UserAuthRow>();
    if (!authUser) return json({ error: "Authenticated user record was not found." }, 401);

    await client.query(
      `INSERT INTO users (id, email, password_hash, password_salt, password_iterations, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         email = EXCLUDED.email,
         password_hash = EXCLUDED.password_hash,
         password_salt = EXCLUDED.password_salt,
         password_iterations = EXCLUDED.password_iterations`,
      [authUser.id, authUser.email, authUser.password_hash, authUser.password_salt,
       authUser.password_iterations, authUser.created_at]
    );

    // Mirror the current user's active session hashes. Raw session cookies are never stored in Neon.
    const activeSessions = await db.prepare(
      "SELECT id, user_id, token_hash, expires_at, created_at FROM sessions WHERE user_id = ? AND expires_at > ?"
    ).bind(user.id, new Date().toISOString()).all<SessionRow>();
    for (const session of activeSessions.results || []) {
      await client.query(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
        [session.id, session.user_id, session.token_hash, session.expires_at, session.created_at]
      );
    }

    // Import this user's legacy D1 projects once, then Neon becomes the project-data source.
    await client.query(
      `CREATE TABLE IF NOT EXISTS cloudbase_user_migrations (
         user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
         projects_imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`
    );
    const migration = await client.query(
      "SELECT user_id FROM cloudbase_user_migrations WHERE user_id = $1",
      [user.id]
    );
    if (migration.rowCount === 0) {
      const legacyProjects = await db.prepare(
        "SELECT id, name, description, created_at, updated_at FROM projects WHERE user_id = ?"
      ).bind(user.id).all<ProjectRow>();
      for (const project of legacyProjects.results || []) {
        await client.query(
          `INSERT INTO projects (id, user_id, name, description, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [project.id, user.id, project.name, project.description || "",
           project.created_at, project.updated_at || project.created_at]
        );
      }
      await client.query(
        "INSERT INTO cloudbase_user_migrations (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
        [user.id]
      );
    }

    if (url.pathname === "/api/projects" && request.method === "GET") {
      const result = await client.query<ProjectRow>(
        "SELECT id, name, description, created_at, updated_at FROM projects WHERE user_id = $1 ORDER BY created_at DESC",
        [user.id]
      );
      return json({ projects: result.rows });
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
      const result = await client.query<ProjectRow>(
        `INSERT INTO projects (id, user_id, name, description)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, description, created_at, updated_at`,
        [id, user.id, name, description]
      );
      return json({ project: result.rows[0] }, 201);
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

      const existingResult = await client.query<ProjectRow>(
        "SELECT id, name, description, created_at, updated_at FROM projects WHERE id = $1 AND user_id = $2",
        [projectId, user.id]
      );
      const existing = existingResult.rows[0];
      if (!existing) return json({ error: "Project not found." }, 404);

      const name = body.name === undefined ? existing.name : validName(body.name);
      const description = body.description === undefined ? (existing.description || "") :
        (typeof body.description === "string" ? body.description.trim() : "");
      if (!name || name.length > 80) return json({ error: "Project name must be 1 to 80 characters." }, 400);
      if (description.length > 500) return json({ error: "Description must be 500 characters or fewer." }, 400);

      const updated = await client.query<ProjectRow>(
        `UPDATE projects SET name = $1, description = $2, updated_at = NOW()
         WHERE id = $3 AND user_id = $4
         RETURNING id, name, description, created_at, updated_at`,
        [name, description, projectId, user.id]
      );
      return json({ project: updated.rows[0] });
    }

    if (projectId && request.method === "DELETE") {
      const deleted = await client.query(
        "DELETE FROM projects WHERE id = $1 AND user_id = $2",
        [projectId, user.id]
      );
      if (deleted.rowCount !== 1) return json({ error: "Project not found." }, 404);
      return json({ message: "Project deleted successfully." });
    }

    return json({ error: "Project route not found." }, 404);
  } catch (error) {
    console.error("CloudBase Neon projects API error:", error);
    return json({ error: "Projects service encountered a database error." }, 500);
  } finally {
    await client.end().catch(() => undefined);
  }
}
