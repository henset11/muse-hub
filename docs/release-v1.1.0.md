# Muse Hub v1.1.0

Rilis fitur: **Mode Proyek / Workspace** — preset sekali klik untuk
berpindah konteks antar-proyek.

## Yang baru

- **Workspace per proyek.** Simpan kombinasi akun Muse, grup chat,
  halaman tujuan, dan catatan sebagai satu workspace, misalnya
  "KelasPaham", "Kota Belajar", atau "Logo". Daftar workspace tampil
  di sidebar, terurut dari yang terakhir dipakai.
- **Simpan tampilan saat ini.** Satu tombol membuat workspace dari
  akun aktif, grup aktif, dan halaman yang sedang dibuka; nama
  disarankan otomatis dan bisa diubah sebelum disimpan.
- **Buat dan ubah manual.** Nama, akun (boleh tidak ada), grup (boleh
  tidak ada), halaman tujuan, dan catatan bisa diatur lewat formulir.
- **Aktivasi sekali klik.** Membuka workspace akan berpindah ke akun
  dan grup tujuannya lalu membuka halaman tujuannya. Bila akun atau
  grupnya sudah dihapus, langkah itu dilewati dengan pemberitahuan
  jelas — workspace-nya tidak ikut terhapus.
- **Tersimpan aman.** Workspace ikut tersimpan di penyimpanan lokal
  terenkripsi, ikut dalam backup terenkripsi `.musebackup`, dan ikut
  ter-merge saat impor backup / sinkronisasi WebDAV, sama seperti
  koleksi lain. Data lama tanpa workspace tetap terbaca seperti biasa.

## Batasan yang disengaja

- Aktivasi workspace **hanya berpindah tampilan**. Ia tidak
  menjalankan CLI lokal, tidak mengirim prompt, dan tidak mengubah
  skill yang aktif atau folder kerja agent CLI. Preset skill/folder
  CLI per workspace adalah rencana lanjutan, belum ada di rilis ini,
  agar berpindah workspace tidak pernah mengejutkan atau menjalankan
  apa pun tanpa perintah eksplisit darimu. Gerbang konfirmasi CLI
  grup tetap berlaku penuh.

## Cara memasang

- **Dari v1.0.5/v1.0.6:** pembaruan ini ditawarkan lewat updater di
  dalam aplikasi setelah rilis diterbitkan. Updater hanya memasang
  berkas yang checksum `.sha256`-nya cocok; bila checksum tidak ada
  atau tidak cocok, pembaruan ditolak.
- **Windows (pasang manual):** unduh
  `Muse-Hub-1.1.0-Windows-x64-setup.exe` beserta
  `Muse-Hub-1.1.0-Windows-x64-setup.exe.sha256`, lalu jalankan installer.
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
