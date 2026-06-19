import { useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  clearProviderKey,
  getSettings,
  setProviderKey,
  setSettings,
  setAlwaysOnTop,
  setAutostart,
  type Settings,
} from "../lib/quota";

async function startDrag() {
  try {
    await getCurrentWindow().startDragging();
  } catch {
    /* ignore */
  }
}

interface Props {
  settings: Settings;
  onSaved: (s: Settings) => void;
  onClose: () => void;
}

const PROVIDERS = [
  { id: "zhipu", label: "智谱 GLM" },
  { id: "kimi", label: "Kimi" },
  { id: "minimax", label: "MiniMax" },
];

export function SettingsPanel({ settings, onSaved, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [vibeKey, setVibeKey] = useState<string>("");
  const [status, setStatus] = useState<string>("");
  const [confirming, setConfirming] = useState<{ id: string; label: string } | null>(null);

  const upd = (patch: Partial<Settings>) => setDraft({ ...draft, ...patch });

  function askClear(providerId: string, label: string) {
    if (!draft.providers.includes(providerId)) {
      // 没保存过的草稿,直接清空输入框即可
      setKeys({ ...keys, [providerId]: "" });
      return;
    }
    setConfirming({ id: providerId, label });
  }

  async function doClear() {
    if (!confirming) return;
    const { id, label } = confirming;
    setConfirming(null);
    try {
      setStatus(`清除 ${label}…`);
      await clearProviderKey(id);
      setKeys({ ...keys, [id]: "" });
      const s = await getSettings();
      setDraft(s);
      onSaved(s);
      setStatus(`${label} 已清除 ✓`);
      setTimeout(() => setStatus(""), 2500);
    } catch (e) {
      setStatus(`清除失败: ${String(e)}`);
    }
  }

  async function save() {
    try {
      setStatus("保存中…");
      // 1. 存各厂商 key 到 keyring(填了的才存)
      const newlyConfigured = new Set<string>(draft.providers);
      for (const p of PROVIDERS) {
        const k = (keys[p.id] ?? "").trim();
        if (k) {
          await setProviderKey(p.id, k);
          newlyConfigured.add(p.id);
        }
      }
      // VibeUsage API key 单独存(provider="vibeusage",不进 providers 列表)
      const vk = (vibeKey ?? "").trim();
      if (vk) {
        await setProviderKey("vibeusage", vk);
      }
      // 2. 存非敏感设置 —— providers 列表由前端统一维护(后端 set_provider_key 不再改它)
      //    间隔最小 60 秒(防滥用,见计划风险点3)
      const clamped: Settings = {
        ...draft,
        providers: Array.from(newlyConfigured),
        pollIntervalSec: Math.max(60, draft.pollIntervalSec),
      };
      await setSettings(clamped);

      // 可选开关单独应用 + 单独捕获:置顶/自启失败不应让"已保存设置"的提示变成"保存失败"。
      // 点击穿透不在此应用 —— 它会让窗口点不到自身,只能靠全局热键 Ctrl+Shift+P 切换。
      const warnings: string[] = [];
      try {
        await setAlwaysOnTop(clamped.alwaysOnTop);
      } catch (e) {
        console.warn("[save] setAlwaysOnTop failed:", e);
        warnings.push("置顶");
      }
      try {
        await setAutostart(clamped.autostart);
      } catch (e) {
        console.warn("[save] setAutostart failed:", e);
        warnings.push("自启");
      }

      onSaved(clamped);
      const warnTxt = warnings.length ? ` | ${warnings.join("/")}未生效` : "";
      setStatus((prev) => prev + " | 已保存 ✓" + warnTxt);
      setKeys({});
      setVibeKey("");
      setTimeout(() => {
        setStatus("");
        onClose();
      }, 1100);
    } catch (e) {
      console.error("[save] core failed:", e);
      setStatus("保存失败: " + String(e));
    }
  }

  return (
    <div
      className="settings"
      style={{ "--card-opacity": draft.opacity } as Record<string, number>}
    >
      <header
        className="widget-header"
        data-tauri-drag-region
        onMouseDown={() => startDrag()}
      >
        <span className="brand">设置</span>
        <button className="refresh" onMouseDown={(e) => e.stopPropagation()} onClick={onClose} title="返回">✕</button>
      </header>

      <section>
        <div className="sec-title">凭据(加密存储)</div>
        {PROVIDERS.map((p) => {
          const configured = draft.providers.includes(p.id);
          return (
            <div key={p.id} className="key-row">
              <input
                className="key-input"
                type="password"
                placeholder={
                  configured ? `${p.label}(已保存,留空=保持不变)` : `${p.label} API Key`
                }
                value={keys[p.id] ?? ""}
                onChange={(e) => setKeys({ ...keys, [p.id]: e.target.value })}
              />
              {configured && (
                <button
                  type="button"
                  className="key-clear"
                  onClick={() => askClear(p.id, p.label)}
                  title={`清除 ${p.label} 已保存的 key`}
                >
                  清除
                </button>
              )}
            </div>
          );
        })}
        <p className="hint">填入即保存到系统凭据库;留空保持不变;点"清除"可移除已保存的 key。</p>
      </section>

      <section>
        <div className="sec-title">VibeUsage 用量统计</div>
        <input
          className="key-input"
          type="password"
          placeholder="VibeUsage API Key (vbu_…)"
          value={vibeKey}
          onChange={(e) => setVibeKey(e.target.value)}
        />
        <label className="row-label">
          自动同步间隔(秒,0=关闭,最小60)
          <input
            type="number"
            min={0}
            step={60}
            className="num-input"
            value={draft.usageSyncIntervalSec}
            onChange={(e) =>
              upd({ usageSyncIntervalSec: Math.max(0, Number(e.target.value) || 0) })
            }
          />
        </label>
        <p className="hint">
          用于用量统计与成本预估。在 <a href="https://vibecafe.ai/usage/setup" target="_blank" rel="noreferrer">vibecafe.ai/usage/setup</a> 获取。
          填入 key + 设同步间隔后点"保存",App 后台自动拉取最新用量,用量视图实时刷新。
        </p>
      </section>

      <section>
        <div className="sec-title">紧凑模式样式</div>
        <div className="style-grid">
          {[
            { id: "card", label: "卡片", desc: "大数字 +  标签" },
            { id: "ring", label: "圆环", desc: "环形进度" },
            { id: "bar", label: "进度条", desc: "横向条" },
            { id: "pill", label: "胶囊", desc: "单行胶囊" },
          ].map((s) => (
            <button
              key={s.id}
              type="button"
              className={`style-card ${(draft.compactStyle ?? "card") === s.id ? "active" : ""}`}
              onClick={async () => {
                // 立刻应用 + 立刻持久化(不等用户点底部"保存")
                const next = { ...draft, compactStyle: s.id };
                setDraft(next);
                try {
                  const clamped = {
                    ...next,
                    pollIntervalSec: Math.max(60, next.pollIntervalSec),
                  };
                  console.log("[style] calling setSettings with compactStyle=", s.id);
                  await setSettings(clamped);
                  console.log("[style] setSettings OK");
                  setStatus(`已切换为「${s.label}」样式 ✓`);
                  setTimeout(() => setStatus(""), 2000);
                  // onSaved 会触发 refresh(查额度),单独捕获,不让它的失败盖住"样式已保存"
                  try {
                    onSaved(clamped);
                  } catch (e) {
                    console.warn("[style switch] onSaved(refresh) error:", e);
                  }
                } catch (e) {
                  console.error("[style] setSettings FAILED:", e);
                  const detail = e instanceof Error
                    ? `${e.name}: ${e.message}`
                    : typeof e === "object" && e !== null
                      ? JSON.stringify(e)
                      : String(e);
                  setStatus(`样式保存失败 [${detail}]`);
                }
              }}
            >
              <div className={`style-preview style-preview-${s.id}`} aria-hidden>
                {s.id === "card" && (
                  <>
                    <div className="sp-line sp-line-top">
                      <span className="sp-dot" />
                      <span className="sp-text" />
                    </div>
                    <div className="sp-pct">76%</div>
                  </>
                )}
                {s.id === "ring" && (
                  <svg viewBox="0 0 36 36" className="sp-ring">
                    <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="3" />
                    <circle
                      cx="18" cy="18" r="15" fill="none"
                      stroke="currentColor" strokeWidth="3"
                      strokeDasharray="70 100" strokeLinecap="round"
                      transform="rotate(-90 18 18)"
                    />
                    <text x="18" y="22" textAnchor="middle" fontSize="10" fontWeight="600" fill="currentColor">76</text>
                  </svg>
                )}
                {s.id === "bar" && (
                  <div className="sp-bar-stack">
                    <div className="sp-line"><span className="sp-text" /><span className="sp-num">76%</span></div>
                    <div className="sp-bar"><div className="sp-bar-fill" style={{ width: "76%" }} /></div>
                  </div>
                )}
                {s.id === "pill" && (
                  <div className="sp-pill">
                    <span className="sp-dot" />
                    <span className="sp-text" />
                    <span>76%</span>
                  </div>
                )}
              </div>
              <div className="style-meta">
                <span className="style-label">{s.label}</span>
                <span className="style-desc">{s.desc}</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="sec-title">轮询与告警</div>
        <label className="row-label">
          窗口透明度
          <span className="hint" style={{ marginLeft: "auto" }}>
            {Math.round(draft.opacity * 100)}%
          </span>
        </label>
        <input
          type="range"
          min={0.5}
          max={1}
          step={0.01}
          className="slider"
          value={draft.opacity}
          onChange={(e) => upd({ opacity: Number(e.target.value) })}
        />
        <label className="row-label">
          轮询间隔(秒,最小60)
          <input
            type="number"
            min={60}
            className="num-input"
            value={draft.pollIntervalSec}
            onChange={(e) =>
              upd({ pollIntervalSec: Number(e.target.value) || 60 })
            }
          />
        </label>
        <label className="row-label">
          告警阈值(%)
          <input
            type="number"
            min={0}
            max={100}
            className="num-input"
            value={draft.alarmThreshold}
            onChange={(e) =>
              upd({ alarmThreshold: Number(e.target.value) || 0 })
            }
          />
        </label>
      </section>

      <section>
        <div className="sec-title">窗口与托盘</div>
        <label className="toggle">
          <input
            type="checkbox"
            checked={draft.closeToTray}
            onChange={(e) => upd({ closeToTray: e.target.checked })}
          />
          点 × 时缩到系统托盘(关则真退出)
        </label>
        <p className="hint">
          开启后,关闭窗口不会退出程序,而是隐藏到托盘后台继续监控。右键托盘图标可显示窗口/同步/退出。
        </p>
      </section>

      <section>
        <div className="sec-title">可选功能(默认关)</div>
        <label className="toggle">
          <input
            type="checkbox"
            checked={draft.autostart}
            onChange={(e) => upd({ autostart: e.target.checked })}
          />
          开机自启
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={draft.alwaysOnTop}
            onChange={(e) => upd({ alwaysOnTop: e.target.checked })}
          />
          置顶
        </label>
        <p className="hint">
          点击穿透:按 <b>Ctrl+Shift+P</b> 切换(开启后窗口点不到自身,只能用此热键恢复)。
        </p>
      </section>

      <button className="save-btn" onClick={save}>保存</button>
      {status && <p className="hint">{status}</p>}

      {confirming && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirming(null);
          }}
        >
          <div className="modal-card" role="dialog" aria-modal="true">
            <div className="modal-title">清除 {confirming.label} 的 API Key?</div>
            <div className="modal-body">
              将从系统凭据库永久删除该 key,并从已配置厂商中移除 {confirming.label}。
              <br />
              此操作不可撤销。
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="modal-btn modal-btn-ghost"
                onClick={() => setConfirming(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="modal-btn modal-btn-danger"
                onClick={doClear}
              >
                清除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
