import { Message, GroundingSource } from '../types';

interface GeminiResponse {
  text: string;
  sources: GroundingSource[];
  grounded?: boolean;
  warning?: string;
}

// The API key must never reach the browser. This client only talks to our
// own backend endpoint (/api/generate), which holds GEMINI_API_KEY
// server-side. See server.ts.
export const generateResponse = async (history: Message[], newMessage: string): Promise<GeminiResponse> => {
  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ history, newMessage }),
    });

    if (!res.ok) {
      throw new Error(`Backend returned ${res.status}`);
    }

    const data = await res.json();
    return {
      text: data.text ?? '',
      sources: Array.isArray(data.sources) ? data.sources : [],
      grounded: typeof data.grounded === 'boolean' ? data.grounded : undefined,
      warning: typeof data.warning === 'string' ? data.warning : undefined,
    };
  } catch (error) {
    console.error('Error generating response:', error);
    throw new Error('Failed to get a response from the AI. Please check that the backend is running.');
  }
};
