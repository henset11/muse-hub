# Muse Hub — Lokalisasi Bahasa Indonesia

Zip ini berisi HANYA file yang berubah untuk lokalisasi Bahasa Indonesia,
dengan struktur folder yang sama seperti repo `henset11/muse-hub`.

## Cara pakai

1. Ekstrak zip ini.
2. Unggah semua file ke repo `henset11/muse-hub` dengan mempertahankan
   path foldernya (mis. `src/renderer/main.ts` tetap di folder `src/renderer/`),
   menimpa file lama. Cara lain: salin menimpa clone lokal kamu lalu push.
3. Jalankan lagi workflow **Build Windows Client** di tab Actions.
   (Untuk release: terbitkan Release tag `v1.7.5` dulu, lalu Run workflow
   dengan `release_tag` = `v1.7.5`.)
4. Unduh artifact/installer baru dan install menimpa versi lama.

## Catatan penting

- `.github/workflows/build-windows.yml` SENGAJA ikut disertakan: isinya
  sudah memakai actions/checkout@v5, setup-node@v5, upload-artifact@v6
  (perbaikan warning Node 20), sedangkan di GitHub masih versi v4.
  Unggah file ini juga agar warning hilang. Catatan: GitHub tidak
  mengizinkan unggah file workflow lewat drag-and-drop di beberapa
  kondisi; kalau ditolak, edit 3 baris `uses:` itu manual di editor web.
- `docs/mobile/index.html` dan `docs/mobile/assets/index-*.js` adalah
  hasil build UI mobile (Koneksi Ponsel) agar GitHub Pages ikut berbahasa
  Indonesia. File asset lama di `docs/mobile/assets/` boleh dihapus.
- Bahasa default sekarang Bahasa Indonesia pada pemasangan pertama.
  Bisa diganti di Pengaturan → Bahasa Antarmuka
  (Bahasa Indonesia / English / 简体中文 / Otomatis).
- Data lama yang sudah tersimpan (nama plugin/skill bawaan, alias akun)
  tidak diubah otomatis; hanya default baru yang berbahasa Indonesia.
- Aplikasi macOS (Swift) belum dilokalisasi; fokus rilis ini Windows.
