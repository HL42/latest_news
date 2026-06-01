"""
scraper.py - 科技信息来源抓取与关键词过滤

抓取 Hacker News 热门 + 3 个主流科技 RSS，仅保留重大科技相关文章。
"""

import time
import logging
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import List, Dict, Optional

import requests
from bs4 import BeautifulSoup
import feedparser

logger = logging.getLogger(__name__)

# ── 关键词过滤规则 ──────────────────────────────────────────────
# 标题或摘要包含其中任一关键词即保留（大小写不敏感）

TECH_KEYWORDS = [
    # AI / 大模型
    "artificial intelligence", "machine learning", "deep learning", "neural network",
    "large language model", "foundation model", "multi-modal", "multimodal",
    "AGI", "reasoning model", "transformer", "diffusion model",
    "GPT", "Claude", "Gemini", "Llama", "Mistral", "DeepSeek", "ChatGPT",
    "AI agent", "autonomous driving", "self-driving",
    "computer vision", "natural language processing",
    # 芯片 / 硬件
    "semiconductor", "chip", "processor", "GPU", "TPU", "NPU",
    "quantum computing", "quantum supremacy", "qubit",
    "3nm", "2nm", "nanometer", "chiplet", "advanced packaging",
    "ARM", "RISC-V", "ASIC", "FPGA", "HBM", "high-bandwidth memory",
    # 生物技术
    "CRISPR", "gene editing", "gene therapy", "mRNA",
    "protein folding", "AlphaFold", "drug discovery",
    # 航天
    "Starship", "reusable rocket", "satellite constellation", "Starlink",
    "NASA", "SpaceX", "Blue Origin",
    # 能源
    "nuclear fusion", "solid-state battery", "solar cell", "perovskite",
    "hydrogen energy", "carbon capture",
    # 突破性表达
    "breakthrough", "revolutionary", "game-changing", "milestone",
    "world-first", "state-of-the-art", "SOTA",
    # 机器人 / 前沿计算
    "humanoid robot", "embodied AI", "robotaxi",
    "brain-computer", "neural interface", "neuralink",
    "digital twin", "extended reality",
    # 中文关键词（覆盖中文科技媒体抓取）
    "人工智能", "大模型", "大语言模型", "深度学习",
    "芯片", "半导体", "量子计算", "核聚变", "基因编辑",
    "突破", "颠覆", "里程碑",
    "机器人", "自动驾驶", "卫星互联网",
    "电池", "光伏", "储能", "新能源",
    "脑机接口",
]

NOISE_TITLES = [
    "show hn", "ask hn", "tell hn", "launch hn",
    "weekly roundup", "daily digest",
]


def _to_iso(dt: datetime) -> str:
    """统一为 UTC ISO 字符串，便于排序与前端展示"""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_published_at(raw: Optional[str] = None, struct_time=None) -> str:
    """从 RSS/HN 原始字段解析发布时间"""
    if struct_time:
        try:
            return _to_iso(datetime(*struct_time[:6], tzinfo=timezone.utc))
        except (TypeError, ValueError):
            pass
    if raw:
        try:
            dt = parsedate_to_datetime(raw)
            return _to_iso(dt)
        except (TypeError, ValueError, OverflowError):
            pass
    return _to_iso(datetime.now(timezone.utc))


def parse_rss_entry_date(entry) -> str:
    """从 feedparser entry 提取发布时间"""
    for attr in ("published_parsed", "updated_parsed", "created_parsed"):
        st = entry.get(attr)
        if st:
            iso = parse_published_at(struct_time=st)
            if iso:
                return iso
    for attr in ("published", "updated", "created"):
        raw = entry.get(attr)
        if raw:
            return parse_published_at(raw=raw)
    return parse_published_at()


# ── 抓取函数 ────────────────────────────────────────────────────


def fetch_hacker_news_top(top_n: int = 10) -> List[Dict]:
    """获取 Hacker News 当前前 top_n 条热门文章"""
    resp = requests.get(
        "https://hacker-news.firebaseio.com/v0/topstories.json", timeout=15
    )
    resp.raise_for_status()
    ids = resp.json()[:top_n]

    articles: List[Dict] = []
    for item_id in ids:
        try:
            item_resp = requests.get(
                f"https://hacker-news.firebaseio.com/v0/item/{item_id}.json",
                timeout=10,
            )
            item = item_resp.json()
            if not item or item.get("type") != "story":
                continue
            hn_time = item.get("time")
            articles.append(
                {
                    "title": item.get("title", ""),
                    "url": item.get("url")
                    or f"https://news.ycombinator.com/item?id={item_id}",
                    "summary": (item.get("text") or "")[:1000],
                    "source": "Hacker News",
                    "published_at": (
                        parse_published_at(struct_time=time.gmtime(hn_time))
                        if hn_time
                        else parse_published_at()
                    ),
                }
            )
            time.sleep(0.1)
        except Exception as e:
            logger.warning("Failed to fetch HN item %s: %s", item_id, e)

    return articles


def fetch_rss_feed(feed_url: str, source_name: str, max_items: int = 10) -> List[Dict]:
    """获取 RSS 订阅源的文章列表"""
    feed = feedparser.parse(feed_url)
    articles: List[Dict] = []
    for entry in feed.entries[:max_items]:
        raw_summary = entry.get("summary") or entry.get("description") or ""
        # RSS 摘要常含 HTML，清洗为纯文本
        clean = BeautifulSoup(raw_summary, "html.parser").get_text(
            separator=" ", strip=True
        )
        articles.append(
            {
                "title": entry.get("title", ""),
                "url": entry.get("link", ""),
                "summary": clean[:1000],
                "source": source_name,
                "published_at": parse_rss_entry_date(entry),
            }
        )
    return articles


# ── 过滤逻辑 ────────────────────────────────────────────────────


def is_relevant(article: Dict) -> bool:
    """关键词匹配：标题或摘要中包含重大科技关键词即视为相关"""
    title = (article.get("title") or "").lower()
    summary = (article.get("summary") or "").lower()

    # 首先排除噪音标题
    for noise in NOISE_TITLES:
        if noise in title:
            return False

    text = f"{title} {summary}"
    for kw in TECH_KEYWORDS:
        if kw.lower() in text:
            return True
    return False


# ── 统一入口 ────────────────────────────────────────────────────


RSS_FEEDS = [
    ("https://techcrunch.com/feed/", "TechCrunch"),
    ("https://feeds.arstechnica.com/arstechnica/index", "Ars Technica"),
    ("https://www.theverge.com/rss/index.xml", "The Verge"),
]


def scrape_all(max_per_source: int = 10) -> List[Dict]:
    """抓取所有信息源并返回过滤后的文章列表"""
    all_articles: List[Dict] = []

    # 1. Hacker News
    try:
        hn = fetch_hacker_news_top(max_per_source)
        all_articles.extend(hn)
        logger.info("Fetched %d articles from Hacker News", len(hn))
    except Exception as e:
        logger.error("Failed to fetch Hacker News: %s", e)

    # 2. RSS 订阅源
    for feed_url, name in RSS_FEEDS:
        try:
            items = fetch_rss_feed(feed_url, name, max_per_source)
            all_articles.extend(items)
            logger.info("Fetched %d articles from %s", len(items), name)
        except Exception as e:
            logger.error("Failed to fetch %s: %s", name, e)

    # 3. 关键词过滤
    filtered = [a for a in all_articles if is_relevant(a)]
    # 4. 按发布时间倒序（最新优先）
    filtered.sort(key=lambda a: a.get("published_at", ""), reverse=True)
    logger.info(
        "Keyword filter: %d / %d articles remain", len(filtered), len(all_articles)
    )
    return filtered
