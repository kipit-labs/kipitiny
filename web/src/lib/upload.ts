import { ApiError, request } from "./api";

export type UploadOptions = { onProgress?: (sent: number) => void; signal?: AbortSignal };

/** Sends a file as the body of a PUT, with progress (fetch can't report it). */
export function upload<T>(path: string, body: Blob, { onProgress, signal }: UploadOptions = {}): Promise<T> {
  // The demo answers fetch only.
  if (import.meta.env.MODE === "demo") return request<T>(path, { method: "PUT", body, signal });
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api${path}`);
    xhr.setRequestHeader("Content-Type", body.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => onProgress?.(e.loaded);
    xhr.onload = () => {
      let res: { error?: string } = {};
      try {
        res = JSON.parse(xhr.responseText);
      } catch {
        // not JSON: keep the status text
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(res as T);
      else reject(new ApiError(xhr.status, res.error ?? xhr.statusText));
    };
    xhr.onerror = () => reject(new TypeError("network error"));
    xhr.onabort = () => reject(new DOMException("upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(body);
  });
}
