import express from 'express';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { fileURLToPath } from 'url';

const app = express();
const port = process.env.PORT || 3001;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.set('trust proxy', 1); // trust first proxy hop so req.ip is the real client IP
app.use(express.json({ limit: '256kb' }));

// --- API key setup (server-side only; never expose to the client) ---
const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  throw new Error('GEMINI_API_KEY is not set in environment variables.');
}
const ai = new GoogleGenAI({ apiKey });

// Model is configurable; default to the current free-tier Flash-Lite model.
const model = process.env.LLM_MODEL || 'gemini-3.5-flash-lite';
const searchGroundingEnabled =
  process.env.ENABLE_SEARCH_GROUNDING?.trim().toLowerCase() !== 'false';

function isQuotaError(error: unknown): boolean {
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (candidate?.status === 429 || candidate?.code === 429) {
    return true;
  }
  const message = String(candidate?.message ?? error ?? '');
  return /RESOURCE_EXHAUSTED|quota/i.test(message);
}

// --- Simple in-memory rate limit (per IP) ---
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 20;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > MAX_REQUESTS;
}

// --- API route ---
app.post('/api/generate', async (req, res) => {
  try {
    if (rateLimited(req.ip || 'unknown')) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }

    const { history, newMessage } = req.body ?? {};
    if (typeof newMessage !== 'string' || !newMessage.trim() || newMessage.length > 4000) {
      return res.status(400).json({ error: 'Invalid newMessage.' });
    }
    const safeHistory = Array.isArray(history) ? history.slice(-20) : [];

    const contents = [
      ...safeHistory.map((msg: any) => ({
        role: msg.role === 'model' ? 'model' : 'user',
        parts: [{ text: String(msg.text ?? '').slice(0, 4000) }],
      })),
      { role: 'user', parts: [{ text: newMessage }] },
    ];

    const generate = (grounded: boolean) =>
      ai.models.generateContent({
        model,
        contents,
        ...(grounded ? { config: { tools: [{ googleSearch: {} }] } } : {}),
      } as any);

    let result: any;
    let grounded = searchGroundingEnabled;
    let warning: string | undefined;

    if (!searchGroundingEnabled) {
      warning = 'Search grounding is disabled by ENABLE_SEARCH_GROUNDING=false.';
    }

    try {
      result = await generate(grounded);
    } catch (error) {
      // Retry once without Search grounding only for quota errors, matching
      // api/generate.ts. Auth/model errors must still surface.
      if (!grounded || !isQuotaError(error)) {
        throw error;
      }
      grounded = false;
      warning =
        'Search grounding quota was unavailable, so this answer is ungrounded and has no sources.';
      result = await generate(false);
    }

    const candidate = result.candidates?.[0];
    const text = candidate?.content?.parts?.map((p: any) => p.text || '').join('') || '';
    const groundingChunks = grounded
      ? candidate?.groundingMetadata?.groundingChunks || []
      : [];
    const sources = groundingChunks
      .map((chunk: any) => ({ uri: chunk.web?.uri, title: chunk.web?.title }))
      .filter((s: any) => s.uri && s.title);

    res.json({
      text,
      sources,
      grounded,
      ...(warning ? { warning } : {}),
    });
  } catch (error) {
    console.error('Error in /api/generate:', error);
    res.status(500).json({ error: 'Failed to generate response from AI.' });
  }
});

// --- Serve React app ---
app.use(express.static(path.join(__dirname, '..', 'dist')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'));
});

app.listen(port, () => {
  console.log(`Server listening on port ${port}, model ${model}`);
});
