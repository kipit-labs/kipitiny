import { describe, expect, it } from "vitest";
import { levelRank, logLevel, parseAnsi, stripAnsi } from "./logs";

const E = "\x1b";

describe("stripAnsi", () => {
  it("drops colours, cursor moves and titles", () => {
    expect(stripAnsi(`${E}[1;31merror${E}[0m done`)).toBe("error done");
    expect(stripAnsi(`${E}[2K${E}[1Gline`)).toBe("line");
    expect(stripAnsi(`${E}]0;my title\x07text`)).toBe("text");
    expect(stripAnsi(`${E}]0;title${E}\\text`)).toBe("text");
    expect(stripAnsi(`${E}(Bplain${E}=`)).toBe("plain");
  });

  it("keeps the last carriage-return frame of a progress bar", () => {
    expect(stripAnsi("10%\r50%\r100%")).toBe("100%");
    expect(stripAnsi("done\r")).toBe("done");
    expect(stripAnsi("\r\r")).toBe("");
    expect(stripAnsi("")).toBe("");
  });
});

describe("parseAnsi", () => {
  it("is one segment without escapes", () => {
    expect(parseAnsi("plain text")).toEqual([{ text: "plain text" }]);
    expect(parseAnsi("")).toEqual([{ text: "" }]);
  });

  it("styles each segment and resets on 0 or an empty code", () => {
    expect(parseAnsi(`a${E}[1;31mb${E}[0mc${E}[4md${E}[me`)).toEqual([
      { text: "a" },
      { text: "b", bold: true, fg: "#f87171" },
      { text: "c" },
      { text: "d", underline: true },
      { text: "e" },
    ]);
  });

  it("maps the 16 colours, bright ones and backgrounds", () => {
    expect(parseAnsi(`${E}[32mx`)).toEqual([{ text: "x", fg: "#4ade80" }]);
    expect(parseAnsi(`${E}[91mx`)).toEqual([{ text: "x", fg: "#fca5a5" }]);
    expect(parseAnsi(`${E}[44mx`)).toEqual([{ text: "x", bg: "#60a5fa" }]);
    expect(parseAnsi(`${E}[107mx`)).toEqual([{ text: "x", bg: "#fafafa" }]);
  });

  it("maps 256 colours: the 16, the cube and the grays", () => {
    expect(parseAnsi(`${E}[38;5;3mx`)).toEqual([{ text: "x", fg: "#facc15" }]);
    expect(parseAnsi(`${E}[38;5;196mx`)).toEqual([{ text: "x", fg: "rgb(255,0,0)" }]);
    expect(parseAnsi(`${E}[38;5;21mx`)).toEqual([{ text: "x", fg: "rgb(0,0,255)" }]);
    expect(parseAnsi(`${E}[48;5;232mx`)).toEqual([{ text: "x", bg: "rgb(8,8,8)" }]);
    expect(parseAnsi(`${E}[48;5;255mx`)).toEqual([{ text: "x", bg: "rgb(238,238,238)" }]);
    expect(parseAnsi(`${E}[38:5:196mx`)).toEqual([{ text: "x", fg: "rgb(255,0,0)" }]);
  });

  it("maps true colour and keeps reading codes after it", () => {
    expect(parseAnsi(`${E}[48;2;1;2;3;1mx`)).toEqual([{ text: "x", bg: "rgb(1,2,3)", bold: true }]);
  });

  it("turns single attributes off", () => {
    expect(parseAnsi(`${E}[1;2;3;4;31;42ma${E}[22;23;24;39;49mb`)).toEqual([
      { text: "a", bold: true, dim: true, italic: true, underline: true, fg: "#f87171", bg: "#4ade80" },
      { text: "b" },
    ]);
  });

  it("drops escapes that aren't colours and keeps the last frame", () => {
    expect(parseAnsi(`${E}[2K${E}[32mok`)).toEqual([{ text: "ok", fg: "#4ade80" }]);
    expect(parseAnsi(`${E}[31m50%\r${E}[32m100%`)).toEqual([{ text: "100%", fg: "#4ade80" }]);
  });
});

describe("logLevel", () => {
  it("reads JSON and logfmt levels", () => {
    expect(logLevel('{"time":"x","level":"error","msg":"boom"}')).toBe("error");
    expect(logLevel('{"severity": "WARNING"}')).toBe("warn");
    expect(logLevel('{"log.level":"debug"}')).toBe("debug");
    expect(logLevel("time=x level=info msg=hi")).toBe("info");
    expect(logLevel('lvl="dbg" msg=hi')).toBe("debug");
  });

  it("reads Redis markers", () => {
    expect(logLevel("1:M 09 Oct 2026 10:00:00.000 # Warning: no config")).toBe("warn");
    expect(logLevel("1:M 09 Oct 2026 10:00:00.000 * Ready to accept connections")).toBe("info");
    expect(logLevel("1:C 9 Oct 2026 10:00:00.000 . verbose")).toBe("debug");
    expect(logLevel("1:S 09 Oct 2026 10:00:00.000 - debug")).toBe("debug");
  });

  it("reads klog prefixes", () => {
    expect(logLevel("E1009 10:00:00.000000 1 main.go:1] failed")).toBe("error");
    expect(logLevel("F1009 10:00:00.000000 1 main.go:1] fatal")).toBe("error");
    expect(logLevel("W1009 10:00:00.000000 1 main.go:1] slow")).toBe("warn");
    expect(logLevel("I1009 10:00:00.000000 1 main.go:1] ok")).toBe("info");
  });

  it("reads bracketed levels in any case, and upper-case keywords", () => {
    expect(logLevel("2026/10/09 10:00:00 [error] 29#29: connect() failed")).toBe("error");
    expect(logLevel("<Warn> slow query")).toBe("warn");
    expect(logLevel("(notice) started")).toBe("info");
    expect(logLevel("[TRACE] x")).toBe("debug");
    expect(logLevel("2026-10-09 10:00:00 UTC [1] LOG:  database system is ready")).toBe("info");
    expect(logLevel("FATAL:  password authentication failed")).toBe("error");
    expect(logLevel("WARNING: low disk")).toBe("warn");
  });

  it("reads an access log's HTTP status", () => {
    const access = (status: number) => `1.2.3.4 - - [09/Oct/2026:10:00:00 +0000] "GET / HTTP/1.1" ${status} 612`;
    expect(logLevel(access(502))).toBe("error");
    expect(logLevel(access(404))).toBe("warn");
    expect(logLevel(access(200))).toBe("info");
    expect(logLevel(access(301))).toBe("info");
  });

  it("finds no level in prose", () => {
    expect(logLevel("there was no error today")).toBeUndefined();
    expect(logLevel("hello")).toBeUndefined();
    expect(logLevel("")).toBeUndefined();
    expect(logLevel('{"level":"loud"}')).toBeUndefined();
  });
});

describe("levelRank", () => {
  it("orders debug < info < warn < error", () => {
    expect(levelRank.debug).toBeLessThan(levelRank.info);
    expect(levelRank.info).toBeLessThan(levelRank.warn);
    expect(levelRank.warn).toBeLessThan(levelRank.error);
  });
});
