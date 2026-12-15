//! Notifikasi desktop Windows (toast WinRT) + badge angka overlay taskbar.
//!
//! Toast memakai `ToastNotificationManager` dengan AUMID identifier aplikasi
//! (shortcut Start Menu dari installer NSIS membawa AUMID yang sama), dan
//! handler `Activated` membawa id akun sehingga klik toast membuka akun itu.
//! Di luar Windows semua fungsi adalah stub no-op agar kode bersama tetap
//! bisa dikompilasi/dites di Linux.

use std::sync::{Arc, Mutex, OnceLock, Weak};
use tauri::{AppHandle, Manager};

use crate::manager::AppManager;

static MANAGER: OnceLock<Mutex<Option<Weak<AppManager>>>> = OnceLock::new();

pub fn register_manager(mgr: &Arc<AppManager>) {
  let cell = MANAGER.get_or_init(|| Mutex::new(None));
  if let Ok(mut guard) = cell.lock() {
    *guard = Some(Arc::downgrade(mgr));
  }
}

fn manager() -> Option<Arc<AppManager>> {
  MANAGER
    .get()
    .and_then(|cell| cell.lock().ok())
    .and_then(|guard| guard.as_ref().and_then(Weak::upgrade))
}

/// Aksi klik toast: buka akun tertentu, atau pindah ke akun kuota terlonggar.
#[derive(Clone)]
pub enum ToastAction {
  OpenAccount(String),
  BestQuotaAccount,
}

fn run_toast_action(app: &AppHandle, action: ToastAction) {
  if let Some(win) = app.get_window("main") {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
  }
  if let Some(mgr) = manager() {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
      match action {
        ToastAction::OpenAccount(id) => {
          let _ = mgr.open_account(&app, &id).await;
        }
        ToastAction::BestQuotaAccount => {
          let _ = mgr.switch_to_best_quota(&app).await;
        }
      }
    });
  }
}

#[cfg(windows)]
fn xml_escape(s: &str) -> String {
  s.replace('&', "&amp;")
    .replace('<', "&lt;")
    .replace('>', "&gt;")
    .replace('"', "&quot;")
    .replace('\'', "&apos;")
}

/// Tampilkan toast Windows. Mengembalikan false bila WinRT menolak
/// (mis. build dev tanpa shortcut Start Menu) — pemanggil tidak mengandalkan
/// toast sebagai satu-satunya jalur; badge/unread di UI tetap bekerja.
const AUMID: &str = "com.lucaisgrowing.muse-switcher";

/// Daftarkan AUMID aplikasi (registry per-pengguna + identitas proses) agar
/// toast tampil dengan nama Muse Hub walau shortcut Start Menu belum
/// membawa AUMID. Idempoten; kegagalan tidak fatal (toast mungkin senyap).
#[cfg(windows)]
fn register_aumid() {
  use std::sync::Once;
  use windows::core::PCWSTR;
  use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
    REG_OPTION_NON_VOLATILE, REG_SZ,
  };
  use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

  static ONCE: Once = Once::new();
  ONCE.call_once(|| {
    fn wide(s: &str) -> Vec<u16> {
      s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    unsafe {
      let aumid_w = wide(AUMID);
      let _ = SetCurrentProcessExplicitAppUserModelID(PCWSTR(aumid_w.as_ptr()));
      let key_path = wide(&format!("Software\\Classes\\AppUserModelId\\{AUMID}"));
      let mut hkey = HKEY::default();
      let created = RegCreateKeyExW(
        HKEY_CURRENT_USER,
        PCWSTR(key_path.as_ptr()),
        0,
        PCWSTR::null(),
        REG_OPTION_NON_VOLATILE,
        KEY_WRITE,
        None,
        &mut hkey,
        None,
      );
      if created.is_ok() {
        let name_w = wide("DisplayName");
        let value_w = wide("Muse Hub");
        let bytes: Vec<u8> = value_w.iter().flat_map(|u| u.to_le_bytes()).collect();
        let _ = RegSetValueExW(
          hkey,
          PCWSTR(name_w.as_ptr()),
          0,
          REG_SZ,
          Some(&bytes),
        );
        let _ = RegCloseKey(hkey);
      }
    }
  });
}

#[cfg(windows)]
pub fn show_toast(app: &AppHandle, title: &str, body: &str, action: ToastAction) -> bool {
  register_aumid();
  use windows::core::{HSTRING, IInspectable};
  use windows::Data::Xml::Dom::XmlDocument;
  use windows::Foundation::TypedEventHandler;
  use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

  // Simpan toast agar handler Activated tetap hidup sampai diklik/ditutup.
  static LIVE_TOASTS: OnceLock<Mutex<Vec<ToastNotification>>> = OnceLock::new();

  let xml = format!(
    "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>",
    xml_escape(title),
    xml_escape(body)
  );
  let doc = match XmlDocument::new().and_then(|d| d.LoadXml(&HSTRING::from(xml)).map(|_| d)) {
    Ok(d) => d,
    Err(_) => return false,
  };
  let toast = match ToastNotification::CreateToastNotification(&doc) {
    Ok(t) => t,
    Err(_) => return false,
  };
  let app_for_click = app.clone();
  let handler = TypedEventHandler::<ToastNotification, IInspectable>::new(
    move |_sender: &Option<ToastNotification>, _args: &Option<IInspectable>| {
      run_toast_action(&app_for_click, action.clone());
      Ok(())
    },
  );
  if toast.Activated(&handler).is_err() {
    return false;
  }
  // AUMID = identifier aplikasi di tauri.conf.json; shortcut NSIS memakainya.
  let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(AUMID))
  .or_else(|_| ToastNotificationManager::CreateToastNotifier());
  let notifier = match notifier {
    Ok(n) => n,
    Err(_) => return false,
  };
  if notifier.Show(&toast).is_err() {
    return false;
  }
  if let Ok(mut live) = LIVE_TOASTS.get_or_init(|| Mutex::new(Vec::new())).lock() {
    live.push(toast);
    if live.len() > 16 {
      let excess = live.len() - 16;
      live.drain(0..excess);
    }
  }
  true
}

#[cfg(not(windows))]
pub fn show_toast(_app: &AppHandle, _title: &str, _body: &str, _action: ToastAction) -> bool {
  false
}

/// Gambar badge angka (lingkaran merah + digit putih 3x5) sebagai RGBA 32x32.
#[cfg(windows)]
fn badge_rgba(total: i32) -> Vec<u8> {
  const SIZE: usize = 32;
  // Digit 3x5, baris dari atas; bit 2 = piksel kiri.
  fn glyph(c: char) -> [u8; 5] {
    match c {
      '0' => [0b111, 0b101, 0b101, 0b101, 0b111],
      '1' => [0b010, 0b110, 0b010, 0b010, 0b111],
      '2' => [0b111, 0b001, 0b111, 0b100, 0b111],
      '3' => [0b111, 0b001, 0b111, 0b001, 0b111],
      '4' => [0b101, 0b101, 0b111, 0b001, 0b001],
      '5' => [0b111, 0b100, 0b111, 0b001, 0b111],
      '6' => [0b111, 0b100, 0b111, 0b101, 0b111],
      '7' => [0b111, 0b001, 0b010, 0b010, 0b010],
      '8' => [0b111, 0b101, 0b111, 0b101, 0b111],
      '9' => [0b111, 0b101, 0b111, 0b001, 0b111],
      '+' => [0b000, 0b010, 0b111, 0b010, 0b000],
      _ => [0; 5],
    }
  }
  let label = if total > 9 { "9+".to_string() } else { total.to_string() };
  let chars: Vec<char> = label.chars().collect();
  // Skala digit: 1 digit besar, 2 digit lebih kecil agar muat.
  let (scale, glyph_w, gap) = if chars.len() == 1 { (4usize, 3usize, 0usize) } else { (3usize, 3usize, 1usize) };
  let text_w = chars.len() * glyph_w * scale + (chars.len() - 1) * gap * scale;
  let text_h = 5 * scale;
  let x0 = (SIZE - text_w) / 2;
  let y0 = (SIZE - text_h) / 2;

  let mut rgba = vec![0u8; SIZE * SIZE * 4];
  let center = (SIZE as f32 - 1.0) / 2.0;
  let radius = SIZE as f32 / 2.0 - 0.5;
  for y in 0..SIZE {
    for x in 0..SIZE {
      let dx = x as f32 - center;
      let dy = y as f32 - center;
      if dx * dx + dy * dy <= radius * radius {
        let i = (y * SIZE + x) * 4;
        rgba[i] = 217;
        rgba[i + 1] = 45;
        rgba[i + 2] = 32;
        rgba[i + 3] = 255;
      }
    }
  }
  for (ci, c) in chars.iter().enumerate() {
    let rows = glyph(*c);
    for (row, bits) in rows.iter().enumerate() {
      for col in 0..3usize {
        if bits & (1 << (2 - col)) == 0 {
          continue;
        }
        for sy in 0..scale {
          for sx in 0..scale {
            let x = x0 + ci * (glyph_w + gap) * scale + col * scale + sx;
            let y = y0 + row * scale + sy;
            if x < SIZE && y < SIZE {
              let i = (y * SIZE + x) * 4;
              rgba[i] = 255;
              rgba[i + 1] = 255;
              rgba[i + 2] = 255;
              rgba[i + 3] = 255;
            }
          }
        }
      }
    }
  }
  rgba
}

/// Perbarui badge angka overlay di ikon taskbar Windows (0 = hapus badge).
#[cfg(windows)]
pub fn update_taskbar_badge(app: &AppHandle, total_unread: i32) {
  if let Some(win) = app.get_window("main") {
    if total_unread > 0 {
      let img = tauri::image::Image::new_owned(badge_rgba(total_unread), 32, 32);
      let _ = win.set_overlay_icon(Some(img));
    } else {
      let _ = win.set_overlay_icon(None);
    }
  }
}

#[cfg(not(windows))]
pub fn update_taskbar_badge(_app: &AppHandle, _total_unread: i32) {}
