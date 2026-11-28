import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { usePending } from "./pending";

type Staged = { edits: Record<string, unknown>; deletes: Record<string, unknown>; inserts: unknown[] };

/** The counts usePending shows for these staged changes, rendered once. */
function counts(staged: Staged) {
  const got: ReturnType<typeof usePending<Staged>>[] = [];
  renderToStaticMarkup(<Probe staged={staged} see={(p) => got.push(p)} />);
  return got[0].counts.map((c) => [c.label, c.n]);
}

function Probe({ staged, see }: { staged: Staged; see: (p: ReturnType<typeof usePending<Staged>>) => void }) {
  see(usePending(staged, true));
  return null;
}

it("counts nothing pending", () => {
  expect(counts({ edits: {}, deletes: {}, inserts: [] })).toEqual([
    ["edited", 0],
    ["new", 0],
    ["to delete", 0],
  ]);
});

it("counts edits, inserts and deletes, an edited row being deleted counting once", () => {
  expect(counts({ edits: { a: 1, b: 2 }, deletes: { b: true, c: true }, inserts: [{}, {}, {}] })).toEqual([
    ["edited", 1],
    ["new", 3],
    ["to delete", 2],
  ]);
});
