import { useEffect, useRef } from "react";
import { useBlocker, type Location } from "react-router";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { useUnsaved } from "@kipit-labs/kipitidy/save-bar";
import { leavesForms } from "@/features/layout/leaves-forms";

/** Asks before leaving forms with unsaved changes: another page or tab of the app, or the browser's tab closing. */
export function UnsavedGuard() {
  // Mounted only then: the router takes one blocker at a time, and the database browser has its own.
  return useUnsaved() && <Guard />;
}

function Guard() {
  const blocker = useBlocker(({ currentLocation, nextLocation }: { currentLocation: Location; nextLocation: Location }) => leavesForms(currentLocation, nextLocation));
  // Confirming closes the dialog too, which must not cancel the navigation it just let through.
  const leaving = useRef(false);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  return (
    <ConfirmDialog
      open={blocker.state === "blocked"}
      onOpenChange={(open) => !open && !leaving.current && blocker.state === "blocked" && blocker.reset()}
      title="Discard your unsaved changes?"
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={() => {
        if (blocker.state !== "blocked") return;
        leaving.current = true;
        blocker.proceed();
      }}
    />
  );
}
