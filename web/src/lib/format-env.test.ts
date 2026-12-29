import { describe, expect, it } from "vitest";
import {
  connectionLabel,
  dbFields,
  dbRef,
  dbRefValid,
  envMap,
  envRef,
  envRows,
  envSecrets,
  formatEnvRows,
  managerRef,
  parseEnvRows,
  refName,
  refsIn,
  sameEnv,
  soleRef,
  splitRefs,
  type EnvRow,
} from "./format";

const row = (key: string, value: string, secret = false): EnvRow => ({ key, value, secret });

describe("parseEnvRows", () => {
  it("reads nothing from empty text", () => {
    expect(parseEnvRows("")).toEqual([]);
    expect(parseEnvRows("\n  \n")).toEqual([]);
  });

  it("splits on the first = and trims the key, not the value", () => {
    expect(parseEnvRows("URL=a=b\n B = 2 \r\nEMPTY=")).toEqual([row("URL", "a=b"), row("B", " 2"), row("EMPTY", "")]);
  });

  it("keeps a line without = as a key with no value", () => {
    expect(parseEnvRows("FLAG")).toEqual([row("FLAG", "")]);
  });

  it("skips comments, and # secrets / # variables switch the section", () => {
    const text = "A=1\n# a comment\n#SECRETS\nS=x\n# Variables \nV=y\n# secrets\nT=z";
    expect(parseEnvRows(text)).toEqual([row("A", "1"), row("S", "x", true), row("V", "y"), row("T", "z", true)]);
  });

  it("doesn't take a longer comment for a section line", () => {
    expect(parseEnvRows("# secrets below\nA=1")).toEqual([row("A", "1")]);
  });
});

describe("formatEnvRows", () => {
  it("writes variables, then secrets under # secrets, dropping empty rows", () => {
    expect(formatEnvRows([row("S", "x", true), row("A", "1"), row("", ""), row("B", "")])).toBe("A=1\nB=\n# secrets\nS=x");
  });

  it("has no # secrets line without secrets", () => {
    expect(formatEnvRows([row("A", "1")])).toBe("A=1");
    expect(formatEnvRows([])).toBe("");
  });

  it("quotes a value on several lines, and keeps other quotes as they are", () => {
    const rows = [row("Q", '"a b"'), row("OPEN", '"x'), row("ESC", '"\\"y"'), row("END", 'z"'), row("KEY", '-----BEGIN-----\nab=\n# "c\\"\n', true), row("LAST", "1", true)];
    expect(formatEnvRows([row("A", 'x\ny"')])).toBe('A="x\ny\\""');
    expect(parseEnvRows(formatEnvRows(rows))).toEqual(rows);
  });

  it("round-trips through parseEnvRows", () => {
    const rows = [row("A", "1"), row("URL", "x=y"), row("S", "secret", true)];
    expect(parseEnvRows(formatEnvRows(rows))).toEqual(rows);
  });
});

describe("envRows", () => {
  it("sorts by name and marks the secrets", () => {
    expect(envRows({ b: "2", a: "1", c: "3" }, ["b"])).toEqual([row("a", "1"), row("b", "2", true), row("c", "3")]);
  });

  it("has no secrets by default", () => {
    expect(envRows({ A: "1" })).toEqual([row("A", "1")]);
    expect(envRows({})).toEqual([]);
  });
});

describe("envMap", () => {
  it("trims names, drops nameless rows, the last duplicate wins", () => {
    expect(envMap([row(" A ", "1"), row("  ", "x"), row("A", "2"), row("B", "")])).toEqual({ A: "2", B: "" });
  });
});

describe("envSecrets", () => {
  it("names the secret rows, trimmed, without nameless ones or password manager references", () => {
    const rows = [row(" S ", "x", true), row("V", "y"), row("", "z", true), row("OP", "{{ op://vault/item/field }}", true)];
    expect(envSecrets(rows)).toEqual(["S"]);
  });

  it("keeps a secret that only contains a reference among other text", () => {
    expect(envSecrets([row("S", "pre-{{ op://vault/item }}", true)])).toEqual(["S"]);
  });
});

describe("database references", () => {
  const dbs = [
    { name: "pg", kind: "postgres" as const },
    { name: "cache", kind: "redis" as const },
  ];

  it("lists the fields each kind has: redis has no database name", () => {
    expect(dbFields.postgres).toContain("DATABASE");
    expect(dbFields.redis).not.toContain("DATABASE");
    expect(dbFields.redis).toContain("PASSWORD");
  });

  it("is valid only for a database of the project with that field", () => {
    expect(dbRefValid(dbs, "pg", "DATABASE")).toBe(true);
    expect(dbRefValid(dbs, "cache", "URL")).toBe(true);
    expect(dbRefValid(dbs, "cache", "DATABASE")).toBe(false);
    expect(dbRefValid(dbs, "other", "URL")).toBe(false);
    expect(dbRefValid(dbs, "pg", "url")).toBe(false);
    expect(dbRefValid(undefined, "pg", "URL")).toBe(false);
    expect(dbRefValid([], "pg", "URL")).toBe(false);
  });

  it("writes references the parser reads back", () => {
    expect(envRef("API_KEY")).toBe("{{ project.API_KEY }}");
    expect(dbRef("pg", "URL")).toBe("{{ db.pg.URL }}");
    expect(soleRef(envRef("API_KEY"))).toEqual({ kind: "project", name: "API_KEY" });
    expect(soleRef(dbRef("pg", "URL"))).toEqual({ kind: "db", db: "pg", field: "URL" });
  });
});

describe("soleRef", () => {
  it("reads each kind of reference", () => {
    expect(soleRef("{{ project.A_1 }}")).toEqual({ kind: "project", name: "A_1" });
    expect(soleRef("{{ db.my-pg.PASSWORD }}")).toEqual({ kind: "db", db: "my-pg", field: "PASSWORD" });
    expect(soleRef("{{ app.web.URL }}")).toEqual({ kind: "app", app: "web", field: "URL" });
    expect(soleRef("{{ app.web.DOMAIN }}")).toEqual({ kind: "app", app: "web", field: "DOMAIN" });
    expect(soleRef("{{ op://vault/item/field }}")).toEqual({ kind: "secret", ref: "op://vault/item/field" });
  });

  it("allows spaces around and inside the braces", () => {
    expect(soleRef("  {{project.A}}  ")).toEqual({ kind: "project", name: "A" });
  });

  it("is null for anything but exactly one valid reference", () => {
    for (const v of [
      "",
      "plain",
      "x{{ project.A }}",
      "{{ project.A }}{{ project.B }}",
      "{{ project.1A }}",
      "{{ db.PG.URL }}",
      "{{ db.pg.url }}",
      "{{ app.web.HOST }}",
      "{{ vault/item }}",
      "{ project.A }",
    ])
      expect(soleRef(v), v).toBeNull();
  });
});

describe("refName", () => {
  it("names each kind as messages show it", () => {
    expect(refName({ kind: "project", name: "A" })).toBe("project.A");
    expect(refName({ kind: "db", db: "pg", field: "URL" })).toBe("db.pg.URL");
    expect(refName({ kind: "app", app: "web", field: "DOMAIN" })).toBe("app.web.DOMAIN");
    expect(refName({ kind: "secret", ref: "op://v/i/f" })).toBe("op://v/i/f");
  });
});

describe("connectionLabel", () => {
  it("adds the connection's name unless it's the default one", () => {
    expect(connectionLabel({ providerName: "Proton Pass", name: "" })).toBe("Proton Pass");
    expect(connectionLabel({ providerName: "Proton Pass", name: "work" })).toBe("Proton Pass (work)");
  });
});

describe("managerRef", () => {
  it("splits a password manager reference into scheme and path", () => {
    expect(managerRef("{{ op://vault/item/field }}")).toEqual({ scheme: "op", path: ["vault", "item", "field"] });
  });

  it("drops empty path segments", () => {
    expect(managerRef("{{ pass+x://a//b/ }}")).toEqual({ scheme: "pass+x", path: ["a", "b"] });
  });

  it("is null for other references and text around a reference", () => {
    expect(managerRef("{{ project.A }}")).toBeNull();
    expect(managerRef("x {{ op://vault/item }}")).toBeNull();
    expect(managerRef("")).toBeNull();
  });
});

describe("refsIn", () => {
  it("finds every reference in order", () => {
    expect(refsIn("postgres://{{ db.pg.USER }}:{{db.pg.PASSWORD}}@h/{{ project.DB }}")).toEqual([
      { kind: "db", db: "pg", field: "USER" },
      { kind: "db", db: "pg", field: "PASSWORD" },
      { kind: "project", name: "DB" },
    ]);
  });

  it("finds none in plain text", () => {
    expect(refsIn("")).toEqual([]);
    expect(refsIn("no {{ references }} here")).toEqual([]);
  });
});

describe("splitRefs", () => {
  it("cuts a value into text and references, in order", () => {
    expect(splitRefs("a{{ project.A }}b")).toEqual([{ text: "a" }, { ref: { kind: "project", name: "A" }, raw: "{{ project.A }}" }, { text: "b" }]);
  });

  it("has no empty text between or around references", () => {
    expect(splitRefs("{{ project.A }}{{ app.web.URL }}")).toEqual([
      { ref: { kind: "project", name: "A" }, raw: "{{ project.A }}" },
      { ref: { kind: "app", app: "web", field: "URL" }, raw: "{{ app.web.URL }}" },
    ]);
  });

  it("is one text part without references, and nothing for an empty value", () => {
    expect(splitRefs("plain")).toEqual([{ text: "plain" }]);
    expect(splitRefs("")).toEqual([]);
  });
});

describe("sameEnv", () => {
  it("ignores order and nameless rows", () => {
    expect(sameEnv([row("B", "2"), row("", "x"), row("A", "1", true)], { A: "1", B: "2" }, ["A"])).toBe(true);
  });

  it("sees a changed value, a missing variable and a changed secret flag", () => {
    expect(sameEnv([row("A", "2")], { A: "1" })).toBe(false);
    expect(sameEnv([row("A", "1")], { A: "1", B: "2" })).toBe(false);
    expect(sameEnv([row("A", "1", true)], { A: "1" })).toBe(false);
  });

  it("doesn't count a password manager reference as a secret", () => {
    expect(sameEnv([row("A", "{{ op://v/i }}", true)], { A: "{{ op://v/i }}" })).toBe(true);
  });
});
