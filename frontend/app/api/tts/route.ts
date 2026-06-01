/**
 * 代理转发到 Python Edge TTS 服务器（localhost:8765）
 * 前端通过 /api/tts 访问，无 CORS 问题
 */

export const dynamic = "force-dynamic";

const TTS_SERVER = "http://127.0.0.1:8765/tts";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const upstream = await fetch(TTS_SERVER, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const contentType = upstream.headers.get("content-type") || "audio/mpeg";

    if (!upstream.ok) {
      const errText = await upstream.text();
      return new Response(errText, {
        status: upstream.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    const buffer = await upstream.arrayBuffer();
    return new Response(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": buffer.byteLength.toString(),
      },
    });
  } catch {
    return new Response(
      JSON.stringify({
        error: "TTS 服务未启动，请运行 python tts_server.py",
      }),
      { status: 503, headers: { "Content-Type": "application/json" } }
    );
  }
}
