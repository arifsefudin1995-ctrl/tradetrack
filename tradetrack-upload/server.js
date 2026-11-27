import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const activeBridges = new Map();

function findPythonExe() {
  const localPy = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'python.exe');
  if (fs.existsSync(localPy)) return localPy;
  return 'python';
}

function tryLaunchMt5Bridge(acc, investorPassword) {
  return new Promise((resolve) => {
    const pyExe = findPythonExe();
    execFile(pyExe, ['-c', 'import MetaTrader5, requests'], (err) => {
      if (err) {
        return resolve({
          started: false,
          hint: 'Python atau library MetaTrader5 belum terinstal di komputer ini. Untuk sinkronisasi MT5 otomatis, instal Python 3.10+, jalankan "pip install MetaTrader5 requests", dan pastikan aplikasi MetaTrader 5 terinstal.',
        });
      }

      if (activeBridges.has(acc.id)) {
        try { activeBridges.get(acc.id).kill(); } catch {}
      }

      const child = spawn(pyExe, [path.join(__dirname, 'connectors', 'mt5_bridge.py')], {
        env: {
          ...process.env,
          MT5_ACCOUNT: String(acc.account_number),
          MT5_PASSWORD: String(investorPassword),
          MT5_SERVER: String(acc.broker_server),
          BRIDGE_TOKEN: String(acc.bridge_token),
          TRADETRACK_URL: `http://localhost:${PORT}/api/bridge/sync`,
        },
        stdio: 'ignore',
        detached: false,
      });

      activeBridges.set(acc.id, child);
      child.on('exit', () => activeBridges.delete(acc.id));

      return resolve({
        started: true,
        hint: 'Bridge MT5 otomatis dijalankan! Data akan masuk dalam beberapa detik jika kredensial MT5 valid.',
      });
    });
  });
}

const PORT = Number(process.env.PORT) || 3456;
const SERVER_METAAPI_TOKEN = String(process.env.METAAPI_TOKEN || '').trim();
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'accounts.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Simple JSON Persistence
// ---------------------------------------------------------------------------
function loadStore() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = createSeedStore();
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function saveStore(store) {
  fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2));
}

// ---------------------------------------------------------------------------
// Realistic Demo Account Generator (Myfxbook / MQL5 style)
// ---------------------------------------------------------------------------
function generateDemoData(accountNumber, brokerServer, initialBalance = 10000) {
  // Deterministic pseudo-random generator seeded by accountNumber
  let seed = 0;
  const str = String(accountNumber || '50129481');
  for (let i = 0; i < str.length; i++) {
    seed = (seed * 31 + str.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const symbols = ['XAUUSD', 'EURUSD', 'GBPUSD', 'BTCUSD', 'USDJPY'];
  const history = [];
  let balance = initialBalance;
  const now = new Date();
  const startDate = new Date(now.getFullYear(), now.getMonth() - 5, 1);

  let ticket = 1045000;
  const totalDays = Math.floor((now - startDate) / (1000 * 60 * 60 * 24));

  for (let d = 0; d <= totalDays; d++) {
    const dayDate = new Date(startDate.getTime() + d * 86400000);
    const dow = dayDate.getDay();
    if (dow === 0 || dow === 6) continue; // skip weekends

    const tradesToday = rand() > 0.35 ? (rand() > 0.7 ? 2 : 1) : 0;
    for (let t = 0; t < tradesToday; t++) {
      ticket += 1;
      const symbol = symbols[Math.floor(rand() * symbols.length)];
      const type = rand() > 0.48 ? 'BUY' : 'SELL';
      const lots = Number((0.05 + rand() * 0.25).toFixed(2));
      const isWin = rand() < 0.63;

      // Risk ~1% of balance, Reward ~1.8%
      const riskAmount = balance * 0.01;
      const rawProfit = isWin
        ? riskAmount * (1.2 + rand() * 1.4)
        : -riskAmount * (0.7 + rand() * 0.4);
      const swap = Number((-(rand() * 2.5)).toFixed(2));
      const commission = Number((-(lots * 7)).toFixed(2));
      const netProfit = Number((rawProfit + swap + commission).toFixed(2));

      const basePrice =
        symbol === 'XAUUSD' ? 2650 + rand() * 120 :
        symbol === 'BTCUSD' ? 88000 + rand() * 6000 :
        symbol === 'USDJPY' ? 148 + rand() * 6 :
        1.07 + rand() * 0.22;

      const delta = basePrice * (0.002 + rand() * 0.006);
      const openPrice = Number(basePrice.toFixed(symbol === 'USDJPY' ? 3 : symbol === 'XAUUSD' || symbol === 'BTCUSD' ? 2 : 5));
      const closeSign = (type === 'BUY' && isWin) || (type === 'SELL' && !isWin) ? 1 : -1;
      const closePrice = Number((openPrice + closeSign * delta).toFixed(symbol === 'USDJPY' ? 3 : symbol === 'XAUUSD' || symbol === 'BTCUSD' ? 2 : 5));

      const openTime = new Date(dayDate.getTime() + (8 + Math.floor(rand() * 8)) * 3600000);
      const closeTime = new Date(openTime.getTime() + (1 + Math.floor(rand() * 5)) * 3600000);

      balance = Number((balance + netProfit).toFixed(2));

      history.push({
        ticket: String(ticket),
        symbol,
        type,
        lots,
        open_price: openPrice,
        close_price: closePrice,
        sl: Number((openPrice - (type === 'BUY' ? 1 : -1) * delta).toFixed(symbol === 'USDJPY' ? 3 : symbol === 'XAUUSD' || symbol === 'BTCUSD' ? 2 : 5)),
        tp: Number((openPrice + (type === 'BUY' ? 1 : -1) * delta * 1.8).toFixed(symbol === 'USDJPY' ? 3 : symbol === 'XAUUSD' || symbol === 'BTCUSD' ? 2 : 5)),
        swap,
        commission,
        profit: netProfit,
        open_time: openTime.toISOString(),
        close_time: closeTime.toISOString(),
      });
    }
  }

  // Open positions
  const openTrades = [
    {
      ticket: String(ticket + 101),
      symbol: 'XAUUSD',
      type: 'BUY',
      lots: 0.15,
      open_price: 2718.4,
      current_price: 2729.8,
      sl: 2702.0,
      tp: 2745.0,
      swap: -1.4,
      profit: 171.0,
      open_time: new Date(now.getTime() - 3 * 3600000).toISOString(),
    },
    {
      ticket: String(ticket + 102),
      symbol: 'EURUSD',
      type: 'SELL',
      lots: 0.25,
      open_price: 1.0864,
      current_price: 1.0849,
      sl: 1.0905,
      tp: 1.0790,
      swap: 0.35,
      profit: 37.5,
      open_time: new Date(now.getTime() - 95 * 60000).toISOString(),
    },
  ];

  return {
    initial_balance: initialBalance,
    balance,
    currency: 'USD',
    leverage: '1:500',
    broker_server: brokerServer || 'Exness-MT5Real7',
    open_trades: openTrades,
    history,
  };
}

function createSeedStore() {
  const demo = generateDemoData('50129481', 'Exness-MT5Real7', 10000);
  return {
    accounts: [
      {
        id: 'acc-demo-1',
        name: 'Akun Utama (Demo Simulasi)',
        account_number: '50129481',
        investor_password_masked: '••••••••',
        broker_server: demo.broker_server,
        mode: 'demo',
        bridge_token: 'bridge-' + crypto.randomBytes(6).toString('hex'),
        status: 'Connected (Read-Only)',
        currency: demo.currency,
        leverage: demo.leverage,
        initial_balance: demo.initial_balance,
        balance: demo.balance,
        open_trades: demo.open_trades,
        history: demo.history,
        last_sync: new Date().toISOString(),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Analytics Engine (Myfxbook / MQL5 Metrics)
// ---------------------------------------------------------------------------
function computeAnalytics(account) {
  const history = [...(account.history || [])].sort(
    (a, b) => new Date(a.close_time) - new Date(b.close_time)
  );
  const openTrades = account.open_trades || [];
  const initialBalance = Number(account.initial_balance || 10000);

  let runningBalance = initialBalance;
  let peakBalance = initialBalance;
  let maxDrawdownPct = 0;

  let grossProfit = 0;
  let grossLoss = 0;
  let winCount = 0;
  let lossCount = 0;
  let bestTrade = 0;
  let worstTrade = 0;

  const equityCurve = [
    {
      date: history.length ? history[0].open_time.slice(0, 10) : new Date().toISOString().slice(0, 10),
      balance: initialBalance,
      equity: initialBalance,
      drawdown_pct: 0,
    },
  ];

  const monthlyMap = {};
  const symbolMap = {};
  const dailyMap = {};
  const weekdayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const weekdayMap = [1, 2, 3, 4, 5].map((d) => ({
    dow: d,
    day: weekdayNames[d],
    trades: 0,
    wins: 0,
    pnl: 0,
  }));
  const sessionMap = {
    Asia: { session: 'Asia (00-08 UTC)', trades: 0, wins: 0, pnl: 0 },
    London: { session: 'London (08-13 UTC)', trades: 0, wins: 0, pnl: 0 },
    NewYork: { session: 'New York (13-22 UTC)', trades: 0, wins: 0, pnl: 0 },
    Rollover: { session: 'Rollover (22-24 UTC)', trades: 0, wins: 0, pnl: 0 },
  };

  for (const trade of history) {
    const pnl = Number(trade.profit || 0);
    runningBalance = Number((runningBalance + pnl).toFixed(2));
    if (runningBalance > peakBalance) peakBalance = runningBalance;

    const dd = peakBalance > 0 ? ((peakBalance - runningBalance) / peakBalance) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    if (pnl >= 0) {
      grossProfit += pnl;
      winCount += 1;
      if (pnl > bestTrade) bestTrade = pnl;
    } else {
      grossLoss += Math.abs(pnl);
      lossCount += 1;
      if (pnl < worstTrade) worstTrade = pnl;
    }

    const dateStr = (trade.close_time || new Date().toISOString()).slice(0, 10);
    equityCurve.push({
      date: dateStr,
      balance: runningBalance,
      equity: runningBalance,
      drawdown_pct: Number((-dd).toFixed(2)),
    });

    // Monthly returns
    const dt = new Date(trade.close_time || Date.now());
    const year = dt.getFullYear();
    const monthIdx = dt.getMonth();
    if (!monthlyMap[year]) {
      monthlyMap[year] = { months: Array(12).fill(0), startBalance: runningBalance - pnl };
    }
    monthlyMap[year].months[monthIdx] += pnl;

    // Symbol breakdown
    const sym = trade.symbol || 'UNKNOWN';
    if (!symbolMap[sym]) {
      symbolMap[sym] = { symbol: sym, trades: 0, wins: 0, net_profit: 0, lots: 0 };
    }
    symbolMap[sym].trades += 1;
    if (pnl >= 0) symbolMap[sym].wins += 1;
    symbolMap[sym].net_profit += pnl;
    symbolMap[sym].lots += Number(trade.lots || 0);

    // Daily PnL calendar
    if (!dailyMap[dateStr]) {
      dailyMap[dateStr] = { date: dateStr, pnl: 0, trades: 0 };
    }
    dailyMap[dateStr].pnl = Number((dailyMap[dateStr].pnl + pnl).toFixed(2));
    dailyMap[dateStr].trades += 1;

    // Weekday stats (Mon-Fri)
    const dow = dt.getDay();
    const wd = weekdayMap.find((w) => w.dow === dow);
    if (wd) {
      wd.trades += 1;
      if (pnl >= 0) wd.wins += 1;
      wd.pnl = Number((wd.pnl + pnl).toFixed(2));
    }

    // Trading session stats (UTC hour of open_time)
    const openDt = new Date(trade.open_time || trade.close_time || Date.now());
    const hr = openDt.getUTCHours();
    const sKey = hr < 8 ? 'Asia' : hr < 13 ? 'London' : hr < 22 ? 'NewYork' : 'Rollover';
    sessionMap[sKey].trades += 1;
    if (pnl >= 0) sessionMap[sKey].wins += 1;
    sessionMap[sKey].pnl = Number((sessionMap[sKey].pnl + pnl).toFixed(2));
  }

  const currentBalance = account.mode === 'demo' ? runningBalance : Number(account.balance || runningBalance);
  const floatingPnl = Number(
    openTrades.reduce((acc, t) => acc + Number(t.profit || 0), 0).toFixed(2)
  );
  const equity = Number((currentBalance + floatingPnl).toFixed(2));

  // Append current live equity point
  equityCurve.push({
    date: new Date().toISOString().slice(0, 10),
    balance: currentBalance,
    equity,
    drawdown_pct: equity < peakBalance ? Number((-((peakBalance - equity) / peakBalance) * 100).toFixed(2)) : 0,
  });

  const totalTrades = history.length;
  const winRate = totalTrades > 0 ? (winCount / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.99 : 0;
  const gainPct = initialBalance > 0 ? ((currentBalance - initialBalance) / initialBalance) * 100 : 0;
  const avgWin = winCount > 0 ? grossProfit / winCount : 0;
  const avgLoss = lossCount > 0 ? -(grossLoss / lossCount) : 0;

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthlyReturns = Object.entries(monthlyMap).map(([year, info]) => {
    const base = info.startBalance > 0 ? info.startBalance : initialBalance;
    const row = { year: Number(year), months: {}, ytd: 0 };
    let ytdSum = 0;
    info.months.forEach((val, idx) => {
      const pct = base > 0 ? Number(((val / base) * 100).toFixed(2)) : 0;
      row.months[monthNames[idx]] = pct;
      ytdSum += pct;
    });
    row.ytd = Number(ytdSum.toFixed(2));
    return row;
  });

  const symbolBreakdown = Object.values(symbolMap)
    .map((s) => ({
      symbol: s.symbol,
      trades: s.trades,
      win_rate: Number(((s.wins / s.trades) * 100).toFixed(1)),
      net_profit: Number(s.net_profit.toFixed(2)),
      lots: Number(s.lots.toFixed(2)),
    }))
    .sort((a, b) => b.net_profit - a.net_profit);

  const todayStr = new Date().toISOString().slice(0, 10);
  const todayPnl = dailyMap[todayStr]?.pnl || 0;
  const todayLossPct = currentBalance > 0 && todayPnl < 0 ? Number(((Math.abs(todayPnl) / currentBalance) * 100).toFixed(2)) : 0;

  const weekdayStats = weekdayMap.map((w) => ({
    day: w.day,
    trades: w.trades,
    win_rate: w.trades > 0 ? Number(((w.wins / w.trades) * 100).toFixed(1)) : 0,
    pnl: w.pnl,
  }));

  const sessionStats = Object.values(sessionMap).map((s) => ({
    session: s.session,
    trades: s.trades,
    win_rate: s.trades > 0 ? Number(((s.wins / s.trades) * 100).toFixed(1)) : 0,
    pnl: s.pnl,
  }));

  return {
    account: {
      id: account.id,
      name: account.name,
      account_number: account.account_number,
      broker_server: account.broker_server,
      mode: account.mode,
      bridge_token: account.bridge_token,
      status: account.status,
      currency: account.currency || 'USD',
      leverage: account.leverage || '1:500',
      last_sync: account.last_sync,
    },
    kpis: {
      initial_balance: initialBalance,
      balance: currentBalance,
      equity,
      floating_pnl: floatingPnl,
      gain_pct: Number(gainPct.toFixed(2)),
      max_drawdown_pct: Number(maxDrawdownPct.toFixed(2)),
      win_rate: Number(winRate.toFixed(1)),
      profit_factor: Number(profitFactor.toFixed(2)),
      total_trades: totalTrades,
      win_count: winCount,
      loss_count: lossCount,
      avg_win: Number(avgWin.toFixed(2)),
      avg_loss: Number(avgLoss.toFixed(2)),
      best_trade: Number(bestTrade.toFixed(2)),
      worst_trade: Number(worstTrade.toFixed(2)),
      today_pnl: todayPnl,
      today_loss_pct: todayLossPct,
    },
    equity_curve: equityCurve,
    monthly_returns: monthlyReturns,
    daily_pnl: dailyMap,
    weekday_stats: weekdayStats,
    session_stats: sessionStats,
    symbol_breakdown: symbolBreakdown,
    open_trades: openTrades,
    trade_history: [...history].reverse().slice(0, 100),
  };
}

// ---------------------------------------------------------------------------
// HTTP Helpers
// ---------------------------------------------------------------------------
function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const ALLOWED_ROOT_ASSETS = new Set(['/index.html', '/styles.css', '/app.js', '/sw.js', '/manifest.json', '/icon.svg']);

function serveStatic(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  let fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) {
    if (ALLOWED_ROOT_ASSETS.has(safePath)) {
      const rootFallback = path.normalize(path.join(__dirname, safePath));
      if (fs.existsSync(rootFallback)) {
        fullPath = rootFallback;
      } else {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
    } else {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
  }
  const ext = path.extname(fullPath);
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
}

// ---------------------------------------------------------------------------
// Server & Routes
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {
    // GET /api/accounts
    if (req.method === 'GET' && pathname === '/api/accounts') {
      const store = loadStore();
      const list = store.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        account_number: a.account_number,
        broker_server: a.broker_server,
        mode: a.mode,
        status: a.status,
        balance: a.balance,
        currency: a.currency || 'USD',
        last_sync: a.last_sync,
      }));
      return sendJson(res, 200, { accounts: list });
    }

    // POST /api/accounts (Connect new account with Account No + Investor Password + Server)
    if (req.method === 'POST' && pathname === '/api/accounts') {
      const body = await readBody(req);
      const accountNumber = String(body.account_number || '').trim();
      const investorPassword = String(body.investor_password || '').trim();
      const brokerServer = String(body.broker_server || '').trim();
      const mode = ['demo', 'mt5_bridge', 'metaapi'].includes(body.mode) ? body.mode : 'demo';

      if (!accountNumber || !investorPassword || !brokerServer) {
        return sendJson(res, 400, {
          error: 'Nomor Akun, Investor Password, dan Server Broker wajib diisi.',
        });
      }

      const store = loadStore();
      const id = 'acc-' + crypto.randomBytes(4).toString('hex');
      const bridgeToken = 'bridge-' + crypto.randomBytes(8).toString('hex');

      let newAcc;
      if (mode === 'demo') {
        const demo = generateDemoData(accountNumber, brokerServer, Number(body.initial_balance) || 10000);
        newAcc = {
          id,
          name: body.name?.trim() || `Akun ${accountNumber}`,
          account_number: accountNumber,
          investor_password_masked: '••••••••',
          broker_server: brokerServer,
          mode,
          bridge_token: bridgeToken,
          status: 'Connected (Demo Read-Only)',
          currency: demo.currency,
          leverage: demo.leverage,
          initial_balance: demo.initial_balance,
          balance: demo.balance,
          open_trades: demo.open_trades,
          history: demo.history,
          last_sync: new Date().toISOString(),
        };
      } else {
        newAcc = {
          id,
          name: body.name?.trim() || `MT5 ${accountNumber}`,
          account_number: accountNumber,
          investor_password_masked: '••••••••',
          broker_server: brokerServer,
          mode,
          bridge_token: bridgeToken,
          metaapi_account_id: body.metaapi_account_id || '',
          status: mode === 'mt5_bridge' ? 'Waiting for MT5 Bridge Sync' : 'Configured (MetaApi)',
          currency: 'USD',
          leverage: '1:500',
          initial_balance: Number(body.initial_balance) || 0,
          balance: Number(body.initial_balance) || 0,
          open_trades: [],
          history: [],
          last_sync: new Date().toISOString(),
        };
      }

      store.accounts.push(newAcc);
      saveStore(store);

      let syncNote = 'Akun berhasil ditambahkan.';
      let launch = { started: false, hint: '' };

      if (mode === 'mt5_bridge') {
        launch = await tryLaunchMt5Bridge(newAcc, investorPassword);
        syncNote = launch.hint;
        if (launch.started) {
          newAcc.status = 'Connecting MT5 Live...';
          saveStore(store);
        }
      }

      const effectiveMetaApiToken = String(body.metaapi_token || SERVER_METAAPI_TOKEN || '').trim();
      const shouldUseMetaApi =
        (mode === 'metaapi' && effectiveMetaApiToken) ||
        (mode === 'mt5_bridge' && !launch.started && SERVER_METAAPI_TOKEN);

      if (shouldUseMetaApi) {
        try {
          const maRes = await fetch('https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'auth-token': effectiveMetaApiToken,
            },
            body: JSON.stringify({
              name: newAcc.name,
              type: 'cloud',
              login: String(accountNumber),
              password: String(investorPassword),
              server: String(brokerServer),
              platform: body.platform === 'mt4' ? 'mt4' : 'mt5',
              magic: 0,
            }),
          });
          const maData = await maRes.json();
          if (maRes.ok && maData.id) {
            newAcc.mode = 'metaapi';
            newAcc.metaapi_account_id = maData.id;
            newAcc.status = 'Connected (MetaApi Cloud)';
            saveStore(store);
            syncNote = `Terhubung ke MetaApi Cloud (ID: ${maData.id}). Data akan segera tersinkronisasi.`;
          } else {
            syncNote = `Akun tersimpan, namun MetaApi mengembalikan: ${maData.message || maRes.status}`;
          }
        } catch (err) {
          syncNote = `Akun tersimpan, gagal menghubungi MetaApi: ${err.message}`;
        }
      } else if (mode === 'metaapi' && !effectiveMetaApiToken) {
        syncNote = 'Token MetaApi belum diisi dan METAAPI_TOKEN belum diatur di server.';
      }

      return sendJson(res, 201, {
        message: syncNote,
        account: {
          id: newAcc.id,
          name: newAcc.name,
          account_number: newAcc.account_number,
          broker_server: newAcc.broker_server,
          mode: newAcc.mode,
          bridge_token: newAcc.bridge_token,
          status: newAcc.status,
        },
      });
    }

    // GET /api/accounts/:id/dashboard
    const dashMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/dashboard$/);
    if (req.method === 'GET' && dashMatch) {
      const store = loadStore();
      const acc = store.accounts.find((a) => a.id === dashMatch[1]);
      if (!acc) return sendJson(res, 404, { error: 'Account not found' });

      // Auto-sync MetaApi Cloud accounts (throttled to every 10s)
      if (acc.mode === 'metaapi' && acc.metaapi_account_id && SERVER_METAAPI_TOKEN) {
        const ageMs = Date.now() - new Date(acc.last_sync || 0).getTime();
        if (ageMs > 10000) {
          try {
            const headers = { 'auth-token': SERVER_METAAPI_TOKEN };
            const base = `https://mt-client-api-v1.london.agiliumtrade.ai/users/current/accounts/${encodeURIComponent(acc.metaapi_account_id)}`;
            const [infoRes, posRes] = await Promise.all([
              fetch(`${base}/account-information`, { headers }),
              fetch(`${base}/positions`, { headers }),
            ]);
            if (infoRes.ok) {
              const info = await infoRes.json();
              acc.balance = Number(info.balance ?? acc.balance);
              if (!acc.initial_balance) acc.initial_balance = acc.balance;
              acc.currency = info.currency || acc.currency;
              acc.leverage = info.leverage ? `1:${info.leverage}` : acc.leverage;
              acc.status = 'Connected (MetaApi Cloud Live)';
            }
            if (posRes.ok) {
              const positions = await posRes.json();
              if (Array.isArray(positions)) {
                acc.open_trades = positions.map((p) => ({
                  ticket: String(p.id || ''),
                  symbol: p.symbol,
                  type: String(p.type || '').includes('BUY') ? 'BUY' : 'SELL',
                  lots: Number(p.volume || 0),
                  open_price: Number(p.openPrice || 0),
                  current_price: Number(p.currentPrice || 0),
                  sl: Number(p.stopLoss || 0),
                  tp: Number(p.takeProfit || 0),
                  swap: Number(p.swap || 0),
                  profit: Number(p.profit || 0),
                  open_time: p.time || new Date().toISOString(),
                }));
              }
            }
            acc.last_sync = new Date().toISOString();
            saveStore(store);
          } catch {
            // Keep cached data if MetaApi is still deploying
          }
        }
      }

      // Subtle live tick movement on demo open trades so refresh feels live
      if (acc.mode === 'demo' && acc.open_trades?.length) {
        acc.open_trades = acc.open_trades.map((t) => {
          const jitter = (Math.random() - 0.48) * 1.5;
          const pipStep = t.symbol === 'XAUUSD' ? jitter * 0.4 : jitter * 0.0002;
          const nextPrice = Number((t.current_price + pipStep).toFixed(t.symbol === 'XAUUSD' ? 2 : 5));
          const mult = t.type === 'BUY' ? 1 : -1;
          const contract = t.symbol === 'XAUUSD' ? 100 : 100000;
          const nextProfit = Number(((nextPrice - t.open_price) * mult * t.lots * contract + (t.swap || 0)).toFixed(2));
          return { ...t, current_price: nextPrice, profit: nextProfit };
        });
        acc.last_sync = new Date().toISOString();
        saveStore(store);
      }

      return sendJson(res, 200, computeAnalytics(acc));
    }

    // DELETE /api/accounts/:id
    const delMatch = pathname.match(/^\/api\/accounts\/([^/]+)$/);
    if (req.method === 'DELETE' && delMatch) {
      const store = loadStore();
      const idx = store.accounts.findIndex((a) => a.id === delMatch[1]);
      if (idx === -1) return sendJson(res, 404, { error: 'Account not found' });
      store.accounts.splice(idx, 1);
      saveStore(store);
      return sendJson(res, 200, { deleted: true });
    }

    // POST /api/bridge/sync (Endpoint for connectors/mt5_bridge.py)
    if (req.method === 'POST' && pathname === '/api/bridge/sync') {
      const body = await readBody(req);
      const token = String(body.bridge_token || '');
      const store = loadStore();
      const acc = store.accounts.find((a) => a.bridge_token === token);
      if (!acc) {
        return sendJson(res, 401, { error: 'Invalid bridge_token' });
      }

      acc.status = 'Connected (MT5 Live Read-Only)';
      acc.balance = Number(body.balance ?? acc.balance);
      if (body.initial_balance !== undefined) {
        acc.initial_balance = Number(body.initial_balance);
      }
      acc.currency = body.currency || acc.currency;
      acc.leverage = body.leverage ? `1:${body.leverage}` : acc.leverage;
      if (Array.isArray(body.open_trades)) acc.open_trades = body.open_trades;
      if (Array.isArray(body.history)) acc.history = body.history;
      acc.last_sync = new Date().toISOString();
      saveStore(store);

      return sendJson(res, 200, { ok: true, synced_at: acc.last_sync });
    }

    // -------------------------------------------------------------------------
    // Copy Trading & Profit Sharing Simulation (20% Manager / 10% Referral / 70% Investor)
    // -------------------------------------------------------------------------
    function ensureCopyTrade(store) {
      if (!store.copy_trading) {
        store.copy_trading = {
          master_balance: 100.0,
          wallets: { manager: 0.0, referrer: 0.0 },
          investors: [
            {
              id: 'inv-1',
              name: 'Investor Budi (100% Compound)',
              referrer_name: 'Link Mitra Andi',
              trading_capital: 10.0,
              wallet_balance: 0.0,
              high_water_mark: 10.0,
              compound_pct: 100,
            },
            {
              id: 'inv-2',
              name: 'Investor Sari (50% Wallet / 50% Compound)',
              referrer_name: 'Link Mitra Andi',
              trading_capital: 50.0,
              wallet_balance: 0.0,
              high_water_mark: 50.0,
              compound_pct: 50,
            },
          ],
          split_history: [],
        };
        saveStore(store);
      }
      return store.copy_trading;
    }

    if (req.method === 'GET' && pathname === '/api/copytrade') {
      const store = loadStore();
      const ct = ensureCopyTrade(store);
      return sendJson(res, 200, ct);
    }

    if (req.method === 'POST' && pathname === '/api/copytrade/investors') {
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const deposit = Number(body.deposit || 0);
      const referrerName = String(body.referrer_name || 'Tanpa Referral').trim();
      const compoundPct = Math.max(0, Math.min(100, Number(body.compound_pct ?? 100)));

      if (!name || deposit <= 0) {
        return sendJson(res, 400, { error: 'Nama investor dan deposit (> $0) wajib diisi.' });
      }

      const store = loadStore();
      const ct = ensureCopyTrade(store);
      ct.investors.push({
        id: 'inv-' + crypto.randomBytes(3).toString('hex'),
        name,
        referrer_name: referrerName,
        trading_capital: Number(deposit.toFixed(2)),
        wallet_balance: 0.0,
        high_water_mark: Number(deposit.toFixed(2)),
        compound_pct: compoundPct,
      });
      saveStore(store);
      return sendJson(res, 201, ct);
    }

    if (req.method === 'POST' && pathname === '/api/copytrade/simulate') {
      const body = await readBody(req);
      const profitPct = Number(body.profit_pct ?? 10);
      const store = loadStore();
      const ct = ensureCopyTrade(store);

      const masterProfit = Number((ct.master_balance * (profitPct / 100)).toFixed(2));
      ct.master_balance = Number(Math.max(0, ct.master_balance + masterProfit).toFixed(2));

      const ts = new Date().toISOString();

      ct.investors = ct.investors.map((inv) => {
        const grossProfit = Number((inv.trading_capital * (profitPct / 100)).toFixed(4));
        const newCapBeforeFee = Number((inv.trading_capital + grossProfit).toFixed(4));

        let managerFee = 0;
        let referrerFee = 0;
        let investorNet = grossProfit;
        let toCompound = 0;
        let toWallet = 0;
        let note = 'Loss / Recovery (Di bawah High-Water Mark)';

        if (newCapBeforeFee > inv.high_water_mark) {
          const taxableProfit = newCapBeforeFee - inv.high_water_mark;
          managerFee = Number((taxableProfit * 0.20).toFixed(4));
          referrerFee = inv.referrer_name && inv.referrer_name !== 'Tanpa Referral'
            ? Number((taxableProfit * 0.10).toFixed(4))
            : 0;
          investorNet = Number((taxableProfit - managerFee - referrerFee).toFixed(4));

          toCompound = Number((investorNet * (inv.compound_pct / 100)).toFixed(4));
          toWallet = Number((investorNet - toCompound).toFixed(4));

          inv.trading_capital = Number((inv.high_water_mark + toCompound).toFixed(4));
          inv.wallet_balance = Number((inv.wallet_balance + toWallet).toFixed(4));
          inv.high_water_mark = inv.trading_capital;

          ct.wallets.manager = Number((ct.wallets.manager + managerFee).toFixed(4));
          ct.wallets.referrer = Number((ct.wallets.referrer + referrerFee).toFixed(4));
          note = 'Profit Split 20% / 10% / 70%';
        } else {
          inv.trading_capital = Math.max(0, newCapBeforeFee);
        }

        ct.split_history.unshift({
          timestamp: ts,
          master_profit_pct: profitPct,
          investor_name: inv.name,
          gross_profit: Number(grossProfit.toFixed(2)),
          manager_fee_20: Number(managerFee.toFixed(2)),
          referrer_fee_10: Number(referrerFee.toFixed(2)),
          to_compound: Number(toCompound.toFixed(2)),
          to_wallet: Number(toWallet.toFixed(2)),
          note,
        });

        return inv;
      });

      ct.split_history = ct.split_history.slice(0, 50);
      saveStore(store);
      return sendJson(res, 200, ct);
    }

    if (req.method === 'POST' && pathname === '/api/copytrade/reset') {
      const store = loadStore();
      delete store.copy_trading;
      const ct = ensureCopyTrade(store);
      return sendJson(res, 200, ct);
    }

    // -------------------------------------------------------------------------
    // Telegram Notification Settings & Test
    // -------------------------------------------------------------------------
    if (req.method === 'GET' && pathname === '/api/settings/telegram') {
      const store = loadStore();
      const tg = store.telegram || { enabled: false, bot_token: '', chat_id: '', alert_dd_pct: 5 };
      return sendJson(res, 200, {
        enabled: Boolean(tg.enabled),
        has_token: Boolean(tg.bot_token),
        bot_token_masked: tg.bot_token ? `${tg.bot_token.slice(0, 6)}••••••${tg.bot_token.slice(-4)}` : '',
        chat_id: tg.chat_id || '',
        alert_dd_pct: Number(tg.alert_dd_pct || 5),
      });
    }

    if (req.method === 'POST' && pathname === '/api/settings/telegram') {
      const body = await readBody(req);
      const store = loadStore();
      const prev = store.telegram || {};
      store.telegram = {
        enabled: Boolean(body.enabled),
        bot_token: body.bot_token ? String(body.bot_token).trim() : (prev.bot_token || ''),
        chat_id: String(body.chat_id || prev.chat_id || '').trim(),
        alert_dd_pct: Number(body.alert_dd_pct || 5),
      };
      saveStore(store);
      return sendJson(res, 200, { ok: true, message: 'Pengaturan Telegram tersimpan.' });
    }

    if (req.method === 'POST' && pathname === '/api/settings/telegram/test') {
      const body = await readBody(req);
      const store = loadStore();
      const saved = store.telegram || {};
      const token = String(body.bot_token || saved.bot_token || '').trim();
      const chatId = String(body.chat_id || saved.chat_id || '').trim();

      if (!token || !chatId) {
        return sendJson(res, 400, { error: 'Bot Token dan Chat ID wajib diisi untuk tes kirim.' });
      }

      const acc = store.accounts?.[0];
      const text = `🔔 *TradeTrack Test Alert*\nAkun: #${acc?.account_number || '-'}\nBalance: $${Number(acc?.balance || 0).toFixed(2)}\nStatus: Terhubung dengan Bot Telegram!`;

      const tgRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' }),
      });
      const tgData = await tgRes.json();
      if (!tgRes.ok || !tgData.ok) {
        return sendJson(res, 400, { error: `Telegram API Error: ${tgData.description || tgRes.status}` });
      }
      return sendJson(res, 200, { ok: true, message: 'Pesan tes berhasil dikirim ke Telegram!' });
    }

    // Static assets
    if (req.method === 'GET') {
      return serveStatic(pathname, res);
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
});

server.listen(PORT, () => {
  console.log(`Trading Monitor running at http://localhost:${PORT}`);
});
