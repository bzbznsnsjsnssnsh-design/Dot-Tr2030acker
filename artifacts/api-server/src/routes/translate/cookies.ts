import { writeFile, unlink, access } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { constants } from "fs";

const COOKIES_FILE = join(tmpdir(), "yt-cookies.txt");

export function getCookiesPath(): string {
  return COOKIES_FILE;
}

export type CookieStatus = "working" | "expired" | "invalid" | "incomplete";

export interface CookieValidation {
  status: CookieStatus;
  hasPSID: boolean;
  hasYouTube: boolean;
  message: string;
}

export async function getDetailedCookiesStatus(): Promise<CookieValidation> {
  try {
    await access(COOKIES_FILE, constants.F_OK);
    const content = await readFile(COOKIES_FILE, "utf-8");
    
    const hasPSID = content.includes("__Secure-1PSID");
    const hasYouTube = content.includes(".youtube.com");
    
    if (!hasPSID) {
      return { status: "incomplete", hasPSID: false, hasYouTube, message: "ناقصة: مفقود __Secure-1PSID" };
    }
    
    // Check for expiration (very basic check by looking at the date field in Netscape format)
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
      return { status: "expired", hasPSID, hasYouTube, message: "منتهية الصلاحية" };
    }
    
    return { status: "working", hasPSID, hasYouTube, message: "تعمل بشكل صحيح ✅" };
  } catch {
    return { status: "invalid", hasPSID: false, hasYouTube: false, message: "غير صالحة أو غير موجودة" };
  }
}

export async function hasCookies(): Promise<boolean> {
  const status = await getDetailedCookiesStatus();
  return status.status === "working";
}

export async function saveCookies(content: string): Promise<void> {
  const hasPSID = content.includes("__Secure-1PSID");
  const hasYouTube = content.includes(".youtube.com");

  if (!hasPSID && !hasYouTube) {
    throw new Error("ملف الكوكيز لا يحتوي على القيم المطلوبة (__Secure-1PSID أو يوتيوب)");
  }

  // Extract only important cookies if it's a large file
  const importantNames = ["__Secure-1PSID", "__Secure-3PSID", "SID", "HSID", "SSID", "APISID", "SAPISID"];
  const lines = content.split("\n");
  const filteredLines = lines.filter(line => {
    if (line.startsWith("#")) return true;
    return importantNames.some(name => line.includes(name)) || line.includes(".youtube.com");
  });

  await writeFile(COOKIES_FILE, filteredLines.join("\n"), "utf-8");
}

export async function deleteCookies(): Promise<void> {
  try {
    await unlink(COOKIES_FILE);
  } catch { /* ignore */ }
}
