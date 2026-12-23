(async () => {
  const canvas = document.getElementById("fourier");
  const ctx = canvas.getContext("2d");
  const status = document.getElementById("fourier-status");
  const circles = document.getElementById("circles");
  const colors = document.getElementById("colors");
  const speed = document.getElementById("speed");
  const wasm = await (await fetch("fourier.wasm")).arrayBuffer();
  const code = await WebAssembly.compile(wasm);
  let x, photo, length, turns, last, before = 0;

  async function reset() {
    x = (await WebAssembly.instantiate(code, {})).exports;
  }

  function put(bytes) {
    const p = x.alloc(bytes.length);
    new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
    return p;
  }

  function play(len, w, h) {
    canvas.width = 1120;
    canvas.height = Math.round(1120 * h / w);
    if (canvas.height > 1120) {
      canvas.width = Math.round(1120 * w / h);
      canvas.height = 1120;
    }
    length = len;
    turns = 0;
    last = -1;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const box = canvas.getBoundingClientRect();
    if (!length || box.bottom < 0 || box.top > innerHeight) {
      before = now;
      return;
    }
    turns += Math.min(now - before, 100) / 3000 * speed.value;
    before = now;
    const t = Math.min(turns, length);
    if (t === last) return;
    last = t;
    const p = x.frame(t, canvas.width, canvas.height);
    const w = x.fw(), h = x.fh();
    const rgb = new Uint8Array(x.memory.buffer, p, w * h * 3);
    const img = ctx.createImageData(w, h);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      img.data[j] = rgb[i];
      img.data[j + 1] = rgb[i + 1];
      img.data[j + 2] = rgb[i + 2];
      img.data[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  // the first one is just the center point
  const terms = () => +circles.value + 1;

  async function build() {
    await reset();
    const len = x.photo(put(photo.data), photo.width, photo.height, +colors.value, terms());
    if (len <= 0) throw new Error("nothing to draw");
    return len;
  }

  async function load(file) {
    const img = await createImageBitmap(file);
    const s = Math.min(1, 600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * s));
    c.height = Math.max(1, Math.round(img.height * s));
    const g = c.getContext("2d");
    g.fillStyle = "white";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return g.getImageData(0, 0, c.width, c.height);
  }

  async function redraw() {
    length = 0;
    const len = await build();
    play(len, photo.width, photo.height);
  }

  function labels() {
    for (const s of [circles, colors, speed]) s.nextElementSibling.textContent = s.value;
    speed.nextElementSibling.textContent += "x";
  }

  canvas.addEventListener("click", () => { turns = 0; last = -1; });
  for (const s of [circles, colors, speed]) s.addEventListener("input", labels);
  circles.addEventListener("change", redraw);
  colors.addEventListener("change", redraw);
  document.getElementById("fourier-file").addEventListener("change", async e => {
    if (!e.target.files[0]) return;
    const old = photo;
    try {
      photo = await load(e.target.files[0]);
      await redraw();
      status.textContent = "";
    } catch (err) {
      photo = old;
      await redraw();
      status.textContent = "couldn't draw that image, try a jpg or png";
    }
  });

  labels();
  photo = await load(await (await fetch("images/wave.jpg")).blob());
  await redraw();
  requestAnimationFrame(frame);
})();
