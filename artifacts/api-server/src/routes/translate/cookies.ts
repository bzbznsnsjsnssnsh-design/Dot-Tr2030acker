import { writeFile, unlink, access, readFile } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { constants } from "fs";

const COOKIES_FILE = join(tmpdir(), "yt-cookies.txt");
const GEMINI_KEY_FILE = join(tmpdir(), "gemini-api-key.txt");

export function getCookiesPath(): string {
  return COOKIES_FILE;
}

export type CookieStatus = "working" | "expired" | "invalid" | "incomplete";

export interface CookieValidation {
  status: CookieStatus;
  hasPSID: boolean;
  hasYouTube: boolean;
  hasGemini: boolean;
  message: string;
}

export async function getDetailedCookiesStatus(): Promise<CookieValidation> {
  try {
    await access(COOKIES_FILE, constants.F_OK);
    const content = await readFile(COOKIES_FILE, "utf-8");

    const hasPSID = content.includes("__Secure-1PSID");
    const hasYouTube = content.includes(".youtube.com");
    const hasGemini = content.includes(".google.com") && hasPSID;

    if (!hasPSID && !hasYouTube) {
      return { status: "incomplete", hasPSID: false, hasYouTube, hasGemini: false, message: "ناقصة: مفقود __Secure-1PSID أو يوتيوب" };
    }

    const lines = content.split("\n");
    const now = Math.floor(Date.now() / 1000);
    let expired = false;
    for (const line of lines) {
      const parts = line.split("\t");
      if (parts.length >= 5) {
        const expiry = parseInt(parts[4]);
        if (!isNaN(expiry) && expiry < now && expiry > 0) {
          expired = true;
          break;
        }
      }
    }

    if (expired) {
      return { status: "expired", hasPSID, hasYouTube, hasGemini, message: "منتهية الصلاحية" };
    }

    const msg = hasGemini && hasYouTube
      ? "تعمل بشكل صحيح ✅ (يوتيوب + جيميناي)"
      : hasGemini
      ? "كوكيز جوجل/جيميناي ✅"
      : "كوكيز يوتيوب ✅";

    return { status: "working", hasPSID, hasYouTube, hasGemini, message: msg };
  } catch {
    return { status: "invalid", hasPSID: false, hasYouTube: false, hasGemini: false, message: "غير صالحة أو غير موجودة" };
  }
}

export async function hasCookies(): Promise<boolean> {
  const status = await getDetailedCookiesStatus();
  return status.status === "working";
}

export async function saveCookies(content: string): Promise<void> {
  const hasPSID = content.includes("__Secure-1PSID");
  const hasYouTube = content.includes(".youtube.com");
  const hasGoogle = content.includes(".google.com");

  if (!hasPSID && !hasYouTube && !hasGoogle) {
    throw new Error("ملف الكوكيز لا يحتوي على القيم المطلوبة");
  }

  const importantNames = [
    "__Secure-1PSID", "__Secure-3PSID", "__Secure-1PSIDCC", "__Secure-3PSIDCC",
    "SID", "HSID", "SSID", "APISID", "SAPISID",
    "__Secure-1PAPISID", "__Secure-3PAPISID",
    "SIDCC", "NID", "COMPASS",
  ];
  const lines = content.split("\n");
  const filteredLines = lines.filter(line => {
    if (line.startsWith("#") || line.trim() === "") return true;
    return importantNames.some(name => line.includes(name)) || line.includes(".youtube.com");
  });

  await writeFile(COOKIES_FILE, filteredLines.join("\n"), "utf-8");
}

export async function deleteCookies(): Promise<void> {
  try { await unlink(COOKIES_FILE); } catch { /* ignore */ }
}

// ── Gemini API Key ────────────────────────────────────────────────────────────

export async function saveGeminiKey(key: string): Promise<void> {
  await writeFile(GEMINI_KEY_FILE, key.trim(), "utf-8");
}

export async function getGeminiKey(): Promise<string | null> {
  try {
    const key = await readFile(GEMINI_KEY_FILE, "utf-8");
    return key.trim() || null;
  } catch {
    return null;
  }
}

export async function deleteGeminiKey(): Promise<void> {
  try { await unlink(GEMINI_KEY_FILE); } catch { /* ignore */ }
}

export type GeminiKeyStatus = "valid" | "invalid" | "missing";

export interface GeminiKeyValidation {
  status: GeminiKeyStatus;
  message: string;
}

export async function validateGeminiKey(key: string): Promise<GeminiKeyValidation> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: "Say hello in Arabic in 3 words." }] }] }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (res.ok) {
      return { status: "valid", message: "مفتاح Gemini صالح ✅" };
    }
    const err = await res.json().catch(() => ({})) as any;
    const msg = err?.error?.message || `خطأ ${res.status}`;
    return { status: "invalid", message: `مفتاح غير صالح: ${msg}` };
  } catch (e: any) {
    return { status: "invalid", message: `فشل الاتصال: ${e.message}` };
  }
}

export async function getGeminiKeyStatus(): Promise<GeminiKeyValidation> {
  const key = await getGeminiKey();
  if (!key) return { status: "missing", message: "لم يتم إدخال مفتاح Gemini API" };
  return validateGeminiKey(key);
}
