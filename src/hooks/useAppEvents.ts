/**
 * 注册后端推送事件的监听:
 * - quota-update / plan-update:轮询结果自动更新
 * - tray-hint:首次缩到托盘的提示
 * - open-settings:托盘菜单"设置"
 * 卸载时统一 unlisten(取代此前 unlistenQuota 被二次赋值包裹的写法)。
 */
import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import type { PersonalPlan, SubscriptionQuota } from "../lib/quota";

export interface AppEventHandlers {
  onQuotaUpdate: (quotas: Record<string, SubscriptionQuota>) => void;
  onPlanUpdate: (plan: PersonalPlan) => void;
  onTrayHint: () => void;
  onOpenSettings: () => void;
}

export function useAppEvents(handlers: AppEventHandlers) {
  // handlers 每次渲染都可能是新对象;用 ref 转发,保证监听器始终调最新回调
  // 而不必重新注册 Tauri 事件。
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });

  useEffect(() => {
    const unlistens: (() => void)[] = [];
    (async () => {
      unlistens.push(
        await listen<Record<string, SubscriptionQuota>>("quota-update", (e) =>
          ref.current.onQuotaUpdate(e.payload),
        ),
      );
      // 火山引擎个人版套餐:与 quota 共用轮询节奏,但走独立事件
      unlistens.push(
        await listen<PersonalPlan>("plan-update", (e) => ref.current.onPlanUpdate(e.payload)),
      );
      unlistens.push(await listen("tray-hint", () => ref.current.onTrayHint()));
      unlistens.push(await listen("open-settings", () => ref.current.onOpenSettings()));
    })();
    return () => {
      unlistens.forEach((u) => u());
    };
  }, []);
}
