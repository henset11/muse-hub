# Daftar Adopsi Fitur dari andikachr/muse-hub

Hasil audit statis `andikachr/muse-hub` commit `d55e97e` (v2.0.0), 15 Desember 2026,
dibandingkan dengan Muse Hub `henset11/muse-hub` main `f7cad0f` (v1.1.0 belum dirilis).

**Aturan adopsi:** repo sumber tidak memiliki lisensi, jadi yang diadopsi hanya
*idenya*. Semua implementasi ditulis ulang sendiri; jangan menyalin kode, teks,
atau aset dari repo tersebut.

## Prioritas 1 — langsung terasa, usaha kecil–sedang

**Status: item 1–4 selesai di main (belum dirilis, versi tetap v1.1.0).**
Implementasi ditulis ulang sendiri (bukan salinan kode repo sumber):
status ikatan thread per anggota + tombol "Mulai ruang baru" (reset ikatan
saja, riwayat grup tetap), toast Windows WinRT + badge taskbar/Dock +
belum-dibaca per akun + bisukan notifikasi per akun, urutan akun
manual/aktivitas terbaru dengan status sekilas, dan peringatan kuota
80%/90% sekali per siklus. Commit: `__COMMIT_PRIORITAS_1__`.
Verifikasi akhir (toast klik-akun, badge taskbar) menunggu build Windows
pengguna dari main.

1. **UI ikatan thread grup + tombol "Mulai ruang baru"**
   - Di sana: tiap akun punya satu percakapan khusus ruang; membersihkan riwayat
     ruang juga mengosongkan penanda thread, jadi kiriman berikutnya membuka
     percakapan segar di tiap akun.
   - Di sini: ikatan thread per anggota sudah masuk di `f7cad0f`, tapi belum ada
     cara melihat/me-reset ikatan itu dari UI. Tambahkan status ikatan per anggota
     dan tombol reset per grup. Ini juga alat uji untuk verifikasi bridge baru.

2. **Notifikasi Windows yang benar-benar jalan + badge taskbar + belum-dibaca per akun**
   - Di sana: toast Windows saat balasan akun selesai, penghitung belum dibaca
     per akun, badge angka di taskbar, klik notifikasi melompat ke akun itu,
     dan tombol bisukan notifikasi per akun.
   - Di sini: pengaturan notifikasi desktop sudah ada dan macOS sudah
     mengimplementasikannya, tetapi Windows baru menyimpan pengaturannya saja.
     Lengkapi jalur Windows (toast + overlay badge), tambah hitungan belum
     dibaca per akun dan mute per akun.

3. **Urutan akun mengikuti aktivitas + status sekilas di sidebar**
   - Di sana: daftar akun naik sendiri mengikuti aktivitas terbaru, dengan
     status sedang menjawab / selesai / perlu login.
   - Di sini: pin dan pencarian akun sudah ada; tambahkan opsi urut aktivitas
     (pin tetap di atas) dan indikator status ringkas per akun.

4. **Peringatan kuota proaktif**
   - Di sana: peringatan saat kuota menipis (bar oranye ≥80% dan toast,
     sekali per siklus agar tidak mengganggu).
   - Di sini: bar kuota dan tombol "Kuota Terbesar" sudah ada; tambahkan
     notifikasi ambang 80%/90% sekali per siklus mingguan, dengan tombol
     aksi pindah ke akun longgar.

## Prioritas 2 — berguna, usaha sedang

5. **Broadcast tanpa grup**
   - Kirim satu pesan ke chat *baru* di tiap akun terpilih (bukan ke grup),
     sekuensial, dengan progres, laporan berhasil/gagal per akun, dan batal
     kooperatif. Berguna untuk brief yang sama ke banyak akun tanpa membuat grup.
   - Catatan: ini otomasi pengiriman; perlakukan sama seperti grup (konfirmasi
     jelas, tidak ada pengiriman diam-diam).

6. **Ekspor riwayat grup ke Markdown + cari pesan di grup**
   - Di sini ekspor percakapan Muse saat ini sudah ada; yang belum adalah
     ekspor timeline grup (termasuk label estafet) dan pencarian teks di dalamnya.

7. **Label peran/divisi + warna aksen per akun**
   - Label bebas (mis. "KelasPaham", "Logo") dan warna aksen yang tampil di
     sidebar dan gelembung grup. Murah, membantu membedakan banyak akun.
     Simpan di store terenkripsi seperti data akun lain.

8. **Riwayat aktivitas 7 hari**
   - Grafik kecil aktivitas balasan per akun per hari di beranda/info akun.
     Hanya hitungan agregat lokal, tanpa isi pesan.

9. **Diagnostik kuota yang aman dibagikan**
   - Panel/log diagnostik saat pembacaan kuota gagal, dengan redaksi otomatis
     (tanpa cookie, token, atau isi chat) supaya bisa dilampirkan ke laporan bug.
     Di sana diagnostiknya menyimpan potongan teks halaman mentah — jangan tiru
     bagian itu; versi kita wajib teredaksi.

## Prioritas 3 — proyek besar, putuskan terpisah

10. **Aplikasi Android multi-akun**
    - Keunggulan terbesar repo itu: APK dengan slot akun terpisah proses,
      ruang obrolan, dan notifikasi. Di sini baru ada relay HP (PWA + Worker).
    - Ini proyek tersendiri (signing key resmi, bukan keystore debug; izin
      minim; tanpa server pihak ketiga). Jangan mulai sebelum v1.1.0 rilis
      dan bridge grup terverifikasi di Windows.

## Sudah ada di Muse Hub kita — tidak perlu diadopsi

- Pin akun, pencarian/filter akun, manajer unduhan, bar kuota di kartu akun,
  notifikasi desktop (macOS), warm pool webview dengan reserve anggota grup,
  ekspor percakapan Markdown, mode gelap, avatar kustom.

## Jangan diadopsi

- Panel MCP Hub dan server `gege-mcp-hub.gegemail.workers.dev` (fitur internal
  kantor developernya; key disimpan JSON polos di sana).
- Papan Kerja / Stok Konten / hub-sync (data internal kantor mereka).
- Cek update otomatis berkala yang menyala secara default, rilis manual tanpa
  CI/checksum, APK bertanda tangan keystore debug.
- Navigasi tab akun tanpa batas domain (risiko phishing di dalam aplikasi).
- "Bangunkan Semua" versi mereka (hanya membanjiri notifikasi; nilai rendah).

## Urutan pengerjaan yang disarankan

1. Build Windows dari main (release_tag kosong), uji Workspace, bridge
   grup (termasuk ikatan thread + tombol Mulai ruang baru), toast/badge/
   unread/mute, urutan aktivitas, dan peringatan kuota, lalu tag v1.1.0.
2. ~~Paket kecil berikutnya: item 1–4~~ — selesai di main, lihat status di atas.
3. Paket berikutnya: item 5–7 bila broadcast memang dibutuhkan.
4. Android (item 10) hanya bila relay HP terbukti kurang.
