import { useState } from "react";
import { HUOSHAN_LABEL } from "../lib/labels";
import { daysUntil, formatDate } from "../lib/format";
import type { PersonalPlan } from "../lib/quota";
import SpotlightCard from "./fx/SpotlightCard";

/**
 * 火山引擎个人版套餐卡(CodingPlan)。
 *
 * 与三家利用率不同,这里展示:档位 / 状态 / 到期日 / 剩余天数 / 自动续费。
 * 数据由 App 持有(plan-update 事件 + 初始化拉取),本组件只展示;
 * 手动刷新经 onRefresh 回调交给上层统一处理。
 */

interface Props {
  /** App 持有的最新套餐数据(非 null;未配置时 App 不渲染本组件) */
  plan: PersonalPlan;
  /** 触发手动刷新(传入便于上层统一 loading 态) */
  onRefresh?: () => Promise<void>;
}

export function PersonalPlanCard({ plan, onRefresh }: Props) {
  const [loading, setLoading] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      if (onRefresh) await onRefresh();
    } finally {
      setLoading(false);
    }
  }

  // 未配置 AK/SK(防御分支:App 正常不会以此状态渲染本卡)
  if (plan.credentialStatus === "not_found") {
    return (
      <SpotlightCard className="provider-block" spotlightColor="var(--accent-soft)">
        <div className="provider-head">
          <span>{HUOSHAN_LABEL}</span>
          <span className="level">CODING PLAN</span>
        </div>
        <p className="muted">未配置 AccessKey/SecretKey</p>
      </SpotlightCard>
    );
  }

  // 鉴权失败
  if (plan.credentialStatus === "expired") {
    return (
      <SpotlightCard className="provider-block" spotlightColor="var(--accent-soft)">
        <div className="provider-head">
          <span>{HUOSHAN_LABEL}</span>
          <button className="refresh" onClick={refresh} disabled={loading} title="重试">
            {loading ? "…" : "↻"}
          </button>
        </div>
        <div className="error-box">
          鉴权失败,请检查 AK/SK 配置: {plan.error ?? "(无错误信息)"}
        </div>
      </SpotlightCard>
    );
  }

  // 未购买套餐 / 其它业务错
  if (!plan.success) {
    return (
      <SpotlightCard className="provider-block" spotlightColor="var(--accent-soft)">
        <div className="provider-head">
          <span>{HUOSHAN_LABEL}</span>
          <span className="level">{plan.plan.toUpperCase()}</span>
          <button className="refresh" onClick={refresh} disabled={loading} title="刷新">
            {loading ? "…" : "↻"}
          </button>
        </div>
        <div className="error-box">{plan.error ?? "未购买套餐或套餐已回收"}</div>
      </SpotlightCard>
    );
  }

  // 正常展示
  const days = daysUntil(plan.endTime);
  const isExpired = (plan.status ?? "").toLowerCase() === "expired" || (days !== null && days < 0);
  const isExpiring = !isExpired && days !== null && days <= 30;
  const stateCls = isExpired ? "danger" : isExpiring ? "warn" : "ok";

  return (
    <SpotlightCard className="provider-block" spotlightColor="var(--accent-soft)">
      <div className="provider-head">
        <span>{HUOSHAN_LABEL}</span>
        <span className="level">{(plan.planType ?? "—").toUpperCase()}</span>
        <button className="refresh" onClick={refresh} disabled={loading} title="刷新">
          {loading ? "…" : "↻"}
        </button>
      </div>
      <div className={`plan-card plan-state-${stateCls}`}>
        <div className="plan-row">
          <span className="plan-key">套餐</span>
          <span className="plan-val">
            {plan.plan === "CodingPlan" ? "Coding Plan" : plan.plan}
            {plan.planType && ` · ${plan.planType}`}
          </span>
        </div>
        <div className="plan-row">
          <span className="plan-key">状态</span>
          <span className={`plan-val plan-status-${stateCls}`}>
            {isExpired ? "已过期" : "生效中"}
            {plan.status && plan.status !== "Running" && plan.status !== "Expired"
              ? ` (${plan.status})`
              : ""}
          </span>
        </div>
        <div className="plan-row">
          <span className="plan-key">生效</span>
          <span className="plan-val">{formatDate(plan.startTime)}</span>
        </div>
        <div className="plan-row">
          <span className="plan-key">到期</span>
          <span className="plan-val">
            {formatDate(plan.endTime)}
            {days !== null && !isExpired && (
              <span className={`plan-days plan-days-${stateCls}`}>
                {" · 剩 "}
                {days}
                {" 天"}
              </span>
            )}
          </span>
        </div>
        <div className="plan-row">
          <span className="plan-key">续费</span>
          <span className="plan-val">
            {plan.autoRenew ? "自动续费已开启" : "未开启自动续费"}
          </span>
        </div>
      </div>
    </SpotlightCard>
  );
}
