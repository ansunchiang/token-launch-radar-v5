(function (root) {
  'use strict';

  const radar = typeof module !== 'undefined' && module.exports ? require('./model.js') : root.Radar;
  const DEFAULTS = { ticket: 5000, drop: 0.08, weeks: 12 };
  const COST_OF_CAPITAL = 0.04;
  const ELIGIBLE_TVL = 0.06;
  const HOURLY_BAR = 25;
  // USD cents: fund, approve, deposit, withdraw, revoke.
  const CHAINS = {
    Ethereum: ['ETH', 160, 240, 410, 480, 200],
    Base: ['ETH', 30, 21, 36, 42, 18],
    Solana: ['SOL', 35, 0, 28, 35, 0],
    Arbitrum: ['ETH', 45, 31, 55, 62, 28],
    Ink: ['ETH', 45, 26, 44, 50, 23],
    Optimism: ['ETH', 45, 32, 49, 58, 28],
    Monad: ['MON', 39, 27, 46, 55, 23],
    Plasma: ['XPL', 46, 27, 45, 52, 22],
    Binance: ['BNB', 44, 31, 48, 56, 27],
    Avalanche: ['AVAX', 82, 48, 73, 88, 40],
    Polygon: ['POL', 41, 25, 35, 42, 23],
    Tron: ['TRX', 135, 230, 420, 450, 200],
    Flare: ['FLR', 52, 30, 47, 55, 25],
    Sui: ['SUI', 43, 0, 33, 45, 0],
    Aptos: ['APT', 52, 0, 37, 50, 0],
    Stellar: ['XLM', 43, 0, 31, 41, 0],
    'Hyperliquid L1': ['HYPE', 75, 40, 68, 80, 36],
    'Plume Mainnet': ['PLUME', 41, 26, 42, 55, 25]
  };
  const FALLBACK = ['native gas', 200, 250, 480, 560, 220];
  const cash = cents => '$' + (cents / 100).toFixed(2);
  const dollars = n => '$' + Math.round(n).toLocaleString('en-US');
  const chainCost = chain => CHAINS[chain] || FALLBACK;

  const ROUTES = {
    tydro: {
      chain: 'Ink', asset: 'USDC', venue: 'Tydro Markets · USDC reserve', source: 'forum.tydro.com/t/tydroinkpoints-incentives-renewals/21',
      mode: 'lend', check: 'Check Ink USDC cap headroom, available liquidity and the current USDC Supply campaign.',
      monitor: 'Check TydroInkPoints and USDC utilization. Exit at 90%, on bad debt or if the supply campaign lapses.',
      exit: 'Use Withdraw in the USDC reserve. Reconcile USDC and record final TydroInkPoints.',
    },
    curvance: {
      chain: 'Monad', asset: 'USDC', venue: 'Curvance Markets · wsrUSD / USDC', source: 'app.curvance.com/market',
      mode: 'lend', monitor: 'Watch the wsrUSD oracle and isolated reserve. Exit on stale pricing or 90% USDC utilization.',
    },
    'steakhouse-financial': {
      chain: 'Base', asset: 'USDC', venue: 'Morpho · Steakhouse High Yield Instant', source: 'app.steakhouse.financial/earn/8453/0xbeeff7ae5e00aae3db302e4b0d8c883810a58100',
      mode: 'vault', monitor: 'Watch adapter reallocations and redeemable USDC. Exit below two tickets of idle liquidity.',
    },
    axis: {
      chain: 'Ethereum', asset: 'USDT', venue: 'Curve · Axis USDx / USDT', source: 'axis.to/insights/Whats-Next-for-USDx-and-Coordinates',
      mode: 'swap', gate: 'Verify Coordinates duration. Primary mint is gated.',
      monitor: 'Watch the USDx peg and Coordinates. Exit over 0.5% slippage or if eligibility ends.',
    },
    'tori-finance': {
      chain: 'Ethereum', asset: 'trUSD', venue: 'Curve · Tori strUSD / trUSD', source: 'curve.finance/dex/ethereum/pools/',
      mode: 'swap', gate: 'Verify the conversion from trUSD back to funding assets.',
    },
    onre: {
      chain: 'Solana', asset: 'USDC', venue: 'OnRe · ONyc mint and redemption', source: 'docs.onre.finance/technical-resources/frequently-asked-questions',
      mode: 'mint', gate: 'Check ONyc redemption eligibility, windows and liquidity.',
      monitor: 'Track ONyc NAV and the next redemption window.',
    },
    usdd: {
      chain: 'Tron', asset: 'USDT', venue: 'USDD · Peg Stability Module', source: 'docs.usdd.io/user-guide/psm-peg-stability-module',
      mode: 'mint', blocked: 'USDD already circulates. Independent launch reward eligibility is unverified.',
      check: 'Quote both directions on Tron’s USDT PSM. Check USDT cash on hand.',
      exit: 'Convert USDD to USDT only if the PSM reserve covers the exit.',
    }
  };

  const PLAYS = {
    lend: ['Supply USDC with zero debt', 'Check supply cap, oracle and withdrawable liquidity.',
      'Exit at 90% utilization, bad debt or oracle pause.', 'Withdraw from the original reserve and reconcile USDC.'],
    vault: ['Deposit and record vault shares', 'Check allocations, fees, idle cash and the exit queue.',
      'Compare NAV and reserves. Exit if the queue exceeds 48 hours.', 'Redeem to the deposit asset and confirm receipt.'],
    swap: ['Swap with a minimum output', 'Quote both legs. Require under 0.5% total slippage.',
      'Exit on a 1% peg move or 0.5% quoted round-trip slippage.', 'Reverse the swap with minimum output set.'],
    mint: ['Mint after verifying redemption', 'Check access, minimum lot and redeemable liquidity.',
      'Exit if settlement terms tighten or liquidity falls.', 'Request redemption before the settlement cutoff.'],
    inspect: ['Keep funds idle pending a qualifying route', 'Check entry minimums and participation terms.',
      'Track access and settlement terms. Keep leverage at zero.', 'Rule out routes without a tested return to the funding asset.'],
  };

  function routeOf(p) {
    const named = ROUTES[p.slug];
    if (named && p.chains.includes(named.chain)) return named;
    const chain = p.chains.find(name => Object.hasOwn(CHAINS, name)) || p.chains[0] || 'Unlisted';
    const mode = /lend|collateral markets/i.test(p.category) ? 'lend'
      : /curator|allocator|yield|^farm$/i.test(p.category) ? 'vault'
      : /dexs|liquidity manager/i.test(p.category) ? 'swap'
      : /rwa|stablecoin|^cdp/i.test(p.category) ? 'mint' : 'inspect';
    const asset = /lend|vault|mint/.test(mode) ? 'candidate USDC' : 'published quote asset';
    return { chain, asset, venue: p.name + ' on ' + chain, mode, gate: 'Confirm asset, venue and exit before funding.' };
  }

  function farmVerdict(net, lowNet, hourly, route) {
    if (route.blocked) return { verdict: 'SKIP', reason: route.blocked };
    if (net <= 0) return { verdict: 'SKIP', reason: 'Costs exceed the modeled drop.' };
    if (route.gate) return { verdict: 'MARGINAL', reason: route.gate };
    if (lowNet <= 0) return { verdict: 'MARGINAL', reason: 'P25 net is below break-even.' };
    if (hourly < HOURLY_BAR) return { verdict: 'MARGINAL', reason: 'Net per hour is below $' + HOURLY_BAR + '.' };
    return { verdict: 'FARM', reason: 'P25 > $0 and net ≥ $' + HOURLY_BAR + '/h.' };
  }

  function farmPlan(p, value, settings = DEFAULTS) {
    const route = routeOf(p);
    const [open, check, monitor, exit] = PLAYS[route.mode];
    const [gas, funding, approval, deposit, withdraw, revoke] = chainCost(route.chain);
    const { ticket, drop, weeks } = settings;
    const days = weeks * 7;
    const stressed = (p.change_7d ?? 0) <= -10;
    const stop = Math.round(p.tvl_usd * (stressed ? 0.88 : 0.80));
    const slippage = route.mode === 'swap' ? 25 : 0;
    const pilot = amount => Math.min(50, amount * 0.05);
    const swap = amount => Math.round(amount * slippage / 100);
    const carry = amount => Math.round(amount * COST_OF_CAPITAL * days / radar.YEAR * 100);
    const fixed = funding + 2 * (approval + deposit + withdraw) + revoke;
    const friction = amount => 2 * (swap(amount) + swap(pilot(amount)));
    const costAt = amount => (fixed + friction(amount) + carry(amount)) / 100;
    const eligible = p.tvl_usd * ELIGIBLE_TVL;
    const weight = Math.min(1, days / 84);
    const grossAt = (amount, allocation, mark = value.point) => mark * allocation * weight * amount / (eligible + amount);
    const netAt = (amount, allocation, mark = value.point) => grossAt(amount, allocation, mark) - costAt(amount);
    const cost = costAt(ticket);
    const gross = grossAt(ticket, drop);
    const net = netAt(ticket, drop);
    const lowNet = netAt(ticket, drop, value.bands[1]);
    const highNet = netAt(ticket, drop, value.bands[2]);
    const exitAt = 'Day ' + days;
    const steps = [
      ['Day 0', 'Check access & exit', route.check || check, 8, 0],
      ['Day 0', 'Fund on ' + route.chain, 'Stage ' + dollars(ticket) + ' in ' + route.asset + ' plus ' + gas + ' gas in a separate wallet.', 5, funding],
      ['Day 0', approval ? 'Limit pilot approval' : 'Inspect the program', approval ? 'Match the spender to official docs. Approve the pilot only. Reject approvals from random links.' : 'Verify program ID and token accounts in official docs. Reject blind signatures.', 4, approval],
      ['Day 0', 'Prove a round trip', 'Test ' + dollars(pilot(ticket)) + ' in and out at ' + route.venue + '. Check settlement and fees.', 9, deposit + withdraw + 2 * swap(pilot(ticket))],
      ['After pilot', 'Open the position', open + ' at ' + route.venue + ' with ' + dollars(ticket) + ' in ' + route.asset + '.', 7, approval + deposit + swap(ticket)],
      ['Weekly ×' + weeks, 'Check position and eligibility', route.monitor || monitor, 4 * weeks, 0],
      ['Any day', 'Apply the TVL stop', 'Exit below ' + dollars(stop) + ' ' + p.name + ' TVL (' + (stressed ? '−12%' : '−20%') + ') or on a withdrawal pause.', 3, 0],
      [exitAt, 'Exit to ' + route.asset, route.exit || exit, 7, withdraw + swap(ticket)],
      [exitAt, 'Reconcile the wallet', 'Record balance and points. ' + (approval ? 'Revoke residual approval.' : 'Close only refundable accounts.'), 5, revoke],
      ['Days 1–' + days, 'Capital carry', dollars(ticket) + ' at 4% annual opportunity cost.', 0, carry(ticket)],
    ].map(([when, title, action, minutes, cents]) => ({ when, title, action, minutes, cents }));
    const minutes = steps.reduce((total, step) => total + step.minutes, 0);
    const ledger = steps.reduce((total, step) => total + step.cents, 0);
    const hourly = net * 60 / minutes;
    const classification = farmVerdict(net, lowNet, hourly, route);
    if (ledger !== Math.round(cost * 100)) throw new Error('Step cost mismatch for ' + p.slug);
    return { ...classification, route, gas, steps, days, weight, minutes, cost, gasCost: fixed / 100,
      execution: friction(ticket) / 100, carry: carry(ticket) / 100, gross, net, lowNet, highNet, hourly, eligible,
      breakDrop: cost / grossAt(ticket, 1, value.bands[1]), netAt };
  }

  function buildRadar(snapshot) {
    const ledger = radar.ledgerOf(snapshot);
    const model = radar.fitModel(ledger);
    const rows = [...ledger.Watchlist, ...ledger.Early].map(p => {
      const value = radar.impliedValue(p, model);
      const plan = farmPlan(p, value);
      return { p, value, plan, implied: Math.max(1, Math.round(value.point)) };
    }).sort((a, b) => b.implied - a.implied || radar.compare(a.p.slug, b.p.slug));

    const board = { rows: rows.map((row, index) => {
      const { p, plan } = row;
      row.rank = index + 1;
      return {
        slug: p.slug, name: p.name, rank: row.rank, cohort: p.bucket,
        implied_value_usd: row.implied, token_status: 'no token recorded',
        farm_steps: plan.steps.map((step, i) => step.when + ' · ' + step.title + '. '
          + (!i && plan.verdict !== 'FARM' ? plan.reason + ' The budget is conditional. ' : '') + step.action
          + ' Budget ' + cash(step.cents) + ' · ' + step.minutes + ' min active.'),
      };
    }) };
    return { ledger, model, rows, board };
  }

  function boardFacts(board, ledger, snapshot) {
    const rows = board.rows;
    const slugs = new Set(rows.map(row => row.slug));
    let hash = 2166136261;
    for (const byte of new TextEncoder().encode(JSON.stringify(board))) hash = Math.imul(hash ^ byte, 16777619);
    return {
      rows: rows.length, checksum: (hash >>> 0).toString(16).padStart(8, '0'),
      total: rows.reduce((sum, row) => sum + row.implied_value_usd, 0),
      watched: snapshot.watchlist.filter(slug => slugs.has(slug)).length,
      accounted: radar.BUCKETS.reduce((sum, bucket) => sum + ledger[bucket].length, 0),
      rankOk: slugs.size === rows.length && rows.every((r, i) =>
        r.rank === i + 1 && (!i || r.implied_value_usd <= rows[i - 1].implied_value_usd))
    };
  }

  Object.assign(radar, { DEFAULTS, ELIGIBLE_TVL, HOURLY_BAR, chainCost,
    farmPlan, farmVerdict, buildRadar, boardFacts });
  if (typeof module !== 'undefined' && module.exports) module.exports = radar;
})(globalThis);
