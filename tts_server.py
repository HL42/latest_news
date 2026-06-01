"""
tts_server.py — 使用 Microsoft Edge Neural TTS 进行高质量中文语音合成

启动: python tts_server.py  (默认监听 :8765)
"""

import io
import json
import logging
import asyncio

from flask import Flask, request, Response, jsonify
import edge_tts

app = Flask(__name__)
logger = logging.getLogger(__name__)

# ── 缓存（文本 hash → mp3 bytes），避免重复合成 ──
_audio_cache: dict[str, bytes] = {}

# ── 可用 Neural 语音 ──
VOICES = {
    "zh-CN-XiaoxiaoNeural": "晓晓（女声·温暖）",
    "zh-CN-YunxiNeural": "云希（男声·年轻）",
    "zh-CN-YunyangNeural": "云扬（男声·新闻播报）",
    "zh-CN-XiaoyiNeural": "晓伊（女声·活泼）",
}

DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"


@app.route("/health")
def health():
    return jsonify({"status": "ok", "voices": VOICES})


@app.route("/tts", methods=["POST"])
def tts():
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    if not text:
        return jsonify({"error": "text is required"}), 400

    voice = data.get("voice", DEFAULT_VOICE)
    # speed 1.0 / 1.5 / 2.0 → edge‑tts rate  "+0%" / "+50%" / "+100%"
    speed = float(data.get("speed", 1.0))
    rate_pct = int((speed - 1.0) * 100)
    rate_str = f"{rate_pct:+d}%"

    cache_key = f"{text}|{voice}|{rate_str}"
    if cache_key in _audio_cache:
        return Response(_audio_cache[cache_key], mimetype="audio/mpeg")

    logger.info(
        "Generating TTS: voice=%s speed=%s text=%.60s...", voice, rate_str, text
    )
    try:
        audio_bytes = _run_async(_do_generate(text, voice, rate_str))
    except Exception as exc:
        logger.error("TTS generation failed: %s", exc)
        return jsonify({"error": str(exc)}), 500

    if not audio_bytes:
        return jsonify({"error": "empty audio"}), 500

    # 缓存上限 30 条
    if len(_audio_cache) >= 30:
        _audio_cache.pop(next(iter(_audio_cache)))
    _audio_cache[cache_key] = audio_bytes

    return Response(audio_bytes, mimetype="audio/mpeg")


async def _do_generate(text: str, voice: str, rate: str) -> bytes:
    communicate = edge_tts.Communicate(text, voice, rate=rate)
    buf = io.BytesIO()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            buf.write(chunk["data"])
    return buf.getvalue()


def _run_async(coro) -> bytes:
    """同步包装异步 edge‑tts 调用"""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None

    if loop is not None:
        import concurrent.futures
        import threading

        future = concurrent.futures.Future()

        def _run():
            new_loop = asyncio.new_event_loop()
            asyncio.set_event_loop(new_loop)
            try:
                result = new_loop.run_until_complete(coro)
                future.set_result(result)
            except Exception as e:
                future.set_exception(e)
            finally:
                new_loop.close()

        threading.Thread(target=_run, daemon=True).start()
        return future.result()
    else:
        return asyncio.run(coro)


if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )
    logger.info("Edge TTS server starting on :8765")
    app.run(host="127.0.0.1", port=8765, debug=False)
