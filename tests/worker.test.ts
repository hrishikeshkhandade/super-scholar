import { afterEach, describe, expect, it, vi } from "vitest";
import { TOKEN_HEADER } from "../src/humanCheckHeader";
import worker from "../worker/index";

// A fake Cloudflare environment: game files, saved results, and limiters.
function fakeEnv(options: { allow?: boolean; saved?: unknown } = {}) {
  const puts: string[] = [];
  const feedbackPuts: string[] = [];
  const leaderboardLists: number[] = [];
  const env = {
    ASSETS: { fetch: async () => new Response("<html>game</html>") },
    AI_WORLDS: {
      get: async () => options.saved ?? null,
      put: async (key: string) => void puts.push(key),
    },
    FEEDBACK: { put: async (key: string) => void feedbackPuts.push(key) },
    LEADERBOARD: { get: async () => null, put: async () => {}, list: async () => (leaderboardLists.push(1), { keys: [], list_complete: true }) },
    DOWNLOAD_LIMITER: { limit: async () => ({ success: options.allow ?? true }) },
    FEEDBACK_LIMITER: { limit: async () => ({ success: options.allow ?? true }) },
    AI_LIMITER: { limit: async () => ({ success: options.allow ?? true }) },
    LEADERBOARD_READ_LIMITER: { limit: async () => ({ success: options.allow ?? true }) },
    GEMINI_API_KEY: "test-key-not-real",
    TURNSTILE_SECRET_KEY: "test-secret-not-real",
  };
  return { env, puts, feedbackPuts, leaderboardLists };
}

// Sent by the game with a Turnstile token, which the fake Cloudflare below accepts.
const aiRequest = (body: unknown, token = "good-token") =>
  new Request("https://game.test/api/ai-game", { method: "POST", headers: { [TOKEN_HEADER]: token }, body: JSON.stringify(body) });

// Stands in for Cloudflare's Turnstile check and counts calls to anything else (the AIs).
function fakeInternet() {
  const aiCalls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("challenges.cloudflare.com")) {
      return Response.json({ success: (init.body as FormData).get("response") === "good-token" });
    }
    aiCalls.push(url);
    return new Response("{}", { status: 500 });
  });
  return aiCalls;
}

afterEach(() => vi.unstubAllGlobals());

const validBody = {
  title: "How Plants Make Food",
  abstract: "",
  sections: [{ heading: "Light", excerpt: "Light splits water." }],
};

describe("Cloudflare worker", () => {
  it("serves the game's files for normal pages", async () => {
    const response = await worker.fetch(new Request("https://game.test/"), fakeEnv().env);
    expect(await response.text()).toBe("<html>game</html>");
  });

  it("answers unknown /api/ paths with 404 and security headers", async () => {
    const response = await worker.fetch(new Request("https://game.test/api/secret"), fakeEnv().env);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("turns away visitors over their limit", async () => {
    const { env } = fakeEnv({ allow: false });
    expect((await worker.fetch(aiRequest(validBody), env)).status).toBe(429);
    expect((await worker.fetch(new Request("https://game.test/api/fetch-paper?id=W1"), env)).status).toBe(429);
    expect((await worker.fetch(new Request("https://game.test/api/leaderboard?paper=bitcoin-2008"), env)).status).toBe(429);
  });

  it("rejects bad AI requests before calling any AI", async () => {
    const aiCalls = fakeInternet();
    const { env } = fakeEnv();
    const get = new Request("https://game.test/api/ai-game", { headers: { [TOKEN_HEADER]: "good-token" } });
    expect((await worker.fetch(get, env)).status).toBe(405);
    expect((await worker.fetch(aiRequest({ title: "" }), env)).status).toBe(400);
    expect(aiCalls).toEqual([]);
  });

  it("refuses AI requests without a token Cloudflare vouches for, before calling any AI", async () => {
    const aiCalls = fakeInternet();
    const { env } = fakeEnv();
    const noToken = new Request("https://game.test/api/ai-game", { method: "POST", body: JSON.stringify(validBody) });
    expect((await worker.fetch(noToken, env)).status).toBe(403);
    expect((await worker.fetch(aiRequest(validBody, "forged-token"), env)).status).toBe(403);
    const ask = new Request("https://game.test/api/ask-scholar", { method: "POST", body: "{}" });
    const refused = await worker.fetch(ask, env);
    expect(refused.status).toBe(403);
    expect(refused.headers.get("x-content-type-options")).toBe("nosniff");
    expect(aiCalls).toEqual([]);
  });

  it("refuses AI requests when the Turnstile secret isn't set", async () => {
    const aiCalls = fakeInternet();
    const { env } = fakeEnv();
    const response = await worker.fetch(aiRequest(validBody), { ...env, TURNSTILE_SECRET_KEY: undefined });
    expect(response.status).toBe(403);
    expect(aiCalls).toEqual([]);
  });

  it("returns a saved result without calling the AI", async () => {
    fakeInternet();
    const saved = { worlds: [{ name: "Saved world" }] };
    const { env, puts } = fakeEnv({ saved });
    const response = await worker.fetch(aiRequest(validBody), env);
    expect(await response.json()).toEqual({ worlds: saved.worlds, cached: true });
    expect(puts).toEqual([]);
  });

  it("saves valid feedback and refuses empty or broken forms", async () => {
    const { env, feedbackPuts } = fakeEnv();
    const send = (body: unknown) =>
      worker.fetch(new Request("https://game.test/api/feedback", { method: "POST", body: JSON.stringify(body) }), env);
    const good = await send({ ratings: { fun: 5, learned: 4 }, answers: { best: "The boss fight!" }, device: "keyboard" });
    expect(good.status).toBe(200);
    expect(feedbackPuts).toHaveLength(1);
    expect((await send({ ratings: {}, answers: {} })).status).toBe(400);
    expect((await send({ ratings: { fun: 9 } })).status).toBe(400);
    expect((await send({ answers: { best: "x".repeat(301) } })).status).toBe(400);
    expect(feedbackPuts).toHaveLength(1);
  });

  it("reads each leaderboard from KV once for a burst of visitors", async () => {
    const { env, leaderboardLists } = fakeEnv();
    for (let i = 0; i < 20; i++) {
      const response = await worker.fetch(new Request("https://game.test/api/leaderboard?paper=bitcoin-2008"), env);
      expect(response.status).toBe(200);
    }
    expect(leaderboardLists).toHaveLength(1);
  });
});
