//! Logika murni paket prioritas 1 (unread + peringatan kuota).
//! Aturan yang sama dengan `src/shared/account-activity.ts` di renderer.

pub fn is_reply_finished(prev: Option<&str>, next: &str) -> bool {
  prev == Some("working") && next == "idle"
}

pub fn is_needs_auth(prev: Option<&str>, next: &str) -> bool {
  prev != Some("needs_auth") && next == "needs_auth"
}

/// Hitungan belum-dibaca berikutnya setelah transisi status bot.
/// Bertambah hanya bila balasan selesai di akun yang tidak sedang dilihat.
pub fn next_unread_count(current: i32, prev: Option<&str>, next: &str, viewing: bool) -> i32 {
  let base = current.clamp(0, 99);
  if viewing {
    return 0;
  }
  if is_reply_finished(prev, next) {
    return (base + 1).min(99);
  }
  base
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuotaWarningDecision {
  pub warn_level: Option<i32>,
  pub next_cycle_key: Option<String>,
  pub next_warned_level: i32,
}

/// Peringatkan saat pemakaian kuota mingguan mencapai >=80% dan >=90%,
/// masing-masing sekali per siklus. Siklus berganti atau pemakaian turun
/// jauh (<50%, tanda reset) mengosongkan penanda.
pub fn quota_warning_decision(
  used_percent: Option<i32>,
  cycle_key: Option<&str>,
  warned_cycle_key: Option<&str>,
  warned_level: i32,
) -> QuotaWarningDecision {
  let key = cycle_key.map(str::trim).filter(|s| !s.is_empty()).map(String::from);
  let mut warned = if warned_level == 80 || warned_level == 90 { warned_level } else { 0 };
  if warned_cycle_key != key.as_deref() {
    warned = 0;
  }
  let Some(pct_raw) = used_percent else {
    return QuotaWarningDecision { warn_level: None, next_cycle_key: key, next_warned_level: warned };
  };
  let pct = pct_raw.clamp(0, 100);
  if pct < 50 {
    return QuotaWarningDecision { warn_level: None, next_cycle_key: key, next_warned_level: 0 };
  }
  if pct >= 90 && warned < 90 {
    return QuotaWarningDecision { warn_level: Some(90), next_cycle_key: key, next_warned_level: 90 };
  }
  if pct >= 80 && warned < 80 {
    return QuotaWarningDecision { warn_level: Some(80), next_cycle_key: key, next_warned_level: 80 };
  }
  QuotaWarningDecision { warn_level: None, next_cycle_key: key, next_warned_level: warned }
}

/// Kunci siklus kuota: waktu reset terstruktur didahulukan atas subteks.
pub fn quota_cycle_key(reset_at_ms: Option<i64>, plan_subtext: Option<&str>) -> Option<String> {
  if let Some(ms) = reset_at_ms.filter(|v| *v > 0) {
    return Some(format!("reset:{ms}"));
  }
  plan_subtext
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .map(|s| format!("sub:{s}"))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn unread_only_on_finished_and_not_viewing() {
    assert_eq!(next_unread_count(0, Some("working"), "idle", false), 1);
    assert_eq!(next_unread_count(5, Some("working"), "idle", true), 0);
    assert_eq!(next_unread_count(2, Some("idle"), "working", false), 2);
    assert_eq!(next_unread_count(99, Some("working"), "idle", false), 99);
    assert!(is_needs_auth(Some("working"), "needs_auth"));
    assert!(!is_needs_auth(Some("needs_auth"), "needs_auth"));
  }

  #[test]
  fn quota_warns_once_per_threshold_per_cycle() {
    let d1 = quota_warning_decision(Some(82), Some("reset:1"), None, 0);
    assert_eq!(d1.warn_level, Some(80));
    let d2 = quota_warning_decision(Some(85), Some("reset:1"), d1.next_cycle_key.as_deref(), d1.next_warned_level);
    assert_eq!(d2.warn_level, None);
    let d3 = quota_warning_decision(Some(93), Some("reset:1"), d2.next_cycle_key.as_deref(), d2.next_warned_level);
    assert_eq!(d3.warn_level, Some(90));
    // Siklus baru: boleh memperingatkan lagi.
    let d4 = quota_warning_decision(Some(85), Some("reset:2"), d3.next_cycle_key.as_deref(), d3.next_warned_level);
    assert_eq!(d4.warn_level, Some(80));
    // Reset (turun jauh) mengosongkan penanda.
    let d5 = quota_warning_decision(Some(10), Some("reset:2"), d4.next_cycle_key.as_deref(), d4.next_warned_level);
    assert_eq!(d5.next_warned_level, 0);
    // Lompat langsung ke >=90: satu peringatan 90.
    assert_eq!(quota_warning_decision(Some(95), Some("reset:9"), None, 0).warn_level, Some(90));
    assert_eq!(quota_warning_decision(None, Some("reset:9"), Some("reset:9"), 80).warn_level, None);
  }

  #[test]
  fn cycle_key_prefers_reset_time() {
    assert_eq!(quota_cycle_key(Some(1234), Some("x")).as_deref(), Some("reset:1234"));
    assert_eq!(quota_cycle_key(None, Some(" Direset ")).as_deref(), Some("sub:Direset"));
    assert_eq!(quota_cycle_key(None, None), None);
  }
}
