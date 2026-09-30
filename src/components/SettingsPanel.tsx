import { useEffect, useState } from "react";
import {
  clearProviderKey,
  getSettings,
  getPersonalPlan,
  setProviderKey,
  setHuoshanCredential,
  setSettings,
  setAlwaysOnTop,
  setAutostart,
  setPetVisible,
  type Settings,
} from "../lib/quota";
import { PROVIDERS } from "../lib/labels";
import { WidgetHeader } from "./WidgetHeader";
import SquishSwitch from "./fx/SquishSwitch";
import StarBorder from "./fx/StarBorder";
import Aurora from "./fx/Aurora";
import Reveal from "./fx/Reveal";
import { THEMES, rgba, type ThemeDef } from "../theme";

interface Props {
  settings: Settings;
  /** 当前主题(色球高亮用) */
  theme: ThemeDef;
  /** 切换主题:App 同步 settings state(样式选择不触发额度刷新,与 onSaved 分开) */
  onThemeChange: (s: Settings) => void;
  onSaved: (s: Settings) => void;
  onClose: () => void;
}

const STYLE_OPTIONS = [
  { id: "card", label: "卡片", desc: "大数字 +  标签" },
  { id: "ring", label: "圆环", desc: "环形进度" },
  { id: "bar", label: "进度条", desc: "横向条" },
  { id: "pill", label: "胶囊", desc: "单行胶囊" },
] as const;

export function SettingsPanel({ settings, theme, onThemeChange, onSaved, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [vibeKey, setVibeKey] = useState<string>("");
  const [huoshanAk, setHuoshanAk] = useState<string>("");
  const [huoshanSk, setHuoshanSk] = useState<string>("");
  /** 火山引擎是否已配置 AK/SK(用 credentialStatus !== "not_found" 判定;
   *  注意此处不显示明文,只用于 UI 显示"清除/已配置"标记)。 */
  const [huoshanConfigured, setHuoshanConfigured] = useState<boolean>(false);
  const [status, setStatus] = useState<string>("");
  const [confirming, setConfirming] = useState<{ id: string; label: string } | null>(null);

  // 挂载时一次性探测火山引擎是否已配置(不存明文,只看 credentialStatus)
  useEffect(() => {
    let alive = true;
    getPersonalPlan("CodingPlan")
      .then((p) => {
        if (alive) setHuoshanConfigured(p.credentialStatus !== "not_found");
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const upd = (patch: Partial<Settings>) => setDraft({ ...draft, ...patch });

  /** 主题切换:即时应用(theme.ts 已挂 :root)+ 即时持久化(样式选择同款体验)。
   *  不走 onSaved(避免无意义的额度重查)。 */
  async function applyTheme(name: string) {
    if (name === draft.theme) return;
    const next = { ...draft, theme: name };
    setDraft(next);
    try {
      await setSettings({ ...next, pollIntervalSec: Math.max(60, next.pollIntervalSec) });
      onThemeChange(next);
      setStatus(`已切换为「${name}」✓`);
      setTimeout(() => setStatus(""), 1800);
    } catch (e) {
      setStatus(`主题保存失败: ${String(e)}`);
    }
  }

  function askClear(providerId: string, label: string) {
    // huoshan 不在 providers 列表里(套餐数据形态不同),用独立的"已配置"判定
    if (providerId === "huoshan") {
      if (!huoshanConfigured) {
        setHuoshanAk("");
        setHuoshanSk("");
        return;
      }
      setConfirming({ id: providerId, label });
      return;
    }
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
      if (id === "huoshan") {
        // 双空 → 后端走 delete_key("huoshan")
        await setHuoshanCredential("", "");
        setHuoshanAk("");
        setHuoshanSk("");
        setHuoshanConfigured(false);
        setStatus(`${label} 已清除 ✓`);
        setTimeout(() => setStatus(""), 2500);
        return;
      }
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

  /** 第 1 步:把填了的凭据写入 keyring(厂商 key / VibeUsage / 火山 AK+SK)。 */
  async function saveCredentials(newlyConfigured: Set<string>) {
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
    // 火山引擎 AK + SK:必须同时提供(任一空都不动 keyring)
    const ak = (huoshanAk ?? "").trim();
    const sk = (huoshanSk ?? "").trim();
    if (ak && sk) {
      await setHuoshanCredential(ak, sk);
      setHuoshanConfigured(true);
    } else if (ak || sk) {
      // 只填了一个 —— 提示但不阻断其它保存
      console.warn("[save] huoshan: AK 和 SK 必须同时填写,本次不更新");
    }
  }

  /** 第 2 步:存非敏感设置 + 应用可选开关。providers 列表由前端统一维护,
   *  间隔最小 60 秒(防滥用);置顶/自启失败单独捕获,不阻断"已保存"反馈。 */
  async function persistSettings(clamped: Settings): Promise<string[]> {
    await setSettings(clamped);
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
    return warnings;
  }

  async function save() {
    try {
      setStatus("保存中…");
      const newlyConfigured = new Set<string>(draft.providers);
      await saveCredentials(newlyConfigured);
      const clamped: Settings = {
        ...draft,
        providers: Array.from(newlyConfigured),
        pollIntervalSec: Math.max(60, draft.pollIntervalSec),
      };
      const warnings = await persistSettings(clamped);

      onSaved(clamped);
      const warnTxt = warnings.length ? ` | ${warnings.join("/")}未生效` : "";
      setStatus((prev) => prev + " | 已保存 ✓" + warnTxt);
      setKeys({});
      setVibeKey("");
      setHuoshanAk("");
      setHuoshanSk("");
      setTimeout(() => {
        setStatus("");
        onClose();
      }, 1100);
    } catch (e) {
      console.error("[save] core failed:", e);
      setStatus("保存失败: " + String(e));
    }
  }

  /** 样式选择:立刻应用 + 立刻持久化(不等用户点底部"保存")。 */
  async function applyStyle(s: (typeof STYLE_OPTIONS)[number]) {
    const next = { ...draft, compactStyle: s.id };
    setDraft(next);
    try {
      const clamped = {
        ...next,
        pollIntervalSec: Math.max(60, next.pollIntervalSec),
      };
      await setSettings(clamped);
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
  }

  return (
    <div
      className="settings"
      style={{ "--card-opacity": draft.opacity } as Record<string, number>}
    >
      <div className="fx-aurora" aria-hidden>
        <Aurora
          colorStops={theme.stops}
          lightMode={theme.light}
          amplitude={0.5}
          blend={0.42}
          speed={0.6}
        />
      </div>
      <WidgetHeader
        title="设置"
        buttons={[{ icon: "✕", title: "返回", onClick: onClose }]}
      />

      <Reveal>
        <section>
          <div className="sec-title">主题</div>
          <div className="theme-row">
            {THEMES.map((t) => (
              <button
                key={t.name}
                type="button"
                className={`theme-dot ${theme.name === t.name ? "active" : ""}`}
                title={t.name}
                onClick={() => applyTheme(t.name)}
              >
                <span
                  className="theme-dot-inner"
                  style={{
                    background: `linear-gradient(135deg, ${t.bg} 0%, ${t.bg} 42%, ${t.accent} 42%, ${t.accent2} 100%)`,
                  }}
                />
              </button>
            ))}
          </div>
          <p className="theme-row-hint">当前:{theme.name} · 点击即换,全站实时跟随</p>
        </section>
      </Reveal>

      <Reveal delay={0.05}>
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
      </Reveal>

      <Reveal delay={0.08}>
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
      </Reveal>

      <Reveal delay={0.1}>
        <section>
          <div className="sec-title">火山引擎个人版套餐(CodingPlan)</div>
          <input
            className="key-input"
            type="password"
            placeholder="Volcengine Access Key ID (AKLT…)"
            autoComplete="off"
            value={huoshanAk}
            onChange={(e) => setHuoshanAk(e.target.value)}
          />
          <input
            className="key-input"
            type="password"
            placeholder="Volcengine Secret Access Key"
            autoComplete="off"
            value={huoshanSk}
            onChange={(e) => setHuoshanSk(e.target.value)}
          />
          <p className="hint">
            AK + SK 必须同时填写,在 <a href="https://console.volcengine.com/iam/keymanage/" target="_blank" rel="noreferrer">火山引擎 IAM 密钥管理</a> 获取。
            保存后展示个人版 Coding Plan 的档位、到期时间与自动续费状态。
            {huoshanConfigured && (
              <>
                {" · "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => askClear("huoshan", "火山引擎")}
                >
                  清除已保存的 AK/SK
                </button>
              </>
            )}
          </p>
        </section>
      </Reveal>

      <Reveal delay={0.12}>
        <section>
          <div className="sec-title">紧凑模式样式</div>
          <div className="style-grid">
            {STYLE_OPTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`style-card ${(draft.compactStyle ?? "card") === s.id ? "active" : ""}`}
                onClick={() => applyStyle(s)}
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
                      <circle cx="18" cy="18" r="15" fill="none" stroke="var(--track)" strokeWidth="3" />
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
      </Reveal>

      <Reveal delay={0.14}>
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
      </Reveal>

      <Reveal delay={0.16}>
        <section>
          <div className="sec-title">窗口与托盘</div>
          <div className="toggle">
            <span>点 × 时缩到系统托盘(关则真退出)</span>
            <SquishSwitch
              checked={draft.closeToTray}
              onChange={(v) => upd({ closeToTray: v })}
              ariaLabel="点 × 时缩到系统托盘"
              trackColor={rgba(theme.ink, 0.15)}
              trackOnColor={theme.accent}
              thumbColor={theme.light ? "#FFFFFF" : theme.bg}
              thumbOnColor={theme.light ? "#FFFFFF" : theme.bg}
            />
          </div>
          <p className="hint">
            开启后,关闭窗口不会退出程序,而是隐藏到托盘后台继续监控。右键托盘图标可显示窗口/同步/退出。
          </p>
        </section>
      </Reveal>

      <Reveal delay={0.17}>
        <section>
          <div className="sec-title">桌宠(七海凛)</div>
          <div className="toggle">
            <span>启用桌宠(随应用启动显示)</span>
            <SquishSwitch
              checked={draft.petEnabled}
              onChange={(v) => {
                upd({ petEnabled: v });
                // 即时显隐,持久化仍走"保存"(与主题切换同款体验)
                setPetVisible(v).catch(() => {});
              }}
              ariaLabel="启用桌宠"
              trackColor={rgba(theme.ink, 0.15)}
              trackOnColor={theme.accent}
              thumbColor={theme.light ? "#FFFFFF" : theme.bg}
              thumbOnColor={theme.light ? "#FFFFFF" : theme.bg}
            />
          </div>
          <label className="row-label">
            桌宠大小
            <select
              className="num-input"
              value={draft.petScale}
              onChange={(e) => upd({ petScale: Number(e.target.value) || 1 })}
            >
              <option value={0.75}>0.75×</option>
              <option value={1}>标准</option>
              <option value={1.25}>1.25×</option>
              <option value={1.5}>1.5×</option>
              <option value={2}>2×</option>
            </select>
          </label>
          <div className="toggle">
            <span>允许随机漫步</span>
            <SquishSwitch
              checked={draft.petWander}
              onChange={(v) => upd({ petWander: v })}
              ariaLabel="允许随机漫步"
              trackColor={rgba(theme.ink, 0.15)}
              trackOnColor={theme.accent}
              thumbColor={theme.light ? "#FFFFFF" : theme.bg}
              thumbOnColor={theme.light ? "#FFFFFF" : theme.bg}
            />
          </div>
          <p className="hint">
            拖拽可挪位置(自动记忆);单击弹额度摘要,双击打开主窗。额度告警或同步失败她会委屈,成功会跳。大小在保存后生效。
          </p>
        </section>
      </Reveal>

      <Reveal delay={0.18}>
        <section>
          <div className="sec-title">可选功能(默认关)</div>
          <div className="toggle">
            <span>开机自启</span>
            <SquishSwitch
              checked={draft.autostart}
              onChange={(v) => upd({ autostart: v })}
              ariaLabel="开机自启"
              trackColor={rgba(theme.ink, 0.15)}
              trackOnColor={theme.accent}
              thumbColor={theme.light ? "#FFFFFF" : theme.bg}
              thumbOnColor={theme.light ? "#FFFFFF" : theme.bg}
            />
          </div>
          <div className="toggle">
            <span>置顶</span>
            <SquishSwitch
              checked={draft.alwaysOnTop}
              onChange={(v) => upd({ alwaysOnTop: v })}
              ariaLabel="置顶"
              trackColor={rgba(theme.ink, 0.15)}
              trackOnColor={theme.accent}
              thumbColor={theme.light ? "#FFFFFF" : theme.bg}
              thumbOnColor={theme.light ? "#FFFFFF" : theme.bg}
            />
          </div>
          <p className="hint">
            点击穿透:按 <b>Ctrl+Shift+P</b> 切换(开启后窗口点不到自身,只能用此热键恢复)。
          </p>
        </section>
      </Reveal>

      <Reveal delay={0.2} className="save-wrap">
        <StarBorder
          backgroundColor="var(--cta-bg)"
          borderColor="var(--cta-border)"
          color="var(--cta-star)"
          textColor="var(--cta-text)"
          onClick={save}
        >
          保存
        </StarBorder>
      </Reveal>
      {status && <p className="hint" style={{ textAlign: "center" }}>{status}</p>}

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
