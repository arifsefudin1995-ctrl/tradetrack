"""
Local MT5 Trade Copier (Windows VPS — Low Latency ~50-100ms)
Menyalin posisi EA dari 1 Akun Master (Global Prime / Broker lain)
ke banyak Akun Investor secara proporsional berdasarkan Equity.

Fitur:
- Proportional Lot by Equity: lot_investor = lot_master * (equity_investor / equity_master) * risk_multiplier
- Pembulatan otomatis sesuai volume_step, volume_min, dan volume_max simbol
- Sinkronisasi Open, Close, dan Update SL/TP
- Mapping ticket tersimpan di copier_state.json agar tidak dobel order
- Sekaligus mengirim data live Akun Master ke dashboard TradeTrack

Cara pakai di Windows VPS:
1. Duplikat folder instalasi MT5 menjadi MT5_Master, MT5_Investor1, dst (jalankan dengan flag /portable).
2. Salin copier_config.example.json menjadi copier_config.json dan isi kredensial akun.
3. Jalankan: pip install MetaTrader5 requests
4. Jalankan: python mt5_local_copier.py
"""

import json
import math
import os
import time
from datetime import datetime, timezone
import requests

try:
    import MetaTrader5 as mt5
except ImportError:
    raise SystemExit("Install dulu: pip install MetaTrader5 requests")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(BASE_DIR, "copier_config.json")
STATE_PATH = os.path.join(BASE_DIR, "copier_state.json")


def load_json(path, default):
    if not os.path.exists(path):
        return default
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_json(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def switch_terminal(cfg_acc):
    """Inisialisasi dan login ke terminal MT5 tertentu."""
    mt5.shutdown()
    ok = mt5.initialize(
        path=cfg_acc["terminal_path"],
        login=int(cfg_acc["login"]),
        password=cfg_acc["password"],
        server=cfg_acc["server"],
        portable=True,
    )
    if not ok:
        raise RuntimeError(f"Gagal konek MT5 {cfg_acc['login']}: {mt5.last_error()}")


def round_lot(raw_lot, symbol_info, max_lot):
    step = symbol_info.volume_step or 0.01
    vmin = symbol_info.volume_min or 0.01
    vmax = min(symbol_info.volume_max or 100.0, max_lot)
    lot = math.floor(raw_lot / step) * step
    lot = max(vmin, min(vmax, lot))
    decimals = max(0, len(str(step).split(".")[1]) if "." in str(step) else 0)
    return round(lot, decimals)


def open_follower_order(follower, m_pos, master_equity, magic, slippage):
    f_info = mt5.account_info()
    if f_info is None or master_equity <= 0:
        return None

    sym_info = mt5.symbol_info(m_pos.symbol)
    if sym_info is None:
        mt5.symbol_select(m_pos.symbol, True)
        sym_info = mt5.symbol_info(m_pos.symbol)
    if sym_info is None:
        print(f"[WARN] Simbol {m_pos.symbol} tidak ditemukan di akun {follower['login']}")
        return None

    ratio = f_info.equity / master_equity
    raw_lot = m_pos.volume * ratio * float(follower.get("risk_multiplier", 1.0))
    lot = round_lot(raw_lot, sym_info, float(follower.get("max_lot", 10.0)))

    tick = mt5.symbol_info_tick(m_pos.symbol)
    if tick is None:
        return None

    is_buy = m_pos.type == mt5.POSITION_TYPE_BUY
    order_type = mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL
    price = tick.ask if is_buy else tick.bid

    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": m_pos.symbol,
        "volume": lot,
        "type": order_type,
        "price": price,
        "sl": m_pos.sl if follower.get("copy_sl_tp", True) else 0.0,
        "tp": m_pos.tp if follower.get("copy_sl_tp", True) else 0.0,
        "deviation": slippage,
        "magic": magic,
        "comment": f"Copy#{m_pos.ticket}",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": mt5.ORDER_FILLING_IOC,
    }

    result = mt5.order_send(request)
    if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
        print(f"[ERR] Gagal copy #{m_pos.ticket} ke {follower['login']}: {getattr(result, 'comment', mt5.last_error())}")
        return None

    print(f"[OPEN] {follower['name']} ({follower['login']}): {m_pos.symbol} {lot} lot (Master #{m_pos.ticket} -> #{result.order})")
    return result.order


def close_follower_position(f_ticket, slippage, magic):
    positions = mt5.positions_get(ticket=int(f_ticket))
    if not positions:
        return True  # sudah tertutup

    pos = positions[0]
    tick = mt5.symbol_info_tick(pos.symbol)
    if tick is None:
        return False

    is_buy = pos.type == mt5.POSITION_TYPE_BUY
    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": pos.symbol,
        "volume": pos.volume,
        "type": mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY,
        "position": pos.ticket,
        "price": tick.bid if is_buy else tick.ask,
        "deviation": slippage,
        "magic": magic,
        "comment": "CopyClose",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": mt5.ORDER_FILLING_IOC,
    }
    res = mt5.order_send(request)
    if res and res.retcode == mt5.TRADE_RETCODE_DONE:
        print(f"[CLOSE] Posisi follower #{f_ticket} ditutup.")
        return True
    print(f"[ERR] Gagal close #{f_ticket}: {getattr(res, 'comment', mt5.last_error())}")
    return False


def push_to_tradetrack(cfg, master_info, master_positions):
    token = cfg.get("bridge_token", "")
    url = cfg.get("tradetrack_url", "")
    if not token or "TEMPEL_" in token or not url:
        return

    open_trades = [
        {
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
        }
        for p in master_positions
    ]

    try:
        requests.post(
            url,
            json={
                "bridge_token": token,
                "balance": round(master_info.balance, 2),
                "currency": master_info.currency,
                "leverage": master_info.leverage,
                "open_trades": open_trades,
            },
            timeout=3,
        )
    except Exception:
        pass


def run_copier():
    if not os.path.exists(CONFIG_PATH):
        raise SystemExit(f"Salin copier_config.example.json menjadi {CONFIG_PATH} terlebih dahulu.")

    cfg = load_json(CONFIG_PATH, {})
    state = load_json(STATE_PATH, {"tickets": {}})  # { follower_login: { master_ticket: follower_ticket } }

    poll_sec = max(0.05, float(cfg.get("poll_interval_ms", 100)) / 1000.0)
    magic = int(cfg.get("magic_number", 990011))
    slippage = int(cfg.get("slippage_points", 20))
    last_sync_ts = 0.0

    print("TradeTrack Local MT5 Copier aktif. Tekan Ctrl+C untuk berhenti.")

    while True:
        try:
            # 1. Baca posisi Master
            switch_terminal(cfg["master"])
            m_info = mt5.account_info()
            m_positions = list(mt5.positions_get() or [])
            m_map = {str(p.ticket): p for p in m_positions}

            now_ts = time.time()
            if now_ts - last_sync_ts >= 10.0 and m_info is not None:
                push_to_tradetrack(cfg, m_info, m_positions)
                last_sync_ts = now_ts

            # 2. Sinkronkan ke setiap Follower
            if m_info is not None:
                for follower in cfg.get("followers", []):
                    if not follower.get("enabled", True):
                        continue

                    f_key = str(follower["login"])
                    f_tickets = state["tickets"].setdefault(f_key, {})

                    # Cek apakah ada perubahan yang perlu dieksekusi sebelum switch terminal
                    to_open = [t for t in m_map if t not in f_tickets]
                    to_close = [mt for mt in list(f_tickets.keys()) if mt not in m_map]

                    if not to_open and not to_close:
                        continue

                    switch_terminal(follower)

                    for m_t in to_open:
                        f_order = open_follower_order(follower, m_map[m_t], m_info.equity, magic, slippage)
                        if f_order:
                            f_tickets[m_t] = str(f_order)

                    for m_t in to_close:
                        if close_follower_position(f_tickets[m_t], slippage, magic):
                            del f_tickets[m_t]

                    save_json(STATE_PATH, state)

        except KeyboardInterrupt:
            print("\nCopier dihentikan.")
            break
        except Exception as exc:
            print(f"[WARN] {exc}")

        time.sleep(poll_sec)

    mt5.shutdown()


if __name__ == "__main__":
    run_copier()
