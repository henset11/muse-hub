use crate::models::{now_ms, UpdateState};
use futures_util::StreamExt;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

const GITHUB_RELEASE_API: &str =
  "https://api.github.com/repos/henset11/muse-hub/releases/latest";

fn compare_semver(a: &str, b: &str) -> std::cmp::Ordering {
  let parse = |s: &str| -> Vec<u32> {
    s.trim()
      .trim_start_matches('v')
      .split('.')
      .map(|p| p.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0))
      .collect()
  };
  let va = parse(a);
  let vb = parse(b);
  let len = va.len().max(vb.len());
  for i in 0..len {
    let x = *va.get(i).unwrap_or(&0);
    let y = *vb.get(i).unwrap_or(&0);
    if x != y {
      return x.cmp(&y);
    }
  }
  std::cmp::Ordering::Equal
}

/// Mengurai isi berkas `.sha256` berformat sha256sum: `"<64 hex>  <nama berkas>"`.
///
/// Token pertama wajib 64 karakter heksadesimal. Bila token nama berkas ada,
/// namanya wajib sama persis dengan `asset_name` (penanda biner `*` dan awalan
/// `./` dari sha256sum ditoleransi). Mengembalikan hash huruf kecil.
fn parse_checksum_content(content: &str, asset_name: &str) -> Result<String, String> {
  let line = content
    .lines()
    .map(str::trim)
    .find(|l| !l.is_empty())
    .ok_or("Berkas checksum SHA-256 kosong; pembaruan dibatalkan demi keamanan")?;
  let mut tokens = line.split_whitespace();
  let hash = tokens
    .next()
    .ok_or("Berkas checksum SHA-256 kosong; pembaruan dibatalkan demi keamanan")?;
  if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
    return Err(
      "Format checksum SHA-256 tidak valid (harus 64 karakter heksadesimal); pembaruan dibatalkan demi keamanan"
        .into(),
    );
  }
  if let Some(name_token) = tokens.next() {
    let name = name_token.strip_prefix('*').unwrap_or(name_token);
    let name = name.strip_prefix("./").unwrap_or(name);
    if name != asset_name {
      return Err(format!(
        "Checksum SHA-256 ditujukan untuk berkas lain ({name}), bukan {asset_name}; pembaruan dibatalkan demi keamanan"
      ));
    }
  }
  Ok(hash.to_ascii_lowercase())
}

/// Mengunduh dan mengurai berkas checksum pendamping aset rilis.
/// Gagal dalam bentuk apa pun berarti pembaruan dibatalkan (fail-closed).
async fn fetch_expected_sha256(checksum_url: &str, asset_name: &str) -> Result<String, String> {
  let client = reqwest::Client::builder()
    .timeout(Duration::from_secs(30))
    .user_agent("Muse-Switcher-Windows")
    .build()
    .map_err(|e| format!("Gagal menyiapkan unduhan checksum SHA-256: {e}; pembaruan dibatalkan"))?;
  let resp = client.get(checksum_url).send().await.map_err(|e| {
    format!("Gagal mengunduh checksum SHA-256: {e}; pembaruan dibatalkan demi keamanan")
  })?;
  if !resp.status().is_success() {
    return Err(format!(
      "Unduhan checksum SHA-256 mengembalikan HTTP {}; pembaruan dibatalkan demi keamanan",
      resp.status().as_u16()
    ));
  }
  let body = resp.bytes().await.map_err(|e| {
    format!("Gagal membaca checksum SHA-256: {e}; pembaruan dibatalkan demi keamanan")
  })?;
  if body.len() > 4096 {
    return Err(
      "Berkas checksum SHA-256 terlalu besar dan tidak wajar; pembaruan dibatalkan demi keamanan"
        .into(),
    );
  }
  let text = String::from_utf8(body.to_vec()).map_err(|_| {
    "Berkas checksum SHA-256 bukan teks yang valid; pembaruan dibatalkan demi keamanan".to_string()
  })?;
  parse_checksum_content(&text, asset_name)
}

pub async fn fetch_latest_github_release(current_version: &str) -> UpdateState {
  let mut st = UpdateState::initial(current_version);
  st.checked_at_ms = Some(now_ms());
  let client = match reqwest::Client::builder()
    .timeout(Duration::from_secs(15))
    .user_agent("Muse-Switcher-Windows")
    .build()
  {
    Ok(c) => c,
    Err(e) => {
      st.status = "error".into();
      st.message = Some(format!("Gagal memeriksa pembaruan: {e}"));
      return st;
    }
  };

  let resp = match client
    .get(GITHUB_RELEASE_API)
    .header("Accept", "application/vnd.github+json")
    .send()
    .await
  {
    Ok(r) => r,
    Err(e) => {
      st.status = "error".into();
      st.message = Some(format!("Tidak dapat terhubung ke GitHub Releases: {e}"));
      return st;
    }
  };
  if !resp.status().is_success() {
    st.status = "error".into();
    st.message = Some(format!("Pemeriksaan pembaruan mengembalikan HTTP {}", resp.status().as_u16()));
    return st;
  }
  let Ok(val) = resp.json::<Value>().await else {
    st.status = "error".into();
    st.message = Some("Gagal mengurai informasi versi".into());
    return st;
  };
  let tag = val.get("tag_name").and_then(|v| v.as_str()).unwrap_or("");
  let latest = tag.trim_start_matches('v').to_string();
  let has_update = !latest.is_empty()
    && compare_semver(&latest, current_version) == std::cmp::Ordering::Greater;

  let mut dl_url: Option<String> = None;
  let mut checksum_url: Option<String> = None;
  let mut asset_name: Option<String> = None;
  let mut asset_size: Option<i64> = None;
  if let Some(assets) = val.get("assets").and_then(|a| a.as_array()) {
    let pick = assets
      .iter()
      .find(|a| {
        let n = a.get("name").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        n.ends_with(".exe") && (n.contains("windows") || n.contains("setup"))
      })
      .or_else(|| {
        assets.iter().find(|a| {
          a.get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_lowercase()
            .ends_with(".exe")
        })
      });
    if let Some(a) = pick {
      dl_url = a.get("browser_download_url").and_then(|v| v.as_str()).map(String::from);
      asset_name = a.get("name").and_then(|v| v.as_str()).map(String::from);
      asset_size = a.get("size").and_then(|v| v.as_i64());
      if let Some(name) = asset_name.as_deref() {
        let checksum_name = format!("{name}.sha256");
        checksum_url = assets
          .iter()
          .find(|a| a.get("name").and_then(|v| v.as_str()) == Some(checksum_name.as_str()))
          .or_else(|| {
            assets.iter().find(|a| {
              a.get("name")
                .and_then(|v| v.as_str())
                .map(|n| n.eq_ignore_ascii_case(&checksum_name))
                .unwrap_or(false)
            })
          })
          .and_then(|a| a.get("browser_download_url").and_then(|v| v.as_str()))
          .map(String::from);
      }
    }
  }

  st.latest_version = if latest.is_empty() { None } else { Some(latest.clone()) };
  st.has_update = has_update;
  st.release_title = val.get("name").and_then(|v| v.as_str()).map(String::from);
  st.release_notes = val.get("body").and_then(|v| v.as_str()).map(String::from);
  st.release_url = val.get("html_url").and_then(|v| v.as_str()).map(String::from);
  st.download_url = dl_url;
  st.checksum_url = checksum_url;
  st.asset_name = asset_name;
  st.asset_size = asset_size;
  st.published_at = val.get("published_at").and_then(|v| v.as_str()).map(String::from);
  st.status = if has_update {
    "available".into()
  } else {
    "up_to_date".into()
  };
  st.message = Some(if has_update {
    format!("Versi baru v{latest} ditemukan")
  } else {
    format!("Sudah versi terbaru v{current_version}")
  });
  st
}

pub async fn download_and_launch_windows_installer<F>(
  download_url: &str,
  asset_name: Option<&str>,
  checksum_url: Option<&str>,
  expected_size: Option<i64>,
  mut on_progress: F,
) -> Result<PathBuf, String>
where
  F: FnMut(f64, String),
{
  // Fail-closed: tanpa aset checksum pendamping, installer tidak pernah
  // diunduh apalagi dijalankan.
  let asset_name = asset_name.filter(|n| !n.is_empty()).ok_or(
    "Nama berkas installer tidak diketahui sehingga checksum tidak dapat diverifikasi; pembaruan dibatalkan demi keamanan",
  )?;
  let checksum_url = checksum_url.filter(|u| !u.is_empty()).ok_or(
    "Rilis ini tidak menyertakan berkas checksum SHA-256 untuk installer Windows; pembaruan otomatis dibatalkan demi keamanan. Unduh manual dari GitHub bila tetap ingin memperbarui",
  )?;
  on_progress(0.03, "Mengunduh checksum SHA-256 installer…".into());
  let expected_sha256 = fetch_expected_sha256(checksum_url, asset_name).await?;

  let out_path = std::env::temp_dir().join(format!("Muse-Switcher-Update-{}.exe", now_ms()));
  let mut last_err = String::from("Gagal mengunduh paket pembaruan");
  let mut downloaded_ok = false;
  let mut actual_sha256 = String::new();

  for attempt in 1..=3 {
    if attempt > 1 {
      on_progress(0.05, format!("Jaringan tidak stabil, mencoba mengunduh lagi untuk ke-{attempt} kalinya…"));
      tokio::time::sleep(Duration::from_millis(900)).await;
    }
    let _ = std::fs::remove_file(&out_path);
    let client = match reqwest::Client::builder()
      .timeout(Duration::from_secs(300))
      .http1_only()
      .user_agent("Muse-Switcher-Windows")
      .build()
    {
      Ok(c) => c,
      Err(e) => {
        last_err = e.to_string();
        continue;
      }
    };
    let resp = match client.get(download_url).send().await {
      Ok(r) => r,
      Err(e) => {
        last_err = format!("Gagal mengunduh paket pembaruan: {e}");
        continue;
      }
    };
    if !resp.status().is_success() {
      last_err = format!("Unduhan mengembalikan HTTP {}", resp.status().as_u16());
      continue;
    }
    let total = resp
      .content_length()
      .map(|v| v as i64)
      .or(expected_size)
      .unwrap_or(0);
    let mut file = match File::create(&out_path) {
      Ok(f) => f,
      Err(e) => return Err(format!("Gagal membuat berkas installer sementara: {e}")),
    };
    let mut downloaded: i64 = 0;
    let mut hasher = Sha256::new();
    let mut stream = resp.bytes_stream();
    let mut stream_err: Option<String> = None;
    while let Some(chunk) = stream.next().await {
      match chunk {
        Ok(bytes) => {
          if let Err(e) = file.write_all(&bytes) {
            stream_err = Some(e.to_string());
            break;
          }
          hasher.update(&bytes);
          downloaded += bytes.len() as i64;
          let prog = if total > 0 {
            (downloaded as f64 / total as f64).clamp(0.05, 0.98)
          } else {
            0.5
          };
          let mb = (downloaded as f64) / (1024.0 * 1024.0);
          on_progress(prog, format!("Mengunduh installer Windows ({mb:.1} MB)…"));
        }
        Err(e) => {
          stream_err = Some(format!("Unduhan terputus: {e}"));
          break;
        }
      }
    }
    let _ = file.flush();
    if let Some(e) = stream_err {
      last_err = e;
      continue;
    }
    if downloaded >= 100_000 {
      actual_sha256 = format!("{:x}", hasher.finalize());
      downloaded_ok = true;
      break;
    }
    last_err = format!("Berkas unduhan tidak lengkap (hanya {downloaded} byte)");
  }

  if !downloaded_ok {
    let _ = std::fs::remove_file(&out_path);
    return Err(last_err);
  }
  on_progress(0.99, "Memverifikasi checksum SHA-256 installer…".into());
  if actual_sha256 != expected_sha256 {
    // Ketidakcocokan checksum tidak pernah dicoba ulang otomatis: berkas
    // dihapus dan installer tidak dijalankan.
    let _ = std::fs::remove_file(&out_path);
    return Err(
      "Checksum SHA-256 installer tidak cocok dengan yang diterbitkan di rilis; berkas unduhan dihapus dan pembaruan dibatalkan demi keamanan"
        .into(),
    );
  }
  on_progress(1.0, "Checksum cocok, memulai installer…".into());
  Command::new(&out_path)
    .spawn()
    .map_err(|e| format!("Tidak dapat memulai installer: {e}"))?;
  Ok(out_path)
}

#[cfg(test)]
mod tests {
  use super::parse_checksum_content;

  const HASH: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const ASSET: &str = "Muse-Hub-1.0.5-Windows-x64-setup.exe";

  #[test]
  fn parses_sha256sum_format_without_trailing_newline() {
    let content = format!("{HASH}  {ASSET}");
    assert_eq!(parse_checksum_content(&content, ASSET).unwrap(), HASH);
  }

  #[test]
  fn parses_hash_only_and_normalizes_uppercase() {
    let content = HASH.to_ascii_uppercase();
    assert_eq!(parse_checksum_content(&content, ASSET).unwrap(), HASH);
  }

  #[test]
  fn tolerates_binary_marker_and_dot_slash_prefix() {
    assert!(parse_checksum_content(&format!("{HASH} *{ASSET}\n"), ASSET).is_ok());
    assert!(parse_checksum_content(&format!("{HASH}  ./{ASSET}\n"), ASSET).is_ok());
  }

  #[test]
  fn rejects_checksum_for_other_file() {
    let content = format!("{HASH}  berkas-lain.exe");
    assert!(parse_checksum_content(&content, ASSET).is_err());
  }

  #[test]
  fn rejects_invalid_hash() {
    assert!(parse_checksum_content(&format!("abc123  {ASSET}"), ASSET).is_err());
    let non_hex = "g".repeat(64);
    assert!(parse_checksum_content(&format!("{non_hex}  {ASSET}"), ASSET).is_err());
  }

  #[test]
  fn rejects_empty_content() {
    assert!(parse_checksum_content("", ASSET).is_err());
    assert!(parse_checksum_content("  \n  ", ASSET).is_err());
  }
}
