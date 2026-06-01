# Tech Distiller 后端架构设计文档

## 一、架构总览

```
┌─────────────┐    ┌──────────────┐    ┌────────────┐
│  Hacker News │    │  TechCrunch  │    │ Ars Technica│
│  (Firebase)  │    │  (RSS/Atom)  │    │  (RSS)     │
└──────┬───────┘    └──────┬───────┘    └──────┬──────┘
       │                   │                   │
       ▼                   ▼                   ▼
┌─────────────────────────────────────────────────────┐
│                   scraper.py                        │
│  1. 并行抓取 4 个信息源                               │
│  2. 关键词过滤（~80 个中英文关键词）                   │
│  3. 返回统一的 Article dict 列表                      │
├─────────────────────────────────────────────────────┤
│                   processor.py                       │
│  1. 逐条调用 DeepSeek API                             │
│  2. 系统级 prompt 约束输出 JSON 格式                   │
│  3. 提取【技术突破】【未来商业变革】两个维度              │
├─────────────────────────────────────────────────────┤
│                   database.py                        │
│  1. SQLite (WAL 模式，零配置)                         │
│  2. 按 Agent.md 数据模型建表                          │
│  3. 支持按时间和 is_major 索引查询                     │
└─────────────────────────────────────────────────────┘
```

## 二、数据流转

```
原始文章流
  scraper.scrape_all()
    │
    ▼
List[Dict]  ── 每个元素：
  { title, url, summary, source }
    │
    ▼  is_relevant() 关键词匹配过滤
    │
    ▼
processor.process_articles()
    │  逐条调用 DeepSeek chat.completions
    │  response_format = json_object
    ▼
List[Dict]  ── 每个元素：
  { title, source_url,
    tech_breakthrough,     ← DeepSeek 提炼
    business_change,       ← DeepSeek 提炼
    is_major }             ← 非空即视为重大
    │
    ▼
database.save_articles()
    │
    ▼
SQLite: articles 表
  id (UUID), title, source_url,
  tech_breakthrough, business_change,
  is_major, created_at
    │
    ▼
前端 / API 通过 get_major_articles() 读取
```

## 三、模块详解

### 3.1 scraper.py

**信息源选择（为什么选这三个 RSS）：**

| 源 | 原因 |
|---|---|
| Hacker News | 全球技术社区热点，实时性最高 |
| TechCrunch | 硅谷科技创投风向标，偏商业 |
| Ars Technica | 深度技术分析，偏工程与科学 |
| The Verge | 消费科技与前沿趋势，覆盖面广 |

**关键词策略：**
- 覆盖 8 大领域：AI/大模型、芯片/硬件、生物技术、航天、能源、机器人、前沿计算、通用突破表达
- 中英双语关键词，即使 RSS 出现中文标题也不遗漏
- 优先"宁可多抓、不可漏抓"，由 DeepSeek 在后端二次判断是否为重大事件

**为什么用 `feedparser` 而不是自解析 XML：**
- feedparser 自动兼容 RSS 2.0 / Atom / RSS 1.0，容错性高
- 内置编码检测，避免中文乱码
- 不需要自己维护 XML 解析逻辑

### 3.2 processor.py

**Prompt 设计策略：**

1. **System prompt 前置约束大原则**：告诉模型"你是什么角色、要输出什么"，比在 user prompt 里临时要求更稳定
2. **明确禁止清单**：显式声明"不要分析底层代码/算法/参数"，防止模型跑偏去写长篇技术原理
3. **维度+示例**：对每个维度给出"对 vs 错"示例，让模型理解我们到底要什么层次的信息
4. **response_format 强制 JSON**：DeepSeek 支持 `json_object` 模式，保证输出可解析
5. **温度 0.3**：偏低温度减少幻觉，适合信息提炼类任务

**重试策略：** API 调用失败时指数退避（1s → 2s → 4s），最多重试 3 次。

**速率限制：** 每条处理后 sleep(1)，避免触发 DeepSeek API rate limit。

### 3.3 database.py

**为什么用 SQLite 而不是 Supabase/PostgreSQL：**
- 零部署成本，单文件运行
- 本项目数据量极小（每日几十条），SQLite 性能绰绰有余
- 未来迁移到 PostgreSQL 只需要改这一个模块的 SQL 方言

**WAL 模式：** 使用 Write-Ahead Logging，读操作不阻塞写操作。

**索引策略：** 建了两个索引——按时间倒序（默认浏览）、按 `is_major+时间`（只看重大事件）。

## 四、运行方式

### 4.1 安装依赖

```bash
cd /Users/hl/tech-distiller

# 创建虚拟环境（推荐）
python3 -m venv venv
source venv/bin/activate

# 安装依赖
pip install -r requirements.txt
```

### 4.2 配置 API Key

```bash
export DEEPSEEK_API_KEY="sk-your-deepseek-api-key"
```

可选：写入 `.bashrc` 或 `.zshrc` 持久化，或创建 `.env` 文件后用 `source .env` 加载。

### 4.3 运行

```bash
# 完整流程：抓取 → 提炼 → 入库
python main.py
```

### 4.4 手动验证数据库

```bash
# 查看入库结果
sqlite3 tech_distiller.db "SELECT id, title, substr(tech_breakthrough,1,60) AS breakthrough, is_major, created_at FROM articles ORDER BY created_at DESC LIMIT 5;"
```

### 4.5 单模块测试

```bash
# 仅测试抓取
python -c "
from scraper import scrape_all
articles = scrape_all(max_per_source=3)
for a in articles:
    print(f'[{a[\"source\"]}] {a[\"title\"][:60]}')
"

# 仅测试数据库
python -c "
from database import init_db, get_all_articles
init_db()
print(get_all_articles(5))
"
```

## 五、设计原则回顾

| 原则 | 体现 |
|---|---|
| 高信噪比 | scraper 关键词过滤做第一道筛子，DeepSeek 做第二道判断 |
| Token 节约 | prompt 明确禁止分析底层技术逻辑，仅提取两个维度的短文本 |
| 易于扩展 | 新增信息源只需在 RSS_FEEDS 列表加一行 |
| 低运维 | SQLite 单文件、无外部服务依赖，GitHub Actions 可每日自动触发 |
