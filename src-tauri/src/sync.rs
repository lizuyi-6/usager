//! vibe-usage sync 子进程执行与互斥。
//!
//! `npx @vibe-cafe/vibe-usage sync` 上传本地用量到 vibecafe.ai。
//! 手动刷新 / 定时上传 / 托盘菜单三条路径共用 sync_and_pull:
//! 互斥 → 上传 → 释放锁 → 成功则拉远端并 emit usage-update。

use tauri::Emitter;
use tokio::io::{AsyncBufReadExt, BufReader};

/// sync 运行结果(返回给前端)。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub success: bool,
    pub exit_code: Option<i32>,
    pub last_line: String,
    pub error: String,
}

impl SyncResult {
    fn busy() -> Self {
        Self {
            success: false,
            exit_code: None,
            last_line: String::new(),
            error: "已有同步任务在运行".to_string(),
        }
    }
}

/// sync 互斥锁:防止手动刷新与定时上传同时跑两个 vibe-usage sync。
static SYNC_RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 统一入口:互斥 → 上传 → 释放 → 成功则拉远端并 emit usage-update。
/// 定时与托盘路径为静默(忽略返回值);手动命令路径再补发 done 日志事件。
pub(crate) async fn sync_and_pull(app: &tauri::AppHandle) -> SyncResult {
    // 互斥:若已有 sync 在跑(手动或定时),返回"忙"
    if SYNC_RUNNING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return SyncResult::busy();
    }
    let res = run_sync(app).await;
    SYNC_RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
    // sync 成功后才拉远端并推送(失败就不覆盖现有展示)
    if res.success {
        if let Some(key) = crate::store::keyring::get_key("vibeusage").ok().flatten() {
            let summary = crate::quota::vibeusage::query_vibeusage(&key, 0).await;
            let _ = app.emit("usage-update", &summary);
        }
    }
    res
}

/// 实际执行 `npx @vibe-cafe/vibe-usage sync`。
/// 逐行读取 stdout/stderr,通过 `sync-log` 事件实时推前端。
/// 互斥(SYNC_RUNNING)由 sync_and_pull 管理,本函数不碰锁。
async fn run_sync(app: &tauri::AppHandle) -> SyncResult {
    // Windows 上 npx 是 .cmd 脚本,必须经 cmd /C 调用;其他平台直接 npx。
    #[cfg(windows)]
    let mut cmd = {
        // CREATE_NO_WINDOW:禁止弹出 cmd 控制台窗口(否则每 30 分钟/点同步都会闪黑窗)
        // tokio::process::Command 自带 creation_flags(继承自 std::os::windows::process::CommandExt)
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut c = tokio::process::Command::new("cmd");
        c.arg("/C").arg("npx").arg("@vibe-cafe/vibe-usage").arg("sync");
        c.creation_flags(CREATE_NO_WINDOW);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = tokio::process::Command::new("npx");
        c.arg("@vibe-cafe/vibe-usage").arg("sync");
        c
    };
    cmd.stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .stdin(std::process::Stdio::null());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return SyncResult {
                success: false,
                exit_code: None,
                last_line: String::new(),
                error: format!("无法启动 npx(可能未安装 Node.js): {e}"),
            };
        }
    };

    let _ = app.emit("sync-log", &serde_json::json!({ "line": "vibe-usage sync 已启动", "done": false }));

    // stdout/stderr 从 child 里 take 出来,各自 spawn 一个读 task,
    // 通过 mpsc channel 汇总成一行行输出(不依赖 StreamExt)。
    let stdout = child.stdout.take().expect("stdout piped");
    let stderr = child.stderr.take().expect("stderr piped");
    let (tx, mut rx) = tokio::sync::mpsc::channel::<(String, bool)>(64);

    spawn_line_reader(stdout, tx.clone(), false);
    spawn_line_reader(stderr, tx.clone(), true);
    drop(tx); // 关掉原始 tx,两个 task 的 tx 一旦结束,rx 收到 None 即退出

    let mut last_line = String::new();
    let mut had_stderr = String::new();
    while let Some((line, is_err)) = rx.recv().await {
        if is_err {
            had_stderr = line.clone();
        } else {
            last_line = line.clone();
        }
        let _ = app.emit("sync-log", &serde_json::json!({ "line": line, "done": false }));
    }

    let status = match child.wait().await {
        Ok(s) => s,
        Err(e) => {
            return SyncResult {
                success: false,
                exit_code: None,
                last_line,
                error: format!("等待 sync 进程失败: {e}"),
            };
        }
    };
    let code = status.code();
    let success = status.success();
    if !success && !had_stderr.is_empty() && last_line.is_empty() {
        last_line = had_stderr;
    }
    SyncResult {
        success,
        exit_code: code,
        last_line,
        error: if success {
            String::new()
        } else {
            format!("sync 失败(退出码 {code:?})")
        },
    }
}

/// 起一个读 task:逐行读取流并送入 channel(is_err 区分 stderr)。
fn spawn_line_reader<R>(r: R, tx: tokio::sync::mpsc::Sender<(String, bool)>, is_err: bool)
where
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        let mut reader = BufReader::new(r);
        let mut buf = String::new();
        loop {
            buf.clear();
            match reader.read_line(&mut buf).await {
                Ok(0) => break, // EOF
                Ok(_) => {
                    let line = buf.trim().to_string();
                    if !line.is_empty() && tx.send((line, is_err)).await.is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });
}
