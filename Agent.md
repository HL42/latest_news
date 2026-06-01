# Project Context: Tech Distiller (科技萃取器)

## 1. 项目愿景
为老板打造一个专属的、高信噪比的每日科技认知提升系统。拒绝垃圾碎片信息，只保留重大技术突破，并深度推演其未来的商业变革。

## 2. 核心原则
- **高信噪比：** 宁缺毋滥，只抓取、提炼重大科技事件。
- **Token 节约与注意力聚焦：** 绝对不输出、不长篇大论分析具体的底层底层代码/技术逻辑。只看【技术突破】和【未来商业变革】。
- **多模态接收：** 每天早晨邮件触达，点击进入 Web 专属看板，支持一键“听报（语音朗读）模式”。

## 3. 技术栈 (Tech Stack)
- **Backend:** Python 3.10+ (Requests, BeautifulSoup, DeepSeek API)
- **Frontend:** Next.js 14+ (App Router), Tailwind CSS
- **Database:** Supabase (PostgreSQL) 或 SQLite 
- **Automation:** GitHub Actions (每日定时触发)

## 4. 数据字典与模型 (Data Model)
每一条经过 DeepSeek 萃取的信息必须遵循以下 JSON 结构：
```json
{
  "id": "uuid",
  "title": "文章或事件标题",
  "source_url": "原始链接",
  "tech_breakthrough": "核心技术突破（打破了什么物理、工程或算力边界，限150字）",
  "business_change": "未来商业变革（未来3-5年哪些行业受损/受益，催生什么新赛道，限200字）",
  "is_major": true,
  "created_at": "timestamp"
}