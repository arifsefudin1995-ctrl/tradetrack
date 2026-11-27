# TradeTrack — Pemantau Akun Trading Ala Myfxbook & MQL5

Aplikasi web pemantau akun trading (*Read-Only*) dengan input **Nomor Akun, Investor Password, dan Server Broker**.

## Cara Menjalankan
1. Buka terminal di folder ini (`C:\Users\ARIF\.gemini\antigravity\scratch\trading-monitor`).
2. Jalankan server:
   ```bash
   node server.js
   ```
3. Buka browser dan akses: **http://localhost:3456**

## Mode Koneksi Akun
1. **Demo Simulasi:** Langsung menghasilkan data riwayat transaksi, kurva equity, drawdown, heatmap bulanan, dan open posisi aktif saat Anda memasukkan Nomor Akun + Investor Password + Server Broker.
2. **MT5 Live Bridge (`connectors/mt5_bridge.py`):**
   - Setelah menambah akun di web dengan mode **MT5 Live Bridge**, salin **Bridge Token** yang muncul di bilah status.
   - Instal Python & library di Windows yang terpasang MetaTrader 5:
     ```bash
     pip install MetaTrader5 requests
     ```
   - Isi `ACCOUNT_NUMBER`, `INVESTOR_PASSWORD`, `BROKER_SERVER`, dan `BRIDGE_TOKEN` di `connectors/mt5_bridge.py`, lalu jalankan `python connectors/mt5_bridge.py`.

## 3. Local MT5 Trade Copier (`connectors/mt5_local_copier.py`)
Untuk menyalin order dari **1 Akun Master EA** (mis. Global Prime) ke banyak akun investor di 1 VPS Windows dengan *delay* minimal (`~50-100ms`) dan lot proporsional berdasarkan *Equity*:

1. Siapkan folder MT5 terpisah untuk Master dan masing-masing Investor (mis. `C:\MT5_Master`, `C:\MT5_Investor1`) dan jalankan masing-masing dengan mode `/portable`.
2. Salin `connectors/copier_config.example.json` menjadi `connectors/copier_config.json`, lalu isi kredensial Master, Investor, dan `bridge_token` TradeTrack.
3. Instal library di VPS Windows:
   ```bash
   pip install MetaTrader5 requests
   ```
4. Jalankan copier:
   ```bash
   python connectors/mt5_local_copier.py
   ```

## 4. Deploy Online & Install di HP (Android / iPhone)
Proyek ini sudah dilengkapi `render.yaml`, `manifest.json`, dan `sw.js` agar bisa langsung di-online-kan dan di-install di HP:

1. **Upload ke GitHub:** Buat repository baru di GitHub dan upload seluruh folder `trading-monitor` (file `data/accounts.json` otomatis diabaikan oleh `.gitignore`).
2. **Deploy Gratis di Render.com:**
   - Masuk ke **dashboard.render.com** → **New +** → **Web Service** (atau **Blueprint**).
   - Hubungkan repository GitHub Anda (`Start Command: node server.js`).
   - Setelah selesai, Anda akan mendapat link HTTPS (contoh: `https://tradetrack-monitor.onrender.com`).
3. **Install di HP (PWA):**
   - **Android (Chrome):** Buka link HTTPS tersebut → ketuk **`⋮`** → pilih **"Install app" / "Tambahkan ke layar utama"**.
   - **iPhone (Safari):** Buka link tersebut → ketuk **Share (`↑`)** → pilih **"Add to Home Screen"**.
   - Jika ingin file **`.apk`** mentah untuk dibagikan, masukkan link HTTPS tersebut ke **pwabuilder.com** lalu klik *Package for Store / Android*.
