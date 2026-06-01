"""
main.py - 科技萃取器主入口

每日运行流程：
  1. 初始化 SQLite 数据库
  2. 抓取 Hacker News + 3 个 RSS 源，关键词过滤
  3. 调用 DeepSeek API 逐条提炼【技术突破】和【未来商业变革】
  4. 结构化存入 SQLite

用法：
  # 方式一：自动读取 .env 文件（推荐）
  python main.py

  # 方式二：手动设置环境变量
  export DEEPSEEK_API_KEY="sk-xxx"
  python main.py
"""

import logging
import sys
from pathlib import Path

from dotenv import load_dotenv
from scraper import scrape_all
from processor import process_articles
from database import init_db, save_articles, get_major_articles

# 自动加载 .env 文件（如果存在）
env_path = Path(__file__).parent / ".env"
load_dotenv(env_path)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)


def main() -> None:
    logger.info("=" * 50)
    logger.info("Tech Distiller — 科技信息萃取开始")
    logger.info("=" * 50)

    # 1. 数据库初始化
    init_db()

    # 2. 抓取 + 过滤
    logger.info("▶ Step 1/3: 抓取并过滤文章")
    raw = scrape_all(max_per_source=10)
    if not raw:
        logger.warning("未找到相关的科技文章，退出。")
        return
    logger.info("→ 保留 %d 篇相关文章", len(raw))

    # 3. DeepSeek 提炼
    logger.info("▶ Step 2/3: DeepSeek API 提炼")
    processed = process_articles(raw)
    logger.info("→ 成功处理 %d / %d 篇", len(processed), len(raw))

    # 4. 入库
    logger.info("▶ Step 3/3: 写入 SQLite")
    saved = save_articles(processed)
    logger.info("→ 入库 %d 篇", saved)

    # 5. 摘要
    major = [a for a in processed if a.get("is_major")]
    logger.info(
        "今日总结：共抓取 %d 篇，筛选 %d 篇，其中重大事件 %d 篇",
        len(raw),
        saved,
        len(major),
    )
    logger.info("=" * 50)


if __name__ == "__main__":
    main()
