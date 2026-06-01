"""
notifier.py — 每日科技洞察邮件简报

支持两种发送方式（通过 EMAIL_PROVIDER 切换，或自动检测）：
  1. Resend（推荐）— 现代 API，配置简单，免费 3000 封/月
  2. SMTP — Gmail / QQ / 企业邮箱等通用方案

用法：
  python backend/notifier.py              # 发送邮件
  python backend/notifier.py --dry-run      # 仅生成 HTML，不发送
  python backend/notifier.py --preview    # 保存 preview.html 到本地
"""

from __future__ import annotations

import argparse
import html
import logging
import os
import smtplib
import sys
from datetime import datetime, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
from typing import Dict, List, Optional
from zoneinfo import ZoneInfo

import requests
from dotenv import load_dotenv

# 项目根目录加入 path，复用 database 模块
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from database import init_db, get_digest_articles  # noqa: E402

load_dotenv(ROOT / ".env")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)

TZ = ZoneInfo(os.getenv("DIGEST_TZ", "Asia/Shanghai"))


# ── HTML 模板 ────────────────────────────────────────────────────


def _esc(text: str) -> str:
    return html.escape(text or "")


def _format_date(iso: str | None) -> str:
    if not iso:
        return ""
    try:
        normalized = iso.replace(" ", "T") if "T" not in iso else iso
        if normalized.endswith("Z"):
            dt = datetime.fromisoformat(normalized.replace("Z", "+00:00"))
        elif "+" in normalized or normalized.endswith("00:00"):
            dt = datetime.fromisoformat(normalized)
        else:
            dt = datetime.fromisoformat(normalized + "+00:00")
        return dt.astimezone(TZ).strftime("%m月%d日 %H:%M")
    except (ValueError, TypeError):
        return ""


def _article_title(a: Dict) -> str:
    return a.get("title_cn") or a.get("title") or "未命名"


def build_html_email(articles: List[Dict], digest_date: str) -> str:
    """生成排版精美的 HTML 邮件正文"""
    cards_html = ""
    for i, a in enumerate(articles, 1):
        title = _esc(_article_title(a))
        subtitle = _esc(a.get("title", "")) if a.get("title_cn") else ""
        pub = _format_date(a.get("published_at") or a.get("created_at"))
        source_url = _esc(a.get("source_url", ""))
        takeaway = _esc(a.get("key_takeaway", ""))
        happened = _esc(a.get("what_happened", ""))
        matters = _esc(a.get("why_it_matters", ""))
        mental = _esc(a.get("mental_model", ""))
        reflection = _esc(a.get("reflection", ""))

        sections = ""
        if takeaway:
            sections += f"""
            <tr><td style="padding:0 0 12px 0;">
              <p style="margin:0;font-size:15px;line-height:1.6;color:#1d1d1f;font-weight:600;
                        border-left:3px solid #0071e3;padding-left:12px;">{takeaway}</p>
            </td></tr>"""
        if happened:
            sections += _section_row("发生了什么", happened, "#6e6e73")
        if matters:
            sections += _section_row("与你有关", matters, "#5856d6")
        if mental:
            sections += _section_row("认知升级", mental, "#bf4800")
        if reflection:
            sections += f"""
            <tr><td style="padding:12px 0 0 0;">
              <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff8e6;border-radius:8px;">
                <tr><td style="padding:12px 16px;">
                  <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#996600;
                            text-transform:uppercase;letter-spacing:0.05em;">想一想</p>
                  <p style="margin:0;font-size:14px;line-height:1.6;color:#664400;font-style:italic;">{reflection}</p>
                </td></tr>
              </table>
            </td></tr>"""

        cards_html += f"""
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;background:#ffffff;
               border-radius:16px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.06);">
          <tr><td style="padding:24px 28px;">
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="vertical-align:top;">
                  <span style="display:inline-block;width:28px;height:28px;background:#f5f5f7;border-radius:50%;
                               text-align:center;line-height:28px;font-size:13px;font-weight:700;color:#86868b;">{i}</span>
                </td>
                <td style="padding-left:12px;vertical-align:top;">
                  <p style="margin:0 0 4px;font-size:11px;color:#86868b;">{pub}</p>
                  <h2 style="margin:0;font-size:20px;font-weight:700;color:#1d1d1f;line-height:1.35;">{title}</h2>
                  {"<p style='margin:6px 0 0;font-size:13px;color:#86868b;line-height:1.5;'>" + subtitle + "</p>" if subtitle else ""}
                </td>
              </tr>
              {sections}
              <tr><td colspan="2" style="padding-top:16px;">
                <a href="{source_url}" style="font-size:12px;color:#0071e3;text-decoration:none;">阅读原文 →</a>
              </td></tr>
            </table>
          </td></tr>
        </table>"""

    empty_state = """
        <p style="font-size:15px;color:#86868b;text-align:center;padding:40px 0;">
          今日暂无精选洞察，请检查抓取任务是否正常运行。
        </p>"""

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'Noto Sans SC',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f7;padding:32px 16px;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">
        <!-- Header -->
        <tr><td style="padding:0 0 24px 0;text-align:center;">
          <h1 style="margin:0;font-size:28px;font-weight:700;color:#1d1d1f;letter-spacing:-0.02em;">科技萃取器</h1>
          <p style="margin:8px 0 0;font-size:14px;color:#86868b;">{digest_date} · 今日 {len(articles)} 条精选洞察</p>
          <p style="margin:4px 0 0;font-size:13px;color:#aeaeb2;">打破信息差，升级认知 · 早餐 5 分钟读完</p>
        </td></tr>
        <!-- Cards -->
        <tr><td>
          {cards_html if articles else empty_state}
        </td></tr>
        <!-- Footer -->
        <tr><td style="padding:24px 0 0;text-align:center;">
          <p style="margin:0;font-size:11px;color:#aeaeb2;line-height:1.6;">
            由 Tech Distiller 自动发送 · GitHub Actions 每日定时运行<br>
            内容来自 Hacker News、TechCrunch、Ars Technica、The Verge
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""


def _section_row(label: str, content: str, color: str) -> str:
    return f"""
    <tr><td style="padding:14px 0 0 0;" colspan="2">
      <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:{color};
                text-transform:uppercase;letter-spacing:0.06em;">{label}</p>
      <p style="margin:0;font-size:14px;line-height:1.65;color:#424245;">{content}</p>
    </td></tr>"""


def build_plain_text(articles: List[Dict], digest_date: str) -> str:
    lines = [f"科技萃取器 · {digest_date}", f"今日 {len(articles)} 条精选洞察", ""]
    for i, a in enumerate(articles, 1):
        lines.append(f"{'='*40}")
        lines.append(f"{i}. {_article_title(a)}")
        pub = _format_date(a.get("published_at") or a.get("created_at"))
        if pub:
            lines.append(f"   {pub}")
        if a.get("key_takeaway"):
            lines.append(f"   💡 {a['key_takeaway']}")
        if a.get("what_happened"):
            lines.append(f"   📰 {a['what_happened']}")
        if a.get("why_it_matters"):
            lines.append(f"   👤 {a['why_it_matters']}")
        if a.get("mental_model"):
            lines.append(f"   🧠 {a['mental_model']}")
        if a.get("reflection"):
            lines.append(f"   🤔 {a['reflection']}")
        lines.append(f"   原文: {a.get('source_url', '')}")
        lines.append("")
    return "\n".join(lines)


# ── 发送渠道 ────────────────────────────────────────────────────


def detect_provider() -> str:
    explicit = os.getenv("EMAIL_PROVIDER", "").lower().strip()
    if explicit in ("resend", "smtp"):
        return explicit
    if os.getenv("RESEND_API_KEY"):
        return "resend"
    if os.getenv("SMTP_HOST") and os.getenv("SMTP_USER"):
        return "smtp"
    raise ValueError(
        "未配置邮件发送方式。请设置 RESEND_API_KEY（推荐）或 SMTP_HOST + SMTP_USER"
    )


def send_via_resend(
    html_body: str,
    plain_body: str,
    subject: str,
    to_addr: str,
    from_addr: str,
) -> None:
    """
    Resend 接入方案（推荐）
    ─────────────────────
    1. 注册 https://resend.com
    2. 创建 API Key → 填入 RESEND_API_KEY
    3. 验证发件域名，或使用测试地址 onboarding@resend.dev
    4. EMAIL_FROM=onboarding@resend.dev（测试）或 noreply@yourdomain.com
    """
    api_key = os.getenv("RESEND_API_KEY")
    if not api_key:
        raise ValueError("RESEND_API_KEY 未设置")

    resp = requests.post(
        "https://api.resend.com/emails",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={
            "from": from_addr,
            "to": [to_addr],
            "subject": subject,
            "html": html_body,
            "text": plain_body,
        },
        timeout=30,
    )
    if not resp.ok:
        raise RuntimeError(f"Resend API 错误 {resp.status_code}: {resp.text}")
    logger.info("Resend 发送成功: %s", resp.json().get("id", "ok"))


def send_via_smtp(
    html_body: str,
    plain_body: str,
    subject: str,
    to_addr: str,
    from_addr: str,
) -> None:
    """
    SMTP 通用方案
    ─────────────
    Gmail 示例：
      SMTP_HOST=smtp.gmail.com
      SMTP_PORT=587
      SMTP_USER=your@gmail.com
      SMTP_PASSWORD=xxxx xxxx xxxx xxxx  （应用专用密码，非登录密码）
      EMAIL_FROM=your@gmail.com

    QQ 邮箱示例：
      SMTP_HOST=smtp.qq.com
      SMTP_PORT=465
      SMTP_USER=your@qq.com
      SMTP_PASSWORD=授权码
    """
    host = os.getenv("SMTP_HOST", "")
    port = int(os.getenv("SMTP_PORT", "587"))
    user = os.getenv("SMTP_USER", "")
    password = os.getenv("SMTP_PASSWORD", "")
    if not all([host, user, password]):
        raise ValueError("SMTP_HOST / SMTP_USER / SMTP_PASSWORD 未完整设置")

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_addr
    msg.attach(MIMEText(plain_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    use_ssl = port == 465
    if use_ssl:
        with smtplib.SMTP_SSL(host, port, timeout=30) as server:
            server.login(user, password)
            server.sendmail(from_addr, [to_addr], msg.as_string())
    else:
        with smtplib.SMTP(host, port, timeout=30) as server:
            server.starttls()
            server.login(user, password)
            server.sendmail(from_addr, [to_addr], msg.as_string())

    logger.info("SMTP 发送成功 → %s", to_addr)


def send_digest_email(html_body: str, plain_body: str, subject: str) -> None:
    to_addr = os.getenv("EMAIL_TO", "")
    from_addr = os.getenv("EMAIL_FROM", "")
    if not to_addr or not from_addr:
        raise ValueError("EMAIL_TO 和 EMAIL_FROM 必须设置")

    provider = detect_provider()
    logger.info("使用 %s 发送邮件", provider.upper())

    if provider == "resend":
        send_via_resend(html_body, plain_body, subject, to_addr, from_addr)
    else:
        send_via_smtp(html_body, plain_body, subject, to_addr, from_addr)


# ── 主流程 ──────────────────────────────────────────────────────


def run(dry_run: bool = False, preview_path: Optional[str] = None) -> int:
    init_db()
    articles = get_digest_articles(limit=3, recent_hours=12)

    now = datetime.now(TZ)
    digest_date = now.strftime("%Y年%m月%d日")
    subject = f"【科技萃取器】{digest_date} · 今日 {len(articles)} 条洞察"

    html_body = build_html_email(articles, digest_date)
    plain_body = build_plain_text(articles, digest_date)

    if preview_path:
        Path(preview_path).write_text(html_body, encoding="utf-8")
        logger.info("HTML 预览已保存: %s", preview_path)

    if dry_run:
        logger.info("DRY RUN — 不发送邮件")
        logger.info("主题: %s", subject)
        logger.info("精选 %d 条:", len(articles))
        for i, a in enumerate(articles, 1):
            logger.info("  %d. %s", i, _article_title(a))
        print(html_body[:500] + "...")
        return 0

    if not articles:
        logger.warning("无可用文章，跳过发送")
        return 1

    send_digest_email(html_body, plain_body, subject)
    logger.info("邮件已发送: %s", subject)
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="发送每日科技洞察邮件")
    parser.add_argument("--dry-run", action="store_true", help="仅生成，不发送")
    parser.add_argument(
        "--preview", metavar="FILE", default="", help="保存 HTML 到文件"
    )
    args = parser.parse_args()

    preview = args.preview or None
    if preview is None and args.dry_run:
        preview = str(ROOT / "digest_preview.html")

    sys.exit(run(dry_run=args.dry_run, preview_path=preview))


if __name__ == "__main__":
    main()
