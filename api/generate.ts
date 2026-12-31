// Vercel Function: POST /api/generate
// The Gemini API key lives only here, as the server-side env var
// GEMINI_API_KEY (set it in Vercel Project Settings > Environment Variables).
// Never rename it to VITE_* — Vite embeds those into the public JS bundle.
import { GoogleGenAI } from '@google/genai';

const model = process.env.LLM_MODEL || 'gemini-3.5-flash-lite';
const searchGroundingEnabled =
  process.env.ENABLE_SEARCH_GROUNDING?.trim().toLowerCase() !== 'false';

// Best-effort per-instance rate limit (serverless instances are ephemeral,
// so treat this as a speed bump, not a hard quota — set Google Cloud
// quota/budget limits as the real ceiling).
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > MAX_REQUESTS_PER_WINDOW;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function isQuotaError(error: unknown): boolean {
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (candidate?.status === 429 || candidate?.code === 429) {
    return true;
  }
  const message = String(candidate?.message ?? error ?? '');
  return /RESOURCE_EXHAUSTED|quota/i.test(message);
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return json({ error: 'Method not allowed.' }, 405);
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return json({ error: 'GEMINI_API_KEY is not set on the server.' }, 500);
    }

    // x-real-ip is set by Vercel's edge; the first x-forwarded-for entry is
    // client-supplied and spoofable, so only fall back to its last entry.
    const ip =
      request.headers.get('x-real-ip')?.trim() ||
      request.headers.get('x-forwarded-for')?.split(',').pop()?.trim() ||
      'unknown';
    if (rateLimited(ip)) {
      return json({ error: 'Too many requests. Please wait a minute.' }, 429);
    }

    let history: unknown;
    let newMessage: unknown;
    try {
      ({ history, newMessage } = await request.json());
    } catch {
      return json({ error: 'Request body must be JSON.' }, 400);
    }

    if (typeof newMessage !== 'string' || !newMessage.trim() || newMessage.length > 4000) {
      return json(
        { error: 'newMessage must be a non-empty string up to 4000 characters.' },
        400,
      );
    }
    const safeHistory = Array.isArray(history) ? history.slice(-20) : [];

    const contents = [
      ...safeHistory
        .filter(
          (msg: any) =>
            msg && (msg.role === 'user' || msg.role === 'model') && typeof msg.text === 'string',
        )
        .map((msg: any) => ({ role: msg.role, parts: [{ text: msg.text.slice(0, 4000) }] })),
      { role: 'user', parts: [{ text: newMessage }] },
    ];

    const ai = new GoogleGenAI({ apiKey });
    const generate = (grounded: boolean) =>
      ai.models.generateContent({
        model,
        contents,
        ...(grounded ? { config: { tools: [{ googleSearch: {} }] } } : {}),
      } as any);

    try {
      let result: any;
      let grounded = searchGroundingEnabled;
      let warning: string | undefined;

      if (!searchGroundingEnabled) {
        warning = 'Search grounding is disabled by ENABLE_SEARCH_GROUNDING=false.';
      }

      try {
        result = await generate(grounded);
      } catch (error) {
        // Free-tier Gemini 3+ projects can have zero Search-grounding quota
        // while text quota remains available. Retry once without the tool
        // only for quota errors; auth/model errors must still surface.
        if (!grounded || !isQuotaError(error)) {
          throw error;
        }
        grounded = false;
        warning =
          'Search grounding quota was unavailable, so this answer is ungrounded and has no sources.';
        result = await generate(false);
      }

      const candidate = result.candidates?.[0];
      const text =
        candidate?.content?.parts?.map((part: any) => part.text || '').join('') || '';
      const groundingChunks = grounded
        ? candidate?.groundingMetadata?.groundingChunks || []
        : [];
      const sources = groundingChunks
        .map((chunk: any) => ({ uri: chunk.web?.uri, title: chunk.web?.title }))
        .filter((source: any) => source.uri && source.title);

      return json({
        text,
        sources,
        grounded,
        ...(warning ? { warning } : {}),
      });
    } catch (error) {
      console.error('Error in /api/generate:', error);
      return json({ error: 'Failed to generate response from AI.' }, 500);
    }
  },
};
