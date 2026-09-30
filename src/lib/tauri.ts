/**
 * 统一命令入口:Tauri 环境直连 invoke;纯浏览器预览(pnpm dev 无 Tauri runtime)
 * 回落到 mock 演示数据。quota.ts / usage.ts 的所有命令都从这里走。
 */
import { invoke } from "@tauri-apps/api/core";

export async function cmd<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) {
    const { mockInvoke } = await import("./mock");
    return mockInvoke<T>(name, args);
  }
  return invoke<T>(name, args as never);
}
