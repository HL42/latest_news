import { NextResponse } from "next/server";
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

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
  try {
    const dbPath = findDbPath();
    if (!fs.existsSync(dbPath)) {
      return NextResponse.json(
        {
          error: "数据库文件不存在，请先运行 python main.py 抓取数据",
          dbPath,
        },
        { status: 404 }
      );
    }

    const db = new Database(dbPath);
    const sortSql = `ORDER BY COALESCE(NULLIF(published_at, ''), created_at) DESC LIMIT 4`;
    let rows = db
      .prepare(
        `SELECT * FROM articles
         WHERE is_major = 1
           AND datetime(COALESCE(NULLIF(published_at, ''), created_at))
               >= datetime('now', '-7 days')
         ${sortSql}`
      )
      .all();
    // 近 7 日无数据时，回退到最新的 4 条（兼容旧数据）
    if (rows.length === 0) {
      rows = db
        .prepare(`SELECT * FROM articles WHERE is_major = 1 ${sortSql}`)
        .all();
    }
    const meta = db
      .prepare(
        `SELECT
           MAX(created_at) AS last_updated,
           MAX(COALESCE(NULLIF(published_at, ''), created_at)) AS latest_news_at
         FROM articles WHERE is_major = 1`
      )
      .get() as { last_updated: string | null; latest_news_at: string | null };
    db.close();

    return NextResponse.json({
      articles: rows,
      meta: {
        count: rows.length,
        lastUpdated: meta.last_updated,
        latestNewsAt: meta.latest_news_at,
      },
    });
  } catch (error) {
    console.error("API error:", error);
    return NextResponse.json(
      { error: "读取数据库失败: " + (error as Error).message },
      { status: 500 }
    );
  }
}
