import type { Service } from "@/api";
import { json, request } from "@/lib/api";
import { upload, type UploadOptions } from "@/lib/upload";

export type Bucket = { name: string; createdAt: string };

export type StoredObject = {
  key: string;
  size: number;
  modified: string;
  etag: string;
  storageClass?: string;
  contentType?: string;
  metadata?: Record<string, string>;
};

/** What is right under a prefix; next asks for the following page. */
export type ObjectPage = { prefixes: string[]; objects: StoredObject[]; next?: string };

/** The root keys the manager signs in with (internal/usecase/data/objects.go). */
const rootKeys = [
  ["RUSTFS_ACCESS_KEY", "RUSTFS_SECRET_KEY"],
  ["MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD"],
  ["GARAGE_DEFAULT_ACCESS_KEY", "GARAGE_DEFAULT_SECRET_KEY"],
];

/** Whether an app is an S3 server the manager can browse. */
export const hasObjects = (svc: Pick<Service, "kind" | "env">) => svc.kind === "app" && rootKeys.some((keys) => keys.every((k) => k in svc.env));

const base = (id: string, bucket: string) => `/services/${id}/data/buckets/${encodeURIComponent(bucket)}`;
const params = (q: Record<string, string>) => new URLSearchParams(q).toString();

export const objectsApi = {
  buckets: (id: string) => request<Bucket[]>(`/services/${id}/data/buckets`),
  list: (id: string, bucket: string, prefix: string, page: string) => request<ObjectPage>(`${base(id, bucket)}/objects?${params({ prefix, page })}`),
  details: (id: string, bucket: string, key: string) => request<StoredObject>(`${base(id, bucket)}/object?${params({ key })}`),
  downloadUrl: (id: string, bucket: string, key: string) => `/api${base(id, bucket)}/object/content?${params({ key })}`,
  /** An existing object is a 409 unless overwrite. */
  upload: (id: string, bucket: string, key: string, file: File, { overwrite, ...opts }: UploadOptions & { overwrite?: boolean }) =>
    upload<void>(`${base(id, bucket)}/object/content?${params({ key, ...(overwrite ? { overwrite: "true" } : {}) })}`, file, opts),
  remove: (id: string, bucket: string, keys: string[]) => request<void>(`${base(id, bucket)}/objects/delete`, json("POST", { keys })),
};
