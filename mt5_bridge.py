"""
MT5 Read-Only Bridge Connector (Windows)
Menghubungkan akun MetaTrader 5 menggunakan Nomor Akun, Investor Password, dan Server Broker,
lalu mengirim data ke dashboard web (http://localhost:3456/api/bridge/sync).

Persyaratan:
1. Windows dengan aplikasi MetaTrader 5 terinstal.
2. Python 3.10+ dengan library:
   pip install MetaTrader5 requests
"""

import os
import time
from datetime import datetime, timedelta, timezone
import requests

try:
    import MetaTrader5 as mt5
except ImportError:
    raise SystemExit("Install dulu: pip install MetaTrader5 requests")

# --- KONFIGURASI (Otomatis membaca dari env jika dijalankan dari web, atau isi manual) ---
ACCOUNT_NUMBER = int(os.environ.get("MT5_ACCOUNT", "50129481"))
INVESTOR_PASSWORD = os.environ.get("MT5_PASSWORD", "InvestorPasswordAnda")
BROKER_SERVER = os.environ.get("MT5_SERVER", "GlobalPrime-Trade")
BRIDGE_TOKEN = os.environ.get("BRIDGE_TOKEN", "TEMPEL_BRIDGE_TOKEN_DARI_WEB")
SERVER_URL = os.environ.get("TRADETRACK_URL", "http://localhost:3456/api/bridge/sync")
SYNC_INTERVAL_SEC = int(os.environ.get("SYNC_INTERVAL_SEC", "15"))


def detect_terminal_path(server_name):
    candidates = [
        ("globalprime", r"C:\Program Files\Global Prime MetaTrader 5 Terminal\terminal64.exe"),
        ("vantage", r"C:\Program Files\Vantage Markets MT5 Terminal\terminal64.exe"),
        ("fpmarkets", r"C:\Program Files\FP Markets MT5 Terminal\terminal64.exe"),
        ("valetax", r"C:\Program Files\Valetax International MT5 Terminal\terminal64.exe"),
        ("headway", r"C:\Program Files\Headway MT5 Terminal\terminal64.exe"),
        ("default", r"C:\Program Files\MetaTrader 5\terminal64.exe"),
    ]
    s = server_name.lower()
    for key, p in candidates:
        if key in s and os.path.exists(p):
            return p
    for _, p in candidates:
        if os.path.exists(p):
            return p
    return None


def connect_mt5():
    term_path = os.environ.get("MT5_TERMINAL_PATH") or detect_terminal_path(BROKER_SERVER)
    kwargs = {
        "login": ACCOUNT_NUMBER,
        "password": INVESTOR_PASSWORD,
        "server": BROKER_SERVER,
    }
    if term_path:
        kwargs["path"] = term_path
    if not mt5.initialize(**kwargs):
        raise RuntimeError(f"Gagal initialize MT5: {mt5.last_error()}")
    print(f"[OK] Terhubung ke akun {ACCOUNT_NUMBER} @ {BROKER_SERVER} (Read-Only)")


def fetch_and_push():
    info = mt5.account_info()
    if info is None:
        raise RuntimeError("Gagal mengambil account_info()")

    # Ambil posisi yang sedang terbuka
    positions = mt5.positions_get() or []
    open_trades = []
    for p in positions:
        open_trades.append({
            "ticket": str(p.ticket),
            "symbol": p.symbol,
            "type": "BUY" if p.type == mt5.POSITION_TYPE_BUY else "SELL",
            "lots": round(p.volume, 2),
            "open_price": p.price_open,
            "current_price": p.price_current,
            "sl": p.sl,
            "tp": p.tp,
            "swap": round(p.swap, 2),
            "profit": round(p.profit, 2),
            "open_time": datetime.fromtimestamp(p.time, tz=timezone.utc).isoformat(),
        })

    # Ambil riwayat transaksi 180 hari terakhir
    utc_to = datetime.now(timezone.utc) + timedelta(days=1)
    utc_from = utc_to - timedelta(days=180)
    deals = mt5.history_deals_get(utc_from, utc_to) or []

    history = []
    for d in deals:
        # Hanya ambil deal penutupan posisi (entry == DEAL_ENTRY_OUT)
        if d.entry == mt5.DEAL_ENTRY_OUT and d.symbol:
            ts = datetime.fromtimestamp(d.time, tz=timezone.utc).isoformat()
            history.append({
                "ticket": str(d.ticket),
                "symbol": d.symbol,
                "type": "BUY" if d.type == mt5.DEAL_TYPE_SELL else "SELL",
                "lots": round(d.volume, 2),
                "open_price": d.price,
                "close_price": d.price,
                "sl": 0,
                "tp": 0,
                "swap": round(d.swap, 2),
                "commission": round(d.commission, 2),
                "profit": round(d.profit + d.swap + d.commission, 2),
                "open_time": ts,
                "close_time": ts,
            })

    realized_sum = sum(h["profit"] for h in history)
    initial_balance = round(info.balance - realized_sum, 2)

    payload = {
        "bridge_token": BRIDGE_TOKEN,
        "initial_balance": initial_balance,
        "balance": round(info.balance, 2),
        "currency": info.currency,
        "leverage": info.leverage,
        "open_trades": open_trades,
        "history": history,
    }

    resp = requests.post(SERVER_URL, json=payload, timeout=10)
    resp.raise_for_status()
    print(f"[SYNC] Balance: {info.balance} {info.currency} | Open: {len(open_trades)} | History: {len(history)}")


if __name__ == "__main__":
    connect_mt5()
    while True:
        try:
            fetch_and_push()
        except Exception as exc:
            print(f"[WARN] Gagal sync: {exc}")
        time.sleep(SYNC_INTERVAL_SEC)
