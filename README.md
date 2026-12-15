# Muse Hub

Aplikasi desktop ringan untuk mengelola **beberapa akun Meta Muse (muse.ai) sekaligus** dari satu tempat, untuk macOS dan Windows.

> ⚠️ **Klien tidak resmi.** Muse Hub bukan produk Meta dan tidak berafiliasi dengan Meta. Aplikasi ini mengotomatiskan halaman muse.ai; gunakan hanya akun milikmu sendiri dan patuhi ketentuan layanan Muse. Risiko pembatasan akun ditanggung pengguna.

## Asal-usul

Muse Hub adalah fork dari [lucaisgrowing/muse-switcher](https://github.com/lucaisgrowing/muse-switcher) (lisensi MIT) pada commit `46ce87505a76954592283455c0cce5c3f9fbde7d` (v1.7.5, 12 Desember 2026), di-rebrand dan diperkeras keamanannya. Lihat [NOTICE](NOTICE) untuk atribusi dan [SECURITY.md](SECURITY.md) untuk model ancaman serta rekomendasi pemakaian aman. README asli upstream disimpan sebagai `README.upstream.md` dan `README.upstream.zh-CN.md`.

Penomoran versi Muse Hub berjalan sendiri mulai dari v1.0.0. Versi saat ini **v1.1.0**; lihat [catatan rilisnya](docs/release-v1.1.0.md) (rilis sebelumnya: [v1.0.6](docs/release-v1.0.6.md)). Pengguna build lama yang masih melaporkan versi 1.7.5 perlu memasang versi 1.x secara manual sekali, karena updater membandingkan nomor versi dan 1.x lebih kecil dari 1.7.5.

## Fitur

- **Banyak akun terisolasi**: setiap akun Muse punya penyimpanan sesi sendiri (macOS `WKWebsiteDataStore` per akun, Windows folder WebView2 per akun), jadi cookie/login tidak tercampur. Pindah akun dengan satu klik.
- **Login biasa sebagai jalur utama**: tambah akun membuka halaman login Muse di dalam aplikasi — masuk seperti biasa, tanpa perlu memasukkan cookie. Impor cookie (jalur lama untuk memindahkan sesi dari browser lain) tetap tersedia, tersembunyi di "Opsi lanjutan" pada dialog tambah/pengaturan akun.
- **Pantau kuota**: sisa kuota mingguan dan kuota ekstra tiap akun, plus pindah cepat ke akun yang kuotanya paling segar, termasuk meneruskan konteks percakapan.
- **Mode Proyek / Workspace**: tombol pintas sekali klik per proyek (mis. KelasPaham, Kota Belajar, Logo) berisi akun tujuan, grup aktif, halaman tujuan, preset skill global, pilihan prompt cepat, tautan & folder proyek, ikon, dan catatan. Simpan tampilan saat ini (termasuk skill yang sedang aktif) atau atur manual; daftar di sidebar terurut dari yang terakhir dipakai dan bisa dibuka dengan shortcut Ctrl+Alt+1–9 (macOS Cmd+Option+1–9). Aktivasi berpindah tampilan dan — hanya bila preset skill dinyalakan — mengaktifkan skill global terpilih serta menonaktifkan skill global lain; ia tidak pernah menjalankan CLI/prompt/file apa pun. Tautan proyek hanya http/https dan folder hanya dibuka bila direktorinya ada, keduanya hanya lewat tombol eksplisit di baris workspace. Workspace ikut tersimpan terenkripsi, ikut backup `.musebackup`, dan ikut ter-merge saat impor/WebDAV.
- **Grup chat multi-akun**: beberapa akun Muse (dan API OpenAI-compatible / CLI lokal seperti Claude Code dan Codex) dalam satu grup, dengan mode paralel, review berurutan, dan relay antar-agent.
- **Relay HP (Muse Relay)**: kendalikan akun dari HP lewat QR pairing — jalur LAN/Tailscale, atau relay Cloudflare Worker milikmu sendiri dengan enkripsi ujung-ke-ujung AES-256-GCM.
- **Skill & plugin**: kelola `SKILL.md` dan plugin deklaratif (CSS/template/webhook, tanpa eksekusi JS dari manifest).
- **Notifikasi & status akun**: toast Windows/macOS saat balasan selesai atau menunggu persetujuan (klik membuka akunnya), badge belum-dibaca per akun + taskbar/Dock, bisukan notifikasi per akun, urutan daftar akun manual/aktivitas terbaru, dan peringatan kuota mingguan 80%/90% sekali per siklus.
- **Backup terenkripsi** `.musebackup` (AES-256-GCM + PBKDF2) dan sinkronisasi WebDAV terenkripsi.

## Perubahan dari upstream

Perbaikan keamanan hasil audit kode (commit sumber di atas):

1. **Cek update otomatis mati secara default** di macOS dan Windows (sebelumnya menyala tiap 30 menit). Update manual tetap tersedia.
2. **Jalur update dan relay diputus dari pengembang asli**: updater kini memeriksa rilis `henset11/muse-hub`, dan PWA mobile default menunjuk `https://henset11.github.io/muse-hub/mobile/` (host sendiri lewat GitHub Pages repo ini), bukan lagi Pages pengembang asli.
3. **Passphrase backup baru minimum 12 karakter** (sebelumnya 4) di macOS, Windows, dan kode bersama. Backup lama tetap bisa dibuka dengan passphrase lamanya.
4. **WebDAV Windows menolak HTTP publik** (setara macOS): HTTP hanya untuk localhost/LAN, agar password Basic tidak bocor di jaringan.
5. **API key tidak dikirim lewat HTTP publik**: Base URL API OpenAI-compatible harus HTTPS, kecuali localhost/LAN (mis. Ollama lokal).
6. **Peringatan konfirmasi sebelum impor** backup, plugin, dan file cookie lama — ketiganya bisa membawa konfigurasi perintah CLI, webhook, CSS, atau cookie sesi.
7. **Peringatan relay LAN** di UI: jalur LAN memakai HTTP tanpa enkripsi, hanya aman di jaringan tepercaya/Tailscale.
8. Rebrand nama tampilan menjadi **Muse Hub** (judul jendela, menu, nama aplikasi, installer). Identifier bundle (`com.lucaisgrowing.muse-switcher`), format backup, dan nama file penyimpanan sengaja **tidak** diubah agar data/sesi yang sudah ada tetap kompatibel.
9. Workflow rilis Windows mengunggah file `.sha256` bersama installer (sebelumnya dibuat tapi tidak diunggah).
10. **Updater memverifikasi SHA-256 sebelum memasang** (Windows dan macOS): aset `<nama paket>.sha256` wajib ada di rilis dan hash paket unduhan wajib cocok, kalau tidak pembaruan otomatis dibatalkan dan berkas unduhan dihapus (fail-closed, tanpa coba-ulang otomatis saat hash tidak cocok). Di macOS verifikasi lulus dulu sebelum ekstraksi dan sebelum atribut quarantine dihapus. Checksum bukan tanda tangan digital — lihat SECURITY.md.

11. **Gerbang konfirmasi CLI grup** (Windows + macOS): CLI lokal dari chat grup hanya jalan tanpa tanya bila diminta eksplisit dari desktop (`@NamaCLI`/`@cli`/`@semua`/`@all`, chip target/saluran CLI, atau retry desktop). Pemicu implisit (tanpa mention/target), dari HP lewat relay, atau dari agent/tahap lanjutan (review kritik/sintesis, estafet A2A, pengganti failover) wajib disetujui di modal desktop (Tolak / Izinkan sekali / Percaya grup ini sesi ini); timeout 5 menit = tolak. Kepercayaan sesi terikat grup+agent+command/args/folder kerja dan hilang saat aplikasi ditutup. Lihat SECURITY.md.

12. **Enkripsi store lokal v4** (Windows + macOS): seluruh `muse-switcher-store.json` dienkripsi AES-256-GCM; kunci (DEK) di-wrap DPAPI scope pengguna saat ini di Windows dan disimpan di Keychain (`AfterFirstUnlockThisDeviceOnly`) di macOS. Store plaintext lama dimigrasi otomatis sekali jalan (cadangan `.pre-v4.bak` sementara, dihapus setelah load terenkripsi berikutnya berhasil). Berkas yang tidak bisa didekripsi (mis. dari mesin lain) masuk mode terkunci fail-closed: tidak ditimpa, perubahan tidak disimpan, pemulihan lewat impor backup/WebDAV atau reset eksplisit dari banner. Format backup/WebDAV tidak berubah; untuk pindah mesin gunakan backup `.musebackup`. Lihat SECURITY.md.

Auto-approve persetujuan Muse tetap **mati secara default** — jangan diaktifkan (lihat SECURITY.md).

## Cara build

Prasyarat umum: Node.js 20+.

### macOS (14+)

```bash
npm ci --ignore-scripts
npm run build:app     # menghasilkan dist/Muse Hub.app
npm start             # build lalu buka aplikasinya
```

Build macOS hanya memakai framework sistem (Swift/AppKit/WebKit), tanpa dependensi Swift pihak ketiga. Ikon aplikasi dibuat ulang otomatis oleh `scripts/build-app.sh` lewat `tools/render_icon.swift`.

Untuk rilis macOS yang bisa dipasang updater otomatis, kemas zip + checksum pendampingnya lalu unggah **keduanya** ke GitHub Release:

```bash
npm run package:macos   # dist/release-<versi>/Muse-Hub-<versi>-macOS-<arch>.zip + .zip.sha256
npm run build:dmg       # DMG untuk unduhan manual, juga menghasilkan .dmg.sha256
```

Tanpa berkas `.sha256` pendamping di rilis, updater macOS/Windows menolak memasang pembaruan otomatis (fail-closed).

### Windows (10/11)

```bash
npm ci --ignore-scripts
npm run build:win     # build UI + installer NSIS via Tauri
```

Membutuhkan Rust stable. Atau gunakan GitHub Actions: jalankan workflow **Build Windows Client** secara manual, atau push tag `v*` untuk membangun installer dan melampirkannya ke Release.

### Relay HP (opsional)

Deploy Cloudflare Worker milikmu sendiri dari folder `relay-worker/` (lihat README di folder itu), lalu isi alamatnya di aplikasi. Untuk PWA mobile, aktifkan GitHub Pages dari folder `docs/` repo ini, atau ubah `mobileBaseUrl` di pengaturan relay ke host milikmu.

## Catatan file biner

Snapshot awal repo ini diunggah lewat konektor GitHub Muse yang hanya menerima file teks UTF-8, sehingga file biner berikut **tidak ikut terunggah**: ikon PNG/ICO/ICNS (`icons/`, `windows/src-tauri/icons/`), ikon PWA (`docs/mobile/*.png`, `src/mobile/public/*.png`, `docs/favicon.png`, `docs/apple-touch-icon.png`), dan gambar showcase (`docs/assets/*.png`).

Cara membuatnya kembali:

- **macOS**: `scripts/build-app.sh` me-render ulang `AppIcon.icns` dan PNG ikon dari `tools/render_icon.swift`. Ikon tray (`trayTemplate.png`) perlu dibuat ulang atau diambil dari repo upstream.
- **PWA**: `tools/render_pwa_icons.swift` membuat ikon PWA; sumber vektornya ada di `src/mobile/public/icon.svg` dan `docs/mobile/icon.svg`.
- **Windows**: ikon Tauri di `windows/src-tauri/icons/` bisa dibuat dari PNG 512px dengan `npx @tauri-apps/cli icon <file.png>`; tanpa ikon ini build Windows akan gagal, jadi buat/ambil ikonnya dulu sebelum build.
- Gambar showcase hanya untuk halaman `docs/` dan tidak dibutuhkan aplikasi.

## Lisensi

MIT — lihat [LICENSE](LICENSE) dan [NOTICE](NOTICE).
