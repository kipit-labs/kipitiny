import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Database, File, FolderUp, RefreshCw, Trash2, Upload } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@kipit-labs/kipitidy/button";
import { Checkbox } from "@kipit-labs/kipitidy/checkbox";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@kipit-labs/kipitidy/dropdown-menu";
import { Loading } from "@kipit-labs/kipitidy/loading";
import type { Service } from "@/api";
import { Empty, ErrorText } from "@/components/common";
import { droppedFiles, pickedFiles, UploadPanel, useUploads } from "@/features/files/uploads";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ObjectDetails } from "./object-details";
import { ObjectRow, PrefixRow } from "./object-rows";
import { objectsApi } from "./objects";

/** The buckets of an app that is an S3 server, and the objects in them. The place is kept in the URL (?bucket=&prefix=). */
export function ObjectsTab({ svc, writable }: { svc: Service; writable: boolean }) {
  const [params, setParams] = useSearchParams();
  const bucket = params.get("bucket") ?? "";
  const prefix = params.get("prefix") ?? "";
  const go = (bucket: string, prefix = "") =>
    setParams((q) => {
      for (const [k, v] of Object.entries({ bucket, prefix })) {
        if (v) q.set(k, v);
        else q.delete(k);
      }
      return q;
    });
  if (!svc.containers.some((c) => !c.retired && c.state === "running")) return <Empty>The app is stopped. Start it to see its objects.</Empty>;
  if (!bucket) return <Buckets serviceId={svc.id} onOpen={go} />;
  // Not keyed by prefix: uploads go on while looking elsewhere in the bucket.
  return <BucketView key={bucket} serviceId={svc.id} bucket={bucket} prefix={prefix} writable={writable} onOpen={go} />;
}

function Buckets({ serviceId, onOpen }: { serviceId: string; onOpen: (bucket: string) => void }) {
  const buckets = useQuery({ queryKey: ["objects", serviceId, "buckets"], queryFn: () => objectsApi.buckets(serviceId) });
  if (buckets.isPending) return <Loading />;
  if (buckets.error) return <ErrorText error={buckets.error} />;
  if (buckets.data.length === 0) return <Empty>No bucket yet: create one with the app or its own console.</Empty>;
  return (
    <ul aria-label="Buckets" className="divide-y overflow-hidden rounded-lg border bg-card">
      {buckets.data.map((b) => (
        <li key={b.name}>
          <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60" onClick={() => onOpen(b.name)}>
            <Database className="size-[18px] shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{b.name}</span>
            <span className="hidden text-sm text-muted-foreground sm:inline">created {formatDateTime(b.createdAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function BucketView({ serviceId, bucket, prefix, writable, onOpen }: { serviceId: string; bucket: string; prefix: string; writable: boolean; onOpen: (bucket: string, prefix?: string) => void }) {
  const qc = useQueryClient();
  const listing = useInfiniteQuery({
    queryKey: ["objects", serviceId, bucket, prefix],
    queryFn: ({ pageParam }) => objectsApi.list(serviceId, bucket, prefix, pageParam),
    initialPageParam: "",
    getNextPageParam: (last) => last.next || undefined,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["objects", serviceId, bucket] });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const go = (bucket: string, prefix?: string) => {
    setSelected(new Set());
    onOpen(bucket, prefix);
  };
  const [details, setDetails] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const uploads = useUploads(
    (path, file, opts) => objectsApi.upload(serviceId, bucket, path.slice(bucket.length + 1), file, opts),
    refresh,
    (n) => toast.success(n === 1 ? "Object uploaded" : `${n} objects uploaded`),
  );
  const uploadDir = `${bucket}/${prefix}`.replace(/\/$/, "");
  const remove = useMutation({
    meta: { error: "Couldn't delete" },
    mutationFn: (keys: string[]) => objectsApi.remove(serviceId, bucket, keys),
    onSuccess: (_, keys) => toast.success(keys.length === 1 ? `Deleted ${baseName(keys[0])}` : `Deleted ${keys.length} objects`),
    onSettled: () => {
      setSelected(new Set());
      refresh();
    },
  });

  const prefixes = listing.data?.pages.flatMap((p) => p.prefixes) ?? [];
  // A "folder" made by a console is an empty object named as the prefix: it isn't one of its own.
  const objects = listing.data?.pages.flatMap((p) => p.objects).filter((o) => o.key !== prefix) ?? [];
  const picked = objects.filter((o) => selected.has(o.key)).map((o) => o.key);
  const toggle = (key: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (writable) uploads.add(uploadDir, await droppedFiles(e.dataTransfer));
  };
  const onDragOver = (e: DragEvent) => {
    if (!writable || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setDragging(true);
  };
  const crumbs = prefix.split("/").slice(0, -1);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <nav aria-label="Prefix" className="flex min-w-0 basis-full flex-wrap items-center gap-0.5 font-mono text-sm sm:flex-1 sm:basis-auto">
          <Crumb onClick={() => go("")}>Buckets</Crumb>
          {[bucket, ...crumbs].map((c, i) => (
            <span key={i} className="flex items-center gap-0.5">
              <ChevronRight className="size-3.5 text-muted-foreground" />
              <Crumb onClick={() => go(bucket, crumbs.slice(0, i).map((p) => `${p}/`).join(""))} current={i === crumbs.length}>
                {c}
              </Crumb>
            </span>
          ))}
        </nav>
        {picked.length > 0 ? (
          <>
            <span className="px-1 text-sm text-muted-foreground">{picked.length} selected</span>
            <Button size="sm" variant="outline" className="text-destructive" onClick={() => setDeleting(picked)}>
              <Trash2 /> Delete
            </Button>
          </>
        ) : (
          writable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm">
                  <Upload /> Upload
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                  <File /> Files
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => folderInput.current?.click()}>
                  <FolderUp /> Folder
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        )}
        <Button size="icon-sm" variant="ghost" title="Refresh" onClick={refresh}>
          <RefreshCw className={cn(listing.isFetching && "animate-spin")} />
        </Button>
      </div>

      {[fileInput, folderInput].map((ref, i) => (
        <input
          key={i}
          ref={ref}
          type="file"
          multiple
          hidden
          aria-label={i ? "Upload a folder" : "Upload files"}
          // webkitdirectory is not in React's types; every current browser has it.
          {...(i ? { webkitdirectory: "" } : {})}
          onChange={(e) => {
            if (e.target.files) uploads.add(uploadDir, pickedFiles(e.target.files));
            e.target.value = "";
          }}
        />
      ))}

      <div
        onDragOver={onDragOver}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragging(false)}
        onDrop={onDrop}
        className={cn("relative max-h-[65vh] min-h-48 overflow-auto rounded-lg border bg-card", dragging && "border-primary ring-[3px] ring-primary/30")}
      >
        {listing.isPending ? (
          <Loading />
        ) : listing.error ? (
          <div className="flex min-h-48 items-center justify-center px-6 py-10 text-center">
            <ErrorText error={listing.error} />
          </div>
        ) : prefixes.length + objects.length === 0 ? (
          <p className="px-3 py-10 text-center text-sm text-muted-foreground">Nothing here.{writable && " Drop files here or use Upload."}</p>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-10 bg-card text-left text-xs text-muted-foreground">
              <tr>
                {writable && (
                  <th scope="col" className="w-10 border-b py-2.5 pl-4">
                    {objects.length > 0 && (
                      <Checkbox
                        aria-label="Select all"
                        checked={picked.length === objects.length ? true : picked.length > 0 ? "indeterminate" : false}
                        onCheckedChange={() => setSelected(picked.length === objects.length ? new Set() : new Set(objects.map((o) => o.key)))}
                      />
                    )}
                  </th>
                )}
                <th scope="col" className="w-full border-b px-3 py-2.5 font-normal">
                  Name
                </th>
                <th scope="col" className="border-b px-3 py-2.5 text-right font-normal">
                  Size
                </th>
                <th scope="col" className="hidden border-b px-3 py-2.5 font-normal sm:table-cell">
                  Modified
                </th>
                <th scope="col" className="w-12 border-b" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {prefixes.map((p) => (
                <PrefixRow key={p} name={baseName(p)} writable={writable} onOpen={() => go(bucket, p)} />
              ))}
              {objects.map((o) => (
                <ObjectRow
                  key={o.key}
                  object={o}
                  name={baseName(o.key)}
                  writable={writable}
                  selected={selected.has(o.key)}
                  downloadUrl={objectsApi.downloadUrl(serviceId, bucket, o.key)}
                  onOpen={() => setDetails(o.key)}
                  onToggle={() => toggle(o.key)}
                  onDelete={() => setDeleting([o.key])}
                />
              ))}
            </tbody>
          </table>
        )}
        {listing.hasNextPage && (
          <div className="p-3 text-center">
            <Button size="sm" variant="outline" loading={listing.isFetchingNextPage} onClick={() => listing.fetchNextPage()}>
              Load more
            </Button>
          </div>
        )}
        {dragging && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/70 text-sm font-medium">
            Drop to upload into {uploadDir}
          </div>
        )}
      </div>

      <UploadPanel uploads={uploads} />
      <ObjectDetails serviceId={serviceId} bucket={bucket} objectKey={details} onClose={() => setDetails(null)} />
      <ConfirmDialog
        open={deleting.length > 0}
        onOpenChange={(o) => !o && setDeleting([])}
        title={deleting.length === 1 ? `Delete ${baseName(deleting[0])}?` : `Delete ${deleting.length} objects?`}
        description={`From the bucket ${bucket}. This can't be undone, except from a backup.`}
        onConfirm={() => remove.mutate(deleting)}
      />
    </div>
  );
}

/** The last part of a key or prefix. */
const baseName = (key: string) => key.replace(/\/$/, "").split("/").pop() || key;

function Crumb({ onClick, current, children }: { onClick: () => void; current?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? "location" : undefined}
      className={cn("rounded px-1.5 py-0.5 hover:bg-muted", current ? "font-medium text-foreground" : "text-muted-foreground")}
    >
      {children}
    </button>
  );
}
