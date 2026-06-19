//! 历史额度快照(SQLite)。每次轮询插入一条;表盘查最近 N 天趋势。
//! 用 rusqlite bundled(自带 SQLite,免系统装库)。库文件存 app data 目录。
use crate::quota::QuotaTier;
use rusqlite::Connection;
use std::error::Error;
use std::sync::Mutex;

type R<T> = Result<T, Box<dyn Error>>;

/// 历史趋势查询返回的单个数据点。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub queried_at: i64, // 毫秒
    pub utilization: f64,
}

fn db_path() -> std::path::PathBuf {
    let dir = dirs::config_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("mytome");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("history.db")
}

/// 全局连接(Mutex 包裹,单线程访问;轮询频率低,足够)。
fn conn() -> R<std::sync::MutexGuard<'static, Connection>> {
    use std::sync::OnceLock;
    static CONN: OnceLock<Mutex<Connection>> = OnceLock::new();
    if let Some(c) = CONN.get() {
        return Ok(c.lock().unwrap());
    }
    // 首次:打开 + 建表
    let c = Connection::open(db_path())?;
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS snapshots (
            provider TEXT NOT NULL,
            tier     TEXT NOT NULL,
            utilization REAL NOT NULL,
            queried_at INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_snap_prov_tier_time
             ON snapshots(provider, tier, queried_at);",
    )?;
    let m = Mutex::new(c);
    // 并发竞争时另一个线程可能已 set;丢弃本地 m,用已有的
    let _ = CONN.set(m);
    Ok(CONN.get().unwrap().lock().unwrap())
}

/// 插入一次查询的全部 tier 快照。
pub fn insert_snapshot(provider: &str, tiers: &[QuotaTier]) -> R<()> {
    let now = crate::quota::now_millis();
    let c = conn()?;
    let mut stmt = c.prepare(
        "INSERT INTO snapshots (provider, tier, utilization, queried_at) VALUES (?1,?2,?3,?4)",
    )?;
    for t in tiers {
        stmt.execute([provider, &t.name, &t.utilization.to_string(), &now.to_string()])?;
    }
    Ok(())
}

/// 查某 provider 某 tier 最近 N 个数据点(按时间升序,供画趋势曲线)。
pub fn trend(provider: &str, tier: &str, limit: u32) -> R<Vec<HistoryPoint>> {
    let c = conn()?;
    let mut stmt = c.prepare(
        "SELECT queried_at, utilization FROM snapshots
         WHERE provider=?1 AND tier=?2
         ORDER BY queried_at DESC LIMIT ?3",
    )?;
    let mut rows = stmt.query([provider, tier, &limit.to_string()])?;
    let mut pts = Vec::new();
    while let Some(r) = rows.next()? {
        pts.push(HistoryPoint {
            queried_at: r.get(0)?,
            utilization: r.get(1)?,
        });
    }
    pts.reverse(); // 升序(老→新),便于画线
    Ok(pts)
}

/// 清理 30 天前的快照(轮询时顺带调)。
pub fn purge_old() -> R<()> {
    let cutoff = crate::quota::now_millis() - 30 * 86_400_000;
    let c = conn()?;
    c.execute(
        "DELETE FROM snapshots WHERE queried_at < ?1",
        [&cutoff.to_string()],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore] // 写真实库,隔离跑
    fn snapshot_insert_and_trend() {
        // 用独立 provider 名避免污染
        let prov = "zhipu_test_trend";
        let c = conn().unwrap();
        c.execute("DELETE FROM snapshots WHERE provider=?1", [prov]).unwrap();
        drop(c);
        let tiers = vec![
            QuotaTier { name: "five_hour".into(), utilization: 10.0, resets_at: None },
            QuotaTier { name: "weekly_limit".into(), utilization: 20.0, resets_at: None },
        ];
        insert_snapshot(prov, &tiers).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(10));
        let tiers2 = vec![QuotaTier { name: "five_hour".into(), utilization: 15.0, resets_at: None }];
        insert_snapshot(prov, &tiers2).unwrap();

        let pts = trend(prov, "five_hour", 100).unwrap();
        assert_eq!(pts.len(), 2, "应有2个点");
        assert_eq!(pts[0].utilization, 10.0);
        assert_eq!(pts[1].utilization, 15.0);
        // weekly 只插了一次
        let w = trend(prov, "weekly_limit", 100).unwrap();
        assert_eq!(w.len(), 1);

        // 清理
        let c = conn().unwrap();
        c.execute("DELETE FROM snapshots WHERE provider=?1", [prov]).unwrap();
    }
}
