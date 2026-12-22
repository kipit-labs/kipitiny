import type { Bucket, ObjectPage, StoredObject } from "@/features/objects/objects";
import type { Route } from "./ops";
import { HttpError } from "./state";

/* The objects of the demo's S3 server, reset on reload. */

const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
const object = (key: string, size: number, daysAgo: number, contentType: string): [string, StoredObject] => [
  key,
  { key, size, modified: at(daysAgo), etag: `${size.toString(16)}d41d8cd98f00b204e9800998ecf8`, storageClass: "STANDARD", contentType },
];

const buckets = new Map([
  [
    "uploads",
    new Map([
      object("avatars/ada.webp", 48_213, 12, "image/webp"),
      object("avatars/grace.webp", 51_870, 9, "image/webp"),
      object("invoices/2026/08/INV-0193.pdf", 184_220, 40, "application/pdf"),
      object("invoices/2026/09/INV-0207.pdf", 179_004, 11, "application/pdf"),
      object("export.csv", 2_481_337, 1, "text/csv"),
      object("robots.txt", 26, 90, "text/plain"),
    ]),
  ],
  ["backups", new Map<string, StoredObject>()],
]);

const bucket = (name: string) => {
  const b = buckets.get(decodeURIComponent(name));
  if (!b) throw new HttpError(404, "no such bucket");
  return b;
};

const find = (name: string, key: string) => {
  const o = bucket(name).get(key);
  if (!o) throw new HttpError(404, "no such object");
  return o;
};

function list(name: string, prefix: string): ObjectPage {
  const prefixes = new Set<string>();
  const objects: StoredObject[] = [];
  for (const [key, o] of [...bucket(name)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!key.startsWith(prefix)) continue;
    const slash = key.indexOf("/", prefix.length);
    if (slash >= 0) prefixes.add(key.slice(0, slash + 1));
    else objects.push(o);
  }
  return { prefixes: [...prefixes], objects };
}

export const objectRoutes: Route[] = [
  ["GET", /^\/services\/[^/]+\/data\/buckets$/, (): Bucket[] => [...buckets.keys()].sort().map((name) => ({ name, createdAt: at(120) }))],
  ["GET", /^\/services\/[^/]+\/data\/buckets\/([^/]+)\/objects$/, ({ m, q }) => list(m[1], q.get("prefix") ?? "")],
  ["GET", /^\/services\/[^/]+\/data\/buckets\/([^/]+)\/object$/, ({ m, q }) => find(m[1], q.get("key") ?? "")],
  [
    "PUT",
    /^\/services\/[^/]+\/data\/buckets\/([^/]+)\/object\/content$/,
    ({ m, q, body }) => {
      const key = q.get("key") ?? "";
      if (bucket(m[1]).has(key) && q.get("overwrite") !== "true") throw new HttpError(409, `${key} already exists`);
      const size = body instanceof Blob ? body.size : String(body ?? "").length;
      bucket(m[1]).set(...object(key, size, 0, (body instanceof Blob && body.type) || "application/octet-stream"));
    },
  ],
  [
    "POST",
    /^\/services\/[^/]+\/data\/buckets\/([^/]+)\/objects\/delete$/,
    ({ m, body }) => {
      for (const key of body.keys) bucket(m[1]).delete(key);
    },
  ],
];
