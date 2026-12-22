import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@kipit-labs/kipitidy/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@kipit-labs/kipitidy/dialog";
import { Loading } from "@kipit-labs/kipitidy/loading";
import { ErrorText } from "@/components/common";
import { formatBytes, formatDateTime } from "@/lib/format";
import { objectsApi } from "./objects";

/** An object's details; objectKey is null when closed. */
export function ObjectDetails({ serviceId, bucket, objectKey, onClose }: { serviceId: string; bucket: string; objectKey: string | null; onClose: () => void }) {
  const object = useQuery({
    queryKey: ["objects", serviceId, bucket, "details", objectKey],
    queryFn: () => objectsApi.details(serviceId, bucket, objectKey!),
    enabled: objectKey !== null,
  });
  const o = object.data;
  const rows: [string, string | undefined][] = o
    ? [
        ["Size", `${formatBytes(o.size)} (${o.size.toLocaleString()} bytes)`],
        ["Type", o.contentType],
        ["Modified", formatDateTime(o.modified)],
        ["ETag", o.etag],
        ["Storage class", o.storageClass],
        ...Object.entries(o.metadata ?? {}),
      ]
    : [];
  return (
    <Dialog open={objectKey !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono text-base break-all">{objectKey}</DialogTitle>
          <DialogDescription>In the bucket {bucket}.</DialogDescription>
        </DialogHeader>
        {object.error ? (
          <ErrorText error={object.error} />
        ) : !o ? (
          <Loading />
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {rows.map(
              ([label, value]) =>
                value && (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 break-all">{value}</dd>
                  </div>
                ),
            )}
          </dl>
        )}
        {objectKey !== null && (
          <DialogFooter>
            <Button asChild>
              <a href={objectsApi.downloadUrl(serviceId, bucket, objectKey)} download>
                <Download data-icon="inline-start" /> Download
              </a>
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
