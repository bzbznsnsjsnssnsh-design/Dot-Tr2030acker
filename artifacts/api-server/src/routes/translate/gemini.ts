import { execFile } from "child_process";
import { promisify } from "util";
import { join } from "path";
import { getCookiesPath } from "./cookies.js";
import { logger } from "../../lib/logger.js";

const execFileAsync = promisify(execFile);

const SCRIPT = join(process.cwd(), "translate_gemini.py");
const PYTHON = "/home/runner/workspace/.pythonlibs/bin/python3";

function getPython(): string {
  const candidates = [PYTHON, "python3", "python"];
  return PYTHON;
}

export async function translateWithGemini(text: string): Promise<string> {
  const cookiesPath = getCookiesPath();

  try {
    const { stdout, stderr } = await execFileAsync(
      getPython(),
      [SCRIPT, cookiesPath, text],
      { timeout: 60_000, maxBuffer: 10 * 1024 * 1024 }
    );

    if (stderr) logger.warn({ stderr: stderr.slice(0, 300) }, "Gemini script stderr");

    const result = JSON.parse(stdout.trim()) as { translation?: string; error?: string };
    if (result.error) throw new Error(result.error);
    if (!result.translation) throw new Error("نتيجة فارغة من Gemini");
    return result.translation;
  } catch (err: any) {
    if (err.message?.includes("PSID")) throw err;
    if (err.message?.includes("فارغة") || err.message?.includes("ناقصة")) throw err;
    throw new Error(`فشل الترجمة عبر Gemini: ${err.message?.slice(0, 100) || "خطأ غير معروف"}`);
  }
}
