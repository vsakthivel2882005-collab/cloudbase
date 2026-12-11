export interface B2Config {
  keyId?: string;
  applicationKey?: string;
  bucketName?: string;
  endpoint?: string;
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(value: string | ArrayBuffer): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", typeof value === "string" ? new TextEncoder().encode(value) : value));
}
async function hmac(key: ArrayBuffer | string, value: string): Promise<ArrayBuffer> {
  const raw = typeof key === "string" ? new TextEncoder().encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(value));
}
function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}
function encodedPath(bucket: string, key: string): string {
  return "/" + awsEncode(bucket) + "/" + key.split("/").map(awsEncode).join("/");
}
function amzDate(date: Date): { full: string; day: string } {
  const full = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { full, day: full.slice(0, 8) };
}

export async function b2Request(
  config: B2Config,
  method: "PUT" | "GET" | "DELETE",
  key: string,
  body?: ArrayBuffer,
  contentType?: string
): Promise<Response> {
  if (!config.keyId || !config.applicationKey || !config.bucketName || !config.endpoint) {
    throw new Error("Backblaze B2 is not configured. Check Worker secrets and variables.");
  }
  const endpoint = new URL(config.endpoint);
  const regionMatch = endpoint.hostname.match(/^s3\.([^.]+)\.backblazeb2\.com$/i);
  if (!regionMatch) throw new Error("Invalid Backblaze B2 S3 endpoint.");
  const region = regionMatch[1];
  const path = encodedPath(config.bucketName, key);
  const url = new URL(endpoint.origin + path);
  const payloadHash = await sha256(body || new ArrayBuffer(0));
  const date = amzDate(new Date());
  const headers = new Headers({
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": date.full
  });
  if (contentType) headers.set("content-type", contentType);

  const signedNames = ["host", "x-amz-content-sha256", "x-amz-date"];
  const canonicalHeaders: string[] = [
    "host:" + url.host,
    "x-amz-content-sha256:" + payloadHash,
    "x-amz-date:" + date.full
  ];
  if (contentType) {
    signedNames.push("content-type");
    canonicalHeaders.push("content-type:" + contentType.trim().replace(/\s+/g, " "));
  }
  signedNames.sort();
  canonicalHeaders.sort();
  const canonicalRequest = [
    method,
    url.pathname,
    "",
    canonicalHeaders.join("\n") + "\n",
    signedNames.join(";"),
    payloadHash
  ].join("\n");
  const scope = date.day + "/" + region + "/s3/aws4_request";
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    date.full,
    scope,
    await sha256(canonicalRequest)
  ].join("\n");

  const kDate = await hmac("AWS4" + config.applicationKey, date.day);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, "s3");
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, stringToSign));
  headers.set(
    "Authorization",
    "AWS4-HMAC-SHA256 Credential=" + config.keyId + "/" + scope +
    ", SignedHeaders=" + signedNames.join(";") + ", Signature=" + signature
  );

  return fetch(url.toString(), { method, headers, body: method === "PUT" ? body : undefined });
}
