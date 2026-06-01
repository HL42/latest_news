"""
database.py - SQLite 数据库存储
"""

import sqlite3
import uuid
import logging
from typing import Dict, List, Optional

logger = logging.getLogger(__name__)

DB_PATH = "tech_distiller.db"

# 认知维度字段（平滑迁移用）
_COGNITION_COLUMNS = [
    ("key_takeaway", "TEXT DEFAULT ''"),
    ("what_happened", "TEXT DEFAULT ''"),
    ("why_it_matters", "TEXT DEFAULT ''"),
    ("mental_model", "TEXT DEFAULT ''"),
    ("reflection", "TEXT DEFAULT ''"),
    ("published_at", "TEXT DEFAULT ''"),
]


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    """初始化数据库表（幂等，含列迁移）"""
    with get_connection() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS articles (
                id          TEXT PRIMARY KEY,
                title       TEXT NOT NULL,
                source_url  TEXT NOT NULL,
                tech_breakthrough TEXT DEFAULT '',
                business_change    TEXT DEFAULT '',
                is_major    INTEGER DEFAULT 1,
                title_cn    TEXT DEFAULT '',
                key_takeaway TEXT DEFAULT '',
                what_happened TEXT DEFAULT '',
                why_it_matters TEXT DEFAULT '',
                mental_model TEXT DEFAULT '',
                reflection  TEXT DEFAULT '',
                published_at TEXT DEFAULT '',
                created_at  TEXT DEFAULT (datetime('now'))
            )
        """)
        for col, typedef in _COGNITION_COLUMNS:
            try:
                conn.execute(f"ALTER TABLE articles ADD COLUMN {col} {typedef}")
            except sqlite3.OperationalError:
                pass
        try:
            conn.execute("ALTER TABLE articles ADD COLUMN title_cn TEXT DEFAULT ''")
        except sqlite3.OperationalError:
            pass
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_articles_created
            ON articles(created_at DESC)
        """)
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_articles_major
            ON articles(is_major, created_at DESC)
        """)
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_articles_published
            ON articles(published_at DESC)
        """)
        conn.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_articles_source_url
            ON articles(source_url)
        """)
    logger.info("Database initialized at %s", DB_PATH)


def save_article(article: Dict) -> str:
    """保存一篇文章；同一 source_url 更新内容，返回其 ID"""
    article_id = str(uuid.uuid4())
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO articles (
                id, title, source_url,
                tech_breakthrough, business_change, is_major, title_cn,
                key_takeaway, what_happened, why_it_matters, mental_model, reflection,
                published_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(source_url) DO UPDATE SET
                title = excluded.title,
                tech_breakthrough = excluded.tech_breakthrough,
                business_change = excluded.business_change,
                is_major = excluded.is_major,
                title_cn = excluded.title_cn,
                key_takeaway = excluded.key_takeaway,
                what_happened = excluded.what_happened,
                why_it_matters = excluded.why_it_matters,
                mental_model = excluded.mental_model,
                reflection = excluded.reflection,
                published_at = excluded.published_at,
                created_at = datetime('now')
            """,
            (
                article_id,
                article.get("title", ""),
                article.get("source_url", ""),
                article.get("tech_breakthrough", ""),
                article.get("business_change", ""),
                1 if article.get("is_major") else 0,
                article.get("title_cn", ""),
                article.get("key_takeaway", ""),
                article.get("what_happened", ""),
                article.get("why_it_matters", ""),
                article.get("mental_model", ""),
                article.get("reflection", ""),
                article.get("published_at", ""),
            ),
        )
        row = conn.execute(
            "SELECT id FROM articles WHERE source_url = ?",
            (article.get("source_url", ""),),
        ).fetchone()
    return row["id"] if row else article_id


def save_articles(articles: List[Dict]) -> int:
    count = 0
    for article in articles:
        try:
            save_article(article)
            count += 1
        except Exception as e:
            logger.error(
                "Failed to save '%s': %s",
                article.get("title", "")[:60],
                e,
            )
    return count


def get_all_articles(limit: int = 50) -> List[Dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT * FROM articles
               ORDER BY COALESCE(NULLIF(published_at, ''), created_at) DESC
               LIMIT ?""",
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def get_major_articles(limit: int = 20) -> List[Dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT * FROM articles WHERE is_major = 1
               ORDER BY COALESCE(NULLIF(published_at, ''), created_at) DESC
               LIMIT ?""",
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def get_article_by_id(article_id: str) -> Optional[Dict]:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM articles WHERE id = ?", (article_id,)
        ).fetchone()
    return dict(row) if row else None


def _quality_score(article: Dict) -> int:
    """内容完整度评分，用于邮件精选排序"""
    score = 0
    for field in (
        "key_takeaway",
        "what_happened",
        "why_it_matters",
        "mental_model",
        "tech_breakthrough",
        "business_change",
        "reflection",
    ):
        score += len(article.get(field) or "")
    if article.get("key_takeaway"):
        score += 80
    if article.get("why_it_matters"):
        score += 50
    if article.get("reflection"):
        score += 40
    return score


def get_digest_articles(limit: int = 3, recent_hours: int = 12) -> List[Dict]:
    """
    获取邮件简报用的 Top N 文章。
    优先取最近一批入库的重大文章，按内容质量评分排序。
    """
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT * FROM articles
            WHERE is_major = 1
              AND datetime(created_at) >= datetime('now', ?)
            """,
            (f"-{recent_hours} hours",),
        ).fetchall()

    articles = [dict(r) for r in rows]
    if len(articles) < limit:
        articles = get_major_articles(max(limit, 20))

    ranked = sorted(articles, key=_quality_score, reverse=True)
    seen_urls: set[str] = set()
    unique: List[Dict] = []
    for a in ranked:
        url = a.get("source_url", "")
        if url in seen_urls:
            continue
        seen_urls.add(url)
        unique.append(a)
        if len(unique) >= limit:
            break
    return unique
