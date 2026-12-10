import OpenAI from "openai";

/**
 * OpenAI connection shared by receipt scanning and shipping-email reading.
 * The key may be set as OPENAI_API_KEY or OPEN_AI_API.
 */
export const aiKey = () => (process.env.OPENAI_API_KEY || process.env.OPEN_AI_API || "").trim();
export const aiEnabled = () => !!aiKey();

let client: OpenAI | null = null;
export const ai = () => (client ??= new OpenAI({ apiKey: aiKey() }));

/** Models can be changed without code changes. */
export const RECEIPT_MODEL = () => process.env.OPENAI_RECEIPT_MODEL || "gpt-5.5";
export const EMAIL_MODEL = () => process.env.OPENAI_EMAIL_MODEL || "gpt-5.4-mini";

/** Plain-language explanation of an OpenAI failure. */
export function aiErrorMessage(err: any, what: string): string {
  if (!aiEnabled() || err instanceof OpenAI.AuthenticationError) return `${what} isn't set up yet: the OpenAI API key is missing or invalid on the server.`;
  if (err instanceof OpenAI.RateLimitError) {
    return /quota|billing|credit/i.test(err.message)
      ? "The OpenAI account is out of credit. Add credit at platform.openai.com → Billing."
      : "OpenAI is busy right now. Try again in a minute.";
  }
  if (err instanceof OpenAI.APIError) return `OpenAI error: ${err.message}`;
  return err?.message ?? String(err);
}
