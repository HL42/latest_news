/**
 * 聚合健康检查：数据库 + Edge TTS 服务
 */

import { NextResponse } from "next/server";
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

const TTS_HEALTH = "http://127.0.0.1:8765/health";

function findDbPath(): string {
  const candidates = [
    path.join(process.cwd(), "..", "tech_distiller.db"),
    path.join(process.cwd(), "tech_distiller.db"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

export const dynamic = "force-dynamic";

export async function GET() {
  const dbPath = findDbPath();
  const dbExists = fs.existsSync(dbPath);

  let articleCount = 0;
  let majorCount = 0;
  let lastUpdated: string | null = null;

  if (dbExists) {
    try {
      const db = new Database(dbPath, { readonly: true });
      const stats = db
        .prepare(
          `SELECT
             COUNT(*) AS total,
             SUM(CASE WHEN is_major = 1 THEN 1 ELSE 0 END) AS major,
             MAX(created_at) AS last_updated
           FROM articles`
        )
        .get() as { total: number; major: number; last_updated: string | null };
      articleCount = stats.total;
      majorCount = stats.major ?? 0;
      lastUpdated = stats.last_updated;
      db.close();
    } catch {
      /* ignore read errors */
    }
  }

  let ttsOk = false;
  try {
    const resp = await fetch(TTS_HEALTH, { signal: AbortSignal.timeout(2000) });
    ttsOk = resp.ok;
  } catch {
    ttsOk = false;
  }

  return NextResponse.json({
    db: { exists: dbExists, path: dbPath, articleCount, majorCount, lastUpdated },
    tts: { ok: ttsOk },
  });
}
