//! Enkripsi store lokal v4 (Windows: DPAPI).
//!
//! Seluruh isi `muse-switcher-store.json` (model `MuseStoreFile`, termasuk
//! API key, password WebDAV, token/kunci relay, kredensial proxy) dienkripsi
//! AES-256-GCM dengan DEK acak 32 byte. DEK tidak pernah ditulis plaintext:
//! di Windows DEK di-wrap `CryptProtectData` (DPAPI, scope pengguna saat ini,
//! entropy konstan `muse-hub-store-v4`) dan hasil wrap-nya disimpan base64 di
//! field `wrappedKey` envelope. Nonce (iv) 12 byte dibuat baru tiap save.
//!
//! Format envelope v4:
//! `{format:"muse-hub-store-v4", version:4, keyWrap:"dpapi",
//!   wrappedKey:"<base64>", iv:"<base64>", tag:"<base64>",
//!   ciphertext:"<base64>"}`
//! (macOS memakai `keyWrap:"keychain"` tanpa `wrappedKey`; DEK-nya ada di
//! Keychain, bukan di berkas.)
//!
//! Berkas lama tanpa field `format` adalah plaintext legacy dan dimigrasi
//! sekali saat load (lihat `models::load_store`). Envelope yang gagal
//! didekripsi TIDAK pernah ditimpa diam-diam: aplikasi masuk mode terkunci.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const STORE_FORMAT_V4: &str = "muse-hub-store-v4";
/// Entropy tambahan DPAPI; konstan dan bukan rahasia, hanya mengikat blob
/// hasil wrap ke format store ini agar tidak bisa dipakai ulang konteks lain.
#[cfg(windows)]
const DPAPI_ENTROPY: &[u8] = b"muse-hub-store-v4";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreEnvelopeV4 {
  pub format: String,
  pub version: i32,
  /// "dpapi" (Windows) | "keychain" (macOS)
  pub key_wrap: String,
  /// Base64 blob DPAPI berisi DEK. Hanya ada di Windows; macOS menyimpan
  /// DEK di Keychain sehingga field ini absen.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub wrapped_key: Option<String>,
  pub iv: String,
  pub tag: String,
  pub ciphertext: String,
}

/// Klasifikasi isi berkas store sebelum diputuskan cara membacanya.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoreFileKind {
  /// Tanpa field `format`: JSON plaintext lama (pra-v4), perlu migrasi.
  LegacyPlaintext,
  /// Envelope terenkripsi format v4 yang dikenal.
  EnvelopeV4,
  /// Ada field `format` tetapi bukan v4 (mis. dari versi lebih baru).
  UnknownFormat(String),
}

/// Deteksi jenis berkas store dari byte mentahnya. Err bila bukan JSON objek.
pub fn classify_store_bytes(raw: &[u8]) -> Result<StoreFileKind, String> {
  let value: serde_json::Value =
    serde_json::from_slice(raw).map_err(|_| "berkas store bukan JSON yang valid".to_string())?;
  let Some(obj) = value.as_object() else {
    return Err("berkas store bukan objek JSON".to_string());
  };
  match obj.get("format") {
    None => Ok(StoreFileKind::LegacyPlaintext),
    Some(serde_json::Value::String(f)) if f == STORE_FORMAT_V4 => Ok(StoreFileKind::EnvelopeV4),
    Some(other) => Ok(StoreFileKind::UnknownFormat(other.to_string())),
  }
}

/// DEK acak 32 byte dari CSPRNG OS (lewat rand::thread_rng).
pub fn generate_dek() -> [u8; 32] {
  let mut dek = [0u8; 32];
  rand::thread_rng().fill_bytes(&mut dek);
  dek
}

/// Enkripsi plaintext store menjadi envelope v4 dengan DEK yang diberikan.
/// `wrapped_key` adalah base64 blob DPAPI (Windows); nonce baru tiap panggilan.
pub fn encrypt_store_plaintext(
  plaintext: &[u8],
  dek: &[u8; 32],
  key_wrap: &str,
  wrapped_key: Option<String>,
) -> Result<StoreEnvelopeV4, String> {
  let mut iv = [0u8; 12];
  rand::thread_rng().fill_bytes(&mut iv);
  let cipher =
    Aes256Gcm::new_from_slice(dek).map_err(|_| "Gagal menginisialisasi enkriptor store".to_string())?;
  let sealed = cipher
    .encrypt(Nonce::from_slice(&iv), plaintext)
    .map_err(|_| "Gagal mengenkripsi store".to_string())?;
  if sealed.len() < 16 {
    return Err("Ciphertext store tidak normal".to_string());
  }
  let (ct, tag) = sealed.split_at(sealed.len() - 16);
  Ok(StoreEnvelopeV4 {
    format: STORE_FORMAT_V4.into(),
    version: 4,
    key_wrap: key_wrap.into(),
    wrapped_key,
    iv: B64.encode(iv),
    tag: B64.encode(tag),
    ciphertext: B64.encode(ct),
  })
}

/// Dekripsi envelope v4 dengan DEK yang diberikan. Gagal (DEK salah / data
/// diubah / rusak) selalu Err; pemanggil tidak boleh menimpa berkasnya.
pub fn decrypt_store_envelope(env: &StoreEnvelopeV4, dek: &[u8; 32]) -> Result<Vec<u8>, String> {
  if env.format != STORE_FORMAT_V4 || env.version != 4 {
    return Err("Format envelope store tidak didukung".to_string());
  }
  let iv = B64.decode(&env.iv).map_err(|_| "Header enkripsi store rusak (iv)".to_string())?;
  let tag = B64.decode(&env.tag).map_err(|_| "Header enkripsi store rusak (tag)".to_string())?;
  let ct = B64
    .decode(&env.ciphertext)
    .map_err(|_| "Isi terenkripsi store rusak (ciphertext)".to_string())?;
  if iv.len() != 12 || tag.len() != 16 {
    return Err("Header enkripsi store tidak valid".to_string());
  }
  let cipher =
    Aes256Gcm::new_from_slice(dek).map_err(|_| "Gagal menginisialisasi dekripsi store".to_string())?;
  let mut combined = Vec::with_capacity(ct.len() + tag.len());
  combined.extend_from_slice(&ct);
  combined.extend_from_slice(&tag);
  cipher
    .decrypt(Nonce::from_slice(&iv), combined.as_ref())
    .map_err(|_| "Dekripsi store gagal: kunci tidak cocok atau berkas rusak/diubah".to_string())
}

/// Path cadangan plaintext sementara selama migrasi legacy -> v4:
/// `<store>.pre-v4.bak` (mis. `muse-switcher-store.json.pre-v4.bak`).
pub fn pre_v4_backup_path(path: &Path) -> PathBuf {
  let mut s = path.as_os_str().to_os_string();
  s.push(".pre-v4.bak");
  PathBuf::from(s)
}

/// Hapus cadangan plaintext pra-v4 (best effort). Dipanggil setelah load
/// terenkripsi berikutnya berhasil, agar plaintext tidak tertinggal permanen.
pub fn remove_pre_v4_backup(path: &Path) {
  let _ = fs::remove_file(pre_v4_backup_path(path));
}

/// Tulis byte ke berkas secara atomik: tulis tmp di direktori yang sama,
/// fsync tmp, lalu rename menimpa tujuan.
pub fn write_bytes_atomic_fsync(path: &Path, bytes: &[u8]) -> Result<(), String> {
  if let Some(dir) = path.parent() {
    fs::create_dir_all(dir).map_err(|e| format!("Gagal membuat direktori store: {e}"))?;
  }
  let tmp = path.with_extension(format!("tmp.{}", uuid::Uuid::new_v4()));
  let write_result = (|| -> Result<(), String> {
    let mut file = fs::File::create(&tmp).map_err(|e| format!("Gagal menulis store: {e}"))?;
    file
      .write_all(bytes)
      .map_err(|e| format!("Gagal menulis store: {e}"))?;
    // fsync sebelum rename: setelah rename, isi berkas harus sudah di disk,
    // bukan hanya di cache OS, agar mati listrik tidak meninggalkan berkas kosong.
    file
      .sync_all()
      .map_err(|e| format!("Gagal menyinkronkan store ke disk: {e}"))?;
    Ok(())
  })();
  if let Err(e) = write_result {
    let _ = fs::remove_file(&tmp);
    return Err(e);
  }
  if fs::rename(&tmp, path).is_err() {
    // Fallback lama (mis. tujuan sedang terkunci proses lain): salin lalu
    // hapus tmp. Tidak atomik, tetapi hanya dipakai bila rename gagal.
    let copy_result = fs::copy(&tmp, path).map(|_| ());
    let _ = fs::remove_file(&tmp);
    copy_result.map_err(|e| format!("Gagal menyimpan store: {e}"))?;
  }
  Ok(())
}

/// Enkripsi JSON store dengan DEK + wrappedKey yang sudah ada, lalu tulis
/// envelope-nya atomik (tmp + fsync + rename).
pub fn save_store_envelope_atomic(
  store_json: &[u8],
  path: &Path,
  dek: &[u8; 32],
  wrapped_key: &str,
) -> Result<(), String> {
  let env = encrypt_store_plaintext(store_json, dek, "dpapi", Some(wrapped_key.to_string()))?;
  let bytes =
    serde_json::to_vec_pretty(&env).map_err(|e| format!("Serialisasi envelope store gagal: {e}"))?;
  write_bytes_atomic_fsync(path, &bytes)
}

// ---------------------------------------------------------------------------
// Wrap/unwrap DEK dengan DPAPI (Windows). Di non-Windows hanya stub yang
// selalu error jelas, supaya crate tetap bisa di-parse/diuji di Linux;
// build Windows tidak pernah memakai stub ini.
// ---------------------------------------------------------------------------

/// Wrap DEK dengan DPAPI scope pengguna saat ini; hasil base64 untuk
/// field `wrappedKey`. Tanpa flag LOCAL_MACHINE: hanya pengguna Windows
/// yang sama di mesin yang sama yang bisa membuka blob ini.
#[cfg(windows)]
pub fn wrap_dek_dpapi(dek: &[u8; 32]) -> Result<String, String> {
  let wrapped = dpapi_protect(dek)?;
  Ok(B64.encode(wrapped))
}

/// Buka wrappedKey (base64 blob DPAPI) menjadi DEK 32 byte.
#[cfg(windows)]
pub fn unwrap_dek_dpapi(wrapped_key_b64: &str) -> Result<[u8; 32], String> {
  let wrapped = B64
    .decode(wrapped_key_b64)
    .map_err(|_| "wrappedKey store rusak (bukan base64)".to_string())?;
  let dek = dpapi_unprotect(&wrapped)?;
  dek
    .try_into()
    .map_err(|_| "DEK hasil DPAPI tidak berukuran 32 byte".to_string())
}

#[cfg(not(windows))]
pub fn wrap_dek_dpapi(_dek: &[u8; 32]) -> Result<String, String> {
  Err(
    "DPAPI hanya tersedia di Windows; build non-Windows tidak bisa membungkus kunci store"
      .to_string(),
  )
}

#[cfg(not(windows))]
pub fn unwrap_dek_dpapi(_wrapped_key_b64: &str) -> Result<[u8; 32], String> {
  Err(
    "DPAPI hanya tersedia di Windows; build non-Windows tidak bisa membuka kunci store"
      .to_string(),
  )
}

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
  use windows_sys::Win32::Foundation::LocalFree;
  use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
  };

  let input = CRYPT_INTEGER_BLOB {
    cbData: data.len() as u32,
    pbData: data.as_ptr() as *mut u8,
  };
  let entropy = CRYPT_INTEGER_BLOB {
    cbData: DPAPI_ENTROPY.len() as u32,
    pbData: DPAPI_ENTROPY.as_ptr() as *mut u8,
  };
  let mut output = CRYPT_INTEGER_BLOB {
    cbData: 0,
    pbData: std::ptr::null_mut(),
  };
  // SAFETY: semua pointer menunjuk buffer yang hidup selama panggilan;
  // output dialokasikan DPAPI dan dibebaskan dengan LocalFree di bawah.
  // dwFlags tanpa CRYPTPROTECT_LOCAL_MACHINE = scope pengguna saat ini.
  // CRYPTPROTECT_UI_FORBIDDEN: jangan pernah menampilkan dialog DPAPI.
  let ok = unsafe {
    CryptProtectData(
      &input,
      std::ptr::null(),
      &entropy,
      std::ptr::null(),
      std::ptr::null(),
      CRYPTPROTECT_UI_FORBIDDEN,
      &mut output,
    )
  };
  if ok == 0 || output.pbData.is_null() {
    return Err("DPAPI gagal membungkus kunci store (CryptProtectData)".to_string());
  }
  // SAFETY: output.pbData valid sepanjang output.cbData byte dari DPAPI.
  let wrapped = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
  unsafe {
    LocalFree(output.pbData as *mut core::ffi::c_void);
  }
  Ok(wrapped)
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
  use windows_sys::Win32::Foundation::LocalFree;
  use windows_sys::Win32::Security::Cryptography::{
    CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
  };

  let input = CRYPT_INTEGER_BLOB {
    cbData: data.len() as u32,
    pbData: data.as_ptr() as *mut u8,
  };
  let entropy = CRYPT_INTEGER_BLOB {
    cbData: DPAPI_ENTROPY.len() as u32,
    pbData: DPAPI_ENTROPY.as_ptr() as *mut u8,
  };
  let mut output = CRYPT_INTEGER_BLOB {
    cbData: 0,
    pbData: std::ptr::null_mut(),
  };
  // SAFETY: sama seperti dpapi_protect; entropy harus sama persis.
  let ok = unsafe {
    CryptUnprotectData(
      &input,
      std::ptr::null_mut(),
      &entropy,
      std::ptr::null(),
      std::ptr::null(),
      CRYPTPROTECT_UI_FORBIDDEN,
      &mut output,
    )
  };
  if ok == 0 || output.pbData.is_null() {
    return Err(
      "DPAPI gagal membuka kunci store: berkas mungkin berasal dari pengguna/mesin Windows lain"
        .to_string(),
    );
  }
  // SAFETY: output.pbData valid sepanjang output.cbData byte dari DPAPI.
  let plain = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
  unsafe {
    LocalFree(output.pbData as *mut core::ffi::c_void);
  }
  Ok(plain)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn envelope_round_trip_with_direct_dek() {
    // Round-trip murni tanpa DPAPI: DEK langsung, seperti yang dipakai
    // setelah unwrap berhasil di Windows.
    let dek = generate_dek();
    let plaintext = br#"{"version":3,"accounts":[],"settings":{"apiKey":"rahasia"}}"#;
    let env = encrypt_store_plaintext(plaintext, &dek, "dpapi", Some("d3JhcHBlZA==".into()))
      .expect("enkripsi harus berhasil");
    assert_eq!(env.format, STORE_FORMAT_V4);
    assert_eq!(env.version, 4);
    assert_eq!(env.key_wrap, "dpapi");
    assert_eq!(env.wrapped_key.as_deref(), Some("d3JhcHBlZA=="));
    // Ciphertext tidak boleh mengandung plaintext rahasia.
    assert!(!env.ciphertext.contains("rahasia"));
    let opened = decrypt_store_envelope(&env, &dek).expect("dekripsi harus berhasil");
    assert_eq!(opened, plaintext);

    // Nonce baru tiap save: envelope kedua untuk plaintext sama harus beda iv.
    let env2 = encrypt_store_plaintext(plaintext, &dek, "dpapi", Some("d3JhcHBlZA==".into()))
      .expect("enkripsi kedua harus berhasil");
    assert_ne!(env.iv, env2.iv);
    assert_ne!(env.ciphertext, env2.ciphertext);
  }

  #[test]
  fn legacy_detection_without_format_field() {
    // Berkas lama: tidak ada field format -> plaintext legacy.
    let legacy = br#"{"version":3,"accounts":[],"lastActiveAccountId":null}"#;
    assert_eq!(
      classify_store_bytes(legacy).unwrap(),
      StoreFileKind::LegacyPlaintext
    );
    // Envelope v4 terdeteksi sebagai terenkripsi.
    let dek = generate_dek();
    let env = encrypt_store_plaintext(b"{}", &dek, "dpapi", Some("eA==".into())).unwrap();
    let env_json = serde_json::to_vec(&env).unwrap();
    assert_eq!(
      classify_store_bytes(&env_json).unwrap(),
      StoreFileKind::EnvelopeV4
    );
    // Format asing (mis. versi masa depan) bukan legacy dan bukan v4.
    let unknown = br#"{"format":"muse-hub-store-v99","version":99}"#;
    assert!(matches!(
      classify_store_bytes(unknown).unwrap(),
      StoreFileKind::UnknownFormat(_)
    ));
    // Bukan JSON objek -> error, bukan legacy.
    assert!(classify_store_bytes(b"ini bukan json").is_err());
    assert!(classify_store_bytes(b"[1,2,3]").is_err());
  }

  #[test]
  fn decrypt_failure_wrong_dek_and_tamper() {
    let dek = generate_dek();
    let env = encrypt_store_plaintext(b"{\"version\":3}", &dek, "dpapi", Some("eA==".into()))
      .unwrap();
    // DEK salah (mis. berkas dari mesin lain) -> gagal, bukan plaintext acak.
    let wrong_dek = generate_dek();
    assert!(decrypt_store_envelope(&env, &wrong_dek).is_err());
    // Ciphertext diubah satu byte -> tag GCM menolak.
    let mut tampered = env.clone();
    let mut ct = B64.decode(&tampered.ciphertext).unwrap();
    ct[0] ^= 0x01;
    tampered.ciphertext = B64.encode(ct);
    assert!(decrypt_store_envelope(&tampered, &dek).is_err());
    // Header rusak -> gagal jelas.
    let mut broken = env.clone();
    broken.iv = "!!!bukan-base64!!!".into();
    assert!(decrypt_store_envelope(&broken, &dek).is_err());
  }

  #[cfg(not(windows))]
  #[test]
  fn dpapi_stub_errors_clearly_on_non_windows() {
    // Stub non-Windows harus error jelas, tidak diam-diam "berhasil".
    assert!(wrap_dek_dpapi(&generate_dek()).is_err());
    assert!(unwrap_dek_dpapi("eA==").is_err());
  }
}
