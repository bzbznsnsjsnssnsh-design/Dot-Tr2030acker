#!/usr/bin/env python3
"""
Persistent Gemini translation server — keeps GeminiClient alive between requests.
Eliminates per-request initialization overhead (~25-40s saved per call).
"""
import asyncio
import json
import sys
import os
from aiohttp import web

PORT = int(os.environ.get("GEMINI_SERVER_PORT", "19999"))
COOKIES_PATH = "/tmp/yt-cookies.txt"

_client = None
_init_lock = asyncio.Lock()

def parse_cookies(path: str) -> dict:
    wanted = {"__Secure-1PSID", "__Secure-1PSIDTS", "__Secure-3PSID"}
    result = {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                parts = line.split("\t")
                if len(parts) >= 7 and parts[5] in wanted:
                    result[parts[5]] = parts[6]
    except Exception:
        pass
    return result

async def get_client():
    global _client
    async with _init_lock:
        if _client is not None:
            return _client
        from gemini_webapi import GeminiClient
        cookies = parse_cookies(COOKIES_PATH)
        psid = cookies.get("__Secure-1PSID", "")
        psidts = cookies.get("__Secure-1PSIDTS", "")
        if not psid:
            raise ValueError("__Secure-1PSID غير موجود في ملف الكوكيز")
        client = GeminiClient(secure_1psid=psid, secure_1psidts=psidts)
        await client.init(timeout=30, auto_close=False, close_delay=3600, auto_refresh=True)
        _client = client
        return client

async def handle_translate(request: web.Request) -> web.Response:
    try:
        data = await request.json()
        text = (data.get("text") or "").strip()
        if not text:
            return web.json_response({"error": "النص فارغ"}, status=400)

        client = await get_client()

        prompt = (
            "You are a professional Arabic translator.\n"
            "Translate the following English text to Arabic.\n"
            "Rules:\n"
            "- If the text ends in the middle of a sentence (cut off), complete the sentence naturally in Arabic.\n"
            "- Return ONLY the Arabic translation — no explanations, no notes, no quotes.\n"
            "- Keep proper names as-is.\n\n"
            f"Text:\n{text}"
        )

        response = await client.generate_content(prompt)
        translation = (response.text or "").strip()
        if not translation:
            raise ValueError("نتيجة فارغة من Gemini")
        return web.json_response({"translation": translation})
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)

async def handle_reload(request: web.Request) -> web.Response:
    global _client
    try:
        if _client is not None:
            try: await _client.close()
            except: pass
        _client = None
        await get_client()
        return web.json_response({"ok": True, "message": "تم إعادة تهيئة عميل Gemini"})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)

async def handle_health(request: web.Request) -> web.Response:
    return web.json_response({"ok": True, "initialized": _client is not None})

app = web.Application()
app.router.add_post("/translate", handle_translate)
app.router.add_post("/reload", handle_reload)
app.router.add_get("/health", handle_health)

if __name__ == "__main__":
    print(f"[gemini_server] Starting on port {PORT}", flush=True)
    web.run_app(app, host="127.0.0.1", port=PORT, print=None)
