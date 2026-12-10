import { Client } from "pg";
import type { HyperdriveBinding } from "../types";
import { json } from "../lib/response";

export async function postgresHealthRoute(binding?: HyperdriveBinding): Promise<Response> {
  if (!binding?.connectionString) return json({ service: "CloudBase PostgreSQL", status: "not_configured", message: "Create PostgreSQL and connect it through Cloudflare Hyperdrive." }, 503);
  const client = new Client({ connectionString: binding.connectionString });
  try {
    await client.connect();
    const result = await client.query("SELECT current_database() AS database, CURRENT_TIMESTAMP AS server_time");
    return json({ service: "CloudBase PostgreSQL", status: "connected", database: result.rows[0]?.database, serverTime: result.rows[0]?.server_time });
  } catch (error) {
    console.error("PostgreSQL health check failed:", error);
    return json({ service: "CloudBase PostgreSQL", status: "error", message: "Could not connect to PostgreSQL." }, 503);
  } finally { await client.end().catch(() => undefined); }
}
