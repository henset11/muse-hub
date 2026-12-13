# Muse Hub v1.0.5

Rilis Muse Hub dengan penomoran versi sendiri (dimulai dari v1.0.0).
Muse Hub adalah fork dari
[lucaisgrowing/muse-switcher](https://github.com/lucaisgrowing/muse-switcher)
(lisensi MIT, berbasis v1.7.5 upstream) yang di-rebrand, dilokalkan ke
bahasa Indonesia, dan diperkeras keamanannya.

## Yang baru

### Bahasa dan identitas
- Nama aplikasi **Muse Hub**, antarmuka dan installer berbahasa Indonesia
  (bahasa Inggris dan 简体中文 tetap bisa dipilih di pengaturan).
- Pemeriksaan pembaruan otomatis mati secara bawaan; kanal pembaruan
  menunjuk ke repo ini, bukan ke pengembang upstream.

### Keamanan
- **Penyimpanan lokal terenkripsi.** Seluruh data lokal (akun, API key,
  kata sandi WebDAV, token relay, dan pengaturan) kini disimpan dalam
  envelope terenkripsi AES-256-GCM. Kuncinya dilindungi **DPAPI** di
  Windows dan **Keychain** di macOS, jadi berkasnya tidak bisa dibaca
  begitu saja dari komputer atau akun pengguna lain.
- **Migrasi otomatis.** Data format lama dimigrasi sekali jalan saat
  aplikasi pertama dibuka, dengan berkas cadangan sementara yang dihapus
  setelah pembukaan berikutnya berhasil. Bila dekripsi gagal (misalnya
  berkas dipindah dari komputer lain), aplikasi masuk mode terkunci dan
  tidak menimpa data; pemulihan lewat impor backup atau tarik WebDAV.
- **Checksum pembaruan wajib.** Updater menolak memasang pembaruan bila
  berkas `.sha256` pendamping tidak ada atau tidak cocok dengan hasil
  unduhan. Rilis lama tanpa checksum tidak lagi diterima updater.
- **Gerbang konfirmasi CLI grup.** Pesan grup dari HP ter-pairing atau
  dari agent lain yang akan menjalankan CLI lokal (Claude Code, Codex,
  dan sejenisnya) kini ditahan dulu dan meminta konfirmasi di desktop:
  Tolak, Izinkan sekali, atau Percaya grup ini untuk sesi berjalan.
  Panggilan CLI yang kamu ketik sendiri di desktop tetap langsung jalan.
- Peringatan sebelum mengimpor backup, plugin, atau berkas cookie;
  kata sandi backup baru minimal 12 karakter; WebDAV dan API base URL
  menolak HTTP publik; peringatan relay LAN tanpa enkripsi.

## Cara memasang

> **Penting untuk pengguna versi 1.7.5:** penomoran Muse Hub dimulai
> ulang dari v1.0.0, jadi v1.0.5 angkanya lebih kecil dari 1.7.5 dan
> updater otomatis tidak akan menawarkannya. Sekali ini pasang manual:
> unduh installer di bawah lalu jalankan menimpa instalasi lama. Data
> dan pengaturanmu tetap terbawa dan dimigrasi otomatis. Pembaruan
> berikutnya (v1.0.6 dan seterusnya) kembali berjalan normal lewat
> updater.

- **Windows:** unduh `Muse-Hub-1.0.5-Windows-x64-setup.exe` beserta
  `Muse-Hub-1.0.5-Windows-x64-setup.exe.sha256`, lalu jalankan installer.
- **macOS:** unduh paket `Muse-Hub-1.0.5-macOS-*.zip` beserta berkas
  `.sha256`-nya, ekstrak, lalu pindahkan **Muse Hub.app** ke folder
  Applications.

Disarankan membuat backup terenkripsi dari dalam aplikasi sebelum
memperbarui, sebagai jaga-jaga.

## Catatan

- Format backup dan sinkronisasi WebDAV tidak berubah; backup lama tetap
  bisa diimpor.
- Setelah migrasi, versi lama (1.7.5) tidak bisa membaca penyimpanan
  terenkripsi yang baru. Bila perlu kembali, impor backup terenkripsimu.
- Checksum memastikan berkas unduhan utuh dan sesuai yang diterbitkan,
  tetapi bukan tanda tangan digital; installer belum ditandatangani,
  jadi Windows SmartScreen/macOS Gatekeeper mungkin memberi peringatan.
- Aplikasi ini tidak resmi dan bergantung pada sesi login Muse;
  gunakan dengan risiko sendiri. Lihat [SECURITY.md](../SECURITY.md).

## Atribusi

Berbasis Muse Switcher oleh lucaisgrowing, lisensi MIT. Lihat
[NOTICE](../NOTICE) untuk rincian atribusi.
