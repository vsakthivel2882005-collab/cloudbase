import { json } from "../lib/response";

export function healthRoute(): Response {
  return json({
    service: "CloudBase",
    status: "healthy",
    version: "0.1.0",
    message: "CloudBase API is running"
  });
}
