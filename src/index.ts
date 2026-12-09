import type { Env } from "./types";
import { json } from "./lib/response";
import { healthRoute } from "./api/health";
import { authRoute } from "./api/auth";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/auth/")) {
      return authRoute(request, env.DB);
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return healthRoute();
    }

    if (url.pathname === "/api" && request.method === "GET") {
      return json({
        name: "CloudBase API",
        version: "0.2.0",
        status: "authentication-preview",
        endpoints: [
          "/api/health",
          "/api/auth/signup",
          "/api/auth/login",
          "/api/auth/me",
          "/api/auth/logout"
        ]
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "API route not found" }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
