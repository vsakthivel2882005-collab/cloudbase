import type { Env } from "./types";
import { json } from "./lib/response";
import { healthRoute } from "./api/health";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/health" && request.method === "GET") {
        return healthRoute();
      }

      if (url.pathname === "/api" && request.method === "GET") {
        return json({
          name: "CloudBase API",
          version: "0.1.0",
          status: "early-development",
          endpoints: ["/api/health"]
        });
      }

      return json({ error: "API route not found" }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
