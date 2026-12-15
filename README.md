# Gemini Search Chatbot

A responsive chatbot interface powered by Gemini (default `gemini-3.8-flash`, configurable via `LLM_MODEL`) with Google Search grounding, conversation persistence in local storage, markdown rendering, and source citing.

## Live Demo

**https://gemini-search-chatbox.vercel.app/**

## Architecture / API key safety

The browser never sees the Gemini API key. The client calls `POST /api/generate`, implemented as a Vercel Function in `api/generate.ts`, which reads `GEMINI_API_KEY` from server-side environment variables.

> **Never configure the key as `VITE_API_KEY` or any `VITE_`-prefixed variable.** Vite embeds those into the public JavaScript bundle; the previous deployment exposed the key that way, it was harvested, and the Google Cloud project was suspended for hijacked-resource abuse (Dec 2026). The old key must be revoked, not reused.

`server.ts` is an optional local Express equivalent of the same endpoint.

## Running locally

Prerequisites: Node.js 18+, a Gemini API key from Google AI Studio.

```bash
npm install
# .env (server-side only, never VITE_-prefixed)
GEMINI_API_KEY=<your key>
LLM_MODEL=gemini-3.8-flash
npm run dev
```

For the `/api/generate` endpoint locally, use `vercel dev`, or run the Express server in `server.ts`.

## Deployment (Vercel)

1. Import the repo in Vercel.
2. In Project Settings > Environment Variables, set `GEMINI_API_KEY` (new, restricted key) and optionally `LLM_MODEL`. Remove any `VITE_API_KEY` variable.
3. Deploy. `api/generate.ts` is picked up automatically as a Vercel Function.

## Security checklist

- Revoke any key that was ever shipped client-side.
- Restrict the new key to the Generative Language API.
- Set Google Cloud quota limits and a budget alert.
- The function includes basic rate limiting and request size caps; quotas are the real ceiling.

## Technologies

React 19, TypeScript, Vite, `@google/genai` (server-side only), Tailwind CSS via CDN, marked.js, DOMPurify.
