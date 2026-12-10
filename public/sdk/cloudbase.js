/**
 * CloudBase JavaScript SDK (ES module)
 * Keep API keys on a trusted server. Never embed a production key in public browser code.
 */
export class CloudBase {
  constructor({ url = "https://cloudbase.vsakthivel2882005.workers.dev", apiKey, fetchImpl = globalThis.fetch } = {}) {
    if (!apiKey || typeof apiKey !== "string") throw new Error("CloudBase requires an API key.");
    if (typeof fetchImpl !== "function") throw new Error("Fetch is not available in this environment.");
    this.baseUrl = String(url).replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
  }
  async request(path, { method = "GET", body } = {}) {
    const response = await this.fetch(this.baseUrl + path, {
      method,
      headers: {
        Authorization: "Bearer " + this.apiKey,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("CloudBase returned an invalid response."); }
    if (!response.ok) {
      const error = new Error(payload.error || "CloudBase request failed.");
      error.status = response.status;
      error.details = payload;
      throw error;
    }
    return payload;
  }
  async listProjects() {
    const result = await this.request("/api/v1/projects");
    return result.data || [];
  }
  async createProject({ name, description = "" } = {}) {
    const result = await this.request("/api/v1/projects", {
      method: "POST", body: { name, description }
    });
    return result.data;
  }
}
export default CloudBase;
