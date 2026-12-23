const SCALES = [0.25, 0.35, 0.5, 0.75, 1];
const QUALITIES = [0, 5, 10, 16, 24, 34, 46, 60, 75, 88, 100];
const MIN_POINTS = 100, MAX_POINTS = 35000;
const GRID = [...Array(12).keys()].map(i => Math.round(MIN_POINTS * (MAX_POINTS / MIN_POINTS) ** (i / 11)));

function Search() {
  const cores = navigator.hardwareConcurrency || 4;
  const workers = Array.from({length: Math.max(2, Math.min(innerWidth < 700 ? 3 : 6, cores - 1))},
    () => new Worker("lowpoly-worker.js"));
  const idle = [...workers], running = new Map();
  let queue = [], cache = new Map(), turn = 0, epoch = 0, next = 0, ready;
  let polys = [], jpegs = {}, fits = [], pixels = 0;

  function pump() {
    while (idle.length && queue.length) {
      // newest request first, then small fits, jpegs and big fits
      let k = 0;
      const rank = q => q.turn || (q.msg.kind != "fit" ? 0 : q.msg.points < 2000 ? 0.5 : -q.msg.points);
      queue.forEach((q, i) => { if (rank(q) > rank(queue[k])) k = i; });
      const [q] = queue.splice(k, 1), w = idle.pop();
      q.sent = true;
      running.set(++next, q);
      w.postMessage({...q.msg, job: next});
    }
  }

  for (const w of workers) w.onmessage = ({data}) => {
    if (!data.job) return;
    const q = running.get(data.job);
    running.delete(data.job);
    idle.push(w);
    if (q.epoch == epoch) {
      q.keep?.(data.result);
      q.done(data.result);
    }
    pump();
  };

  function ask(key, msg, urgent, keep) {
    let q = cache.get(key);
    if (!q) {
      q = {key, msg, keep, epoch, turn: 0};
      q.promise = new Promise(f => q.done = f);
      cache.set(key, q);
      queue.push(q);
    }
    if (urgent) q.turn = turn;
    pump();
    return q.promise;
  }

  const byX = (a, b) => a.x - b.x;

  function keep(p) {
    if (!p.size) return;
    polys.push({x: Math.log(Math.max(1, p.points)), size: Math.log(p.size), scores: p.scores, p});
    polys.sort(byX);
  }

  const coarse = n => {
    const gap = Math.sqrt(pixels / n);
    return gap >= 40 ? 3 : gap >= 18 ? 2 : 1;
  };
  function fitGrid() {
    fits = [];
    GRID.forEach((points, i) => {
      const before = i && coarse(GRID[i - 1]) == coarse(points) && fits[i - 1];
      const fit = async () =>
        ask(`fit ${i}`, {kind: "fit", points, seed: before && (await before).seed}, false, keep);
      fits.push(fit());
    });
  }

  async function reached(f) {
    const mine = turn;
    for (let i = 0; i < fits.length; i++) {
      const wanted = [...cache.values()].find(q => q.key == `fit ${i}`);
      if (wanted && mine == turn) wanted.turn = turn;
      if (f(await fits[i])) return i;
    }
    return fits.length - 1;
  }

  async function poly(points, bytes) {
    const get = p => points ? p.points : p.size, want = points || bytes, mine = epoch;
    const i = await reached(p => get(p) * 1.3 >= want);
    const best = await fits[i];
    if (mine != epoch || get(best) == want || get(best) < want && i == fits.length - 1) return best;
    const key = `poly ${points} ${bytes}`;
    return ask(key, {kind: "poly", points, bytes, seed: best.seed}, true, p => {
      keep(p);
      // the pictures are big so only some stay
      const old = [...cache.keys()].filter(k => k.startsWith("poly") && k != key && cache.get(k).sent);
      if (old.length > 20) {
        cache.get(old[0]).promise.then(r => polys.forEach(s => { if (s.p == r) s.p = null; }));
        cache.delete(old[0]);
      }
    });
  }

  function jpeg(scale, quality, urgent = true) {
    return ask(`jpeg ${scale} ${quality}`, {kind: "jpeg", scale, quality}, urgent, j => {
      jpegs[scale].push({x: quality, size: Math.log(j.size), scores: j.scores, j});
      jpegs[scale].sort(byX);
    });
  }

  // where a curve first gets to v
  function reach(samples, f, v) {
    const i = samples.findIndex(s => f(s) >= v);
    if (i < 0) return {lo: samples.at(-1), x: null};
    if (!i) return {hi: samples[0], x: samples[0].x};
    const lo = samples[i - 1], hi = samples[i];
    return {lo, hi, x: lo.x + (hi.x - lo.x) * (v - f(lo)) / (f(hi) - f(lo))};
  }

  function at(samples, f, x) {
    const i = samples.findIndex(s => s.x >= x);
    if (i < 1) return f(i < 0 ? samples.at(-1) : samples[0]);
    const a = samples[i - 1], b = samples[i];
    return b.x == a.x ? f(b) : f(a) + (f(b) - f(a)) * (x - a.x) / (b.x - a.x);
  }

  const by = k => s => s.scores[k], bySize = s => s.size;
  const metrics = (want, metric) => metric < 0 ? want.flatMap((v, k) => isNaN(v) ? [] : [k]) : [metric];

  // lowest quality where f gets to v
  async function refine(scale, f, v, stale) {
    for (;;) {
      const r = reach(jpegs[scale], f, v);
      const lo = r.lo ? r.lo.x : -1, hi = r.hi ? r.hi.x : 101;
      if (hi - lo <= 1) {
        // scores can dip so a few lower ones get a look too
        const lower = await Promise.all([4, 3, 2].filter(d => hi <= 100 && hi - d >= 0).map(d => jpeg(scale, hi - d)));
        if (stale()) return {};
        const early = lower.find(j => f({size: Math.log(j.size), scores: j.scores}) >= v);
        return {hi: early || r.hi?.j, lo: r.lo?.j};
      }
      const guess = r.lo && r.hi ? Math.ceil(r.x) : (lo + hi) >> 1;
      const q = Math.max(lo + 1, Math.min(hi - 1, guess));
      await Promise.all([jpeg(scale, q), q - 1 > lo && jpeg(scale, q - 1)]);
      if (stale()) return {};
    }
  }

  const guessSize = (scale, k, v) => {
    const {x} = reach(jpegs[scale], by(k), v);
    return x == null ? Infinity : at(jpegs[scale], bySize, x);
  };

  // smallest jpeg for each score
  const matchJpegs = (want, stale) => Promise.all(want.map(async (v, k) => {
    if (isNaN(v)) return null;
    const guesses = SCALES.map(s => guessSize(s, k, v));
    const close = SCALES.filter((s, i) => guesses[i] < Math.min(...guesses) + 0.2 || !isFinite(Math.min(...guesses)));
    const found = await Promise.all(close.map(s => refine(s, by(k), v, stale)));
    return found.map(r => r.hi).filter(Boolean).sort((a, b) => a.size - b.size)[0] || null;
  }));

  // best looking jpeg that fits in the size
  async function jpegOfSize(bytes, stale) {
    const found = await Promise.all(SCALES.map(s => refine(s, bySize, Math.log(bytes + 0.5), stale)));
    if (stale()) return;
    const fits = found.map(r => r.lo).filter(j => j && j.size <= bytes);
    if (fits.length) return fits.sort((a, b) => b.scores[2] - a.scores[2])[0];
    return found.map(r => r.hi).filter(Boolean).sort((a, b) => a.size - b.size)[0];
  }

  function guessPoints(want, metric) {
    const xs = metrics(want, metric).map(k => reach(polys, by(k), want[k]).x);
    return xs.includes(null) ? null : Math.max(...xs);
  }

  // about the fewest points that beat the jpeg
  async function matchPoly(want, metric, stale) {
    const good = p => p.size && metrics(want, metric).every(k => p.scores[k] >= want[k]);
    await reached(good);
    if (stale()) return;
    let x = guessPoints(want, metric);
    if (x == null) return null;
    let best = null;
    for (let i = 0; i < 4; i++) {
      const tries = [-0.03, 0, 0.03].map(d => Math.round(Math.exp(x + d)))
        .map(n => Math.max(MIN_POINTS, Math.min(MAX_POINTS, n)));
      const found = await Promise.all([...new Set(tries)].map(n => poly(n, 0)));
      if (stale()) return;
      const pass = found.find(good);
      if (pass && (pass != found[0] || tries[0] == MIN_POINTS)) return pass;
      if (pass) best = pass;
      else if (best) return best;
      x += pass ? -0.09 : 0.09;
    }
    return best;
  }

  return {
    poly, matchJpegs, jpegOfSize, matchPoly,
    rough: (points, bytes) => ask(`rough ${points} ${bytes}`, {kind: "rough", points, bytes}, true),
    get fitted() { return polys.length >= GRID.length; },
    get ready() { return ready; },
    detail: count => ask(`detail ${count}`, {kind: "detail", count}, true),
    begin() {
      turn++;
      queue = queue.filter(q => {
        if (!q.turn) return true;
        if (q.msg.kind == "fit" || q.msg.kind == "jpeg" && QUALITIES.includes(q.msg.quality)) {
          q.turn = 0;
          return true;
        }
        cache.delete(q.key);
        return false;
      });
    },
    load(img) {
      epoch++;
      queue = [];
      cache = new Map();
      polys = [];
      jpegs = Object.fromEntries(SCALES.map(s => [s, []]));
      for (const w of workers) w.postMessage({kind: "photo", img});
      pixels = img.width * img.height;
      fitGrid();
      ready = Promise.all(SCALES.flatMap(s => QUALITIES.map(q => jpeg(s, q, false)))).then(() => true);
    },
    guess(drive, amount, metric) {
      if (polys.length < GRID.length || SCALES.some(s => jpegs[s].length < QUALITIES.length)) return null;
      let x, bytes = amount;
      if (drive == "points") x = Math.log(amount);
      else if (drive == "size") x = reach(polys, bySize, Math.log(amount)).x ?? polys.at(-1).x;
      else {
        const all = SCALES.map(s => {
          const q = reach(jpegs[s], bySize, Math.log(amount)).x ?? 100;
          return polys[0].scores.map((_, k) => at(jpegs[s], by(k), q));
        }).filter((_, i) => i == 4 || jpegs[SCALES[i]][0].size <= Math.log(amount));
        x = guessPoints(all.sort((a, b) => b[2] - a[2])[0], metric) ?? polys.at(-1).x;
      }
      if (drive != "size") bytes = Math.exp(at(polys, bySize, x));
      if (drive != "jpeg") {
        const want = polys[0].scores.map((_, k) => at(polys, by(k), x));
        amount = Math.exp(Math.min(...metrics(want, metric).flatMap(k => SCALES.map(s => guessSize(s, k, want[k])))));
      }
      return {points: Math.round(Math.exp(x)), size: bytes, jpeg: amount};
    },
    nearestJpeg(bytes) {
      const all = SCALES.flatMap(s => jpegs[s]).filter(s => s.size <= Math.log(bytes) + 0.05);
      return all.sort((a, b) => b.scores[2] - a.scores[2])[0]?.j;
    },
    nearest(points) {
      const x = Math.log(points);
      return polys.filter(s => s.p).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0]?.p;
    },
  };
}
