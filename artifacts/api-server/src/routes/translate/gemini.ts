import { getGeminiKey } from "./cookies.js";

export async function translateWithGemini(text: string): Promise<string> {
  const apiKey = await getGeminiKey();
  if (!apiKey) {
    throw new Error("لم يتم إدخال مفتاح Gemini API. يرجى إضافته في قسم الإعدادات.");
  }

  const prompt = `Translate the following text to Arabic professionally.
Understand the real meaning and full context.
Translate the meaning, not just the words.
Formulate the Arabic sentence naturally and professionally.
Avoid literal or random translation.
Maintain the style, emotions, and context.
Focus on quality of meaning for video production.
Return ONLY the Arabic translation, nothing else.

Text to translate:
${text}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 2048 },
      }),
      signal: AbortSignal.timeout(30_000),
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as any;
    const msg = err?.error?.message || `خطأ HTTP ${res.status}`;
    throw new Error(`Gemini API: ${msg}`);
  }

  const data = await res.json() as any;
  const result = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!result) throw new Error("Gemini أرجع نتيجة فارغة");
  return result;
}
