import { execFile } from "child_process";
import { promisify } from "util";
import { join } from "path";
import { existsSync } from "fs";

const execFileAsync = promisify(execFile);

function getEdgeTTSBin(): string {
  const candidates = [
    "/home/runner/workspace/.pythonlibs/bin/edge-tts",
    join(process.cwd(), ".pythonlibs", "bin", "edge-tts"),
    join(process.cwd(), ".venv", "bin", "edge-tts"),
    "/home/runner/workspace/.venv/bin/edge-tts",
    "edge-tts",
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return "/home/runner/workspace/.pythonlibs/bin/edge-tts";
}

/**
 * Synthesize text using Microsoft Edge TTS via the Python `edge-tts` package.
 */
export async function synthesizeEdgeTTS(
  text: string,
  voice: string,
  speed: number,
  outputPath: string
): Promise<void> {
  const ratePercent = Math.round((speed - 1.0) * 100);
  const rateStr = ratePercent >= 0 ? `+${ratePercent}%` : `${ratePercent}%`;
  const bin = getEdgeTTSBin();

  await execFileAsync(bin, [
    "--voice", voice,
    "--rate", rateStr,
    "--text", text,
    "--write-media", outputPath,
  ], {
    timeout: 90_000,
    maxBuffer: 50 * 1024 * 1024,
  });
}

export const EDGE_TTS_VOICES = [
  { id: "fr-FR-RemyMultilingualNeural", name: "🇫🇷 Remy - متعدد اللغات", lang: "fr-FR" },
  { id: "ar-SA-HamedNeural", name: "🇸🇦 حامد - السعودية", lang: "ar-SA" },
  { id: "ar-SA-ZariyahNeural", name: "🇸🇦 ذرية - السعودية", lang: "ar-SA" },
  { id: "ar-EG-ShakirNeural", name: "🇪🇬 شاكر - مصر", lang: "ar-EG" },
  { id: "ar-EG-SalmaNeural", name: "🇪🇬 سلمى - مصر", lang: "ar-EG" },
  { id: "ar-IQ-BasselNeural", name: "🇮🇶 باسل - العراق", lang: "ar-IQ" },
  { id: "ar-IQ-RanaNeural", name: "🇮🇶 رنا - العراق", lang: "ar-IQ" },
  { id: "ar-KW-FahedNeural", name: "🇰🇼 فهد - الكويت", lang: "ar-KW" },
  { id: "ar-KW-NouraNeural", name: "🇰🇼 نورا - الكويت", lang: "ar-KW" },
  { id: "en-US-JennyMultilingualNeural", name: "🌍 Jenny - متعدد اللغات", lang: "en-US" },
  { id: "en-US-RyanMultilingualNeural", name: "🌍 Ryan - متعدد اللغات", lang: "en-US" },
];
