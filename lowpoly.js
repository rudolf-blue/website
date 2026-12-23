(async () => {
  const get = id => document.getElementById(id);
  const canvas = get("lowpoly"), ctx = canvas.getContext("2d");
  const jpegCanvas = get("jpeg"), pngCanvas = get("png"), pngCaption = get("png-size");
  const caption = get("lowpoly-size"), jpegCaption = get("jpeg-size");
  const table = get("lowpoly-scores"), status = get("lowpoly-status"), more = get("lowpoly-more");
  const sliders = {points: get("points"), size: get("size"), jpeg: get("jpeg-quality")};
  const search = Search();
  let photo, id = 0, shown = 0, drawn = 0, count = 0, size = 0, jpegSize = 0, pngSize = 0;
  let metric = -1, last, current; // -1 picks the score where jpeg does best

  // every slider is on a log scale
  function range(name) {
    if (name == "points") return [MIN_POINTS, MAX_POINTS];
    const pixels = photo.width * photo.height;
    // 0.005 to 1 bit per pixel
    return name == "size" ? [Math.max(60, pixels * 0.005 / 8), Math.max(400, pixels / 8)] :
      [Math.max(700, pixels * 0.01 / 8), Math.max(3000, pixels / 8)];
  }
  function value(name) {
    const [lo, hi] = range(name);
    return Math.round(lo * (hi / lo) ** (sliders[name].value / 100));
  }
  function place(name, v) {
    const [lo, hi] = range(name);
    sliders[name].value = 100 * Math.log(Math.max(1, v) / lo) / Math.log(hi / lo);
  }

  // toBlob makes huge pngs
  async function pngBytes({data, width, height}) {
    const n = width * 3, rows = new Uint8Array((n + 1) * height);
    let above = new Uint8Array(n + 3), now = new Uint8Array(n + 3);
    const tries = Array.from({length: 5}, () => new Uint8Array(n));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) now[3 * x + c + 3] = data[4 * (y * width + x) + c];
      const sums = [0, 0, 0, 0, 0];
      for (let i = 0; i < n; i++) {
        const v = now[i + 3], a = now[i], b = above[i + 3], c = above[i];
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        const guesses = [0, a, b, (a + b) >> 1, paeth];
        for (let f = 0; f < 5; f++) {
          const d = tries[f][i] = v - guesses[f];
          sums[f] += Math.abs(d << 24 >> 24);
        }
      }
      const best = sums.indexOf(Math.min(...sums));
      rows[y * (n + 1)] = best;
      rows.set(tries[best], y * (n + 1) + 1);
      [above, now] = [now, above];
    }
    const zip = new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"));
    // 57 bytes of header and chunk names
    return (await new Response(zip).arrayBuffer()).byteLength + 57;
  }

  async function load(file) {
    const img = await createImageBitmap(file);
    const s = Math.min(1, 1000 / Math.max(img.width, img.height));
    canvas.width = Math.max(2, Math.round(img.width * s));
    canvas.height = Math.max(2, Math.round(img.height * s));
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    photo = ctx.getImageData(0, 0, canvas.width, canvas.height);
    pngCanvas.width = photo.width;
    pngCanvas.height = photo.height;
    pngCanvas.getContext("2d").putImageData(photo, 0, 0);
    pngSize = await pngBytes(photo);
    size = 0;
    showPng();
    search.load(photo);
  }

  const kb = n => n < 1e6 ? (n / 1000).toFixed(1) + " KB" : (n / 1e6).toFixed(2) + " MB";
  const say = (el, values, name = "text") =>
    el.textContent = el.dataset[name].replace(/\{(\w+)\}/g, (all, k) => values[k] ?? all);
  function tell(text) {
    status.textContent = text;
    status.classList.remove("old");
  }
  function showPng() {
    if (size) say(pngCaption, {size: kb(pngSize)});
  }
  const label = (name, text) => sliders[name].nextElementSibling.textContent = text;
  const compare = (a, b) => {
    const diff = Math.min(99, Math.round(100 * (1 - a / b)));
    return `${Math.abs(diff)}% ${diff < 0 ? "bigger" : "smaller"}`;
  };

  function showPoly(p) {
    ctx.putImageData(new ImageData(p.out, photo.width, photo.height), 0, 0);
    count = p.count;
    size = p.size;
    say(caption, {size: kb(size), polygons: count.toLocaleString()});
    showPng();
  }

  function move(name, v, drive) {
    label(name, name == "points" ? v.toLocaleString() : kb(v));
    if (name != drive) place(name, v);
  }

  async function showJpeg(j) {
    const me = ++drawn, img = await createImageBitmap(j.blob);
    if (me != drawn) return;
    jpegCanvas.width = photo.width;
    jpegCanvas.height = photo.height;
    const g = jpegCanvas.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, photo.width, photo.height);
    jpegSize = j.size;
    say(jpegCaption, {size: kb(j.size), quality: j.quality});
  }

  // gmsd is an error so lower is better
  const NAMES = ["PSNR", "SSIM", "MS-SSIM", "GMSD", "VIF"];
  const row = (tag, cells) => {
    const tr = table.insertRow();
    for (const c of cells) tr.appendChild(document.createElement(tag)).textContent = c;
    return tr;
  };
  row("th", ["", "score", "JPEG needs", "low poly is"]);
  const rows = NAMES.map((name, i) => {
    const tr = row("td", ["", "", "", ""]), button = document.createElement("button");
    button.textContent = name;
    tr.cells[0].appendChild(button);
    tr.addEventListener("click", () => {
      metric = i == metric ? -1 : i;
      mark(i);
      if (more.disabled) run(...last);
      else run("score");
    });
    return tr;
  });
  const mark = pick => rows.forEach((tr, i) => {
    tr.className = i == pick ? "picked" : "";
    tr.querySelector("button").setAttribute("aria-pressed", i == pick);
  });

  function showTable({scores, sizes, pick}) {
    table.style.visibility = "";
    rows.forEach((tr, i) => {
      tr.style.visibility = isNaN(scores[i]) ? "hidden" : "";
      const cells = [i ? Math.abs(scores[i]).toFixed(3) : scores[i].toFixed(1) + " dB",
        sizes[i] ? kb(sizes[i]) : "can't match", sizes[i] ? compare(size, sizes[i]) : ""];
      cells.forEach((c, k) => tr.cells[k + 1].textContent = c);
    });
    mark(pick);
  }
  const hideTable = () => table.style.visibility = "hidden";
  hideTable();

  function showDetail({out, count: n}) {
    hideTable();
    jpegCanvas.width = photo.width;
    jpegCanvas.height = photo.height;
    jpegCanvas.getContext("2d").drawImage(canvas, 0, 0);
    ctx.putImageData(new ImageData(out, photo.width, photo.height), 0, 0);
    say(caption, {polygons: n.toLocaleString()}, "detail");
    say(jpegCaption, {polygons: count.toLocaleString()}, "detail");
    tell("");
  }

  async function run(drive, amount) {
    const me = ++id, stale = () => me != id;
    more.disabled = true;
    search.begin();
    if (drive == "detail") {
      tell("adding detail, this can take a while...");
      const d = await search.detail(amount);
      if (!stale()) showDetail(d);
      return;
    }
    const same = drive == "score";
    if (status.textContent) status.classList.add("old");
    else tell("working...");
    if (!same) {
      last = [drive, amount];
      label(drive, drive == "points" ? amount.toLocaleString() : kb(amount));
    }
    const guess = !same && search.guess(drive, amount, metric);
    if (guess) {
      for (const name in guess) move(name, guess[name], drive);
      const near = search.nearest(guess.points), other = search.nearestJpeg(guess.jpeg);
      if (drive == "jpeg") {
        if (near) showPoly(near);
      } else {
        if (other) showJpeg(other);
        setTimeout(() => {
          if (!stale() && shown < me && near) showPoly(near);
        }, 120);
      }
    }

    let poly, missed = false;
    if (same) poly = current;
    else if (drive == "jpeg") {
      await search.ready;
      if (stale()) return;
      const picked = await search.jpegOfSize(amount, stale);
      if (stale()) return;
      await showJpeg(picked);
      if (stale()) return;
      move("jpeg", picked.size, drive);
      poly = await search.matchPoly(picked.scores, metric, stale);
      if (stale()) return;
      if (!poly) {
        missed = true;
        poly = await search.poly(MAX_POINTS, 0);
      }
    } else {
      const mine = photo;
      if (!search.fitted) search.rough(drive == "points" ? amount : 0, drive == "size" ? amount : 0).then(p => {
        if (!stale() && shown < me && p.size) showPoly(p);
      });
      poly = await (drive == "points" ? search.poly(amount, 0) : search.poly(0, amount));
      if (poly.size && me > shown && mine == photo && last[0] == drive) {
        shown = me;
        showPoly(poly);
      }
    }
    if (stale()) return;
    if (!poly.size) {
      hideTable();
      tell("that picture is too small");
      more.disabled = false;
      return;
    }
    shown = me;
    current = poly;
    showPoly(poly);
    move("points", poly.points, drive);
    move("size", poly.size, drive);
    if (drive == "points" || drive == "size") {
      label(drive, drive == "points" ? poly.points.toLocaleString() : kb(poly.size));
    }

    await search.ready;
    if (stale()) return;
    const found = await search.matchJpegs(poly.scores, stale);
    if (stale()) return;
    let pick = metric;
    if (metric < 0) found.forEach((j, k) => { if (j && (pick < 0 || j.size < found[pick].size)) pick = k; });
    const jpeg = found[pick];
    if (jpeg) {
      await showJpeg(jpeg);
      if (stale()) return;
      move("jpeg", jpeg.size, drive);
    } else {
      jpegCanvas.width = jpegCanvas.width;
      jpegCaption.textContent = "";
    }
    showTable({scores: poly.scores, sizes: found.map(j => j && j.size), pick});
    more.disabled = false;
    if (missed) tell("low poly doesn't go any higher");
    else if (!jpeg) tell("a JPEG can't match this one");
    else {
      tell("");
      say(status, {difference: compare(size, jpegSize), score: NAMES[pick]});
    }
  }

  for (const name in sliders) sliders[name].addEventListener("input", () => run(name, value(name)));
  more.addEventListener("click", () => run("detail", count));
  get("lowpoly-file").addEventListener("change", async e => {
    if (!e.target.files[0]) return;
    try {
      await load(e.target.files[0]);
      metric = -1;
      run("points", value("points"));
    } catch (err) {
      tell("couldn't open that image, try a jpg or png");
    }
  });
  get("lowpoly-save").addEventListener("click", () => {
    const a = document.createElement("a");
    a.download = "lowpoly.png";
    a.href = canvas.toDataURL();
    a.click();
  });

  await load(await (await fetch("images/monarch.jpg")).blob());
  run("points", value("points"));
})();
