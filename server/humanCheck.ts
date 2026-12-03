// Checks the Cloudflare Turnstile token the game sends with each AI request,
// so a script can't call the AI routes directly and use up the free Gemini
// and Groq quotas. Players never see a check: the widget is invisible, and
// the game makes a fresh token for each request (tokens work only once).
//
// If the check can't be done (no secret set, Cloudflare unreachable), the
// request is refused, and the game falls back as it does when the AI is out.

import { TOKEN_HEADER } from "../src/humanCheckHeader";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Turnstile tokens are at most 2048 characters long.
const MAX_TOKEN_CHARS = 2048;

export async function isHuman(request: Request, secret: string | undefined): Promise<boolean> {
  const token = request.headers.get(TOKEN_HEADER) ?? "";
  if (!secret || !token || token.length > MAX_TOKEN_CHARS) return false;
  try {
    const body = new FormData();
    body.append("secret", secret);
    body.append("response", token);
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) body.append("remoteip", ip);
    const response = await fetch(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: unknown };
    return result.success === true;
  } catch {
    return false;
  }
}
