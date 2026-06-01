"use client";

import { useEffect, useState, useRef, useCallback } from "react";

/* ── Types ──────────────────────────────────────────────────────── */

interface Article {
  id: string;
  title: string;
  source_url: string;
  title_cn?: string;
  key_takeaway?: string;
  what_happened?: string;
  tech_breakthrough: string;
  why_it_matters?: string;
  mental_model?: string;
  business_change: string;
  reflection?: string;
  is_major: number;
  published_at?: string;
  created_at: string;
}

interface ArticlesMeta {
  count: number;
  lastUpdated: string | null;
  latestNewsAt?: string | null;
}

type TTSStatus = "idle" | "loading" | "playing" | "paused";

interface BriefingPlayer {
  status: TTSStatus;
  queue: Article[];
  index: number;
  progress: number;
  segIdx: number;
  displayTokens: string[];
  error: string;
  speed: number;
  voice: string;
  current: Article | null;
  playAll: (articles: Article[]) => void;
  playOne: (article: Article) => void;
  playFrom: (articles: Article[], article: Article) => void;
  toggle: () => void;
  stop: () => void;
  skipNext: () => void;
  skipPrev: () => void;
  seek: (ratio: number) => void;
  setSpeed: (s: number) => void;
  setVoice: (v: string) => void;
}

/* ── Constants ──────────────────────────────────────────────────── */

const EDGE_VOICES = [
  { id: "zh-CN-XiaoxiaoNeural", label: "晓晓" },
  { id: "zh-CN-YunxiNeural", label: "云希" },
  { id: "zh-CN-YunyangNeural", label: "云扬" },
  { id: "zh-CN-XiaoyiNeural", label: "晓伊" },
];

const LS_VOICE = "td-voice";
const LS_SPEED = "td-speed";

/* ── Helpers ────────────────────────────────────────────────────── */

function buildSpeechText(article: Article): string {
  const parts: string[] = [];
  if (article.title_cn) parts.push(article.title_cn);
  else parts.push(article.title);
  if (article.key_takeaway) parts.push(article.key_takeaway);
  if (article.what_happened) parts.push(article.what_happened);
  if (article.why_it_matters) parts.push(`与你有关：${article.why_it_matters}`);
  if (article.mental_model) parts.push(`认知升级：${article.mental_model}`);
  if (article.reflection) parts.push(`想一想：${article.reflection}`);
  return parts.join("。");
}

function tokenize(text: string): string[] {
  return text.split(/[。！？.!?]+/).filter((s) => s.trim());
}

function segmentAt(tokens: string[], charPos: number): number {
  let acc = 0;
  for (let i = 0; i < tokens.length; i++) {
    acc += tokens[i].length + 1;
    if (charPos < acc) return i;
  }
  return tokens.length - 1;
}

function sourceLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "原文";
  }
}

function articleTitle(article: Article): string {
  return article.title_cn || article.title;
}

function parseArticleDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const normalized = iso.includes("T") ? iso : iso.replace(" ", "T") + "Z";
  const d = new Date(normalized);
  return isNaN(d.getTime()) ? null : d;
}

function articleDateIso(article: Article): string | null {
  return article.published_at || article.created_at || null;
}

/** 卡片/目录用：今天 09:30、昨天 14:20、5月28日 */
function formatNewsDate(iso: string | null | undefined): string {
  const d = parseArticleDate(iso);
  if (!d) return "日期未知";

  const now = new Date();
  const timeStr = d.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const isToday = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();

  const diffMs = now.getTime() - d.getTime();
  if (diffMs >= 0 && diffMs < 3600000) return "刚刚";

  if (isToday) return `今天 ${timeStr}`;
  if (isYesterday) return `昨天 ${timeStr}`;

  const thisYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("zh-CN", {
    year: thisYear ? undefined : "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Hero 用：2026年5月29日 最新资讯 */
function formatBriefingHeadline(iso: string | null): string {
  const d = parseArticleDate(iso);
  if (!d) return "最新资讯";

  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const dateStr = d.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return isToday ? `${dateStr} 最新资讯` : `${dateStr} 资讯`;
}

function formatBriefingDate(iso: string | null): string {
  const d = parseArticleDate(iso);
  if (!d) return "最新";
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "今日";
  return d.toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
}

function estimateListenMinutes(articles: Article[]): number {
  const chars = articles.reduce(
    (sum, a) => sum + buildSpeechText(a).length,
    0
  );
  return Math.max(2, Math.ceil(chars / 250));
}

function estimateReadMinutes(articles: Article[]): number {
  const chars = articles.reduce((sum, a) => {
    return (
      sum +
      (a.key_takeaway?.length ?? 0) +
      (a.what_happened?.length ?? 0) +
      (a.tech_breakthrough?.length ?? 0) +
      (a.why_it_matters?.length ?? 0) +
      (a.mental_model?.length ?? 0) +
      (a.business_change?.length ?? 0) +
      (a.reflection?.length ?? 0)
    );
  }, 0);
  return Math.max(3, Math.ceil(chars / 400));
}

function articleHook(article: Article): string {
  return article.key_takeaway || article.what_happened || article.tech_breakthrough || article.title_cn || article.title;
}

function truncate(text: string, max = 72): string {
  if (text.length <= max) return text;
  return text.slice(0, max).trimEnd() + "…";
}

function readStoredVoice(): string {
  if (typeof window === "undefined") return EDGE_VOICES[0].id;
  return localStorage.getItem(LS_VOICE) || EDGE_VOICES[0].id;
}

function readStoredSpeed(): number {
  if (typeof window === "undefined") return 1.0;
  const v = parseFloat(localStorage.getItem(LS_SPEED) || "1");
  return [1.0, 1.5, 2.0].includes(v) ? v : 1.0;
}

function scrollToArticle(id: string) {
  document
    .getElementById(`article-${id}`)
    ?.scrollIntoView({ behavior: "smooth", block: "center" });
}

/* ── Global briefing player ─────────────────────────────────────── */

function useBriefingPlayer(ttsAvailable: boolean): BriefingPlayer {
  const [status, setStatus] = useState<TTSStatus>("idle");
  const [queue, setQueue] = useState<Article[]>([]);
  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [segIdx, setSegIdx] = useState(-1);
  const [displayTokens, setDisplayTokens] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [speed, setSpeedState] = useState(1.0);
  const [voice, setVoiceState] = useState(EDGE_VOICES[0].id);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const textLenRef = useRef(0);
  const tokensRef = useRef<string[]>([]);
  const queueRef = useRef<Article[]>([]);
  const indexRef = useRef(0);
  const speedRef = useRef(1.0);
  const voiceRef = useRef(EDGE_VOICES[0].id);
  const playAtRef = useRef<(articles: Article[], i: number) => Promise<void>>(
    async () => {}
  );

  useEffect(() => {
    setSpeedState(readStoredSpeed());
    setVoiceState(readStoredVoice());
    speedRef.current = readStoredSpeed();
    voiceRef.current = readStoredVoice();
  }, []);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  const cleanupAudio = useCallback(() => {
    audioRef.current?.pause();
    audioRef.current = null;
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  const playAt = useCallback(
    async (articles: Article[], startIndex: number) => {
      if (!ttsAvailable) {
        setError("语音功能暂不可用，请确认服务已启动");
        return;
      }
      if (startIndex >= articles.length) return;

      cleanupAudio();
      setQueue(articles);
      setIndex(startIndex);
      queueRef.current = articles;
      indexRef.current = startIndex;
      setError("");
      setStatus("loading");
      setProgress(0);
      setSegIdx(-1);

      const article = articles[startIndex];
      scrollToArticle(article.id);

      const text = buildSpeechText(article);
      const tokens = tokenize(text);
      tokensRef.current = tokens;
      setDisplayTokens(tokens);
      textLenRef.current = text.length;

      try {
        const resp = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            voice: voiceRef.current,
            speed: speedRef.current,
          }),
        });
        if (!resp.ok) {
          const e = await resp.json().catch(() => ({}));
          throw new Error(
            (e as { error?: string }).error || `TTS ${resp.status}`
          );
        }

        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        blobUrlRef.current = url;

        const audio = new Audio(url);
        audioRef.current = audio;
        audio.playbackRate = speedRef.current;

        audio.onplay = () => setStatus("playing");
        audio.onpause = () => setStatus("paused");
        audio.onended = () => {
          const q = queueRef.current;
          const i = indexRef.current;
          if (i < q.length - 1) {
            playAtRef.current(q, i + 1);
          } else {
            setStatus("idle");
            setProgress(100);
            setSegIdx(-1);
            cleanupAudio();
          }
        };
        audio.onerror = () => {
          setStatus("idle");
          setError("播放失败，请重试");
          cleanupAudio();
        };
        audio.ontimeupdate = () => {
          if (!audio.duration || textLenRef.current === 0) return;
          const pct = (audio.currentTime / audio.duration) * 100;
          setProgress(Math.min(pct, 99.9));
          const estChar = (pct / 100) * textLenRef.current;
          setSegIdx(segmentAt(tokensRef.current, estChar));
        };

        await audio.play();
      } catch (err: unknown) {
        setStatus("idle");
        setError(err instanceof Error ? err.message : "语音不可用");
        cleanupAudio();
      }
    },
    [ttsAvailable, cleanupAudio]
  );

  useEffect(() => {
    playAtRef.current = playAt;
  }, [playAt]);

  useEffect(() => {
    return () => cleanupAudio();
  }, [cleanupAudio]);

  const playAll = useCallback(
    (articles: Article[]) => playAt(articles, 0),
    [playAt]
  );
  const playOne = useCallback(
    (article: Article) => playAt([article], 0),
    [playAt]
  );
  const playFrom = useCallback(
    (articles: Article[], article: Article) => {
      const i = articles.findIndex((a) => a.id === article.id);
      if (i >= 0) playAt(articles, i);
    },
    [playAt]
  );

  const toggle = useCallback(() => {
    if (status === "loading") return;
    if (status === "playing") audioRef.current?.pause();
    else if (status === "paused") audioRef.current?.play();
  }, [status]);

  const stop = useCallback(() => {
    cleanupAudio();
    setStatus("idle");
    setProgress(0);
    setSegIdx(-1);
    setDisplayTokens([]);
  }, [cleanupAudio]);

  const skipNext = useCallback(() => {
    const q = queueRef.current;
    const i = indexRef.current;
    if (i < q.length - 1) playAt(q, i + 1);
    else stop();
  }, [playAt, stop]);

  const skipPrev = useCallback(() => {
    const audio = audioRef.current;
    const q = queueRef.current;
    const i = indexRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    if (i > 0) playAt(q, i - 1);
  }, [playAt]);

  const seek = useCallback((ratio: number) => {
    const audio = audioRef.current;
    if (!audio?.duration) return;
    audio.currentTime = ratio * audio.duration;
  }, []);

  const setSpeed = useCallback((s: number) => {
    speedRef.current = s;
    setSpeedState(s);
    localStorage.setItem(LS_SPEED, String(s));
    if (audioRef.current) audioRef.current.playbackRate = s;
  }, []);

  const setVoice = useCallback(
    (v: string) => {
      voiceRef.current = v;
      setVoiceState(v);
      localStorage.setItem(LS_VOICE, v);
      if (status === "playing" || status === "paused") {
        const q = queueRef.current;
        const i = indexRef.current;
        if (q.length) playAt(q, i);
      }
    },
    [status, playAt]
  );

  return {
    status,
    queue,
    index,
    progress,
    segIdx,
    displayTokens,
    error,
    speed,
    voice,
    current: queue[index] ?? null,
    playAll,
    playOne,
    playFrom,
    toggle,
    stop,
    skipNext,
    skipPrev,
    seek,
    setSpeed,
    setVoice,
  };
}

/* ── BriefingHero ───────────────────────────────────────────────── */

function BriefingHero({
  articles,
  ttsAvailable,
  latestNewsAt,
  player,
}: {
  articles: Article[];
  ttsAvailable: boolean;
  latestNewsAt: string | null;
  player: BriefingPlayer;
}) {
  const mins = estimateListenMinutes(articles);
  const readMins = estimateReadMinutes(articles);
  const headlineDate =
    latestNewsAt ||
    (articles[0] ? articleDateIso(articles[0]) : null);
  const isPlaying =
    player.status === "playing" ||
    player.status === "paused" ||
    player.status === "loading";

  return (
    <section className="mt-6 bg-gradient-to-br from-gray-900 to-gray-800 rounded-2xl p-5 sm:p-6 text-white shadow-lg">
      <p className="text-[11px] font-medium text-gray-400 uppercase tracking-widest">
        {formatBriefingHeadline(headlineDate)}
      </p>
      <h2 className="mt-1 text-xl sm:text-2xl font-bold tracking-tight leading-snug">
        {articles.length} 条洞察 · 约 {readMins} 分钟读完 · {mins} 分钟听完
      </h2>
      <p className="mt-2 text-sm text-gray-400 leading-relaxed">
        每条含背景、个人影响与思考题——不只是新闻，是帮你升级认知的简报
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          onClick={() =>
            isPlaying && player.queue.length === articles.length
              ? player.toggle()
              : player.playAll(articles)
          }
          disabled={!ttsAvailable || player.status === "loading"}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-white text-gray-900 rounded-full text-sm font-semibold hover:bg-gray-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {player.status === "loading" ? (
            <span className="w-4 h-4 border-2 border-gray-300 border-t-gray-900 rounded-full animate-spin" />
          ) : player.status === "playing" &&
            player.queue.length === articles.length ? (
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
              <rect x="3" y="3" width="3.5" height="10" rx="1" />
              <rect x="9.5" y="3" width="3.5" height="10" rx="1" />
            </svg>
          ) : (
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
              <path d="M4 2.5v11l9-5.5z" />
            </svg>
          )}
          {player.status === "playing" && player.queue.length === articles.length
            ? "暂停简报"
            : player.status === "loading"
            ? "准备中…"
            : "播放完整简报"}
        </button>

        {!ttsAvailable && (
          <span className="text-xs text-amber-300/90">
            语音暂不可用
          </span>
        )}
      </div>

      {player.error && (
        <p className="mt-3 text-xs text-red-300">{player.error}</p>
      )}
    </section>
  );
}

/* ── QuickIndex ─────────────────────────────────────────────────── */

function QuickIndex({
  articles,
  player,
}: {
  articles: Article[];
  player: BriefingPlayer;
}) {
  return (
    <nav className="mt-5 bg-white rounded-2xl shadow-sm p-4 sm:p-5">
      <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-[0.06em]">
        速览目录
      </p>
      <ol className="mt-3 space-y-1">
        {articles.map((a, i) => {
          const isActive = player.current?.id === a.id && player.status !== "idle";
          return (
            <li key={a.id}>
              <button
                onClick={() => scrollToArticle(a.id)}
                className={`w-full text-left flex items-start gap-3 px-2 py-2 rounded-lg transition-colors ${
                  isActive
                    ? "bg-blue-50 text-blue-900"
                    : "hover:bg-gray-50 text-gray-700"
                }`}
              >
                <span
                  className={`shrink-0 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center mt-0.5 ${
                    isActive
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 text-gray-500"
                  }`}
                >
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <span className="text-sm leading-snug line-clamp-2 block">
                    {articleHook(a)}
                  </span>
                  <span className="text-[11px] text-gray-400 mt-0.5 block">
                    {formatNewsDate(articleDateIso(a))}
                  </span>
                </div>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/* ── Content section helper ─────────────────────────────────────── */

function Section({
  label,
  tone,
  children,
}: {
  label: string;
  tone: "neutral" | "personal" | "insight" | "tech" | "business";
  children: React.ReactNode;
}) {
  const styles = {
    neutral: "text-gray-500",
    personal: "text-violet-600",
    insight: "text-amber-600",
    tech: "text-blue-600",
    business: "text-emerald-600",
  };
  return (
    <div>
      <h3
        className={`text-[11px] font-semibold uppercase tracking-[0.06em] ${styles[tone]}`}
      >
        {label}
      </h3>
      <p className="mt-1.5 text-sm text-gray-700 leading-relaxed">{children}</p>
    </div>
  );
}

/* ── ArticleCard ────────────────────────────────────────────────── */

function ArticleCard({
  article,
  index,
  allArticles,
  player,
  ttsAvailable,
}: {
  article: Article;
  index: number;
  allArticles: Article[];
  player: BriefingPlayer;
  ttsAvailable: boolean;
}) {
  const isActive =
    player.current?.id === article.id && player.status !== "idle";
  const [expanded, setExpanded] = useState(index === 0);

  useEffect(() => {
    if (isActive) setExpanded(true);
  }, [isActive]);

  const preview = truncate(articleHook(article), 90);

  return (
    <article
      id={`article-${article.id}`}
      className={`bg-white rounded-2xl shadow-sm transition-all duration-300 overflow-hidden ${
        isActive
          ? "ring-2 ring-blue-500/40 shadow-md"
          : "hover:shadow-md"
      }`}
    >
      <div className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="shrink-0 w-6 h-6 rounded-full bg-gray-100 text-gray-500 text-xs font-bold flex items-center justify-center">
              {index + 1}
            </span>
            <time
              dateTime={articleDateIso(article) ?? undefined}
              className="text-[11px] font-medium text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full"
            >
              {formatNewsDate(articleDateIso(article))}
            </time>
          </div>
          <a
            href={article.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] text-gray-400 hover:text-blue-600 transition-colors shrink-0"
          >
            {sourceLabel(article.source_url)} ↗
          </a>
        </div>

        <h2 className="mt-3 text-lg sm:text-xl font-bold text-gray-900 leading-snug tracking-tight">
          {article.title_cn || article.title}
        </h2>
        {article.title_cn && (
          <p className="mt-1 text-sm text-gray-400 leading-relaxed">
            {article.title}
          </p>
        )}

        {/* 一句话结论 — 始终可见，这是「信息差」的核心 */}
        {article.key_takeaway && (
          <blockquote className="mt-4 pl-3 border-l-[3px] border-blue-500 text-sm font-medium text-gray-800 leading-relaxed">
            {article.key_takeaway}
          </blockquote>
        )}

        {!expanded && !article.key_takeaway && (
          <p className="mt-3 text-sm text-gray-600 leading-relaxed">{preview}</p>
        )}

        {expanded && (
          <div className="mt-4 space-y-4">
            {article.what_happened && (
              <Section label="发生了什么" tone="neutral">
                {article.what_happened}
              </Section>
            )}
            {article.why_it_matters && (
              <Section label="与你有关" tone="personal">
                {article.why_it_matters}
              </Section>
            )}
            {article.mental_model && (
              <Section label="认知升级" tone="insight">
                {article.mental_model}
              </Section>
            )}
            {article.tech_breakthrough && (
              <Section label="技术突破" tone="tech">
                {article.tech_breakthrough}
              </Section>
            )}
            {article.business_change && (
              <Section label="商业影响" tone="business">
                {article.business_change}
              </Section>
            )}
            {article.reflection && (
              <div className="mt-2 p-3 bg-amber-50/80 rounded-xl">
                <p className="text-[11px] font-semibold text-amber-700 uppercase tracking-[0.06em]">
                  想一想
                </p>
                <p className="mt-1 text-sm text-amber-900/90 leading-relaxed italic">
                  {article.reflection}
                </p>
              </div>
            )}
          </div>
        )}

        <div className="mt-4 flex items-center gap-3">
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-xs font-medium text-gray-400 hover:text-gray-600 transition-colors"
          >
            {expanded ? "收起" : "展开全文"}
          </button>

          {ttsAvailable && (
            <button
              onClick={() => {
                if (isActive && player.status === "playing") {
                  player.toggle();
                } else if (isActive && player.status === "paused") {
                  player.toggle();
                } else {
                  player.playFrom(allArticles, article);
                }
              }}
              className={`ml-auto inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${
                isActive
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              {isActive && player.status === "playing" ? (
                <>
                  <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor">
                    <rect x="3" y="3" width="3.5" height="10" rx="1" />
                    <rect x="9.5" y="3" width="3.5" height="10" rx="1" />
                  </svg>
                  暂停
                </>
              ) : isActive && player.status === "loading" ? (
                "加载中…"
              ) : (
                <>
                  <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M4 2.5v11l9-5.5z" />
                  </svg>
                  收听本条
                </>
              )}
            </button>
          )}
        </div>

        {isActive && player.displayTokens.length > 0 && expanded && (
          <div className="mt-4 pt-4 border-t border-gray-100 text-sm leading-relaxed">
            {player.displayTokens.map((t, i) => (
              <span
                key={i}
                className={`transition-all duration-200 ${
                  i === player.segIdx
                    ? "text-gray-900 font-medium"
                    : i < player.segIdx
                    ? "text-gray-300"
                    : "text-gray-400"
                }`}
              >
                {t}
                {i < player.displayTokens.length - 1 ? "。" : ""}
              </span>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

/* ── StickyPlayer ───────────────────────────────────────────────── */

function StickyPlayer({ player }: { player: BriefingPlayer }) {
  const visible =
    player.status === "playing" ||
    player.status === "paused" ||
    player.status === "loading";

  if (!visible || !player.current) return null;

  const total = player.queue.length;
  const current = player.index + 1;

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 px-4 pb-4 pointer-events-none">
      <div className="max-w-2xl mx-auto pointer-events-auto bg-white/95 backdrop-blur-lg rounded-2xl shadow-xl border border-gray-100 p-4">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium text-gray-400 uppercase tracking-wider">
              正在播放 {current}/{total}
            </p>
            <p className="text-sm font-semibold text-gray-900 truncate">
              {articleTitle(player.current)}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={player.skipPrev}
              className="w-8 h-8 flex items-center justify-center text-gray-400 hover:text-gray-700 rounded-full hover:bg-gray-100"
              aria-label="上一条"
            >
              <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                <path d="M3 3v10h2V8.5l7 4.5V3L5 7.5V3z" />
              </svg>
            </button>

            <button
              onClick={player.toggle}
              disabled={player.status === "loading"}
              className="w-10 h-10 flex items-center justify-center bg-blue-600 text-white rounded-full shadow-sm hover:bg-blue-700 disabled:opacity-50"
              aria-label={player.status === "playing" ? "暂停" : "播放"}
            >
              {player.status === "loading" ? (
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : player.status === "playing" ? (
                <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                  <rect x="3" y="3" width="3.5" height="10" rx="1" />
                  <rect x="9.5" y="3" width="3.5" height="10" rx="1" />
                </svg>
              ) : (
                <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M4 2.5v11l9-5.5z" />
                </svg>
              )}
            </button>

            <button
              onClick={player.skipNext}
              className="w-8 h-8 flex items-center justify-center text-gray-400 hover:text-gray-700 rounded-full hover:bg-gray-100"
              aria-label="下一条"
            >
              <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
                <path d="M13 3v10h-2V8.5L4 13V3l7 4.5V3z" />
              </svg>
            </button>
          </div>
        </div>

        <button
          className="mt-3 w-full h-1 bg-gray-100 rounded-full cursor-pointer relative overflow-hidden border-0 p-0"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(
              0,
              Math.min(1, (e.clientX - rect.left) / rect.width)
            );
            player.seek(ratio);
          }}
          aria-label="播放进度"
        >
          <span
            className="absolute inset-y-0 left-0 bg-blue-500 rounded-full transition-[width] duration-150"
            style={{ width: `${Math.min(player.progress, 100)}%` }}
          />
        </button>

        <div className="mt-2 flex items-center gap-2">
          <div className="flex items-center gap-0.5 bg-gray-100 rounded-lg p-0.5">
            {[1.0, 1.5, 2.0].map((s) => (
              <button
                key={s}
                onClick={() => player.setSpeed(s)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                  player.speed === s
                    ? "bg-white text-gray-900 shadow-sm"
                    : "text-gray-400"
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
          <select
            value={player.voice}
            onChange={(e) => player.setVoice(e.target.value)}
            className="ml-auto text-[10px] text-gray-500 bg-transparent border-0 focus:outline-none cursor-pointer"
          >
            {EDGE_VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          <button
            onClick={player.stop}
            className="text-[10px] text-gray-400 hover:text-gray-600 px-1"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Loading / Empty / Error ────────────────────────────────────── */

function SkeletonCard() {
  return (
    <div className="bg-white rounded-2xl shadow-sm p-5 sm:p-6 animate-pulse">
      <div className="h-6 w-6 bg-gray-100 rounded-full mb-4" />
      <div className="h-6 w-4/5 bg-gray-100 rounded-lg" />
      <div className="h-4 w-full bg-gray-50 rounded mt-3" />
      <div className="h-4 w-2/3 bg-gray-50 rounded mt-2" />
    </div>
  );
}

function ErrorBox({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="mt-6 bg-white rounded-2xl shadow-sm p-6 text-center">
      <p className="text-sm font-medium text-gray-900">暂时无法加载简报</p>
      <p className="mt-1 text-sm text-gray-400">{message}</p>
      <button
        onClick={onRetry}
        className="mt-4 px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors"
      >
        重试
      </button>
    </div>
  );
}

function EmptyState({ onRefresh }: { onRefresh: () => void }) {
  return (
    <div className="mt-8 text-center py-16 bg-white rounded-2xl shadow-sm px-6">
      <p className="text-4xl mb-4">📭</p>
      <p className="text-base text-gray-700 font-medium">今日简报尚未生成</p>
      <p className="mt-2 text-sm text-gray-400 leading-relaxed max-w-xs mx-auto">
        内容每天更新一次。生成后点刷新即可阅读或收听。
      </p>
      <button
        onClick={onRefresh}
        className="mt-6 px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors"
      >
        刷新看看
      </button>
    </div>
  );
}

/* ── Home ───────────────────────────────────────────────────────── */

export default function Home() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [meta, setMeta] = useState<ArticlesMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ttsOk, setTtsOk] = useState(false);

  const player = useBriefingPlayer(ttsOk);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const [articlesRes, healthRes] = await Promise.all([
        fetch("/api/articles", { cache: "no-store" }),
        fetch("/api/health", { cache: "no-store" }),
      ]);

      if (!articlesRes.ok) {
        const d = await articlesRes.json().catch(() => ({}));
        throw new Error(
          (d as { error?: string }).error || articlesRes.statusText
        );
      }

      const data = await articlesRes.json();
      if (Array.isArray(data)) {
        setArticles(data);
        setMeta(null);
      } else {
        setArticles(data.articles ?? []);
        setMeta(data.meta ?? null);
      }

      if (healthRes.ok) {
        const health = await healthRes.json();
        setTtsOk(health.tts?.ok === true);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const playerWithArticles: BriefingPlayer = {
    ...player,
    playFrom: (allArticles, article) => {
      // Always play from clicked article through the rest of today's list
      const fullList = articles.length ? articles : allArticles;
      const i = fullList.findIndex((a) => a.id === article.id);
      if (i >= 0) {
        player.playAll(fullList.slice(i));
      } else {
        player.playOne(article);
      }
    },
    playAll: (list) => player.playAll(list.length ? list : articles),
  };

  const showPlayer =
    player.status === "playing" ||
    player.status === "paused" ||
    player.status === "loading";

  if (loading) {
    return (
      <Shell showPlayerPadding={false}>
        <Header refreshing={false} onRefresh={() => loadData(true)} />
        <div className="mt-6 h-32 bg-gray-200 rounded-2xl animate-pulse" />
        <div className="mt-5 space-y-4">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      </Shell>
    );
  }

  if (error) {
    return (
      <Shell showPlayerPadding={false}>
        <Header refreshing={refreshing} onRefresh={() => loadData(true)} />
        <ErrorBox message={error} onRetry={() => loadData(true)} />
      </Shell>
    );
  }

  if (articles.length === 0) {
    return (
      <Shell showPlayerPadding={false}>
        <Header refreshing={refreshing} onRefresh={() => loadData(true)} />
        <EmptyState onRefresh={() => loadData(true)} />
      </Shell>
    );
  }

  return (
    <Shell showPlayerPadding={showPlayer}>
      <Header refreshing={refreshing} onRefresh={() => loadData(true)} />

      <BriefingHero
        articles={articles}
        ttsAvailable={ttsOk}
        latestNewsAt={meta?.latestNewsAt ?? null}
        player={playerWithArticles}
      />

      <QuickIndex articles={articles} player={playerWithArticles} />

      <p className="mt-4 text-sm text-gray-500">
        近 7 日 {articles.length} 条最新精选
        {meta?.latestNewsAt && (
          <span className="text-gray-400">
            {" · "}
            最近发布 {formatNewsDate(meta.latestNewsAt)}
          </span>
        )}
      </p>

      <div className="mt-4 space-y-4">
        {articles.map((a, i) => (
          <ArticleCard
            key={a.id}
            article={a}
            index={i}
            allArticles={articles}
            player={playerWithArticles}
            ttsAvailable={ttsOk}
          />
        ))}
      </div>

      <StickyPlayer player={playerWithArticles} />
    </Shell>
  );
}

/* ── Shell & Header ─────────────────────────────────────────────── */

function Shell({
  children,
  showPlayerPadding,
}: {
  children: React.ReactNode;
  showPlayerPadding: boolean;
}) {
  return (
    <main
      className={`min-h-screen bg-[#f5f5f7] ${showPlayerPadding ? "pb-36" : ""}`}
    >
      <div className="max-w-2xl mx-auto px-4 sm:px-5 py-10 sm:py-14">
        {children}
      </div>
    </main>
  );
}

function Header({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <header className="flex items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">
          科技萃取器
        </h1>
        <p className="mt-0.5 text-sm text-gray-400">
          打破信息差，每天升级一点认知
        </p>
      </div>
      <button
        onClick={onRefresh}
        disabled={refreshing}
        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-500 bg-white rounded-full shadow-sm hover:shadow transition-all disabled:opacity-50"
        aria-label="刷新"
      >
        <svg
          className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
          <path d="M13.5 3.5V8h-4.5" />
        </svg>
        刷新
      </button>
    </header>
  );
}
