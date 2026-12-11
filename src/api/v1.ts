import { Client } from "pg";
import type { D1Database, HyperdriveBinding } from "../types";
import { json } from "../lib/response";
import { authenticateApiKey } from "./keys";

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

export async function v1Route(
  request: Request,
  db?: D1Database,
  hyperdrive?: HyperdriveBinding
): Promise<Response> {
  if (!db) return json({ error: "Authentication database is not configured." }, 503);
  if (!hyperdrive?.connectionString) {
    return json({ error: "PostgreSQL is not configured. Check the HYPERDRIVE binding." }, 503);
  }

  // API keys remain authenticated by D1. Project records are stored in Neon,
  // matching the dashboard /api/projects data source.
  const user = await authenticateApiKey(db, request);
  if (!user) {
    return json({ error: "Invalid or revoked API key. Send Authorization: Bearer YOUR_API_KEY." }, 401);
  }

  const url = new URL(request.url);
  const match = url.pathname.match(/^\\/api\\/v1\\/projects\\/([^/]+)$/);
  const projectId = match ? decodeURIComponent(match[1]) : null;
  const client = new Client({ connectionString: hyperdrive.connectionString });

  try {
    await client.connect();

    // Sync only the existing password verifier; raw passwords and API keys are never copied.
    const authUser = await db.prepare(
      "SELECT id, email, password_hash, password_salt, password_iterations, created_at FROM users WHERE id = ?"
    ).bind(user.id).first<UserAuthRow>();
    if (!authUser) return json({ error: "API key owner was not found." }, 401);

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

    // Import legacy D1 projects once per user. New SDK writes go directly to Neon.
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

    if (url.pathname === "/api/v1/projects" && request.method === "GET") {
      const result = await client.query<ProjectRow>(
        "SELECT id, name, description, created_at, updated_at FROM projects WHERE user_id = $1 ORDER BY created_at DESC",
        [user.id]
      );
      return json({ data: result.rows });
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

      const result = await client.query<ProjectRow>(
        `INSERT INTO projects (id, user_id, name, description)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, description, created_at, updated_at`,
        [crypto.randomUUID(), user.id, name, description]
      );
      return json({ data: result.rows[0] }, 201);
    }

    return json({ error: "API v1 route not found." }, 404);
  } catch (error) {
    console.error("CloudBase v1 Neon API error:", error);
    return json({ error: "API service encountered a database error." }, 500);
  } finally {
    await client.end().catch(() => undefined);
  }
}
