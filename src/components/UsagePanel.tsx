import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  getUsage,
  sliceUsage,
  syncUsage,
  type SyncLogEvent,
  type UsageBucket,
  type UsageSession,
  type UsageSlice,
} from "../lib/quota";

async function startDrag() {
  try {
    await getCurrentWindow().startDragging();
  } catch {
    /* ignore */
  }
}

function usd(n: number): string {
  if (n >= 1000) return `$${(n / 1000).toFixed(2)}k`;
  return `$${n.toFixed(2)}`;
}
function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return `${n}`;
}
function mins(n: number): string {
  if (n >= 60) return `${(n / 60).toFixed(1)}h`;
  return `${n}m`;
}

type RangeKey = "1" | "3" | "7" | "0";
const RANGES: { key: RangeKey; label: string; days: number }[] = [
  { key: "1", label: "今天", days: 1 },
  { key: "3", label: "3天", days: 3 },
  { key: "7", label: "7天", days: 7 },
  { key: "0", label: "全部", days: 0 },
];

/** 每日成本柱状图 */
function CostTrend({ days }: { days: { key: string; estimatedCost: number }[] }) {
  if (days.length < 2) return <div className="trend-empty">数据积累中…</div>;
  const w = 360;
  const h = 56;
  const max = Math.max(...days.map((d) => d.estimatedCost), 0.01);
  const barW = (w / days.length) * 0.7;
  const gap = (w / days.length) * 0.3;
  return (
    <svg className="usage-trend" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {days.map((d, i) => {
        const bh = (d.estimatedCost / max) * (h - 14);
        const x = i * (barW + gap) + gap / 2;
        const y = h - bh - 12;
        const hot = d.estimatedCost / max > 0.66;
        return (
          <g key={d.key}>
            <rect x={x} y={y} width={barW} height={Math.max(bh, 1)} rx={1.5}
              fill={hot ? "var(--warn)" : "var(--accent)"} />
            <text x={x + barW / 2} y={h - 2} textAnchor="middle" fontSize="7" fill="var(--text-tertiary)">
              {d.key.slice(5)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** 24 小时活跃分布柱状图 */
function HourChart({ hours, peak }: { hours: { hour: number; minutes: number }[]; peak: number | null }) {
  const w = 360;
  const h = 56;
  const max = Math.max(...hours.map((d) => d.minutes), 0.01);
  const barW = (w / 24) * 0.7;
  const gap = (w / 24) * 0.3;
  return (
    <div>
      <svg className="usage-trend" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        {hours.map((d) => {
          const bh = (d.minutes / max) * (h - 14);
          const x = d.hour * (barW + gap) + gap / 2;
          const y = h - bh - 10;
          const isPeak = peak !== null && d.hour === peak;
          return (
            <g key={d.hour}>
              <rect x={x} y={y} width={barW} height={Math.max(bh, 0.5)} rx={1}
                fill={isPeak ? "var(--accent)" : "rgba(255,255,255,0.25)"} />
              {(d.hour % 6 === 0) && (
                <text x={x + barW / 2} y={h - 1} textAnchor="middle" fontSize="7" fill="var(--text-tertiary)">
                  {d.hour}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {peak !== null && (
        <p className="hint" style={{ marginTop: 4 }}>
          最活跃:<b>{peak}:00–{peak}:59</b>({mins(hours[peak]?.minutes ?? 0)})
        </p>
      )}
    </div>
  );
}

/** sync 进度弹窗:转圈 + 实时日志行;失败时变错误态 + 重试。 */
function SyncDialog({
  logs,
  phase,
  error,
  onRetry,
  onClose,
}: {
  logs: string[];
  phase: "running" | "done" | "error";
  error: string | null;
  onRetry: () => void;
  onClose: () => void;
}) {
  const logEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "end" });
  }, [logs.length]);

  return (
    <div className="sync-overlay" onMouseDown={(e) => e.stopPropagation()}>
      <div className="sync-dialog">
        <div className="sync-head">
          {phase === "running" ? (
            <>
              <span className="sync-spinner" />
              <span className="sync-title">正在同步使用量…</span>
            </>
          ) : phase === "error" ? (
            <>
              <span className="sync-icon sync-icon-err">⚠</span>
              <span className="sync-title">同步失败</span>
            </>
          ) : (
            <>
              <span className="sync-icon sync-icon-ok">✓</span>
              <span className="sync-title">同步完成</span>
            </>
          )}
        </div>

        <div className="sync-logs">
          {logs.length === 0 ? (
            <span className="sync-log-empty">等待 vibe-usage 启动…</span>
          ) : (
            logs.map((l, i) => <div key={i} className="sync-log-line">{l}</div>)
          )}
          <div ref={logEndRef} />
        </div>

        {phase === "error" && error && (
          <div className="sync-error">{error}</div>
        )}

        <div className="sync-actions">
          {phase === "error" ? (
            <button className="sync-btn sync-btn-primary" onClick={onRetry}>重试</button>
          ) : null}
          <button
            className="sync-btn"
            onClick={onClose}
            disabled={phase === "running"}
          >
            {phase === "running" ? "同步中…" : "关闭"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function UsagePanel({
  opacity,
  onClose,
}: {
  opacity: number;
  onClose: () => void;
}) {
  // 只持有"全量明细"+ 元数据。切换时间范围不发请求,纯本地切片。
  const [raw, setRaw] = useState<{
    buckets: UsageBucket[];
    sessions: UsageSession[];
    success: boolean;
    error: string | null;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const [range, setRange] = useState<RangeKey>("7");

  // sync 弹窗状态
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncLogs, setSyncLogs] = useState<string[]>([]);
  const [syncPhase, setSyncPhase] = useState<"running" | "done" | "error">("running");
  const [syncError, setSyncError] = useState<string | null>(null);

  // 竞态守卫:发起请求时自增序号,只有最新一次的结果才允许写回 state。
  const reqSeq = useRef(0);

  const days = RANGES.find((r) => r.key === range)!.days;

  /** 拉一次全量数据(进面板 + 手动刷新 + 后台推送三处入口共用)。 */
  async function load() {
    const seq = ++reqSeq.current;
    setLoading(true);
    setErr(null);
    try {
      const u = await getUsage(0);
      if (seq !== reqSeq.current) return;
      setRaw({ buckets: u.buckets, sessions: u.sessions, success: u.success, error: u.error });
      setSyncedAt(Date.now());
      setErr(u.success ? null : u.error ?? "查询失败");
    } catch (e) {
      if (seq !== reqSeq.current) return;
      setErr(String(e));
    }
    if (seq === reqSeq.current) setLoading(false);
  }

  /** 刷新 = 先 sync 上传(进度弹窗),后端成功后已 emit usage-update 自动刷新展示。 */
  async function doSync() {
    setSyncOpen(true);
    setSyncLogs([]);
    setSyncPhase("running");
    setSyncError(null);
    try {
      const res = await syncUsage();
      // 后端 sync_usage 成功时已 emit usage-update(usage 监听会更新展示);
      // 失败时不覆盖现有数据。这里只根据 res 反映弹窗状态。
      if (res.success) {
        setSyncPhase("done");
      } else {
        setSyncPhase("error");
        setSyncError(res.error || "同步失败,请重试");
      }
    } catch (e) {
      setSyncPhase("error");
      setSyncError(String(e));
    }
  }

  // 进面板时拉一次全量。range 变化不再触发请求(下面 useMemo 本地切片)。
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 监听 sync-log:实时累加日志行;done 事件标记结束。
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      unlisten = await listen<SyncLogEvent>("sync-log", (e) => {
        const p = e.payload;
        if (p.done) {
          // 结束事件(success/error 已在 doSync 通过返回值处理),这里不重复弹窗逻辑
          return;
        }
        if (p.line) {
          setSyncLogs((prev) => {
            const next = [...prev, p.line];
            // 只保留最近 50 行,防日志爆炸撑爆小窗
            return next.length > 50 ? next.slice(next.length - 50) : next;
          });
        }
      });
    })();
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    // 监听后台轮询推送(全量),收到即更新 raw,所有时间范围同步刷新。
    let unlisten: (() => void) | undefined;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      unlisten = await listen<{
        buckets: UsageBucket[];
        sessions: UsageSession[];
        success: boolean;
        error: string | null;
      }>("usage-update", (e) => {
        const p = e.payload;
        setRaw({ buckets: p.buckets, sessions: p.sessions, success: p.success, error: p.error });
        setSyncedAt(Date.now());
        setErr(p.success ? null : p.error ?? "查询失败");
      });
    })();
    return () => unlisten?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 本地切片:按当前 range 过滤全量明细并聚合。range 变化零网络。
  const slice: UsageSlice | null = useMemo(() => {
    if (!raw?.success) return null;
    return sliceUsage(raw.buckets, raw.sessions, days);
  }, [raw, days]);

  const totalCost = slice?.totalCost ?? 0;
  const totalTokens = slice?.totalTokens ?? 0;
  const maxModelCost = slice?.byModel[0]?.estimatedCost ?? 0;
  const syncedText = syncedAt
    ? `已同步 ${new Date(syncedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
    : "";

  return (
    <div
      className="usage-panel"
      style={{ "--card-opacity": opacity } as Record<string, number>}
    >
      <header
        className="widget-header"
        data-tauri-drag-region
        onMouseDown={() => startDrag()}
      >
        <span className="brand">用量统计</span>
        {syncedText && <span className="usage-synced">{syncedText}</span>}
        <button
          className="refresh"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => doSync()}
          disabled={loading}
          title="刷新"
        >
          {loading ? "…" : "↻"}
        </button>
        <button
          className="refresh"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onClose}
          title="返回"
        >
          ✕
        </button>
      </header>

      {/* 时间范围筛选 */}
      <div className="usage-ranges">
        {RANGES.map((r) => (
          <button
            key={r.key}
            className={`usage-range ${range === r.key ? "active" : ""}`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setRange(r.key)}
          >
            {r.label}
          </button>
        ))}
      </div>

      {err && (
        <div className="error-box">{err}(请在设置中配置 VibeUsage API Key)</div>
      )}

      {slice && (
        <div className="usage-body">
          {/* 总览 */}
          <div className="usage-overview">
            <div className="usage-stat">
              <span className="usage-stat-label">总成本</span>
              <span className="usage-stat-value usage-cost">{usd(totalCost)}</span>
            </div>
            <div className="usage-stat">
              <span className="usage-stat-label">总 Token</span>
              <span className="usage-stat-value">{tokens(totalTokens)}</span>
            </div>
          </div>

          {/* 会话统计 */}
          <div className="usage-overview">
            <div className="usage-stat">
              <span className="usage-stat-label">会话</span>
              <span className="usage-stat-value usage-stat-sm">{slice.sessionCount}</span>
            </div>
            <div className="usage-stat">
              <span className="usage-stat-label">活跃时长</span>
              <span className="usage-stat-value usage-stat-sm">{mins(slice.totalActiveMinutes)}</span>
            </div>
            <div className="usage-stat">
              <span className="usage-stat-label">消息</span>
              <span className="usage-stat-value usage-stat-sm">{tokens(slice.totalMessages)}</span>
            </div>
          </div>

          {/* 24 小时活跃分布 */}
          <section>
            <div className="sec-title">活跃时段</div>
            <HourChart hours={slice.byHour} peak={slice.peakHour} />
          </section>

          {/* 每日成本趋势 */}
          <section>
            <div className="sec-title">每日成本</div>
            <CostTrend days={slice.byDay} />
          </section>

          {/* 按模型 */}
          <section>
            <div className="sec-title">按模型</div>
            <div className="usage-list">
              {slice.byModel.map((m) => (
                <div key={m.key} className="usage-row">
                  <span className="usage-row-key">{m.key}</span>
                  <div className="usage-row-bar">
                    <div className="usage-row-fill"
                      style={{ width: `${maxModelCost > 0 ? (m.estimatedCost / maxModelCost) * 100 : 0}%` }} />
                  </div>
                  <span className="usage-row-val">{usd(m.estimatedCost)}</span>
                </div>
              ))}
            </div>
          </section>

          {/* 按工具 */}
          <section>
            <div className="sec-title">按工具</div>
            <div className="usage-list">
              {slice.bySource.map((s) => (
                <div key={s.key} className="usage-row">
                  <span className="usage-row-key">{s.key}</span>
                  <span className="usage-row-val">{usd(s.estimatedCost)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {syncOpen && (
        <SyncDialog
          logs={syncLogs}
          phase={syncPhase}
          error={syncError}
          onRetry={() => {
            // 重试:只有在 error 态可点,重新跑一次
            doSync();
          }}
          onClose={() => setSyncOpen(false)}
        />
      )}
    </div>
  );
}
