(function (root) {
  'use strict';

  const YEAR = 365.25;
  const BUCKETS = ['Watchlist', 'Early', 'Off-list', 'Priced', 'Unpriced', 'Excluded'];
  const CAP_TERMS = ['TVL elasticity', 'Category', 'Chain breadth', '7d growth', 'Listing age', 'TVL × age'];
  const ODDS_TERMS = ['Listing age', 'Category', 'Log TVL', '7d growth', 'Chain breadth'];
  const MIN_GAIN = 0.0025;
  const BOOTSTRAPS = 96;
  const BANDS = [0.10, 0.25, 0.75, 0.90];
  const sum = xs => xs.reduce((total, x) => total + x, 0);
  const mean = xs => sum(xs) / Math.max(1, xs.length);
  const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
  const compare = (a, b) => a < b ? -1 : Number(a > b);
  const sigmoid = x => 1 / (1 + Math.exp(-clamp(x, -26, 26)));
  const dot = (a, b) => a.reduce((total, x, i) => total + x * b[i], 0);
  const sorted = xs => xs.sort((a, b) => a - b);

  function quantile(xs, fraction) {
    if (!xs.length) return 0;
    const pos = (xs.length - 1) * fraction;
    const left = Math.floor(pos);
    return xs[left] + (xs[Math.ceil(pos)] - xs[left]) * (pos - left);
  }

  function randomStream(seed) {
    return () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };
  }

  const recorded = p => Boolean(p.gecko_id || p.symbol || p.mcap_usd > 0);
  const receipt = p => /^(CDP|Stablecoin Wrapper|Stablecoin Issuer|Dual-Token Stablecoin|Algo-Stables|Reserve Currency)$/.test(p.category);
  const exchange = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

  function exclusion(p) {
    if (/Bridge$/.test(p.category)) return 'Bridge';
    if (/^(Liquid Staking|Liquid Restaking|Restaked BTC|Anchor BTC|Decentralized BTC)$/.test(p.category)) return 'LST / BTC receipt';
    if (p.category === 'CEX' || exchange.test(p.name)) return 'CEX';
    if (/\s(?:v\d+(?:\.\d+)*|\d+\.\d+)$/i.test(p.name)) return 'Versioned';
    if (/\bwrapped\b/i.test(p.name)) return 'Wrapped';
    if (/\b(?:staked|staking)\b/i.test(p.name)) return 'Staked';
    return '';
  }

  function ledgerOf(snapshot) {
    const ledger = Object.fromEntries(BUCKETS.map(bucket => [bucket, []]));
    const watch = new Set(snapshot.watchlist);
    const tokenSlugs = new Set(snapshot.protocols.filter(recorded).map(p => p.slug));
    const asOf = Date.parse(snapshot.as_of);
    for (const protocol of snapshot.protocols) {
      const p = { ...protocol, category: protocol.category || 'Unclassified' };
      const date = Date.parse(p.listed_at);
      p.days = Number.isFinite(date) ? Math.max(0, Math.round((asOf - date) / 86400000)) : null;
      p.recorded = recorded(p);
      p.exclusion = exclusion(p);
      const slugParts = p.slug.split('-');
      const familyHint = slugParts.some((_, i) => i && tokenSlugs.has(slugParts.slice(0, i).join('-')));
      p.bucket = watch.has(p.slug) ? 'Watchlist' : p.exclusion ? 'Excluded' : p.recorded
        ? (p.mcap_usd > 0 && !receipt(p) ? 'Priced' : 'Unpriced')
        : (p.tvl_usd < snapshot.floor_usd && !familyHint ? 'Early' : 'Off-list');
      ledger[p.bucket].push(p);
    }
    return ledger;
  }

  function independentTokens(rows) {
    const families = new Map();
    for (const p of rows) {
      const key = p.gecko_id ? 'id:' + p.gecko_id : p.symbol ? 'symbol:' + p.symbol.toUpperCase() : p.slug;
      if (!families.has(key) || families.get(key).tvl_usd < p.tvl_usd) families.set(key, p);
    }
    return [...families.values()];
  }

  const GROUPS = [
    ['Lending', /lend|collateral market/i], ['DEX', /dexs|liquidity manager/i],
    ['Vaults', /curator|allocator|yield|^farm$/i], ['Derivatives', /derivative|options|basis|synthetics/i],
    ['RWA', /^RWA$/], ['Infrastructure', /^chain$|payment|restak/i]
  ];
  const groupOf = p => GROUPS.findIndex(([, pattern]) => pattern.test(p.category));
  const logTVL = p => Math.log(p.tvl_usd / 5e7);
  const logAge = days => Math.log((days + 91.3125) / YEAR);
  const growth = n => Math.asinh(clamp(n ?? 0, -80, 120) / 10);
  const exposure = days => -Math.expm1(-Math.pow((days + 1) / (YEAR * 2.5), 0.74));

  function columns(term, p) {
    switch (term) {
      case 'TVL elasticity':
      case 'Log TVL': return [logTVL(p)];
      case 'Listing age': return [logAge(p.days ?? YEAR)];
      case '7d growth': return [growth(p.change_7d)];
      case 'Chain breadth': return [Math.log1p(p.chains.length) - Math.log(2)];
      case 'TVL × age': return [logTVL(p) * logAge(p.days ?? YEAR)];
      case 'Shuffled 7d': return [p.placebo ?? 0];
      case 'Category': {
        const group = groupOf(p);
        return GROUPS.map((_, i) => Number(i === group));
      }
      default: throw new Error('Unknown candidate ' + term);
    }
  }

  function attachControl(rows, seed) {
    const random = randomStream(seed);
    const values = rows.map(p => growth(p.change_7d));
    for (let i = values.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [values[i], values[j]] = [values[j], values[i]];
    }
    return rows.map((p, i) => ({ ...p, placebo: values[i] }));
  }

  function matrix(size) {
    return Array.from({ length: size }, () => new Float64Array(size));
  }

  function cholesky(normal) {
    const size = normal.length;
    const lower = matrix(size);
    for (let i = 0; i < size; i++) {
      for (let j = 0; j <= i; j++) {
        let rest = normal[i][j];
        for (let k = 0; k < j; k++) rest -= lower[i][k] * lower[j][k];
        lower[i][j] = i === j ? Math.sqrt(Math.max(rest, 1e-12)) : rest / lower[j][j];
      }
    }
    return lower;
  }

  function solveNormal(lower, rhs) {
    const x = new Float64Array(lower.length);
    for (let i = 0; i < x.length; i++) {
      let rest = rhs[i];
      for (let j = 0; j < i; j++) rest -= lower[i][j] * x[j];
      x[i] = rest / lower[i][i];
    }
    for (let i = x.length - 1; i >= 0; i--) {
      let rest = x[i];
      for (let j = i + 1; j < x.length; j++) rest -= lower[j][i] * x[j];
      x[i] = rest / lower[i][i];
    }
    return x;
  }

  function design(terms, kind) {
    const clock = kind === 'odds' && terms.includes('Listing age');
    const covariates = terms.filter(term => !(clock && term === 'Listing age'));
    const features = p => [1, ...covariates.flatMap(term => columns(term, p))];
    const names = ['Intercept', ...covariates.flatMap(term => term === 'Category'
      ? GROUPS.map(([name]) => 'Category · ' + name) : [term])];
    return { features, names, clock };
  }

  function leastSquares(records, size) {
    const normal = matrix(size);
    const rhs = new Float64Array(size);
    for (const { x, y } of records) {
      for (let j = 0; j < size; j++) {
        rhs[j] += y * x[j];
        for (let k = 0; k <= j; k++) normal[j][k] += x[j] * x[k];
      }
    }
    for (let j = 1; j < size; j++) normal[j][j] += 4;
    return solveNormal(cholesky(normal), rhs);
  }

  function oddsRegression(records, size, skip = -1) {
    const weights = new Float64Array(size);
    // Fisher scoring with a fixed exposure curve and ridge shrinkage.
    for (let iteration = 0; iteration < 20; iteration++) {
      const information = matrix(size);
      const gradient = new Float64Array(size);
      for (let i = 0; i < records.length; i++) {
        if (i === skip) continue;
        const { x, y, exposed } = records[i];
        const rate = sigmoid(dot(x, weights));
        const p = rate * exposed;
        const slope = rate * (1 - rate) * exposed;
        const variance = Math.max(1e-12, p * (1 - p));
        const error = (y - p) * slope / variance;
        const weight = slope * slope / variance;
        for (let j = 0; j < size; j++) {
          gradient[j] += error * x[j];
          for (let k = 0; k <= j; k++) information[j][k] += weight * x[j] * x[k];
        }
      }
      for (let j = 0; j < size; j++) {
        const penalty = j ? 3 : 0.01;
        information[j][j] += penalty;
        gradient[j] -= penalty * weights[j];
      }
      const step = solveNormal(cholesky(information), gradient);
      const largest = Math.max(...step.map(Math.abs));
      const damping = Math.max(1, largest);
      step.forEach((x, i) => { weights[i] += x / damping; });
      if (largest < 1e-7) break;
    }
    return weights;
  }

  const target = (p, kind) => kind === 'cap' ? Math.log(p.mcap_usd / p.tvl_usd) : Number(p.recorded);
  const recordsOf = (rows, spec, kind) => rows.map(p => ({
    x: spec.features(p), y: target(p, kind), exposed: spec.clock ? exposure(p.days) : 1
  }));

  function fit(rows, terms, kind) {
    const spec = design(terms, kind);
    if (!terms.length || !rows.length) {
      return { ...spec, terms, weights: [mean(rows.map(p => target(p, kind)))] };
    }
    const records = recordsOf(rows, spec, kind);
    const size = spec.names.length;
    const weights = kind === 'cap' ? leastSquares(records, size) : oddsRegression(records, size);
    return { ...spec, terms, weights };
  }

  function capLog(p, fitted) {
    return Math.log(p.tvl_usd) + dot(fitted.features(p), fitted.weights);
  }

  function tokenOdds(p, fitted) {
    const linear = dot(fitted.features(p), fitted.weights);
    const potential = fitted.terms.length ? sigmoid(linear) : linear;
    const days = p.days ?? YEAR;
    const atAge = exposure(days);
    const atHorizon = exposure(days + 2 * YEAR);
    // The clock is a scenario prior if selection drops it.
    const current = potential * (fitted.clock ? atAge : 1);
    const forward = potential * (atHorizon - atAge) / Math.max(1e-12, 1 - potential * atAge);
    return { current, forward, potential, atAge, atHorizon };
  }

  function forwardSplits(rows) {
    const dated = rows.filter(p => p.days !== null).sort((a, b) => b.days - a.days || compare(a.slug, b.slug));
    const boundaries = [0.50, 0.65, 0.80, 1].map(fraction => {
      let i = Math.floor(fraction * dated.length);
      while (i > 0 && i < dated.length && dated[i - 1].days === dated[i].days) i++;
      return i;
    });
    return boundaries.slice(0, -1).map((end, i) => ({
      train: dated.slice(0, end), test: dated.slice(end, boundaries[i + 1])
    })).filter(({ train, test }) => train.length >= 8 && test.length);
  }

  function leaveOneOut(rows, terms, kind) {
    const spec = design(terms, kind);
    const records = recordsOf(rows, spec, kind);
    if (records.length < 2) return [];
    if (!terms.length) {
      const total = sum(records.map(r => r.y));
      return records.map(r => r.y - (total - r.y) / (records.length - 1));
    }
    if (kind === 'odds') {
      return records.map((r, i) => r.y - r.exposed * sigmoid(dot(r.x, oddsRegression(records, spec.names.length, i))));
    }
    return records.map(({ x, y }, i) => y - dot(x, leastSquares(records.filter((_, j) => i !== j), spec.names.length)));
  }

  function forwardErrors(splits, terms, kind) {
    return splits.flatMap(({ train, test }) => {
      const fitted = fit(train, terms, kind);
      return test.map(p => kind === 'cap' ? Math.log(p.mcap_usd) - capLog(p, fitted)
        : Number(p.recorded) - tokenOdds(p, fitted).current);
    });
  }

  function selectTerms(rows, kind, showControl = true) {
    const splits = forwardSplits(rows);
    const loss = kind === 'cap' ? Math.abs : x => x * x;
    const evaluate = terms => [
      mean(leaveOneOut(rows, terms, kind).map(loss)),
      mean(forwardErrors(splits, terms, kind).map(loss))
    ];
    const baseline = evaluate([]);
    const trials = [{ term: kind === 'cap' ? 'Flat cap / TVL' : 'Pooled token rate', state: 'Baseline', scores: baseline }];
    const terms = [];
    let scores = baseline;
    for (const term of (kind === 'cap' ? CAP_TERMS : ODDS_TERMS)) {
      const next = evaluate([...terms, term]);
      const kept = splits.length > 0 && next.every((score, i) => scores[i] > 0 && score <= scores[i] * (1 - MIN_GAIN));
      trials.push({ term, state: kept ? 'Kept' : 'Tested, not kept', scores: next });
      if (kept) {
        terms.push(term);
        scores = next;
      }
    }
    if (showControl) {
      trials.push({ term: 'Shuffled 7d', state: 'Control', scores: evaluate([...terms, 'Shuffled 7d']) });
    }
    return { terms, scores, baseline, trials, count: [rows.length, sum(splits.map(s => s.test.length))] };
  }

  function rangeAudit(comps) {
    const hits = [0, 0];
    let count = 0;
    for (const { train, test } of forwardSplits(comps)) {
      const { terms } = selectTerms(train, 'cap', false);
      const history = sorted(forwardErrors(forwardSplits(train), terms, 'cap'));
      if (!history.length) continue;
      // Use outward ranks for the two signed residual tails on a small calibration set.
      const [lo, q1, q3, hi] = BANDS.map(q => {
        const rank = (history.length + 1) * q;
        return history[clamp((q < 0.5 ? Math.floor(rank) : Math.ceil(rank)) - 1, 0, history.length - 1)];
      });
      for (const e of forwardErrors([{ train, test }], terms, 'cap')) {
        count++;
        hits[0] += Number(e >= q1 && e <= q3);
        hits[1] += Number(e >= lo && e <= hi);
      }
    }
    return { count, hits, rates: hits.map(n => count ? n / count : 0) };
  }

  function fitModel(ledger) {
    const comps = attachControl(independentTokens(ledger.Priced), 311771);
    const launches = independentTokens([...ledger.Priced, ...ledger.Unpriced]).filter(p => !receipt(p));
    const peerPool = [...launches, ...ledger.Watchlist, ...ledger.Early, ...ledger['Off-list']];
    const peers = attachControl(peerPool.filter(p => !receipt(p) && !p.exclusion && p.days !== null), 220731);
    const cap = selectTerms(comps, 'cap');
    const odds = selectTerms(peers, 'odds');
    const capFit = fit(comps, cap.terms, 'cap');
    const oddsFit = fit(peers, odds.terms, 'odds');
    const residuals = sorted(forwardErrors(forwardSplits(comps), cap.terms, 'cap'));
    const calibration = residuals.length ? residuals : sorted(leaveOneOut(comps, cap.terms, 'cap'));
    const random = randomStream(608719);
    const sample = rows => rows.map(() => rows[Math.floor(random() * rows.length)]);
    const draws = Array.from({ length: BOOTSTRAPS }, (_, i) => ({
      cap: fit(sample(comps), cap.terms, 'cap'),
      odds: fit(sample(peers), odds.terms, 'odds'),
      error: quantile(calibration, ((i * 37 % BOOTSTRAPS) + 0.5) / BOOTSTRAPS)
    }));
    const coefficients = Object.fromEntries([['cap', capFit], ['odds', oddsFit]].map(([key, fitted]) => [
      key, fitted.names.slice(1).map((name, index) => {
        const i = index + 1;
        const weights = draws.map(draw => draw[key].weights[i]);
        const center = mean(weights);
        return {
          name, value: fitted.weights[i] + Number(name === 'TVL elasticity'),
          se: Math.sqrt(mean(weights.map(x => (x - center) ** 2)) * BOOTSTRAPS / (BOOTSTRAPS - 1))
        };
      })
    ]));
    return { comps, peers, cap, odds, capFit, oddsFit, draws, coefficients, audit: rangeAudit(comps) };
  }

  function impliedValue(p, model, withBands = true) {
    const launch = Math.exp(capLog(p, model.capFit));
    const odds = tokenOdds(p, model.oddsFit);
    const point = launch * odds.forward;
    if (!withBands) return { launch, odds, point };
    const draws = sorted(model.draws.map(draw =>
      Math.exp(capLog(p, draw.cap) + draw.error) * tokenOdds(p, draw.odds).forward));
    return { launch, odds, point, bands: BANDS.map(q => quantile(draws, q)) };
  }

  function nearestPeers(p, model) {
    return model.comps.map(peer => ({
      peer, distance: Math.abs(logTVL(p) - logTVL(peer))
        + (p.category === peer.category ? 0 : groupOf(p) === groupOf(peer) && groupOf(p) >= 0 ? 0.5 : 1.15)
        + 0.15 * Math.abs(Math.log1p(p.chains.length) - Math.log1p(peer.chains.length))
    })).sort((a, b) => a.distance - b.distance || compare(a.peer.slug, b.peer.slug)).slice(0, 5).map(x => x.peer);
  }

  const api = { BUCKETS, CAP_TERMS, ODDS_TERMS, BOOTSTRAPS, MIN_GAIN, YEAR, ledgerOf, fitModel,
    impliedValue, tokenOdds, nearestPeers, groupOf, compare };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Radar = api;
})(globalThis);
