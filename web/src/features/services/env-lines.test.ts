import { describe, expect, it } from "vitest";
import { adopt, editRow, fromText, lineText, needsValue, refChoices, rowErrors, rowMatches, showText, withValues } from "./env-lines";

const MASK = "********";
const token = { key: "TOKEN", value: MASK, secret: true };
const stored = { id: 1, saved: { name: "TOKEN" } };
const fetched = { id: 1, saved: { name: "TOKEN", value: "s3cret" } };
const ctx = { vars: { HOST: "db.internal" }, secretVars: [] };

describe("editRow", () => {
  it("keeps a stored secret left as it is, or emptied", () => {
    expect(editRow(token, stored, {}).value).toBe(MASK);
    expect(editRow(token, fetched, { text: "s3cret" }).value).toBe(MASK);
    expect(editRow({ ...token, value: "new" }, stored, { text: "" }).value).toBe(MASK);
  });

  it("takes the typed value, and the fetched one under another name or made readable", () => {
    expect(editRow(token, stored, { text: "new" })).toEqual({ ...token, value: "new" });
    expect(editRow(token, fetched, { key: "RENAMED" })).toEqual({ key: "RENAMED", value: "s3cret", secret: true });
    expect(editRow(token, fetched, { secret: false })).toEqual({ key: "TOKEN", value: "s3cret", secret: false });
  });

  it("goes back to the mask when the name does", () => {
    const renamed = editRow(token, fetched, { key: "RENAMED" });
    expect(editRow(renamed, fetched, { key: "TOKEN" })).toEqual(token);
  });

  it("lets a new entry be empty", () => {
    expect(editRow({ key: "A", value: "1", secret: false }, { id: 2 }, { text: "" }).value).toBe("");
  });
});

it("needsValue: the mask only stands for the secret it came from", () => {
  expect(needsValue(token, stored)).toBe(false);
  expect(needsValue({ ...token, key: "RENAMED" }, stored)).toBe(true);
  expect(needsValue({ ...token, secret: false }, stored)).toBe(true);
  expect(needsValue(token, { id: 3 })).toBe(true);
});

it("fromText ties a mask to the stored secret of that name only", () => {
  const d = adopt([token, { key: "A", value: "1", secret: false }]);
  const renamed = fromText(d, `# secrets\nB=${MASK}\nTOKEN=${MASK}`);
  expect(renamed.lines.map((l) => l.saved)).toEqual([undefined, { name: "TOKEN" }]);
});

describe("showText", () => {
  const pem = "-----BEGIN-----\nabc=\n-----END-----\n";
  const loaded = adopt([{ key: "A", value: "1", secret: false }, { key: "KEY", value: MASK, secret: true }, token]);
  const d = showText(withValues(loaded, { TOKEN: "s3cret ", KEY: pem }), true);

  it("shows the fetched secrets, and hides them again", () => {
    expect(d.text).toContain("TOKEN=s3cret");
    expect(d.text).toContain("-----BEGIN-----\nabc=");
    expect(showText(d, false).text).toBe(loaded.text);
  });

  it("changes nothing by itself: secrets left as shown keep what is stored", () => {
    expect(d.rows).toBe(loaded.rows);
    const typed = fromText(d, d.text.replace("A=1", "A=2"));
    expect(typed.rows).toEqual([{ key: "A", value: "2", secret: false }, ...loaded.rows.slice(1)]);
    expect(typed.lines.map((l) => l.saved?.value)).toEqual([undefined, pem, "s3cret "]);
  });

  it("takes a changed secret, a renamed one and one made readable", () => {
    const values = (text: string) => fromText(d, text).rows.map((r) => r.value);
    expect(values("# secrets\nTOKEN=new")).toEqual(["new"]);
    expect(values("# secrets\nRENAMED=s3cret")).toEqual(["s3cret"]);
    expect(values("TOKEN=s3cret")).toEqual(["s3cret"]);
  });

  it("is hidden again by a save", () => {
    expect(adopt([token], d.lot).shown).toBe(false);
  });
});

it("refChoices offers secrets and databases to secrets only", () => {
  const all = { vars: { PASS: MASK, HOST: "db.internal" }, secretVars: ["PASS"], databases: [{ name: "db", kind: "postgres" as const }] };
  expect(refChoices(all, false)).toEqual({ vars: [{ name: "HOST", value: "db.internal", ref: "{{ project.HOST }}", secret: false }], databases: [] });
  expect(refChoices(all, true).vars.map((v) => v.name)).toEqual(["HOST", "PASS"]);
  expect(refChoices(all, true).databases).toBe(all.databases);
});

it("rowErrors says what is wrong with a line", () => {
  expect(rowErrors({ key: "", value: "", secret: false }, { id: 1 }, true, ctx)).toEqual({});
  expect(rowErrors({ key: "", value: "x", secret: false }, { id: 1 }, false, ctx).name).toBe("Missing name");
  expect(rowErrors({ key: "1A", value: "", secret: false }, { id: 1 }, false, ctx).name).toBe("Invalid name");
  expect(rowErrors({ key: "A", value: "", secret: false }, { id: 1 }, true, ctx).name).toBe("Duplicate name");
  expect(rowErrors({ key: "A", value: "{{ project.NOPE }}", secret: false }, { id: 1 }, false, ctx).value).toBe("Unknown project.NOPE");
  expect(rowErrors({ key: "A", value: "{{ project.HOST }}", secret: false }, { id: 1 }, false, ctx)).toEqual({ name: undefined, value: undefined });
});

it("rowMatches never tells what a secret holds", () => {
  expect(rowMatches({ key: "TOKEN", value: "hunter2", secret: true }, "hunter")).toBe(false);
  expect(rowMatches({ key: "TOKEN", value: "hunter2", secret: true }, "tok")).toBe(true);
  expect(rowMatches({ key: "MODE", value: "prod", secret: false }, "PROD")).toBe(true);
});

it("lineText holds nothing for a stored secret until it is fetched", () => {
  expect(lineText(token, stored)).toBe("");
  expect(lineText(token, fetched)).toBe("s3cret");
});
