import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { friendlyError } from "./errors";

describe("friendlyError", () => {
  it("explains a network failure", () => {
    expect(friendlyError(new TypeError("Failed to fetch"))).toBe("Can't reach the manager. Check that it's running and try again.");
  });

  it("has a generic sentence for what isn't an error or says nothing", () => {
    for (const e of ["boom", undefined, null, 42, new Error(""), new Error("   ")]) expect(friendlyError(e)).toBe("Something went wrong. Try again.");
  });

  it("explains a bare 401 or 403, but keeps the server's own reason", () => {
    expect(friendlyError(new ApiError(401, ""))).toBe("Your session has expired. Sign in again.");
    expect(friendlyError(new ApiError(401, "Unauthorized"))).toBe("Your session has expired. Sign in again.");
    expect(friendlyError(new ApiError(401, "wrong password"))).toBe("Wrong password.");
    expect(friendlyError(new ApiError(403, "forbidden"))).toBe("You don't have permission to do this.");
    expect(friendlyError(new ApiError(403, "Forbidden"))).toBe("You don't have permission to do this.");
    expect(friendlyError(new ApiError(403, "needs the deploy permission"))).toBe("Needs the deploy permission.");
  });

  it("explains 404, 429 and server errors whatever they say", () => {
    expect(friendlyError(new ApiError(404, "service not found"))).toBe("It no longer exists. Refresh the page.");
    expect(friendlyError(new ApiError(429, ""))).toBe("Too many attempts. Wait a minute and try again.");
    expect(friendlyError(new ApiError(500, "sql: no rows"))).toBe("Something went wrong on the server. The manager's log has the details.");
    expect(friendlyError(new ApiError(503, ""))).toBe("Something went wrong on the server. The manager's log has the details.");
  });

  it("makes a sentence of any other message", () => {
    expect(friendlyError(new ApiError(400, " name is taken "))).toBe("Name is taken.");
    expect(friendlyError(new ApiError(409, ""))).toBe("Something went wrong. Try again.");
    expect(friendlyError(new Error("Done!"))).toBe("Done!");
    expect(friendlyError(new Error("really?"))).toBe("Really?");
    expect(friendlyError(new Error("Saved."))).toBe("Saved.");
  });
});
