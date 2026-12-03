import { expect, test, type Page } from "@playwright/test";
import { SHOTS, openGame, sceneTexts } from "./play";

// The AI routes need a token from Cloudflare Turnstile's invisible widget.
// These checks load the real widget with Cloudflare's always-pass test key
// (or block it) and stand in for the server, so no AI quota is used.

const ANSWER = "Pairs trading bets two related stocks drift back together.";

async function openScholar(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { LIBRARY } = await window.importGame("/src/content/library.ts");
    const paper = LIBRARY[0];
    window.startScene("AskScholar", { paperTitle: paper.title, cutscene: paper.worlds[0].cutscenes[0], onDone: () => {} });
    window.steps(10);
  });
  await page.fill("#ask-form textarea", "Why does this matter?");
  await page.click("#ask-send");
}

// The Scholar's reply types out a letter at a time; let it finish.
async function scholarSays(page: Page, text: string): Promise<void> {
  await expect
    .poll(async () => {
      await page.evaluate(() => window.steps(30));
      return (await sceneTexts(page, "AskScholar")).join(" ");
    })
    .toContain(text);
}

test("a player's question carries an invisible Turnstile token, and no check appears", async ({ page }) => {
  const errors = await openGame(page);
  const tokens: (string | null)[] = [];
  await page.route("**/api/ask-scholar", (route) => {
    tokens.push(route.request().headers()["x-turnstile-token"] ?? null);
    return route.fulfill({ json: { answer: ANSWER } });
  });
  await openScholar(page);
  await scholarSays(page, ANSWER);
  expect(tokens).toHaveLength(1);
  expect(tokens[0]?.length).toBeGreaterThan(0);
  // The widget is gone once the token is made, and it never showed anything.
  expect(await page.locator("iframe[src*='challenges.cloudflare.com']").count()).toBe(0);
  await page.screenshot({ path: `${SHOTS}/human-check-answer.png` });
  expect(errors).toEqual([]);
});

test("if Cloudflare can't vouch for the player, no AI is called and the game falls back", async ({ page }) => {
  await openGame(page);
  await page.route("https://challenges.cloudflare.com/**", (route) => route.abort());
  const aiCalls: string[] = [];
  await page.route("**/api/{ask-scholar,ai-game}", (route) => {
    aiCalls.push(route.request().url());
    return route.fulfill({ json: { answer: ANSWER } });
  });
  await openScholar(page);
  await scholarSays(page, "I couldn't check that you're a person. Reload the page and try again.");
  await page.screenshot({ path: `${SHOTS}/human-check-blocked.png` });

  // A new paper's AI worlds: none, so the game keeps its rule-made worlds.
  const worlds = await page.evaluate(async () => {
    const { fetchAiWorlds } = await window.importGame("/src/generator/aiClient.ts");
    const request = { title: "Test", abstract: "", sections: [{ heading: "One", excerpt: "Some text." }] };
    return fetchAiWorlds(request, new AbortController().signal);
  });
  expect(worlds).toEqual([]);
  expect(aiCalls).toEqual([]);
});
