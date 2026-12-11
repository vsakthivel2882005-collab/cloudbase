import { Client } from "pg";
import type { D1Database, HyperdriveBinding } from "../types";
import { b2Request, type B2Config } from "../lib/b2";
import { json } from "../lib/response";
import { currentUser } from "./auth";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface BucketRow {
  id: string;
  project_id: string;
  name: string;
  is_public: boolean;
  file_size_limit: string | number | null;
  allowed_mime_types: string[];
  created_at: string;
}
interface ObjectRow {
  id: string;
  bucket_id: string;
  object_key: string;
  content_type: string | null;
  size_bytes: string | number;
  etag: string | null;
  created_at: string;
}
function cleanName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function validObjectKey(value: string): boolean {
  return value.length > 0 && value.length <= 1024 &&
    !value.startsWith("/") && !value.includes("\\") &&
    value.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}
async function readLimitedBody(request: Request, maxBytes: number): Promise<ArrayBuffer | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("UPLOAD_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}
function limitForBucket(value: string | number | null): number {
  const parsed = Number(value || MAX_FILE_BYTES);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : MAX_FILE_BYTES;
}
function safeFilename(value: string): string {
  return value.replace(/[\r\n"\\]/g, "_").slice(0, 180) || "download";
}

export async function storageRoute(
  request: Request,
  db?: D1Database,
  hyperdrive?: HyperdriveBinding,
  storage?: B2Config
): Promise<Response> {
  if (!db) return json({ error: "Authentication database is not configured." }, 503);
  if (!hyperdrive?.connectionString) return json({ error: "PostgreSQL is not configured." }, 503);
  if (!storage?.keyId || !storage.applicationKey || !storage.bucketName || !storage.endpoint) return json({ error: "Backblaze B2 is not configured. Add B2 Worker secrets and variables." }, 503);
  if (request.method !== "GET" && request.headers.get("Origin") &&
      request.headers.get("Origin") !== new URL(request.url).origin) {
    return json({ error: "Invalid request origin." }, 403);
  }

  const user = await currentUser(db, request);
  if (!user) return json({ error: "Not authenticated." }, 401);

  const url = new URL(request.url);
  const projectBuckets = url.pathname.match(/^\/api\/storage\/projects\/([^/]+)\/buckets$/);
  const bucketObjects = url.pathname.match(/^\/api\/storage\/buckets\/([^/]+)\/objects$/);
  const objectMatch = url.pathname.match(/^\/api\/storage\/buckets\/([^/]+)\/objects\/(.+)$/);
  const projectId = projectBuckets ? decodeURIComponent(projectBuckets[1]) : null;
  const bucketId = projectBuckets ? null : (bucketObjects || objectMatch ? decodeURIComponent((bucketObjects || objectMatch)![1]) : null);
  let objectKey: string | null = null;
  try {
    if (objectMatch) objectKey = decodeURIComponent(objectMatch[2]);
  } catch {
    return json({ error: "Invalid object key encoding." }, 400);
  }
  if (projectId && !UUID_RE.test(projectId)) return json({ error: "Invalid project ID." }, 400);
  if (bucketId && !UUID_RE.test(bucketId)) return json({ error: "Invalid bucket ID." }, 400);
  if (!projectBuckets && !bucketObjects && !objectMatch) return json({ error: "Storage route not found." }, 404);

  const client = new Client({ connectionString: hyperdrive.connectionString });
  try {
    await client.connect();

    if (projectId) {
      const ownedProject = await client.query(
        "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
        [projectId, user.id]
      );
      if (!ownedProject.rowCount) return json({ error: "Project not found." }, 404);

      if (request.method === "GET") {
        const result = await client.query<BucketRow>(
          "SELECT id, project_id, name, is_public, file_size_limit, allowed_mime_types, created_at FROM storage_buckets WHERE project_id = $1 ORDER BY created_at DESC",
          [projectId]
        );
        return json({ buckets: result.rows });
      }
      if (request.method === "POST") {
        let body: { name?: unknown; fileSizeLimit?: unknown; allowedMimeTypes?: unknown };
        try {
          const raw = await request.text();
          if (raw.length > 12000) return json({ error: "Request is too large." }, 413);
          body = JSON.parse(raw);
        } catch {
          return json({ error: "Invalid JSON request." }, 400);
        }
        const name = cleanName(body.name);
        if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(name)) {
          return json({ error: "Bucket name must be 2-63 characters using lowercase letters, numbers, underscores or hyphens." }, 400);
        }
        const fileSizeLimit = body.fileSizeLimit === undefined ? MAX_FILE_BYTES : Number(body.fileSizeLimit);
        if (!Number.isSafeInteger(fileSizeLimit) || fileSizeLimit < 1 || fileSizeLimit > MAX_FILE_BYTES) {
          return json({ error: "fileSizeLimit must be between 1 byte and 10 MB for this preview." }, 400);
        }
        const allowed = body.allowedMimeTypes === undefined ? [] : body.allowedMimeTypes;
        if (!Array.isArray(allowed) || allowed.length > 30 ||
            !allowed.every((item) => typeof item === "string" && item.length <= 120 && /^[\w.+-]+\/[\w.+*-]+$/.test(item))) {
          return json({ error: "allowedMimeTypes must be an array of valid MIME types." }, 400);
        }
        const id = crypto.randomUUID();
        const created = await client.query<BucketRow>(
          `INSERT INTO storage_buckets (id, project_id, name, is_public, file_size_limit, allowed_mime_types)
           VALUES ($1, $2, $3, FALSE, $4, $5)
           RETURNING id, project_id, name, is_public, file_size_limit, allowed_mime_types, created_at`,
          [id, projectId, name, fileSizeLimit, allowed]
        );
        return json({ bucket: created.rows[0], message: "Private storage bucket created." }, 201);
      }
      return json({ error: "Method not allowed." }, 405);
    }

    const bucketResult = await client.query<BucketRow>(
      `SELECT b.id, b.project_id, b.name, b.is_public, b.file_size_limit, b.allowed_mime_types, b.created_at
       FROM storage_buckets b JOIN projects p ON p.id = b.project_id
       WHERE b.id = $1 AND p.user_id = $2`,
      [bucketId, user.id]
    );
    const bucket = bucketResult.rows[0];
    if (!bucket) return json({ error: "Bucket not found." }, 404);

    if (bucketObjects) {
      if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
      const result = await client.query<ObjectRow>(
        `SELECT id, bucket_id, object_key, content_type, size_bytes, etag, created_at
         FROM storage_objects WHERE bucket_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [bucket.id, limit]
      );
      return json({ objects: result.rows, limit });
    }

    if (!objectKey || !validObjectKey(objectKey)) return json({ error: "Invalid object key." }, 400);
    const physicalKey = bucket.id + "/" + objectKey;

    if (request.method === "PUT") {
      const contentLength = Number(request.headers.get("Content-Length") || 0);
      if (contentLength > MAX_FILE_BYTES) return json({ error: "File exceeds the 10 MB preview limit." }, 413);
      const contentType = (request.headers.get("Content-Type") || "application/octet-stream").split(";")[0].trim().toLowerCase();
      if (bucket.allowed_mime_types.length && !bucket.allowed_mime_types.includes(contentType)) {
        return json({ error: "This file type is not allowed in the bucket." }, 415);
      }
      let bytes: ArrayBuffer | null;
      try {
        bytes = await readLimitedBody(request, Math.min(limitForBucket(bucket.file_size_limit), MAX_FILE_BYTES));
      } catch (error) {
        if (error instanceof Error && error.message === "UPLOAD_TOO_LARGE") return json({ error: "File exceeds this bucket's size limit." }, 413);
        throw error;
      }
      if (!bytes) return json({ error: "Empty files are not allowed." }, 400);
      const limit = Number(bucket.file_size_limit || MAX_FILE_BYTES);
      if (bytes.byteLength === 0) return json({ error: "Empty files are not allowed." }, 400);
      if (bytes.byteLength > limit || bytes.byteLength > MAX_FILE_BYTES) {
        return json({ error: "File exceeds this bucket's size limit." }, 413);
      }
      const objectId = crypto.randomUUID();
      const uploadedResponse = await b2Request(storage, "PUT", physicalKey, bytes, contentType);
      if (!uploadedResponse.ok) {
        console.error("Backblaze B2 upload failed:", uploadedResponse.status, await uploadedResponse.text());
        return json({ error: "Object storage upload failed." }, 502);
      }
      const uploaded = { etag: uploadedResponse.headers.get("ETag") || "" };
      try {
        const saved = await client.query<ObjectRow>(
          `INSERT INTO storage_objects (id, bucket_id, object_key, content_type, size_bytes, etag, uploaded_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (bucket_id, object_key) DO UPDATE SET
             content_type = EXCLUDED.content_type, size_bytes = EXCLUDED.size_bytes,
             etag = EXCLUDED.etag, uploaded_by = EXCLUDED.uploaded_by, updated_at = NOW()
           RETURNING id, bucket_id, object_key, content_type, size_bytes, etag, created_at`,
          [objectId, bucket.id, objectKey, contentType, bytes.byteLength, uploaded.etag, user.id]
        );
        return json({ object: saved.rows[0], message: "File uploaded successfully." }, 201);
      } catch (error) {
        await b2Request(storage, "DELETE", physicalKey).catch(() => undefined);
        throw error;
      }
    }

    const metadata = await client.query<ObjectRow>(
      "SELECT id, bucket_id, object_key, content_type, size_bytes, etag, created_at FROM storage_objects WHERE bucket_id = $1 AND object_key = $2",
      [bucket.id, objectKey]
    );
    const objectRow = metadata.rows[0];
    if (!objectRow) return json({ error: "Object not found." }, 404);

    if (request.method === "GET") {
      const file = await b2Request(storage, "GET", physicalKey);
      if (file.status === 404) return json({ error: "Stored file is missing." }, 404);
      if (!file.ok || !file.body) {
        console.error("Backblaze B2 download failed:", file.status, await file.text());
        return json({ error: "Object storage download failed." }, 502);
      }
      const headers = new Headers({
        "Content-Type": file.headers.get("Content-Type") || objectRow.content_type || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeFilename(objectKey.split("/").pop() || "download")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      });
      const etag = file.headers.get("ETag");
      if (etag) headers.set("ETag", etag);
      const length = file.headers.get("Content-Length");
      if (length) headers.set("Content-Length", length);
      return new Response(file.body, { status: 200, headers });
    }

    if (request.method === "DELETE") {
      const removed = await b2Request(storage, "DELETE", physicalKey);
      if (!removed.ok) return json({ error: "Object storage delete failed." }, 502);
      await client.query("DELETE FROM storage_objects WHERE bucket_id = $1 AND object_key = $2", [bucket.id, objectKey]);
      return json({ message: "File deleted successfully." });
    }
    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    console.error("CloudBase storage API error:", error);
    return json({ error: "Storage service encountered a database or object-storage error." }, 500);
  } finally {
    await client.end().catch(() => undefined);
  }
}
