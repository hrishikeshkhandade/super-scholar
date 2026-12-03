import { afterEach, describe, expect, it, vi } from "vitest";
import { isHuman } from "../server/humanCheck";
import { TOKEN_HEADER } from "../src/humanCheckHeader";

const withToken = (token: string) => new Request("https://game.test/api/ask-scholar", { method: "POST", headers: { [TOKEN_HEADER]: token } });

// Stands in for Cloudflare's siteverify, answering with the given result.
function cloudflareSays(result: unknown, status = 200) {
  const calls: FormData[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls.push(init.body as FormData);
    return new Response(JSON.stringify(result), { status });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("Turnstile human check", () => {
  it("lets a request through when Cloudflare vouches for its token", async () => {
    const calls = cloudflareSays({ success: true });
    expect(await isHuman(withToken("good-token"), "secret")).toBe(true);
    expect(calls[0].get("response")).toBe("good-token");
    expect(calls[0].get("secret")).toBe("secret");
  });

  it("refuses a token Cloudflare rejects, or when Cloudflare can't be reached", async () => {
    cloudflareSays({ success: false, "error-codes": ["invalid-input-response"] });
    expect(await isHuman(withToken("bad-token"), "secret")).toBe(false);
    cloudflareSays({}, 500);
    expect(await isHuman(withToken("good-token"), "secret")).toBe(false);
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
    expect(await isHuman(withToken("good-token"), "secret")).toBe(false);
  });

  it("refuses without asking Cloudflare when there's no token, a huge one, or no secret set", async () => {
    const calls = cloudflareSays({ success: true });
    expect(await isHuman(new Request("https://game.test/api/ask-scholar", { method: "POST" }), "secret")).toBe(false);
    expect(await isHuman(withToken("x".repeat(2049)), "secret")).toBe(false);
    expect(await isHuman(withToken("good-token"), undefined)).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
