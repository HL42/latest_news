# Tech Distiller 前端架构设计文档

## 一、组件拆分逻辑

```
frontend/
├── app/
│   ├── layout.tsx         ← 根布局（html lang=zh-CN）
│   ├── globals.css        ← Tailwind 指令
│   ├── page.tsx           ← 主页（含 ArticleCard + TTSBar 子组件）
│   └── api/articles/route.ts  ← API 路由（better-sqlite3 读取 SQLite）
├── components/            ← 预留
├── package.json
├── tailwind.config.ts
└── ...
```

### 组件层次

```
page.tsx
├── Shell                   ← 页面骨架（min-h-screen + max-w-2xl + h1）
├── ErrorBox                ← 错误状态 UI
├── ArticleCard[]           ← 文章卡片列表
│   ├── 双语标题            ← title_cn（中文）+ title（原文）
│   ├── 技术突破区
│   ├── 未来商业变革区
│   └── TTSBar             ← 语音朗读控制器
│       ├── 播放/暂停按钮
│       ├── 语速选择器（1.0x / 1.5x / 2.0x）
│       ├── 语音选择器（下拉列出所有中文语音）
│       ├── 进度条（可点击拖拽）
│       └── 字幕高亮
```

### 为什么 Sub‑components 没有拆出单独文件？

`TTSBar` 虽然复杂，但它与 `ArticleCard` 的数据绑定紧密（接收 `article` prop，内部计算朗读文本）。放在同一文件减少了 props 传递和跨文件跳转成本。如果将来 TTSBar 需要在多个地方复用，再提取为独立组件。

---

## 二、TTS 实现原理（Edge TTS + HTML5 Audio）

### 2.1 架构概述

```
TTSBar (前端)
  │  POST /api/tts  { text, voice, speed }
  ▼
api/tts/route.ts (Next.js 代理)
  │  fetch → localhost:8765/tts
  ▼
tts_server.py (Flask + edge-tts)
  │  Microsoft Edge Neural TTS
  ▼
MP3 音频流 → 前端 Audio 元素播放
```

与旧版 Web Speech API 方案的关键区别：

| | Web Speech API | Edge TTS |
|---|---|---|
| 语音质量 | 系统 TTS（机械感） | Microsoft Neural（高度自然） |
| 可用语音 | 系统预装（macOS ~5 个） | 晓晓/云希/云扬/晓伊 4 个可切换 |
| 进度控制 | onboundary + 估算 | Audio.currentTime 原生精确定位 |
| 语速控制 | cancel + restart | Audio.playbackRate 即时切换 |
| 拖拽 Seek | cancel + 截断文本 restart | Audio.currentTime = ratio × duration |

### 2.2 状态机

```
        点击播放            音频就绪
 idle ──────────► loading ──────────► playing
  ▲                                     │
  │ audio.onended                       │ audio.pause()
  │                                     ▼
  └────────────────────────────────── paused
                                         │
                                         │ audio.play()
                                         ▼
                                      playing
```

- **loading**: 调用 `/api/tts` 生成 MP3，期间显示旋转动画
- **playing**: 音频播放中
- **paused**: 用户暂停

### 2.3 多卡互斥

每张卡片拥有独立的 Audio 实例。为保证同一时间只有一个卡片发声，使用 `CustomEvent(tts-playing)` 事件总线：

```
卡片 A 播放 → dispatchEvent("tts-playing", {detail: A.id})
              ↓
卡片 B 监听  → 收到事件，detail != B.id → audio.pause() + 归位 idle
```

### 2.4 语速控制

`audio.playbackRate = speed (1.0 / 1.5 / 2.0)`。HTML5 Audio 原生支持，无需重新下载音频。

### 2.5 字幕高亮

由于 Edge TTS 不提供逐词 timing（不做复杂解析），采用**位置比例估算法**：

```
estimatedCharIndex = (currentTime / duration) × totalTextLength
segmentIndex = 找到 estimatedCharIndex 所在的句子片段
```

中文 TTS 语速均匀，比例估算在句子级别足够准确。

### 2.6 音频缓存

`tts_server.py` 内置 dict 缓存，以 `text|voice|rate` 为键。同一篇文章重复播放无需重新合成。前端存储 Blob URL（由 `URL.createObjectURL` 创建），组件卸载时通过 cleanup 释放。

---

## 三、边界状态处理

| 状态 | UI |
|---|---|
| **Loading** | 标题 + "加载中..." |
| **Error** | 红色错误提示框（显示具体错误信息） |
| **Empty** | 居中文案 + `python main.py` 运行指引 |
| **Content** | 文章卡片列表 |

TTSBar 内部也有边界处理：

| 场景 | 处理 |
|---|---|
| 语音尚未加载完成 | 不显示语音选择器 |
| 无中文语音可用 | 使用浏览器默认语音（自动选择） |
| 组件卸载时正在朗读 | useEffect cleanup 中 cancel |
| 片段列表为空 | 不渲染字幕区域 |

---

## 四、UI 设计思路（Apple 风格）

| 要素 | 实现 |
|---|---|
| 背景色 | `#f5f5f7`（Apple 官网经典灰色） |
| 卡片 | `bg-white rounded-2xl shadow-sm`，无边框，hover 时 `shadow-md` |
| 排版 | `tracking-tight` 大字标题，`text-gray-900` 主色，层级清晰 |
| 间距 | `py-16 sm:py-20` 页头大留白，`p-6 sm:p-7` 卡片衬距 |
| 内容宽度 | `max-w-2xl` 窄栏，优化阅读体验 |
| 字体 | `-apple-system, BlinkMacSystemFont` 等系统字体栈 |
| 交互 | hover 过渡 `duration-300`，按钮圆角 `rounded-full`/`rounded-lg` |
| 配色 | 蓝 `blue-600` 为主色调，灰 `gray-100/400/500/700` 分层 |
| 语音按钮 | 播放时 `bg-blue-600`（蓝色），暂停时 `bg-amber-500`（琥珀色） |

---

## 五、双语标题数据流

```
scraper.py → 抓取原文（title 为英文原文）
     ↓
processor.py → DeepSeek prompt 新增 "中文标题" 字段
     ↓
     ↓ 输出 JSON: { "中文标题": "...", "技术突破": "...", "未来商业变革": "..." }
     ↓
     ↓ 映射为 title_cn 字段
     ↓
database.py → articles 表新增 title_cn TEXT 列（带平滑迁移）
     ↓
API route (better-sqlite3) → 直接 SELECT * 返回所有列
     ↓
page.tsx → title_cn（大字中文）+ title（小字英文）并列展示
```

---

## 六、本地启动

```bash
# 终端 1：启动 Edge TTS 语音合成服务（:8765）
cd /Users/hl/tech-distiller
python tts_server.py

# 终端 2：启动前端 Dev Server（:3000）
cd /Users/hl/tech-distiller/frontend
npm run dev

# 浏览器打开 http://localhost:3000
```

确保已运行过 `python main.py` 使数据库有数据。
