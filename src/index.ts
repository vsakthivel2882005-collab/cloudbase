import type { Env } from "./types";
import { json } from "./lib/response";
import { healthRoute } from "./api/health";
import { authRoute, PBKDF2_ITERATIONS } from "./api/auth";
import { projectsRoute } from "./api/projects";
import { apiKeysRoute } from "./api/keys";
import { v1Route } from "./api/v1";
import { postgresHealthRoute } from "./api/postgres-health";
import { storageRoute } from "./api/storage";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/v1" || url.pathname.startsWith("/api/v1/")) {
      try {
        return await v1Route(request, env.DB, env.HYPERDRIVE);
      } catch (error) {
        console.error("CloudBase v1 API error:", error);
        return json({ error: "API service encountered an internal error." }, 500);
      }
    }

    if (url.pathname === "/api/storage" || url.pathname.startsWith("/api/storage/")) {
      try {
        return await storageRoute(request, env.DB, env.HYPERDRIVE, {
          keyId: env.B2_KEY_ID,
          applicationKey: env.B2_APPLICATION_KEY,
          bucketName: env.B2_BUCKET_NAME,
          endpoint: env.B2_ENDPOINT
        });
      } catch (error) {
        console.error("CloudBase storage API error:", error);
        return json({ error: "Storage service encountered an internal error." }, 500);
      }
    }

    if (url.pathname === "/api/keys" || url.pathname.startsWith("/api/keys/")) {
      try {
        return await apiKeysRoute(request, env.DB);
      } catch (error) {
        console.error("CloudBase API keys error:", error);
        const details = error instanceof Error ? error.message : String(error);
        return json({ error: "API keys service encountered an internal error.", details }, 500);
      }
    }

    if (url.pathname === "/api/projects" || url.pathname.startsWith("/api/projects/")) {
      try {
        return await projectsRoute(request, env.DB, env.HYPERDRIVE);
      } catch (error) {
        console.error("CloudBase projects API error:", error);
        return json({ error: "Projects service encountered an internal error." }, 500);
      }
    }

    if (url.pathname.startsWith("/api/auth/")) {
      try {
        return await authRoute(request, env.DB);
      } catch (error) {
        console.error("CloudBase auth API error:", error);
        const details = error instanceof Error ? error.message : String(error);
        return json({
          error: "Authentication service encountered an internal error.",
          details
        }, 500);
      }
    }

    if (url.pathname === "/api/health/postgres" && request.method === "GET") {
      return postgresHealthRoute(env.HYPERDRIVE);
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return healthRoute();
    }

    if (url.pathname === "/api" && request.method === "GET") {
      return json({
        name: "CloudBase API",
        version: "0.6.0",
        authPbkdf2Iterations: PBKDF2_ITERATIONS,
        status: "hybrid-auth-d1-projects-postgres",
        endpoints: [
          "/api/health",
          "/api/health/postgres",
          "/api/auth/signup",
          "/api/auth/login",
          "/api/auth/me",
          "/api/auth/logout",
          "/api/projects",
          "/api/keys",
          "/api/v1/projects"
        ]
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "API route not found" }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
