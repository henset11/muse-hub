# Muse Hub v1.1.0

Rilis fitur: **Mode Proyek / Workspace** — tombol pintas sekali klik
untuk berpindah konteks antar-proyek.

## Yang baru

- **Workspace per proyek.** Simpan kombinasi akun Muse, grup chat,
  halaman tujuan, preset skill, pilihan prompt cepat, tautan & folder
  proyek, ikon, dan catatan sebagai satu workspace, misalnya
  "KelasPaham", "Kota Belajar", atau "Logo". Daftar workspace tampil
  di sidebar dengan ikon dan ringkasan (akun · grup · jumlah skill ·
  kuota), terurut dari yang terakhir dipakai, dilengkapi teks
  penjelasan singkat cara pakainya.
- **Simpan tampilan saat ini.** Satu tombol membuat workspace dari
  akun aktif, grup aktif, halaman yang sedang dibuka, dan skill global
  yang sedang aktif; nama disarankan otomatis dan bisa diubah sebelum
  disimpan.
- **Buat dan ubah manual.** Semua isi workspace bisa diatur lewat
  formulir, termasuk memilih ikon dari daftar yang disediakan.
- **Preset skill.** Bila sakelar "Terapkan preset skill saat aktivasi"
  menyala, membuka workspace mengaktifkan skill global terpilih dan
  menonaktifkan skill global lain (skill khusus obrolan grup tidak
  disentuh). Bila mati, skill tidak diubah sama sekali.
- **Prompt cepat per proyek.** Bila prompt cepat dipilih di workspace,
  hanya prompt itu yang tampil sebagai chip saat workspace aktif;
  kosong berarti semua tampil seperti biasa.
- **Tautan & folder proyek.** Isi tautan (mis. repo GitHub) dan/atau
  folder proyek lokal; tombol kecil di baris workspace membukanya di
  browser bawaan / Explorer / Finder. Tombol ini tidak mengaktifkan
  workspace.
- **Aktivasi sekali klik atau shortcut.** Membuka workspace akan
  berpindah ke akun dan grup tujuannya, menerapkan preset skill bila
  dinyalakan, lalu membuka halaman tujuannya. Shortcut
  Ctrl+Alt+1–9 (macOS Cmd+Option+1–9) membuka workspace sesuai urutan
  tampilan. Bila akun, grup, atau skillnya sudah dihapus, langkah itu
  dilewati dengan pemberitahuan jelas — workspace-nya tidak ikut
  terhapus.
- **Tersimpan aman.** Workspace ikut tersimpan di penyimpanan lokal
  terenkripsi, ikut dalam backup terenkripsi `.musebackup`, dan ikut
  ter-merge saat impor backup / sinkronisasi WebDAV, sama seperti
  koleksi lain. Data lama tanpa workspace tetap terbaca seperti biasa.

## Juga baru di v1.1.0

- **Notifikasi Windows + badge belum-dibaca.** Saat balasan akun selesai
  atau menunggu persetujuan di latar, Windows menampilkan toast; klik
  toast membuka akun itu. Jumlah balasan selesai yang belum dilihat
  tampil sebagai badge di kartu akun dan ikon taskbar (macOS: Dock),
  dan tiap akun bisa dibisukan notifikasinya sendiri.
- **Urutan akun mengikuti aktivitas.** Pilihan urutan manual atau
  aktivitas terbaru di sidebar akun (akun tersemat tetap di atas),
  lengkap dengan status sekilas: sedang menjawab, menunggu otorisasi,
  perlu login, atau diam.
- **Peringatan kuota proaktif.** Notifikasi saat kuota mingguan akun
  mencapai 80% dan 90%, masing-masing sekali per siklus; kliknya
  pindah ke akun dengan kuota terlonggar.
- **Ikatan percakapan grup terlihat.** Di halaman grup, status terikat
  atau belum per akun anggota tampil, dan tombol "Mulai ruang baru"
  mengosongkan ikatan itu saja (riwayat grup tetap) agar kiriman
  berikutnya membuka percakapan segar di tiap akun.

## Keamanan & batasan yang disengaja

- Aktivasi workspace **tidak pernah menjalankan apa pun**: tidak ada
  CLI lokal, prompt, atau file yang dijalankan, dan folder kerja agent
  CLI tidak diubah. Satu-satunya perubahan state di luar tampilan
  adalah preset skill, dan itu pun hanya bila kamu menyalakannya.
  Gerbang konfirmasi CLI grup tetap berlaku penuh.
- **Tautan proyek hanya http/https.** Skema lain (mis. `file:` atau
  `javascript:`) ditolak saat disimpan dan divalidasi ulang saat
  dibuka, termasuk untuk workspace hasil impor backup. Nilai yang
  dibuka selalu dibaca dari penyimpanan aplikasi berdasarkan id
  workspace, bukan dari tampilan.
- **Folder proyek hanya dibuka bila direktorinya benar-benar ada**,
  di Explorer/Finder tanpa shell dan tanpa menjalankan file apa pun,
  dan hanya atas klik tombolnya.
- Ikon workspace dibatasi daftar emoji yang disediakan, sehingga data
  impor tidak bisa menyuntikkan teks panjang ke tampilan.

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
