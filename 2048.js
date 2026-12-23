// browser version of old/game.cpp
const BG = {0: "#3a3a3a", 2: "#ffffd7", 4: "#ffd7af", 8: "#ffaf87", 16: "#ff875f",
  32: "#ff5f5f", 64: "#ff005f", 128: "#ffff87", 256: "#ffff5f", 512: "#ffff00",
  1024: "#ffd700", 2048: "#ffaf00", 4096: "#d7afff",
  8192: "#af87ff", 16384: "#87afff", 32768: "#5fd7ff"};
const touch = matchMedia("(pointer: coarse)").matches;
const KEYS = {ArrowUp: "U", ArrowDown: "D", ArrowLeft: "L", ArrowRight: "R"};
const term = document.getElementById("game");

const pace = document.getElementById("game-speed");
const rate = () => Math.round(2 ** pace.value);
let owed = 0, last = 0;

const net = new Worker("2048-worker.js");
let board, score, timer, ready = false, waiting = false, playing = false;

function line(dir, i) {
  const cells = [];
  for (let j = 0; j < 4; j++) {
    const k = dir == "R" || dir == "D" ? 3 - j : j;
    cells.push(dir == "L" || dir == "R" ? 4 * i + k : 4 * k + i);
  }
  return cells;
}

function move(dir) {
  let moved = false;
  for (let i = 0; i < 4; i++) {
    const cells = line(dir, i);
    const tiles = cells.map(c => board[c]).filter(v => v);
    for (let j = 0; j + 1 < tiles.length; j++) {
      if (tiles[j] == tiles[j + 1]) {
        tiles[j] *= 2;
        score += tiles[j];
        tiles.splice(j + 1, 1);
      }
    }
    cells.forEach((c, j) => {
      const v = tiles[j] || 0;
      if (board[c] != v) moved = true;
      board[c] = v;
    });
  }
  return moved;
}

function addTile() {
  const empty = [...board.keys()].filter(i => !board[i]);
  board[empty[Math.floor(Math.random() * empty.length)]] = Math.random() < 0.1 ? 4 : 2;
}

function canMove() {
  return board.some((v, i) => !v || (i % 4 < 3 && v == board[i + 1]) || (i < 12 && v == board[i + 4]));
}

function help() {
  if (!touch) return "Use Arrow Keys to move, Q to quit";
  return playing ? "Swipe to move, tap to quit" : "Tap to play";
}

function draw() {
  let s = '\n<b style="color:#00d7d7">  2048 GAME</b>\n  Score: ' + score +
    "\n\n  " + help() + "\n\n";
  for (let r = 0; r < 4; r++) {
    const row = board.slice(4 * r, 4 * r + 4);
    const cell = (v, text) => `<span style="background:${BG[v] || "#5fffaf"}">${text.padStart(6)}</span>`;
    s += "  " + row.map(v => cell(v, v ? String(v) : "")).join("") + "\n";
    s += "  " + row.map(v => cell(v, "")).join("") + "\n";
  }
  s += "\n";
  if (!canMove()) s += '  <b style="color:#ff5f5f">Game Over! No more moves.</b>\n';
  term.innerHTML = s;
}

function newGame() {
  board = Array(16).fill(0);
  score = 0;
  addTile();
  addTile();
  draw();
}

function ask(restart) {
  if (playing || waiting || !ready) return;
  waiting = true;
  owed = 0;
  last = performance.now();
  net.postMessage({restart, moves: 1});
}

function next() {
  if (playing || waiting || !ready) return;
  const now = performance.now();
  // the cap keeps the page from freezing up when the network falls behind
  owed = Math.min(owed + (now - last) / 1000 * rate(), 32);
  last = now;
  if (owed < 1) return requestAnimationFrame(next);
  const moves = Math.floor(owed);
  owed -= moves;
  waiting = true;
  net.postMessage({moves});
}

function showPace() {
  pace.nextElementSibling.textContent = rate();
}
pace.addEventListener("input", showPace);
showPace();

const seen = new IntersectionObserver(entries => {
  if (!entries.some(x => x.isIntersecting)) return;
  seen.disconnect();
  net.postMessage("big");
});

net.onmessage = e => {
  if (e.data == "ready") {
    ready = true;
    ask(true);
    // the bigger network is too much for a phone
    if (innerWidth > 700 && !navigator.connection?.saveData) seen.observe(term);
    return;
  }
  if (e.data == "big") {
    term.dataset.net = "big";
    return;
  }
  waiting = false;
  if (playing) return;
  ({board, score} = e.data);
  draw();
  if (e.data.over) timer = setTimeout(ask, 4000, true);
  else requestAnimationFrame(next);
};

function play() {
  clearTimeout(timer);
  playing = true;
  term.classList.add("playing");
  newGame();
}

function quit() {
  if (!ready) return;
  playing = false;
  term.classList.remove("playing");
  newGame();
  ask(true);
}

function turn(dir) {
  if (!move(dir)) return;
  addTile();
  draw();
}

term.addEventListener("keydown", e => {
  if (e.key == "q" && playing) quit();
  else if (KEYS[e.key]) {
    e.preventDefault();
    if (playing) turn(KEYS[e.key]);
    else play();
  }
});

let down;
term.addEventListener("pointerdown", e => {
  if (e.pointerType == "touch" && e.isPrimary) down = e;
});
term.addEventListener("pointercancel", () => down = null);
term.addEventListener("pointerup", e => {
  if (!down || e.pointerId != down.pointerId) return;
  const x = e.clientX - down.clientX, y = e.clientY - down.clientY;
  const far = Math.max(Math.abs(x), Math.abs(y));
  down = null;
  if (far < 10) playing ? quit() : play();
  else if (playing && far > 20) turn(Math.abs(x) > Math.abs(y) ? (x > 0 ? "R" : "L") : (y > 0 ? "D" : "U"));
});

newGame();
