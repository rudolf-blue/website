importScripts("lowpoly-wasm.js");
const ready = LowPoly();

let mod, src, photo, scaled;

function withPixels(data, f) {
  const p = mod._malloc(data.length);
  mod.HEAPU8.set(data, p);
  const out = f(p);
  mod._free(p);
  return out;
}

const read = p => new Uint8ClampedArray(mod.HEAPU8.slice(p, p + src.data.length).buffer);

const score = data => withPixels(data, p => {
  const s = mod._score(p) / 4;
  return [...mod.HEAPF32.subarray(s, s + 5)];
});

function picture(f) {
  return withPixels(src.data, p => {
    const size = f(p);
    if (!size) return {size};
    const out = read(p);
    return {out, size, count: mod._lpc_polys(), points: mod._lpc_points(), scores: score(out)};
  });
}

function withSeed(seed, f) {
  return withPixels(new Uint8Array(seed.buffer, seed.byteOffset, seed.byteLength), p => f(p, seed.length));
}

const jobs = {
  async photo({img}) {
    mod = await ready;
    src = img;
    photo = await createImageBitmap(img);
    scaled = {};
    withPixels(src.data, p => mod._reference(p, src.width, src.height));
  },

  rough: ({points, bytes}) => picture(p => mod._lpc(p, src.width, src.height, points, bytes)),

  fit({seed, points}) {
    const same = seed && seed[0] == mod._grid(points);
    const done = withSeed(same ? seed : new Int32Array(0), (s, n) => picture(p => mod._slow_fit(p, s, n, points)));
    const at = mod._seed() / 4;
    done.seed = mod.HEAP32.slice(at, at + mod._seed_size());
    return done;
  },

  // set points or bytes and leave the other at 0
  poly: ({seed, points, bytes}) =>
    withSeed(seed, (s, n) => picture(p => mod._resize(p, s, n, points, bytes))),

  async jpeg({scale, quality}) {
    const w = Math.max(1, Math.round(src.width * scale)), h = Math.max(1, Math.round(src.height * scale));
    if (!scaled[scale]) {
      const g = new OffscreenCanvas(w, h).getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(photo, 0, 0, w, h);
      scaled[scale] = g.getImageData(0, 0, w, h).data;
    }
    // convertToBlob gives different sizes in every browser
    const size = withPixels(scaled[scale], p => mod._jpeg(p, w, h, quality)), at = mod._jpeg_data();
    const blob = new Blob([mod.HEAPU8.slice(at, at + size)], {type: "image/jpeg"});
    const full = scaled.full ||= new OffscreenCanvas(src.width, src.height);
    const g = full.getContext("2d", {willReadFrequently: true});
    g.imageSmoothingQuality = "high";
    g.drawImage(await createImageBitmap(blob), 0, 0, full.width, full.height);
    const {data} = g.getImageData(0, 0, full.width, full.height);
    return {blob, size, scale, quality, scores: score(data)};
  },

  detail({count}) {
    // fewer rounds for big ones or it takes half a minute
    const rounds = count > 6000 ? 1 : count > 2000 ? 2 : 3;
    return withPixels(src.data, p => {
      const n = mod._detail(p, src.width, src.height, count, rounds);
      return {count: n, out: read(p)};
    });
  },
};

let line = Promise.resolve();
onmessage = ({data}) => {
  line = line.then(async () => {
    const result = await jobs[data.kind](data);
    postMessage({job: data.job, result}, result?.out ? [result.out.buffer] : []);
  });
};
