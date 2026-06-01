"""
processor.py - 接入 DeepSeek API 进行科技信息提炼

目标：帮普通人打破信息差、升级认知——不是新闻摘要，而是「读完后能和别人聊、能用到生活里」的洞察。
"""

import json
import os
import time
import logging
from typing import Dict, List, Optional

from openai import OpenAI

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """你是一位善于「把复杂科技讲给普通人听」的分析师。读者是上班族、创业者、投资者——他们没有时间读原文，但希望每天 10 分钟真正「搞懂」几条重要变化，而不是只看标题党。

## 输出格式（严格 JSON，无其它文字）
{
  "中文标题": "…",
  "一句话结论": "…",
  "发生了什么": "…",
  "技术突破": "…",
  "与你有关": "…",
  "认知升级": "…",
  "未来商业变革": "…",
  "想一想": "…"
}

## 字段说明（面向非技术读者，禁止 jargon 堆砌）

### 【中文标题】（限 30 字）
准确、通顺的中文标题。

### 【一句话结论】（限 50 字）
如果午饭只能跟同事说一句话，你会说什么？要具体、有观点，不要「某公司发布了新产品」这种废话。
- ✅「以后你手机上的 AI 可能不再联网，隐私和速度都会变」
- ❌「苹果与 Google 合作推进端侧 AI」

### 【发生了什么】（限 180 字）
假设读者完全没看过新闻：用大白话讲清楚「谁、做了什么、为什么现在被关注」。必要时解释专有名词（如「端侧 AI = 在手机本地运行，不传到云端」）。

### 【技术突破】（限 180 字）
这件事**真正新**在哪里？打破了什么旧有边界？用结果说话，不要堆架构和参数名。

### 【与你有关】（限 180 字）
一个普通职场人/消费者/投资者，为什么要在意？具体说可能影响的：工作方式、行业机会、消费习惯、投资风险、日常使用的 App 等。写「你可能…」而不是「行业将…」。

### 【认知升级】（限 120 字）
读完这条，读者应该更新哪个「看世界的方式」？给出一个可复用的思维框架或趋势判断。
- ✅「AI 时代，信任链从『人审代码』变成『机器执行代码』——安全思维要换一套」
- ❌「这反映了 AI 技术的快速发展」

### 【未来商业变革】（限 180 字）
3-5 年内：谁受益、谁受损、什么新机会出现？说人话，少列公司名。

### 【想一想】（限 60 字）
一个开放式问题，引导读者联系自身。不要 yes/no 题。
- ✅「你所在行业，有多少决策已经可以在不上云的情况下由 AI 完成？」

## 绝对禁止
- ❌ 分析底层代码、算法细节、参数配置
- ❌ 输出 JSON 以外的任何文字
- ❌ 编造或夸大
- ❌ 空话套话（「意义重大」「值得关注」）
- ❌ 只写行业分析、不写对个人的影响

如果文章不属于值得普通人关注的重大科技事件，除「中文标题」外其余字段均设为空字符串。"""


def call_deepseek(
    text: str,
    model: str = "deepseek-chat",
    max_retries: int = 3,
) -> Optional[Dict]:
    """调用 DeepSeek API，返回解析后的 JSON 字典"""
    api_key = os.getenv("DEEPSEEK_API_KEY")
    if not api_key:
        raise ValueError("环境变量 DEEPSEEK_API_KEY 未设置")

    client = OpenAI(api_key=api_key, base_url="https://api.deepseek.com")
    user_prompt = f"请分析以下科技文章，按普通人能懂、能用的标准提炼：\n\n{text[:3000]}"

    for attempt in range(1, max_retries + 1):
        try:
            resp = client.chat.completions.create(
                model=model,
                messages=[
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
                response_format={"type": "json_object"},
                temperature=0.3,
                max_tokens=2048,
            )
            content = resp.choices[0].message.content.strip()
            return json.loads(content)
        except json.JSONDecodeError:
            logger.warning(
                "JSON parse failed, retry %d/%d", attempt, max_retries
            )
        except Exception as e:
            logger.warning(
                "API error (attempt %d/%d): %s", attempt, max_retries, e
            )
            if attempt < max_retries:
                time.sleep(2**attempt)

    logger.error("All %d retries exhausted for text: %s…", max_retries, text[:80])
    return None


def process_articles(articles: List[Dict]) -> List[Dict]:
    """对文章列表逐条调用 DeepSeek 提炼，返回统一格式的结果"""
    results: List[Dict] = []
    total = len(articles)

    for i, article in enumerate(articles, 1):
        title = article.get("title", "")[:80]
        logger.info("Processing [%d/%d] %s", i, total, title)

        text = f"标题：{article.get('title', '')}\n\n摘要：{article.get('summary', '')}"
        result = call_deepseek(text)

        if result is None:
            logger.warning("Skipping article due to processing failure: %s", title)
            continue

        substantive = any(
            result.get(k)
            for k in (
                "一句话结论",
                "发生了什么",
                "技术突破",
                "与你有关",
                "认知升级",
                "未来商业变革",
            )
        )

        results.append(
            {
                "title": article.get("title", ""),
                "source_url": article.get("url", ""),
                "title_cn": result.get("中文标题", ""),
                "key_takeaway": result.get("一句话结论", ""),
                "what_happened": result.get("发生了什么", ""),
                "tech_breakthrough": result.get("技术突破", ""),
                "why_it_matters": result.get("与你有关", ""),
                "mental_model": result.get("认知升级", ""),
                "business_change": result.get("未来商业变革", ""),
                "reflection": result.get("想一想", ""),
                "published_at": article.get("published_at", ""),
                "is_major": substantive,
            }
        )

        time.sleep(1)

    return results
