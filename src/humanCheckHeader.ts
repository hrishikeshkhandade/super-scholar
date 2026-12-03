// The header that carries the Turnstile token with each AI request: the game
// sets it (humanCheck.ts) and the server reads it (server/humanCheck.ts).
export const TOKEN_HEADER = "x-turnstile-token";
