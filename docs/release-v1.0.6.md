# Muse Hub v1.0.6

Rilis kecil yang fokus pada cara masuk akun: login biasa jadi jalur
utama, impor cookie disembunyikan.

## Yang baru

- **Login biasa jadi jalur utama.** Dialog tambah akun kini berjudul
  "Masuk dengan Akun Muse", dengan petunjuk untuk masuk seperti biasa
  di halaman login Muse yang terbuka dan tombol utama
  "Buat Akun & Masuk". Tidak perlu memasukkan cookie.
- **Impor cookie disembunyikan.** Kolom impor cookie tidak lagi tampil
  terbuka; sekarang ada di dalam "Opsi lanjutan" pada dialog tambah akun
  dan pengaturan akun. Fiturnya tetap berfungsi untuk memindahkan sesi
  dari browser lain, lengkap dengan peringatan konfirmasinya.

## Cara memasang

- **Dari v1.0.5:** pembaruan ini ditawarkan lewat updater di dalam
  aplikasi. Updater hanya memasang berkas yang checksum `.sha256`-nya
  cocok; bila checksum tidak ada atau tidak cocok, pembaruan ditolak.
- **Windows (pasang manual):** unduh
  `Muse-Hub-1.0.6-Windows-x64-setup.exe` beserta
  `Muse-Hub-1.0.6-Windows-x64-setup.exe.sha256`, lalu jalankan installer.
- **Pengguna versi 1.7.5:** penomoran Muse Hub dimulai ulang dari
  v1.0.0, jadi v1.0.6 angkanya lebih kecil dari 1.7.5 dan updater
  otomatis tidak akan menawarkannya. Sekali ini pasang manual menimpa
  instalasi lama; data dan pengaturanmu tetap terbawa dan dimigrasi
  otomatis ke penyimpanan terenkripsi.
- **macOS:** belum tersedia pada rilis ini; build macOS menyusul.

Disarankan membuat backup terenkripsi dari dalam aplikasi sebelum
memperbarui, sebagai jaga-jaga.

## Catatan

- Installer belum ditandatangani sertifikat, jadi Windows SmartScreen
  mungkin memberi peringatan. Checksum `.sha256` memastikan berkas
  unduhan utuh dan sesuai yang diterbitkan, tetapi bukan tanda tangan
  digital.
- Aplikasi ini tidak resmi dan bergantung pada sesi login Muse;
  gunakan dengan risiko sendiri. Lihat [SECURITY.md](../SECURITY.md).

## Atribusi

Berbasis Muse Switcher oleh lucaisgrowing, lisensi MIT. Lihat
[NOTICE](../NOTICE) untuk rincian atribusi.
