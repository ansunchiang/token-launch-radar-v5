(function () {
  'use strict';

  const app = document.querySelector('main');
  const { Radar: A, RadarInput } = globalThis;
  if (!RadarInput) {
    app.textContent = 'Generate the dashboard with main.ts, then open the output page.';
    return;
  }
  const { snapshot, expected } = RadarInput;
  const { ledger, model, rows, board } = A.buildRadar(snapshot);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const dollars = new Intl.NumberFormat('en-US');
  const cents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = n => '$' + dollars.format(Math.round(n));
  const cash = n => '$' + cents.format(Math.abs(n));
  const change = n => (n < 0 ? '−' : n > 0 ? '+' : '') + cash(n);
  const color = n => n < 0 ? 'loss' : 'gain';
  const pct = (n, digits = 1) => (n * 100).toFixed(digits) + '%';
  const signed = n => (n > 0 ? '+' : '') + n.toFixed(2);
  const compact = n => {
    const [unit, suffix] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : [1e3, 'K'];
    return n < 1000 ? money(n) : '$' + (n / unit).toFixed(n >= 100 * unit ? 1 : 2) + suffix;
  };
  const time = days => days === null ? '—' : days < 365 ? days + 'd' : (days / A.YEAR).toFixed(1) + 'y';
  const tag = text => `<code>${text}()</code>`;
  const heading = (text, fn) => `<div class="section-head"><h2>${text}</h2>${fn ? tag(fn) : ''}</div>`;
  const pill = plan => `<span class="pill ${plan.verdict.toLowerCase()}" title="${esc(plan.reason)}">${plan.verdict}</span>`;
  const score = (kind, n) => n.toFixed(kind === 'cap' ? 3 : 4);
  const rowRange = value => `${compact(value.bands[1])}–${compact(value.bands[2])}`;
  const cells = (values, tag = 'td') => values.map(value => `<${tag}>${value}</${tag}>`).join('');
  const tr = ([title, ...values], style = '') => `<tr class="${style}"><th scope="row">${title}</th>${cells(values)}</tr>`;
  const table = (labels, body, style = '', foot = '') =>
    `<table class="${style}"><thead><tr>${cells(labels, 'th')}</tr></thead><tbody>${body.join('')}</tbody>${foot}</table>`;
  const card = (title, fn, body) => `<section class="card">${heading(title, fn)}${body}</section>`;
  const fine = text => `<p class="fine">${text}</p>`;
  const protocol = p => `<button class="protocol" data-detail="${esc(p.slug)}">${esc(p.name)} <span aria-hidden="true">↗</span></button>`;

  const facts = A.boardFacts(board, ledger, snapshot);
  const { watched, accounted, total, checksum, rankOk } = facts;
  const integrity = rankOk && watched === snapshot.watchlist.length && accounted === snapshot.protocols.length
    && Object.entries(expected).every(([key, value]) => facts[key] === value);
  const filters = {
    cohort: ['Watchlist', 'Early'],
    category: [...new Set(rows.map(r => r.p.category))].sort(),
    verdict: ['FARM', 'MARGINAL', 'SKIP'],
    chain: [...new Set(rows.flatMap(r => r.p.chains))].sort()
  };
  const initial = { q: '', cohort: '', category: '', verdict: '', chain: '', sort: 'rank', direction: 1 };
  const state = { ...initial, view: 'radar', selected: '' };
  const settings = { ...A.DEFAULTS };
  const columns = {
    rank: ['Rank', r => r.rank], name: ['Protocol', r => r.p.name.toLowerCase()], tvl: ['TVL', r => r.p.tvl_usd],
    growth: ['7d TVL', r => r.p.change_7d ?? -Infinity], age: ['No token¹', r => r.p.days ?? -Infinity],
    odds: ['24m odds', r => r.value.odds.forward], launch: ['Launch cap', r => r.value.launch],
    mark: ['Implied value', r => r.implied], band: ['P25–P75', r => r.value.bands[1]],
    net: ['Verdict / P25 net', r => r.plan.lowNet], hourly: ['EV / hr', r => r.plan.hourly],
  };
  const scenarioRows = () => rows.map(row => ({ ...row, plan: A.farmPlan(row.p, row.value, settings) }));

  function metric(label, primary, secondary, tone = '') {
    return `<div class="metric ${tone}"><span>${label}</span><strong>${primary}</strong><small>${secondary}</small></div>`;
  }

  function topBar() {
    const tab = (key, label) => `<button data-view="${key}" aria-pressed="${state.view === key}">${label}</button>`;
    return `<header class="mast"><b class="identity">▥ &nbsp; FORWARD WINDOW V5</b>
      <nav>${tab('radar', 'Radar')}${tab('screen', 'Route screen')}${tab('trades', 'Token trades · ' + (ledger.Priced.length + ledger.Unpriced.length))}</nav>
      <span class="stamp">DEFILLAMA · SEALED ${esc(snapshot.as_of)}</span></header>`;
  }

  function evidence(farms) {
    const { cap, odds, audit, coefficients } = model;
    const loss = (label, run, kind, i, base) => metric(label, score(kind, run.scores[i]), 'vs ' + score(kind, run.baseline[i])
      + ' ' + base + ' · ↓' + pct(1 - run.scores[i] / run.baseline[i], 0));
    const terms = (kind, label) => coefficient(coefficients[kind].find(c => c.name.endsWith(label)));
    return `<section><div class="intro"><h1>${state.view === 'screen' ? 'Route screening' : 'Pre-token radar'}</h1><p>No token on record · USD</p></div>
      <div class="metrics">
        ${metric('Watchlist covered', watched + ' / ' + snapshot.watchlist.length, rows.length + ' ranked protocols', 'dark')}
        ${loss('Walk-forward cap miss', cap, 'cap', 1, 'flat')}
        ${loss('Leave-one-out cap miss', cap, 'cap', 0, 'flat')}
        ${metric('Held-out cap band hits', audit.rates.map(n => pct(n, 0)).join(' / '), '50% / 80% nominal')}
        ${loss('Walk-forward Brier', odds, 'odds', 1, 'pooled')}
        ${metric('Worth farming', farms + ' / ' + rows.length, 'Current scenario', 'tint')}
      </div>
      <div class="formula"><span>Implied value</span><i>=</i><b>Launch cap <small>from traded comps</small></b><i>×</i>
        <b>Token odds <small>from peers’ listing record</small></b><div>${tag('impliedValue')} ${tag('tokenOdds')}</div></div>
      <div class="proof-top"><div><b>Selection rule</b> · Keep a term only if loss falls ≥ ${pct(A.MIN_GAIN, 2)} in both tests versus the current fit.</div>
        <div>${cap.terms.length}/${A.CAP_TERMS.length} cap kept · ${odds.terms.length}/${A.ODDS_TERMS.length} odds kept ${tag('fitModel')}</div></div>
      <div class="proof">
        ${trials('Launch cap', 'cap', cap, 'Absolute log miss')}
        ${trials('Token odds', 'odds', odds, 'Brier loss')}
        ${calibration()}
      </div>
      <div class="evidence-foot">
        <p><b>Growth and age inform token odds.</b> Both missed the cap rule.</p>
        <p><b>Bootstrap ± s.e.</b> TVL elasticity ${terms('cap', 'elasticity')} · vault cap ${terms('cap', 'Vaults')} · vault logit ${terms('odds', 'Vaults')} · 7d logit ${terms('odds', '7d growth')} · ${A.BOOTSTRAPS} draws</p>
      </div>
    </section>`;
  }

  const coefficient = c => c ? signed(c.value) + ' ± ' + c.se.toFixed(2) : '—';

  function trials(title, kind, run, unit) {
    const body = run.trials.map(r => tr([r.term, ...r.scores.map(n => score(kind, n)), r.state], r.state === 'Kept' ? 'kept' : ''));
    return `<section class="proof-card"><div class="panel-title"><h2>${title}</h2><span>${unit}</span></div>
      ${table(['Candidate', 'LOO', 'Walk-fwd', 'Decision'], body, 'trials')}
      ${fine('LOO n=' + run.count[0] + ' · later listings n=' + run.count[1] + ' · lower wins')}</section>`;
  }

  function calibration() {
    const audit = model.audit;
    const ages = [[0, 1], [1, 2], [2, 4], [4, Infinity]].map(([start, end]) => {
      const peers = model.peers.filter(p => p.days >= start * A.YEAR && p.days < end * A.YEAR);
      return tr([end === Infinity ? '4y+' : start + '–' + end + 'y', peers.length,
        peers.length ? pct(peers.filter(p => p.recorded).length / peers.length, 0) : '—']);
    });
    return `<section class="proof-card"><div class="panel-title"><h2>Calibration</h2><span>Nested walk-forward</span></div>
      <div class="coverage"><span>Cap band</span><span>Stated</span><span>Hit rate</span>
        ${['P25–P75', 'P10–P90'].map((name, i) => `<b>${name}</b><span>${[50, 80][i]}%</span><strong>${pct(audit.rates[i])} <small>(${audit.hits[i]}/${audit.count})</small></strong>`).join('')}</div>
      ${table(['Listing age', 'Peers', 'Token on record'], ages, 'trials')}
      ${fine('Holdouts use snapshot caps and status. Launch caps and dates are unobserved.')}</section>`;
  }

  function ledgerStrip() {
    const labels = { Priced: 'Priced comps', Unpriced: 'Recorded · unusable cap' };
    const excluded = Object.entries(Object.groupBy(ledger.Excluded, p => p.exclusion));
    return `<div class="ledger"><b>Universe ledger</b> ${tag('ledgerOf')}
      ${A.BUCKETS.map(key => `<span>${labels[key] || key} <b>${ledger[key].length}</b></span>`).join('')}
      <small>${excluded.map(([reason, entries]) => reason + ' ' + entries.length).join(' · ')}</small></div>
      <div class="integrity">
        <strong>${integrity ? '✓ Browser refit = board.json' : 'Refit differs from board.json'}</strong>
        <span>${rows.length} rows</span><span>${rankOk ? 'Marks descending' : 'Order mismatch'}</span>
        <span>Total ${money(total)}</span><span>Checksum ${checksum}</span><span>Watchlist ${watched}/${snapshot.watchlist.length}</span>
        <span>Ledger ${accounted}/${snapshot.protocols.length}</span></div>`;
  }

  function select(label, key, all, values, chosen = state[key]) {
    return `<label><span>${label}</span><select data-field="${key}">${all ? `<option value="">${all}</option>` : ''}
      ${values.map(input => {
        const [value, text] = Array.isArray(input) ? input : [input, input];
        return `<option value="${esc(value)}"${String(chosen) === String(value) ? ' selected' : ''}>${esc(text)}</option>`;
      }).join('')}</select></label>`;
  }

  function scenarioControls() {
    return `<div class="scenario-fields">` + select('Deposit', 'ticket', '', [1000, 2500, 5000, 10000, 25000].map(n => [n, money(n)]), settings.ticket)
      + select('Drop share', 'drop', '', [0, 0.02, 0.04, 0.08, 0.12].map(n => [n, pct(n, 0)]), settings.drop)
      + select('Hold', 'weeks', '', [4, 8, 12, 16].map(n => [n, n + ' weeks']), settings.weeks) + '</div>';
  }

  function controls() {
    return `<div class="toolbar">
      <label class="search"><span>Find protocols</span><input type="search" data-search value="${esc(state.q)}" placeholder="Name or chain…"></label>
      ${['Cohort', 'Category', 'Verdict', 'Chain'].map((label, i) => {
        const key = label.toLowerCase();
        return select(label, key, ['All cohorts', 'All categories', 'All verdicts', 'All chains'][i], filters[key]);
      }).join('')}${scenarioControls()}</div>`;
  }

  function sortHead(key, label) {
    const active = state.sort === key;
    const sort = state.direction === 1 ? ['ascending', ' ↑'] : ['descending', ' ↓'];
    return `<th${active ? ' aria-sort="' + sort[0] + '"' : ''}><button data-sort="${key}">${label}${active ? sort[1] : ''}</button></th>`;
  }

  function tapeBody(data) {
    const query = state.q.trim().toLowerCase();
    const visible = data.filter(({ p, plan }) =>
      (!query || [p.name, p.slug, p.category, ...p.chains].join(' ').toLowerCase().includes(query))
      && (!state.cohort || p.bucket === state.cohort) && (!state.category || p.category === state.category)
      && (!state.verdict || plan.verdict === state.verdict) && (!state.chain || p.chains.includes(state.chain)));
    const [sortLabel, by] = columns[state.sort];
    visible.sort((a, b) => state.direction * A.compare(by(a), by(b)) || a.rank - b.rank);
    const farms = data.filter(r => r.plan.verdict === 'FARM').length;
    const active = [...Object.keys(filters).map(key => state[key]), state.q.trim()].filter(Boolean);
    const results = `${visible.length} of ${data.length} rows · ${esc(active.join(' / ') || 'Watchlist + Early')}`;
    document.querySelector('#results').innerHTML = `<div class="result-line"><p><strong>${results}</strong> · ${sortLabel} ${state.direction === 1 ? '↑' : '↓'}</p>
      <div><button data-farm aria-pressed="${state.verdict === 'FARM'}">Farm these first <b>${farms}</b></button><button data-reset>Clear filters</button></div></div>
      ${fine('<b>FARM</b> P25 > $0 and EV/h ≥ $' + A.HOURLY_BAR + ' · <b>MARGINAL</b> EV > $0 and either hurdle missed · <b>SKIP</b> EV ≤ $0')}
      <div class="scroll tape" tabindex="0" aria-label="Rankings"><table class="rankings">
        <thead><tr>${Object.entries(columns).map(([key, [label]]) => sortHead(key, label)).join('')}</tr></thead>
        <tbody>${visible.map(rankRow).join('')}</tbody></table></div>
      ${fine('EV = expected net. P25 = lower quartile of EV. Unverified routes credit $0. ¹ Time since first tracked.')}`;
  }

  function rankRow({ p, rank, value, plan, implied }) {
    const growth = p.change_7d === null ? '—' : signed(p.change_7d) + '%';
    return `<tr><td class="rank">#${rank}</td>
      <th scope="row">${protocol(p)}
        <small>${esc(p.category)} · ${esc(plan.route.chain)} · ${p.bucket}</small></th>
      <td>${compact(p.tvl_usd)}</td><td class="${p.change_7d === null ? '' : color(p.change_7d)}">${growth}</td>
      ${cells([time(p.days), pct(value.odds.forward), compact(value.launch)])}
      <td class="value">${compact(implied)}</td><td class="band">${rowRange(value)}</td>
      <td><div class="verdict-cell">${pill(plan)} <b class="${color(plan.lowNet)}">${change(plan.lowNet)}</b></div>
        <small>${esc(plan.reason)}</small></td>
      <td class="${color(plan.hourly)}">${change(plan.hourly)}<small>${change(plan.net)} EV net</small></td></tr>`;
  }

  function radarPage() {
    const data = scenarioRows();
    app.innerHTML = topBar() + evidence(data.filter(r => r.plan.verdict === 'FARM').length) + ledgerStrip()
      + `<section class="board-section"><h2>${state.view === 'screen' ? 'Filtered protocols' : 'Implied-value ranking'}</h2>
        ${controls()}<div id="results"></div></section>`;
    tapeBody(data);
  }

  function factorTable(row) {
    const { p, value } = row;
    const cap = model.capFit;
    const { potential, atHorizon, atAge, current } = value.odds;
    const group = A.groupOf(p);
    const groupTerm = model.capFit.names.filter(name => name.startsWith('Category'))[group];
    const coef = (kind, name) => coefficient(model.coefficients[kind].find(c => c.name === name));
    const category = kind => esc(p.category) + ' · ' + (groupTerm ? coef(kind, groupTerm) : '0 reference');
    const section = (kind, title, fn, context, effects) => {
      const body = effects.map(([term, effect]) => tr([term, effect, model[kind].trials.find(r => r.term === term)
        .scores.map(n => score(kind, n)).join(' / ')]));
      return card(title, fn, fine(context) + table(['Input', 'Contribution', 'LOO / forward'], body, 'factors'));
    };
    return `<div class="factor-grid">
      ${section('cap', 'Launch-cap factors', 'fitModel', compact(Math.exp(cap.weights[0]) * 5e7) + ' at $50M TVL in the reference category.', [
        ['TVL elasticity', compact(p.tvl_usd) + ' · exponent ' + coef('cap', 'TVL elasticity')],
        ['Category', category('cap')], ['7d growth', 'No cap adjustment'], ['Listing age', 'No cap adjustment']
      ])}
      ${section('odds', 'Token-odds factors', 'tokenOdds', '(' + pct(potential * atHorizon) + ' at +24m − ' + pct(current) + ' now) ÷ (1 − ' + pct(current) + ')', [
        ['Listing age', time(p.days) + ' · exposure ' + pct(atAge) + ' → ' + pct(atHorizon)],
        ['Category', category('odds')], ['7d growth', (p.change_7d === null ? 'Neutral' : signed(p.change_7d) + '%') + ' · slope ' + coef('odds', '7d growth')]
      ])}</div>`;
  }

  function stepTable(plan) {
    let running = 0;
    const { venue, chain, asset, source } = plan.route;
    const body = plan.steps.map((s, i) => {
      running += s.cents;
      return `<tr><td>${esc(s.when)}</td><th>${i + 1}. ${esc(s.title)}<small>${esc(s.action)}</small></th>
        ${cells([s.minutes + 'm', cash(s.cents / 100), cash(running / 100)])}</tr>`;
    });
    const foot = `<tfoot><tr><th colspan="2">Total · ${plan.days} days held</th>${cells([
      plan.minutes + 'm', cash(plan.cost), cash(running / 100) + ' ✓'
    ])}</tr></tfoot>`;
    return card('Timed route budget', 'farmPlan', `<p class="route">${[venue, chain, asset + ' + ' + plan.gas + ' gas'].map(esc).join(' · ')}</p>`
      + fine(esc(source || 'Confirm the route in official docs.')) + table(['When', 'Action', 'Active', 'Cost', 'Running'], body, 'steps', foot));
  }

  function economics(plan) {
    const basis = plan.eligible ? 'Gross = implied value × ' + pct(settings.drop, 0) + ' assumed drop × deposit share of '
      + compact(plan.eligible) + ' supplied × ' + pct(plan.weight, 0) + ' hold weight. ' + plan.route.poolSource + '.'
      : 'Zero reward credited while a payout route or a sizing reference is unverified.';
    return card('Expected net after costs', 'farmVerdict', `<div class="net-formula"><b>${cash(plan.gross)}</b> gross − <b>${cash(plan.cost)}</b> cost =
      <strong class="${color(plan.net)}">${change(plan.net)}</strong></div>
      ${fine(basis)}
      ${fine([cash(plan.gasCost) + ' network', cash(plan.execution) + ' execution', cash(plan.carry) + ' carry'].join(' + '))}
      <p class="fine"><b>P25 expected net ${change(plan.lowNet)} · EV/h ${change(plan.hourly)}</b></p>
      ${fine('P25 varies cap and odds. Allocation and reserve are held fixed. Zero drop ' + change(-plan.cost)
        + (plan.breakDrop === null ? '' : ' · P25 break-even drop ' + pct(plan.breakDrop)) + '. ' + esc(plan.reason) + '.')}`);
  }

  function sensitivity(plan) {
    const allocations = [...new Set([0, 0.04, 0.08, 0.12, settings.drop])].sort((a, b) => a - b);
    const deposits = [...new Set([1000, 2500, 5000, 10000, settings.ticket])].sort((a, b) => a - b);
    const body = deposits.map(n => `<tr><th>${money(n)}</th>${allocations.map(d => {
          const net = plan.netAt(n, d);
          return `<td class="${color(net)} ${n === settings.ticket && d === settings.drop ? 'chosen' : ''}">${change(net)}</td>`;
        }).join('')}</tr>`);
    return card('Deposit × drop share', '', fine('Expected net · ' + plan.days + '-day hold')
      + table(['Deposit', ...allocations.map(n => pct(n, 0))], body, 'sensitivity'));
  }

  function peersFor(p) {
    const peers = A.nearestPeers(p, model).map(q => tr([esc(q.name), compact(q.tvl_usd), compact(q.mcap_usd),
      (q.mcap_usd / q.tvl_usd).toFixed(2) + '×']));
    return card('Nearest priced peers', 'nearestPeers', table(['Protocol', 'TVL', 'Cap', 'Cap / TVL'], peers));
  }

  function feeTable(chain) {
    const fees = [...new Set([chain, 'Ethereum', 'Base', 'Solana', 'Arbitrum'])].map(name => {
      const [gas, , approve, deposit, exit] = A.chainCost(name);
      return tr([esc(name), esc(gas), ...[approve, deposit, exit].map(n => cash(n / 100))], name === chain ? 'kept' : '');
    });
    return card('Chain fees · USD per transaction', 'chainCost', table(['Network', 'Gas', 'Approve', 'Deposit', 'Exit'], fees));
  }

  function drivers(p, value) {
    const cases = [['Snapshot', p], ['TVL +25%', { ...p, tvl_usd: p.tvl_usd * 1.25 }],
      ['7d growth +5 pp', { ...p, change_7d: (p.change_7d ?? 0) + 5 }],
      ['Listed one year longer', { ...p, days: (p.days ?? A.YEAR) + A.YEAR }]];
    const body = cases.map(([name, scenario]) => {
      const v = scenario === p ? value : A.impliedValue(scenario, model, false);
      return tr([name, compact(v.launch), pct(v.odds.forward), compact(v.point)]);
    });
    return card('What moves implied value', 'impliedValue', fine('One input changes at a time, holding the fit fixed.')
      + table(['Scenario', 'Launch cap', '24m odds', 'Implied value'], body));
  }

  function detailPage() {
    const row = rows.find(r => r.p.slug === state.selected);
    const { p, value, implied, rank } = row;
    const plan = A.farmPlan(p, value, settings);
    app.innerHTML = topBar() + `<div class="detail-top">
      <div><button class="back" data-back>← Radar</button> <span class="eyebrow">RANK #${rank} · ${p.bucket.toUpperCase()}</span>
        <h1 tabindex="-1">${esc(p.name)} ${pill(plan)}</h1><p>${esc(p.category)} · ${esc(plan.route.chain)} · ${compact(p.tvl_usd)} TVL</p></div>
      ${scenarioControls()}</div>
      <div class="detail-metrics metrics">
        ${metric('Launch cap', compact(value.launch), 'From priced peer fit')}
        ${metric('24m token odds', pct(value.odds.forward), 'Conditional on no record now')}
        ${metric('Implied value', compact(implied), money(implied) + ' · cap × odds', 'dark')}
        ${metric('P25–P75 implied value', rowRange(value), 'P10–P90 ' + compact(value.bands[0]) + '–' + compact(value.bands[3]))}
        ${metric('P25 expected net', change(plan.lowNet), plan.minutes + ' hands-on min · ' + plan.days + ' days', 'tint')}
      </div>${factorTable(row)}
      <div class="detail-grid"><div>${stepTable(plan)}${drivers(p, value)}</div><div>${economics(plan)}${sensitivity(plan)}${peersFor(p)}${feeTable(plan.route.chain)}</div></div>`;
  }

  function tradesPage() {
    const items = [...ledger.Priced, ...ledger.Unpriced].sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0));
    const trades = items.map(p => tr([esc(p.name), esc(p.category), compact(p.tvl_usd),
      esc(p.symbol || p.gecko_id || 'Recorded'), p.bucket === 'Priced' ? compact(p.mcap_usd) : 'Unusable']));
    app.innerHTML = topBar() + `<div class="intro"><h1>Token trades</h1></div>${ledgerStrip()}
      <div class="scroll">${table(['Protocol', 'Category', 'TVL', 'Token record', 'Observed cap'], trades, 'rankings trades')}</div>`;
  }

  function render() {
    app.classList.toggle('screen', state.view === 'screen' && !state.selected);
    if (state.selected) detailPage();
    else if (state.view === 'trades') tradesPage();
    else radarPage();
  }

  function click(event) {
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.detail) {
      state.selected = data.detail;
      render();
      window.scrollTo(0, 0);
      app.querySelector('h1')?.focus({ preventScroll: true });
    } else if ('back' in data || data.view) {
      const previous = state.selected;
      state.selected = '';
      if (data.view && data.view !== state.view) {
        Object.assign(state, initial, { view: data.view });
        if (state.view === 'screen') Object.assign(state, { cohort: 'Watchlist', verdict: 'SKIP', sort: 'net', direction: -1 });
      }
      render();
      if (previous && 'back' in data) app.querySelector(`[data-detail="${CSS.escape(previous)}"]`)?.focus();
      else window.scrollTo(0, 0);
    } else if (data.sort) {
      state.direction = state.sort === data.sort ? -state.direction : ['rank', 'name'].includes(data.sort) ? 1 : -1;
      state.sort = data.sort;
      tapeBody(scenarioRows());
      app.querySelector(`[data-sort="${data.sort}"]`)?.focus();
    } else if ('farm' in data || 'reset' in data) {
      if ('reset' in data) Object.assign(state, initial);
      else state.verdict = state.verdict === 'FARM' ? '' : 'FARM';
      render();
      app.querySelector('farm' in data ? '[data-farm]' : '[data-reset]')?.focus({ preventScroll: true });
    }
  }

  app.addEventListener('click', click);
  app.addEventListener('change', event => {
    const { value, dataset: { field } } = event.target;
    if (!field) return;
    if (Object.hasOwn(settings, field)) {
      settings[field] = Number(value);
      render();
      app.querySelector(`[data-field="${field}"]`)?.focus({ preventScroll: true });
    } else {
      state[field] = value;
      tapeBody(scenarioRows());
    }
  });
  app.addEventListener('input', event => {
    if (!event.target.matches('[data-search]')) return;
    state.q = event.target.value;
    tapeBody(scenarioRows());
  });
  render();
  app.setAttribute('aria-busy', 'false');
  globalThis.radarRun = { board, integrity, rows };
})();
