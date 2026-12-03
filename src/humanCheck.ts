// Gets a Cloudflare Turnstile token to send with each AI request, so the
// server knows the request came from a person playing the game and not a
// script using up the free AI quotas. The widget is invisible: players never
// see or click anything. Cloudflare's script is loaded only the first time
// a token is needed, so players who never use the AI never load it.

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
// The live site's widget key (public by design; the secret is on the server).
const LIVE_SITE_KEY = "0x4AAAAAAGezNcKw4tP69yXh";
// Cloudflare's published test key: always passes, never shows anything.
const TEST_SITE_KEY = "1x00000000000000000000BB";
const SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY || (import.meta.env.PROD ? LIVE_SITE_KEY : TEST_SITE_KEY);
const TOKEN_TIMEOUT_MS = 15_000;

interface TurnstileOptions {
  sitekey: string;
  callback: (token: string) => void;
  "error-callback": () => void;
  "timeout-callback": () => void;
}

interface Turnstile {
  render(container: HTMLElement, options: TurnstileOptions): string | undefined;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile didn't start")));
    script.onerror = () => reject(new Error("Couldn't load Turnstile"));
    document.head.append(script);
  });
  // A failed load (offline, blocked) is tried again next time.
  loading.catch(() => (loading = undefined));
  return loading;
}

// A one-use token, or undefined if Cloudflare couldn't vouch for the player
// (or couldn't be reached) within a few seconds.
export async function humanToken(): Promise<string | undefined> {
  let turnstile: Turnstile;
  try {
    turnstile = await loadTurnstile();
  } catch {
    return undefined;
  }
  const box = document.createElement("div");
  document.body.append(box);
  let widgetId: string | undefined;
  try {
    return await new Promise<string | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), TOKEN_TIMEOUT_MS);
      const finish = (token?: string) => {
        clearTimeout(timer);
        resolve(token);
      };
      widgetId = turnstile.render(box, {
        sitekey: SITE_KEY,
        callback: (token) => finish(token),
        "error-callback": () => finish(),
        "timeout-callback": () => finish(),
      });
    });
  } catch {
    return undefined;
  } finally {
    if (widgetId !== undefined) turnstile.remove(widgetId);
    box.remove();
  }
}
