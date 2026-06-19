# MyTome

> 轻量桌面悬浮窗，实时监控你的 AI 编程订阅额度（智谱 GLM Coding Plan / Kimi / MiniMax）与用量成本（VibeUsage）。

一个常驻桌角的透明小窗，让你一眼看清订阅套餐还剩多少、本周会不会触顶；点开即看用量统计与成本趋势。基于 **Tauri 2 + React**，内存占用约 40MB，低到几乎无感。

---

## ✨ 功能

### 额度监控（订阅制）
- **智谱 GLM Coding Plan**：5 小时窗口 / 周限额 / MCP 月度 三维度额度
- **Kimi / MiniMax**：5 小时 + 周限额
- 自定义轮询间隔、告警阈值；某项额度触及阈值时悬浮窗自动**变红**
- 展开表盘 + 历史趋势曲线（本地 SQLite 存储）

### 用量统计与成本预估
- 数据源 [VibeUsage](https://vibecafe.ai)：成本、Token、会话数、24 小时活跃时段、按模型/工具分布、每日成本趋势
- **一次同步全量 + 本地切片**：进面板拉一次，切「今天 / 3 天 / 7 天 / 全部」纯前端聚合，零网络、零竞态
- 上传触发：手动刷新（带进度弹窗 + 实时日志）或后台定时（默认 30 分钟）

### 形态与体验
- 悬浮窗 ↔ 展开表盘 二合一，四套紧凑样式（卡片 / 圆环 / 进度条 / 胶囊）
- **系统托盘**：点 × 默认缩到托盘（可改为真退出）；托盘菜单「显示 / 隐藏 / 立即同步 / 设置 / 退出」
- 透明度调节、点击穿透（Ctrl+Shift+P 切换）、置顶、开机自启、窗口尺寸记忆（均为可选开关，默认关）

---

## 🔒 隐私与安全

- **所有 API Key 本地加密存储**：Windows 走系统凭据管理器（DPAPI），明文不落盘，不在 `settings.json` 里
- 用量数据全部来自你本地的编码工具日志（经 `@vibe-cafe/vibe-usage` 上传到 vibecafe.ai 后拉取），不经过任何第三方中转

---

## 📦 安装

### 方式一：直接运行（推荐先试）
从 [Releases](../../releases) 下载 `MyTome_0.1.0_x64-setup.exe`（NSIS 安装包）或独立的 `tauri-app.exe`，双击即可。

### 方式二：从源码构建

**前置**：Node.js 18+、Rust（MSVC 工具链）、Windows Build Tools（C++ 工作负载）

```bash
git clone https://github.com/lizuyi-6/usager.git
cd usager
pnpm install
pnpm tauri dev      # 开发预览
pnpm tauri build    # 打包正式版（产物在 src-tauri/target/release/bundle/）
```

---

## 🚀 快速开始

1. 启动后悬浮窗会提示「未配置厂商」，点击进入**设置**
2. 在「厂商 API Key」里填入你的智谱（或 Kimi / MiniMax）Coding Plan Key，保存
3. （可选）在「VibeUsage API Key」填入 vibecafe.ai 的 Key，开启用量统计
4. 回到主视图，额度立即可见；点 **$** 查看用量统计，点 **↻** 同步最新用量

> 获取 Key：
> - 智谱：[bigmodel.cn/coding-plan/personal/overview](https://bigmodel.cn/coding-plan/personal/overview)
> - VibeUsage：`npx @vibe-cafe/vibe-usage init`

---

## 🛠 技术栈

| 层 | 技术 |
|---|---|
| 桌面框架 | Tauri 2（Rust 后端 + WebView 前端，内存 ~40MB） |
| 前端 | React 19 + TypeScript + Vite |
| 凭据加密 | `keyring` crate（Windows 凭据管理器 / DPAPI） |
| 本地存储 | `rusqlite`（历史快照）+ JSON（非敏感设置） |
| 网络 | `reqwest`（rustls） |

### 数据流
```
编码工具日志 ──@vibe-cafe/vibe-usage──▶ vibecafe.ai（远端仓库）
                                              │
            悬浮窗 ──sync 上传 + 拉取──────────┘
              │
              ├─ 额度: 智谱/Kimi/MiniMax 监控接口
              └─ 用量: VibeUsage 聚合(本地按日期切片)
```

---

## 🙏 致谢

- [cc-switch](https://github.com/farion1231/cc-switch) — 额度查询的接口链路与初始解析逻辑参考（本项目修正了其智谱周限额解析的 bug）
- [@vibe-cafe/vibe-usage](https://www.npmjs.com/package/@vibe-cafe/vibe-usage) — 用量采集与同步
- [Tauri](https://tauri.app) — 跨平台桌面应用框架

---

## 📄 License

MIT
