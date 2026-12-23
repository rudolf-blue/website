importScripts("2048-wasm.js");

let solver, depth = 2;
let tight = 3; // looks one move further with this few empty cells

const unzip = async url => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url);
  return new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
};

async function load() {
  const data = await unzip("2048-net.bin");
  const n = (data.length - 20) / 2;
  const mod = await Solver();
  const scale = mod._malloc(20), weights = mod._malloc(2 * n);
  mod.HEAPU8.set(data.subarray(0, 20), scale);
  for (let i = 0; i < n; i++) {
    mod.HEAPU8[weights + 2 * i] = data[20 + i];
    mod.HEAPU8[weights + 2 * i + 1] = data[20 + n + i];
  }
  mod._load(weights, scale, Math.floor(Math.random() * 2 ** 31));
  mod._free(weights);
  solver = mod;
  postMessage("ready");
}

// 25 MB so it loads later
async function loadBig() {
  const data = await unzip("2048-big.bin");
  importScripts("2048-big-wasm.js");
  const mod = await BigSolver();
  const file = mod._malloc(data.length);
  mod.HEAPU8.set(data, file);
  mod._load(file, Math.floor(Math.random() * 2 ** 31));
  mod._free(file);
  const from = solver._tiles(), to = mod._malloc(16);
  mod.HEAPU8.set(solver.HEAPU8.subarray(from, from + 16), to);
  mod._put(to, solver._points());
  mod._free(to);
  solver = mod;
  depth = 1;
  tight = 5;
  postMessage("big");
}

onmessage = e => {
  if (e.data == "big") {
    loadBig().catch(() => {}); // the small one keeps playing
    return;
  }
  if (e.data.restart) solver._restart();
  let over = false;
  for (let i = 0; i < e.data.moves && !over; i++) over = !solver._step(depth, tight);
  const p = solver._tiles();
  const board = [...solver.HEAPU8.subarray(p, p + 16)].map(v => v ? 2 ** v : 0);
  postMessage({board, score: solver._points() >>> 0, over});
};

load();
