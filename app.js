let currentAccountId = null;
let currentData = null;
let chartMode = 'equity';
let tradesTab = 'open';
let mainChart = null;
let autoTimer = null;
let privacyMode = false;
let calDate = new Date();

const $ = (id) => document.getElementById(id);

function fmtUsd(val, forceShow = false) {
  if (privacyMode && !forceShow) return '••••••';
  const num = Number(val || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(val) {
  const num = Number(val || 0);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(2)}%`;
}

async function loadAccounts(selectId = null) {
  const res = await fetch('/api/accounts');
  const data = await res.json();
  const select = $('accountSelect');
  select.innerHTML = '';

  data.accounts.forEach((acc) => {
    const opt = document.createElement('option');
    opt.value = acc.id;
    opt.textContent = `${acc.name} (#${acc.account_number} · ${acc.broker_server})`;
    select.appendChild(opt);
  });

  if (selectId && data.accounts.some((a) => a.id === selectId)) {
    currentAccountId = selectId;
  } else if (!currentAccountId && data.accounts.length) {
    currentAccountId = data.accounts[0].id;
  }

  if (currentAccountId) {
    select.value = currentAccountId;
    await loadDashboard(currentAccountId);
  }
}

async function loadDashboard(accountId) {
  const res = await fetch(`/api/accounts/${encodeURIComponent(accountId)}/dashboard`);
  if (!res.ok) return;
  currentData = await res.json();
  renderDashboard(currentData);
}

function renderDashboard(data) {
  const { account, kpis } = data;

  $('verifiedBadge').textContent = `● ${account.status}`;
  $('metaAccount').textContent = `#${account.account_number}`;
  $('metaServer').textContent = account.broker_server;
  $('metaLeverage').textContent = account.leverage;
  $('metaLastSync').textContent = new Date(account.last_sync).toLocaleTimeString('id-ID');

  if (account.mode === 'mt5_bridge') {
    $('bridgeTokenInfo').style.display = 'inline';
    $('metaBridgeToken').textContent = account.bridge_token;
  } else {
    $('bridgeTokenInfo').style.display = 'none';
  }

  $('kpiBalance').textContent = fmtUsd(kpis.balance);
  $('kpiInitial').textContent = `Modal Awal: ${fmtUsd(kpis.initial_balance)}`;
  $('kpiEquity').textContent = fmtUsd(kpis.equity);

  const flEl = $('kpiFloating');
  flEl.textContent = `Floating: ${fmtUsd(kpis.floating_pnl)}`;
  flEl.className = `kpi-sub ${kpis.floating_pnl >= 0 ? 'text-green' : 'text-red'}`;

  const gainEl = $('kpiGain');
  gainEl.textContent = fmtPct(kpis.gain_pct);
  gainEl.className = `kpi-value ${kpis.gain_pct >= 0 ? 'text-green' : 'text-red'}`;

  $('kpiTradesCount').textContent = `${kpis.total_trades} Transaksi`;
  $('kpiDrawdown').textContent = `-${kpis.max_drawdown_pct.toFixed(2)}%`;
  $('kpiWinRate').textContent = `${kpis.win_rate.toFixed(1)}%`;
  $('kpiWinLoss').textContent = `${kpis.win_count} Win / ${kpis.loss_count} Loss`;
  $('kpiProfitFactor').textContent = kpis.profit_factor.toFixed(2);

  $('statAvgWin').textContent = fmtUsd(kpis.avg_win);
  $('statAvgLoss').textContent = fmtUsd(kpis.avg_loss);
  $('statBest').textContent = fmtUsd(kpis.best_trade);
  $('statWorst').textContent = fmtUsd(kpis.worst_trade);

  renderChart(data.equity_curve);
  renderMql5Hero(data);
  renderRiskGuard(kpis);
  renderPropFirm(kpis);
  renderCalendar(data.daily_pnl || {});
  calculateLot();
  renderWeekdayBars(data.weekday_stats || []);
  renderSessionBars(data.session_stats || []);
  renderSymbolBreakdown(data.symbol_breakdown);
  renderMonthlyHeatmap(data.monthly_returns);
  renderTrades();
}

function renderChart(curve) {
  const ctx = $('mainChart').getContext('2d');
  if (mainChart) mainChart.destroy();
  if (typeof Chart === 'undefined') return;

  const labels = curve.map((p) => p.date);
  const datasets =
    chartMode === 'equity'
      ? [
          {
            label: 'Balance ($)',
            data: curve.map((p) => p.balance),
            borderColor: '#38bdf8',
            backgroundColor: 'rgba(56, 189, 248, 0.08)',
            tension: 0.25,
            pointRadius: 0,
            borderWidth: 2,
          },
          {
            label: 'Equity ($)',
            data: curve.map((p) => p.equity),
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.14)',
            fill: true,
            tension: 0.25,
            pointRadius: 0,
            borderWidth: 2,
          },
        ]
      : [
          {
            label: 'Drawdown (%)',
            data: curve.map((p) => p.drawdown_pct),
            borderColor: '#ef4444',
            backgroundColor: 'rgba(239, 68, 68, 0.18)',
            fill: true,
            tension: 0.2,
            pointRadius: 0,
            borderWidth: 2,
          },
        ];

  mainChart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#e6edf7' } },
      },
      scales: {
        x: { ticks: { color: '#8b9bb8', maxTicksLimit: 8 }, grid: { color: 'rgba(35,48,77,0.4)' } },
        y: { ticks: { color: '#8b9bb8' }, grid: { color: 'rgba(35,48,77,0.4)' } },
      },
    },
  });
}

function renderSymbolBreakdown(list) {
  const tbody = $('symbolTableBody');
  tbody.innerHTML = '';
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="4" style="color:#8b9bb8;text-align:center;">Belum ada data</td></tr>';
    return;
  }
  list.forEach((s) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${s.symbol}</strong></td>
      <td>${s.trades}</td>
      <td>${s.win_rate}%</td>
      <td class="${s.net_profit >= 0 ? 'text-green' : 'text-red'}">${fmtUsd(s.net_profit)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function renderMonthlyHeatmap(rows) {
  const tbody = $('monthlyTableBody');
  tbody.innerHTML = '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="14" style="color:#8b9bb8;text-align:center;">Belum ada riwayat bulanan</td></tr>';
    return;
  }

  rows.forEach((r) => {
    const tr = document.createElement('tr');
    let html = `<td><strong>${r.year}</strong></td>`;
    months.forEach((m) => {
      const val = r.months[m] ?? 0;
      const cls = val > 0 ? 'cell-pos' : val < 0 ? 'cell-neg' : 'cell-zero';
      html += `<td class="${cls}">${val === 0 ? '—' : fmtPct(val)}</td>`;
    });
    const ytdCls = r.ytd > 0 ? 'cell-pos' : r.ytd < 0 ? 'cell-neg' : 'cell-zero';
    html += `<td class="${ytdCls}">${fmtPct(r.ytd)}</td>`;
    tr.innerHTML = html;
    tbody.appendChild(tr);
  });
}

function renderTrades() {
  if (!currentData) return;
  const q = $('tradeSearch').value.trim().toUpperCase();

  const openList = currentData.open_trades.filter((t) => !q || t.symbol.toUpperCase().includes(q));
  const histList = currentData.trade_history.filter((t) => !q || t.symbol.toUpperCase().includes(q));

  $('openCount').textContent = openList.length;
  $('historyCount').textContent = histList.length;

  const openBody = $('openTradesBody');
  openBody.innerHTML = openList.length
    ? openList
        .map(
          (t) => `
      <tr>
        <td>#${t.ticket}</td>
        <td><strong>${t.symbol}</strong></td>
        <td><span class="${t.type === 'BUY' ? 'badge-buy' : 'badge-sell'}">${t.type}</span></td>
        <td>${t.lots}</td>
        <td>${t.open_price}</td>
        <td>${t.current_price}</td>
        <td>${t.sl || '-'} / ${t.tp || '-'}</td>
        <td>${fmtUsd(t.swap)}</td>
        <td class="${t.profit >= 0 ? 'text-green' : 'text-red'}"><strong>${fmtUsd(t.profit)}</strong></td>
        <td>${new Date(t.open_time).toLocaleString('id-ID')}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="10" style="color:#8b9bb8;text-align:center;">Tidak ada posisi terbuka</td></tr>';

  const histBody = $('historyTradesBody');
  histBody.innerHTML = histList.length
    ? histList
        .map(
          (t) => `
      <tr>
        <td>#${t.ticket}</td>
        <td><strong>${t.symbol}</strong></td>
        <td><span class="${t.type === 'BUY' ? 'badge-buy' : 'badge-sell'}">${t.type}</span></td>
        <td>${t.lots}</td>
        <td>${t.open_price}</td>
        <td>${t.close_price}</td>
        <td>${fmtUsd((t.swap || 0) + (t.commission || 0))}</td>
        <td class="${t.profit >= 0 ? 'text-green' : 'text-red'}"><strong>${fmtUsd(t.profit)}</strong></td>
        <td>${new Date(t.close_time).toLocaleString('id-ID')}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="9" style="color:#8b9bb8;text-align:center;">Belum ada riwayat transaksi</td></tr>';
}

// Event Listeners
$('accountSelect').addEventListener('change', (e) => {
  currentAccountId = e.target.value;
  loadDashboard(currentAccountId);
});

$('refreshBtn').addEventListener('click', () => {
  if (currentAccountId) loadDashboard(currentAccountId);
});

$('tradeSearch').addEventListener('input', renderTrades);

document.querySelectorAll('[data-chart]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-chart]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    chartMode = btn.dataset.chart;
    if (currentData) renderChart(currentData.equity_curve);
  });
});

document.querySelectorAll('[data-trades]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-trades]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    tradesTab = btn.dataset.trades;
    $('openTradesWrap').style.display = tradesTab === 'open' ? 'block' : 'none';
    $('historyTradesWrap').style.display = tradesTab === 'history' ? 'block' : 'none';
  });
});

// Modal logic
const toggleModal = (show) => {
  $('connectModal').style.display = show ? 'flex' : 'none';
  $('formError').style.display = 'none';
};

$('openModalBtn').addEventListener('click', () => toggleModal(true));
$('closeModalBtn').addEventListener('click', () => toggleModal(false));
$('cancelModalBtn').addEventListener('click', () => toggleModal(false));

$('accMode').addEventListener('change', () => {
  $('metaapiTokenWrap').style.display = $('accMode').value === 'metaapi' ? 'block' : 'none';
});

const BROKER_SERVERS = {
  'Global Prime': [
    'GlobalPrime-Trade',
    'GlobalPrime-MT5Live',
    'GlobalPrime-MT5Demo',
    'GlobalPrime-Live',
    'GlobalPrime-Demo',
  ],
  'Vantage': [
    'VantageInternational-Live',
    'VantageInternational-Live 2',
    'VantageInternational-Live 3',
    'VantageInternational-Live 4',
    'VantageInternational-Demo',
  ],
  'FP Markets': [
    'FPMarkets-Live',
    'FPMarkets-Live2',
    'FPMarketsLLC-Live',
    'FPMarkets-Demo',
    'FPMarketsLLC-Demo',
  ],
  'Fusion Markets': [
    'FusionMarkets-Live',
    'FusionMarkets-Live2',
    'FusionMarkets-Demo',
  ],
  'IC Markets': [
    'ICMarketsSC-MT5',
    'ICMarketsSC-MT5-2',
    'ICMarketsSC-MT5-4',
    'ICMarketsEU-MT5',
    'ICMarketsSC-Demo',
  ],
  'Valetax': [
    'Valetax-Live',
    'Valetax-Live2',
    'Valetax-Demo',
  ],
  'Exness': [
    'Exness-MT5Real',
    'Exness-MT5Real2',
    'Exness-MT5Real7',
    'Exness-MT5Real10',
    'Exness-MT5Trial',
    'Exness-MT5Trial5',
  ],
  'JustMarkets': [
    'JustMarkets-Live',
    'JustMarkets-Live2',
    'JustMarkets-Live3',
    'JustMarkets-Demo',
    'JustMarkets-Demo2',
  ],
  'Ultima Markets': [
    'UltimaMarkets-Live',
    'UltimaMarkets-Live2',
    'UltimaMarkets-Demo',
  ],
  'FBS': [
    'FBS-Real',
    'FBS-Real-2',
    'FBS-Real-10',
    'FBS-Demo',
  ],
  'Elev8': [
    'Elev8-Live',
    'Elev8-Demo',
  ],
};

function populateBrokerServers() {
  const broker = $('accBroker').value;
  const sel = $('accServerSelect');
  const custom = $('accServerCustom');

  if (broker === 'CUSTOM') {
    sel.style.display = 'none';
    custom.style.display = 'block';
    custom.required = true;
    return;
  }

  sel.style.display = 'block';
  const servers = BROKER_SERVERS[broker] || [];
  sel.innerHTML = servers
    .map((s) => `<option value="${s}">${s}</option>`)
    .join('') + '<option value="__CUSTOM__">Ketik Server Lainnya...</option>';

  custom.style.display = 'none';
  custom.required = false;
}

$('accBroker').addEventListener('change', populateBrokerServers);
$('accServerSelect').addEventListener('change', () => {
  const isCustom = $('accServerSelect').value === '__CUSTOM__';
  $('accServerCustom').style.display = isCustom ? 'block' : 'none';
  $('accServerCustom').required = isCustom;
});
populateBrokerServers();

$('connectForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const broker = $('accBroker').value;
  const selectedServer =
    broker === 'CUSTOM' || $('accServerSelect').value === '__CUSTOM__'
      ? $('accServerCustom').value
      : $('accServerSelect').value;

  const payload = {
    name: $('accName').value,
    account_number: $('accNumber').value,
    investor_password: $('accInvestorPass').value,
    broker_server: selectedServer,
    mode: $('accMode').value,
    metaapi_token: $('accMetaApiToken')?.value || '',
    platform: $('accPlatform')?.value || 'mt5',
  };

  const res = await fetch('/api/accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();

  if (!res.ok) {
    $('formError').textContent = data.error || 'Gagal menghubungkan akun';
    $('formError').style.display = 'block';
    return;
  }

  $('connectForm').reset();
  populateBrokerServers();
  $('metaapiTokenWrap').style.display = 'none';
  toggleModal(false);
  await loadAccounts(data.account.id);

  if (data.message && data.account.mode !== 'demo') {
    alert(data.message);
  }
});

function setupAutoRefresh() {
  if (autoTimer) clearInterval(autoTimer);
  if ($('autoRefreshToggle').checked) {
    autoTimer = setInterval(() => {
      if (currentAccountId) loadDashboard(currentAccountId);
    }, 10000);
  }
}

$('autoRefreshToggle').addEventListener('change', setupAutoRefresh);

loadAccounts();
setupAutoRefresh();

// ---------------------------------------------------------------------------
// Risk Guard, Calendar PnL, Lot Calculator, Weekday Bars, Privacy & CSV
// ---------------------------------------------------------------------------
function renderRiskGuard(kpis) {
  const lossPct = Number(kpis.today_loss_pct || 0);
  const todayPnl = Number(kpis.today_pnl || 0);
  const maxLoss = 5.0;
  const fillPct = Math.min(100, (lossPct / maxLoss) * 100);

  const el = $('riskTodayText');
  el.innerHTML = `PnL Hari Ini: <strong class="${todayPnl >= 0 ? 'text-green' : 'text-red'}">${fmtUsd(todayPnl)}</strong> (Rugi: <strong>-${lossPct.toFixed(2)}% / -5.00%</strong>)`;

  const fill = $('riskProgressFill');
  fill.style.width = `${fillPct}%`;
  fill.style.background = lossPct >= 3.5 ? '#ef4444' : lossPct >= 2.0 ? '#f59e0b' : '#10b981';
}

function renderCalendar(dailyPnl) {
  const year = calDate.getFullYear();
  const month = calDate.getMonth();
  const monthNames = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  $('calMonthLabel').textContent = `${monthNames[month]} ${year}`;

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const grid = $('calendarGrid');
  grid.innerHTML = '';

  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement('div');
    empty.className = 'cal-cell empty';
    grid.appendChild(empty);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const key = `${year}-${mm}-${dd}`;
    const info = dailyPnl[key];

    const cell = document.createElement('div');
    if (info) {
      cell.className = `cal-cell ${info.pnl >= 0 ? 'win' : 'loss'}`;
      cell.title = `${key}: ${info.trades} transaksi`;
      const shortPnl = privacyMode
        ? '•••'
        : `${info.pnl >= 0 ? '+' : '-'}$${Math.abs(info.pnl).toFixed(0)}`;
      cell.innerHTML = `
        <span class="cal-day">${day}</span>
        <span class="cal-pnl ${info.pnl >= 0 ? 'text-green' : 'text-red'}">${shortPnl}</span>
      `;
    } else {
      cell.className = 'cal-cell';
      cell.innerHTML = `<span class="cal-day">${day}</span><span class="cal-pnl" style="color:#4b5a78;">—</span>`;
    }
    grid.appendChild(cell);
  }
}

function calculateLot() {
  const balance = Number(currentData?.kpis?.balance || 10000);
  const riskPct = Number($('calcRiskPct').value || 1) / 100;
  const entry = Number($('calcEntry').value || 0);
  const sl = Number($('calcSl').value || 0);
  const pair = $('calcPair').value;

  const riskUsd = balance * riskPct;
  $('calcRiskUsd').textContent = fmtUsd(riskUsd);

  const dist = Math.abs(entry - sl);
  if (dist <= 0) {
    $('calcLotOut').textContent = '0.00 Lot';
    return;
  }

  const contractSize = pair === 'XAUUSD' ? 100 : pair === 'CRYPTO' ? 1 : 100000;
  const rawLots = riskUsd / (dist * contractSize);
  const unitLabel = pair === 'CRYPTO' ? 'Koin' : 'Lot';
  $('calcLotOut').textContent = `${rawLots.toFixed(pair === 'CRYPTO' ? 4 : 2)} ${unitLabel}`;
}

function renderWeekdayBars(stats) {
  const wrap = $('weekdayBars');
  wrap.innerHTML = '';
  if (!stats.length) return;

  const maxAbs = Math.max(1, ...stats.map((s) => Math.abs(s.pnl)));
  stats.forEach((s) => {
    const pct = Math.min(100, (Math.abs(s.pnl) / maxAbs) * 100);
    const row = document.createElement('div');
    row.className = 'wd-row';
    row.innerHTML = `
      <span>${s.day}</span>
      <div class="wd-track">
        <div class="wd-fill" style="width:${pct}%;background:${s.pnl >= 0 ? '#10b981' : '#ef4444'};"></div>
      </div>
      <span class="${s.pnl >= 0 ? 'text-green' : 'text-red'}" style="text-align:right;">${fmtUsd(s.pnl)}</span>
    `;
    wrap.appendChild(row);
  });
}

$('calPrevBtn').addEventListener('click', () => {
  calDate = new Date(calDate.getFullYear(), calDate.getMonth() - 1, 1);
  if (currentData) renderCalendar(currentData.daily_pnl || {});
});

$('calNextBtn').addEventListener('click', () => {
  calDate = new Date(calDate.getFullYear(), calDate.getMonth() + 1, 1);
  if (currentData) renderCalendar(currentData.daily_pnl || {});
});

['calcPair', 'calcRiskPct', 'calcEntry', 'calcSl'].forEach((id) => {
  $(id).addEventListener('input', calculateLot);
});

$('privacyBtn').addEventListener('click', () => {
  privacyMode = !privacyMode;
  $('privacyBtn').classList.toggle('active-privacy', privacyMode);
  $('privacyBtn').textContent = privacyMode ? '🙈 Tampilkan Saldo' : '👁️ Sensor Saldo';
  if (currentData) renderDashboard(currentData);
});

$('exportCsvBtn').addEventListener('click', () => {
  if (!currentData?.trade_history?.length) return;
  const headers = ['Ticket', 'Symbol', 'Type', 'Lots', 'OpenPrice', 'ClosePrice', 'Swap', 'Commission', 'Profit', 'OpenTime', 'CloseTime'];
  const rows = currentData.trade_history.map((t) =>
    [t.ticket, t.symbol, t.type, t.lots, t.open_price, t.close_price, t.swap, t.commission, t.profit, t.open_time, t.close_time].join(',')
  );
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tradetrack_${currentData.account.account_number}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

$('deleteAccBtn').addEventListener('click', async () => {
  if (!currentAccountId) return;
  const select = $('accountSelect');
  if (select.options.length <= 1) {
    alert('Minimal harus ada 1 akun tersimpan.');
    return;
  }
  await fetch(`/api/accounts/${encodeURIComponent(currentAccountId)}`, { method: 'DELETE' });
  currentAccountId = null;
  await loadAccounts();
});

// ---------------------------------------------------------------------------
// Prop Firm Challenge Tracker, Share Card PNG, and Theme Toggle
// ---------------------------------------------------------------------------
function renderPropFirm(kpis) {
  const targetPct = Math.max(1, Number($('propTargetInput').value || 10));
  const maxDaily = Math.max(1, Number($('propDailyInput').value || 5));
  const maxOverall = Math.max(1, Number($('propOverallInput').value || 10));

  const gain = Number(kpis.gain_pct || 0);
  const dailyLoss = Number(kpis.today_loss_pct || 0);
  const overallDd = Number(kpis.max_drawdown_pct || 0);

  $('propProfitVal').textContent = `${gain >= 0 ? '+' : ''}${gain.toFixed(2)}% / +${targetPct}%`;
  $('propProfitBar').style.width = `${Math.max(0, Math.min(100, (gain / targetPct) * 100))}%`;
  $('propProfitBar').style.background = gain >= targetPct ? '#10b981' : '#38bdf8';

  $('propDailyVal').textContent = `-${dailyLoss.toFixed(2)}% / -${maxDaily}%`;
  $('propDailyBar').style.width = `${Math.min(100, (dailyLoss / maxDaily) * 100)}%`;
  $('propDailyBar').style.background = dailyLoss >= maxDaily ? '#ef4444' : '#10b981';

  $('propOverallVal').textContent = `-${overallDd.toFixed(2)}% / -${maxOverall}%`;
  $('propOverallBar').style.width = `${Math.min(100, (overallDd / maxOverall) * 100)}%`;
  $('propOverallBar').style.background = overallDd >= maxOverall ? '#ef4444' : overallDd >= maxOverall * 0.7 ? '#f59e0b' : '#10b981';

  const badge = $('propStatusBadge');
  if (dailyLoss >= maxDaily || overallDd >= maxOverall) {
    badge.textContent = '✕ Breached (Melanggar Batas)';
    badge.className = 'pill-verified pill-breached';
  } else if (gain >= targetPct) {
    badge.textContent = '✓ Passed (Target Tercapai!)';
    badge.className = 'pill-verified pill-passed';
  } else {
    badge.textContent = '● In Progress';
    badge.className = 'pill-verified';
  }
}

['propTargetInput', 'propDailyInput', 'propOverallInput'].forEach((id) => {
  $(id).addEventListener('input', () => {
    if (currentData) renderPropFirm(currentData.kpis);
  });
});

function drawShareCard() {
  if (!currentData) return;
  const canvas = $('shareCanvas');
  const ctx = canvas.getContext('2d');
  const { account, kpis } = currentData;

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, '#0b111e');
  grad.addColorStop(1, '#16233d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle border
  ctx.strokeStyle = '#29395b';
  ctx.lineWidth = 3;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

  // Header
  ctx.fillStyle = '#10b981';
  ctx.beginPath();
  ctx.arc(46, 52, 8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#e6edf7';
  ctx.font = 'bold 24px Segoe UI, sans-serif';
  ctx.fillText('TradeTrack Verified Performance', 66, 60);

  ctx.fillStyle = '#8b9bb8';
  ctx.font = '15px Segoe UI, sans-serif';
  ctx.fillText(`${account.name}  •  #${account.account_number}  •  ${account.broker_server}`, 40, 92);

  // Verified pill
  ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
  ctx.fillRect(550, 36, 172, 32);
  ctx.fillStyle = '#10b981';
  ctx.font = 'bold 13px Segoe UI, sans-serif';
  ctx.fillText('READ-ONLY VERIFIED', 566, 57);

  // KPI Boxes
  const cards = [
    { label: 'TOTAL GAIN', val: fmtPct(kpis.gain_pct), color: kpis.gain_pct >= 0 ? '#10b981' : '#ef4444' },
    { label: 'WIN RATE', val: `${kpis.win_rate.toFixed(1)}%`, color: '#38bdf8' },
    { label: 'PROFIT FACTOR', val: kpis.profit_factor.toFixed(2), color: '#e6edf7' },
    { label: 'MAX DRAWDOWN', val: `-${kpis.max_drawdown_pct.toFixed(2)}%`, color: '#ef4444' },
  ];

  cards.forEach((c, idx) => {
    const x = 40 + idx * 174;
    const y = 132;
    ctx.fillStyle = '#11192b';
    ctx.fillRect(x, y, 160, 110);
    ctx.strokeStyle = '#23304d';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, 160, 110);

    ctx.fillStyle = '#8b9bb8';
    ctx.font = 'bold 12px Segoe UI, sans-serif';
    ctx.fillText(c.label, x + 16, y + 34);

    ctx.fillStyle = c.color;
    ctx.font = 'bold 28px Segoe UI, sans-serif';
    ctx.fillText(c.val, x + 16, y + 78);
  });

  // Mini equity sparkline
  const curve = currentData.equity_curve || [];
  if (curve.length > 1) {
    const vals = curve.map((p) => p.equity);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;
    const sx = 40;
    const sy = 272;
    const sw = 680;
    const sh = 72;

    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 3;
    ctx.beginPath();
    curve.forEach((p, i) => {
      const px = sx + (i / (curve.length - 1)) * sw;
      const py = sy + sh - ((p.equity - minV) / span) * sh;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  // Footer
  ctx.fillStyle = '#8b9bb8';
  ctx.font = '13px Segoe UI, sans-serif';
  ctx.fillText(`Total Transaksi: ${kpis.total_trades}   •   Saldo Disembunyikan (Privacy Mode)`, 40, 372);
  ctx.fillText(new Date().toLocaleDateString('id-ID'), 645, 372);
}

$('shareCardBtn').addEventListener('click', () => {
  drawShareCard();
  $('shareModal').style.display = 'flex';
});

$('closeShareBtn').addEventListener('click', () => ($('shareModal').style.display = 'none'));
$('closeShareBtn2').addEventListener('click', () => ($('shareModal').style.display = 'none'));

$('downloadShareBtn').addEventListener('click', () => {
  const link = document.createElement('a');
  link.download = `tradetrack-card-${currentData?.account?.account_number || 'account'}.png`;
  link.href = $('shareCanvas').toDataURL('image/png');
  link.click();
});

// Theme Toggle
function applyTheme(theme) {
  const isLight = theme === 'light';
  document.body.classList.toggle('light-theme', isLight);
  $('themeBtn').textContent = isLight ? '🌙' : '☀️';
  localStorage.setItem('tradetrack_theme', theme);
}

$('themeBtn').addEventListener('click', () => {
  const next = document.body.classList.contains('light-theme') ? 'dark' : 'light';
  applyTheme(next);
});

const savedTheme = localStorage.getItem('tradetrack_theme');
if (savedTheme) applyTheme(savedTheme);

// ---------------------------------------------------------------------------
// Session Analytics, Public Track Record Link, & Telegram Settings
// ---------------------------------------------------------------------------
function renderSessionBars(stats) {
  const wrap = $('sessionBars');
  if (!wrap) return;
  wrap.innerHTML = '';
  if (!stats.length) return;

  const maxAbs = Math.max(1, ...stats.map((s) => Math.abs(s.pnl)));
  stats.forEach((s) => {
    const pct = Math.min(100, (Math.abs(s.pnl) / maxAbs) * 100);
    const row = document.createElement('div');
    row.className = 'wd-row session-row';
    row.innerHTML = `
      <span title="${s.trades} trades · Win ${s.win_rate}%">${s.session}</span>
      <div class="wd-track">
        <div class="wd-fill" style="width:${pct}%;background:${s.pnl >= 0 ? '#10b981' : '#ef4444'};"></div>
      </div>
      <span class="${s.pnl >= 0 ? 'text-green' : 'text-red'}" style="text-align:right;">${fmtUsd(s.pnl)}</span>
    `;
    wrap.appendChild(row);
  });
}

// Public Read-Only Track Record Mode (?public=1&account=acc-demo-1)
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('public') === '1') {
  const reqAcc = urlParams.get('account');
  if (reqAcc) currentAccountId = reqAcc;
  privacyMode = true;
  $('privacyBtn').classList.add('active-privacy');
  $('privacyBtn').textContent = '🙈 Saldo Disensor (Publik)';

  ['accountSelect', 'openModalBtn', 'deleteAccBtn', 'tgModalBtn', 'publicLinkBtn'].forEach((id) => {
    const el = $(id);
    if (el) el.style.display = 'none';
  });
}

$('publicLinkBtn').addEventListener('click', async () => {
  const url = `${window.location.origin}/?public=1&account=${encodeURIComponent(currentAccountId || '')}`;
  try {
    await navigator.clipboard.writeText(url);
    const prev = $('publicLinkBtn').textContent;
    $('publicLinkBtn').textContent = '✓ Link Disalin!';
    setTimeout(() => ($('publicLinkBtn').textContent = prev), 2000);
  } catch {
    prompt('Salin link profil publik ini:', url);
  }
});

// Telegram Modal
$('tgModalBtn').addEventListener('click', async () => {
  $('tgModal').style.display = 'flex';
  $('tgMsg').textContent = '';
  const res = await fetch('/api/settings/telegram');
  if (res.ok) {
    const data = await res.json();
    $('tgEnabled').checked = data.enabled;
    $('tgChatId').value = data.chat_id || '';
    $('tgAlertDd').value = data.alert_dd_pct || 5;
    $('tgBotToken').value = '';
    $('tgTokenStatus').textContent = data.has_token
      ? `Token tersimpan: ${data.bot_token_masked} (kosongkan jika tidak ingin mengganti)`
      : 'Belum ada token tersimpan.';
  }
});

$('closeTgBtn').addEventListener('click', () => ($('tgModal').style.display = 'none'));

$('tgForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await fetch('/api/settings/telegram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      enabled: $('tgEnabled').checked,
      bot_token: $('tgBotToken').value,
      chat_id: $('tgChatId').value,
      alert_dd_pct: Number($('tgAlertDd').value || 5),
    }),
  });
  const data = await res.json();
  $('tgMsg').textContent = res.ok ? `✓ ${data.message}` : `✕ ${data.error}`;
  $('tgMsg').style.color = res.ok ? '#10b981' : '#ef4444';
});

$('tgTestBtn').addEventListener('click', async () => {
  $('tgMsg').textContent = 'Mengirim pesan tes...';
  $('tgMsg').style.color = '#8b9bb8';
  const res = await fetch('/api/settings/telegram/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bot_token: $('tgBotToken').value,
      chat_id: $('tgChatId').value,
    }),
  });
  const data = await res.json();
  $('tgMsg').textContent = res.ok ? `✓ ${data.message}` : `✕ ${data.error}`;
  $('tgMsg').style.color = res.ok ? '#10b981' : '#ef4444';
});

// Register PWA Service Worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// ---------------------------------------------------------------------------
// MQL5 Signals Hero (Sparkline + 6-Axis Radar + Equity/Profit/Deposit Bars)
// ---------------------------------------------------------------------------
let mql5SparkChart = null;
let mql5RadarChart = null;

function renderMql5Hero(data) {
  const { account, kpis, equity_curve } = data;
  const year = equity_curve?.length ? equity_curve[0].date.slice(0, 4) : new Date().getFullYear();

  $('mql5Since').textContent = `growth since ${year}`;
  const gEl = $('mql5GrowthBig');
  gEl.textContent = fmtPct(kpis.gain_pct);
  gEl.className = `mql5-growth-big ${kpis.gain_pct >= 0 ? 'text-green' : 'text-red'}`;
  $('mql5ServerBadge').textContent = `✔ ${account.broker_server}`;
  $('mql5LeverageBadge').textContent = account.leverage || '1:500';

  const netProfit = Number((kpis.balance - kpis.initial_balance).toFixed(2));
  $('mql5EquityVal').textContent = fmtUsd(kpis.equity);
  $('mql5ProfitVal').textContent = fmtUsd(netProfit);
  $('mql5DepositVal').textContent = fmtUsd(kpis.initial_balance);

  const maxVal = Math.max(1, kpis.equity, Math.abs(netProfit), kpis.initial_balance);
  $('mql5EquityBar').style.width = `${Math.min(100, (Math.max(0, kpis.equity) / maxVal) * 100)}%`;
  $('mql5ProfitBar').style.width = `${Math.min(100, (Math.max(0, netProfit) / maxVal) * 100)}%`;
  $('mql5DepositBar').style.width = `${Math.min(100, (Math.max(0, kpis.initial_balance) / maxVal) * 100)}%`;

  if (typeof Chart === 'undefined') return;

  // 1. Mini Sparkline
  const sCtx = $('mql5SparkChart').getContext('2d');
  if (mql5SparkChart) mql5SparkChart.destroy();
  const sLabels = (equity_curve || []).map((p) => p.date);
  const sData = (equity_curve || []).map((p) => p.equity);

  mql5SparkChart = new Chart(sCtx, {
    type: 'line',
    data: {
      labels: sLabels,
      datasets: [{
        data: sData,
        borderColor: '#38bdf8',
        backgroundColor: 'rgba(56, 189, 248, 0.16)',
        fill: true,
        tension: 0.25,
        pointRadius: 0,
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { display: false }, y: { display: false } },
    },
  });

  // 2. 6-Axis MQL5 Radar Chart
  const rCtx = $('mql5RadarChart').getContext('2d');
  if (mql5RadarChart) mql5RadarChart.destroy();
  const winPct = Number(kpis.win_rate || 0);
  const lossPct = kpis.total_trades > 0 ? Number((100 - winPct).toFixed(1)) : 0;
  const maxDd = Number(kpis.max_drawdown_pct || 0);
  const activity = Math.min(100, Number(((kpis.total_trades || 0) * 0.5).toFixed(1)));
  const depositLoad = Math.min(100, Number((maxDd * 2.1).toFixed(1)));

  mql5RadarChart = new Chart(rCtx, {
    type: 'radar',
    data: {
      labels: [
        'Algo trading: 100%',
        `Profit Trades: ${winPct}%`,
        `Loss Trades: ${lossPct}%`,
        `Trading activity: ${activity}%`,
        `Max deposit load: ${depositLoad}%`,
        `Max drawdown: ${maxDd}%`,
      ],
      datasets: [{
        data: [100, winPct, lossPct, activity, depositLoad, maxDd],
        borderColor: '#38bdf8',
        backgroundColor: 'rgba(56, 189, 248, 0.22)',
        pointBackgroundColor: '#38bdf8',
        pointRadius: 3,
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        r: {
          min: 0,
          max: 100,
          ticks: { display: false, stepSize: 25 },
          grid: { color: 'rgba(139, 155, 184, 0.25)' },
          angleLines: { color: 'rgba(139, 155, 184, 0.25)' },
          pointLabels: { color: '#8b9bb8', font: { size: 10 } },
        },
      },
    },
  });
}
