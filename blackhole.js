// same shader as the terminal version
const COLS = 100, ROWS = 36, W = COLS * 2, H = ROWS * 4, DOT = 3;
const screen = document.getElementById("blackhole");
const gl = document.createElement("canvas").getContext("webgl2");

const SHADER = `#version 300 es
precision highp float;
uniform vec3 pos, right, up, fwd;
uniform float time;
out vec4 color;

const float FOV_TAN = 0.24933, R_IN = 6.0, R_OUT = 15.0, SEED = 7.0;

float hash21(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float hash31(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p), w = f * f * (3.0 - 2.0 * f);
  vec2 o = vec2(0, 1);
  return mix(
    mix(mix(hash31(i), hash31(i + o.yxx), w.x), mix(hash31(i + o.xyx), hash31(i + o.yyx), w.x), w.y),
    mix(mix(hash31(i + o.xxy), hash31(i + o.yxy), w.x), mix(hash31(i + o.xyy), hash31(i + o.yyy), w.x), w.y),
    w.z);
}

vec3 sky(vec3 dir) {
  float amp = 0.5, frq = 1.0, sum = 0.0;
  for (int i = 0; i < 5; i++) {
    sum += amp * noise((dir * 11.0 + SEED * 1.7) * frq);
    frq *= 2.07;
    amp *= 0.5;
  }
  float d = dot(dir, normalize(vec3(0.31, 0.86, 0.40)));
  float cloud = sum * sum * (0.35 + 0.65 * exp(-3.4 * d * d));
  vec3 col = vec3(0.03) + 1.5 * cloud *
    mix(vec3(0.24, 0.28, 0.62), vec3(0.76, 0.42, 0.30), clamp(cloud * 1.6, 0.0, 1.0));

  vec3 g = dir * 43.0 + SEED * 7.13, id = floor(g);
  float h = hash31(id);
  if (h < 0.3) {
    vec3 off = vec3(hash31(id + vec3(11, 3, 7)), hash31(id + vec3(5, 23, 1)), hash31(id + vec3(91, 17, 53))) - 0.5;
    float dist = length(fract(g) - 0.5 - off * 0.6);
    float b = pow(hash31(id + vec3(29, 61, 13)), 14.0) * 9.0 * (1.0 - smoothstep(0.02, 0.30, dist));
    col += b * mix(vec3(1.0, 0.74, 0.55), vec3(0.60, 0.76, 1.0), fract(h * 7.31));
  }
  return col;
}

vec3 physDir(vec3 t, float invR, vec3 rh) {
  float tr = dot(t, rh);
  return normalize(t - tr * rh + tr / sqrt(max(1.0 - 2.0 * invR, 1e-4)) * rh);
}

float disk(float r, vec3 p, vec3 march) {
  vec3 rh = p / r;
  float n = noise(vec3(rh.xy * 2.5, r * 1.9 + time * 0.4));
  float glow = pow(R_IN / r, 3.0) * (1.0 + 0.15 * (n * 2.0 - 1.0));
  float beta = sqrt(1.0 / r);
  float mu = dot(physDir(-march, 1.0 / r, rh), normalize(cross(vec3(0, 0, 1), rh)));
  // gravitational redshift and doppler
  float g = sqrt((1.0 - 2.0 / length(pos)) / (1.0 - 2.0 / r)) * sqrt(1.0 - beta * beta) / (1.0 - beta * mu);
  return glow * g * g * g * g;
}

// light path around a black hole: u = 1/r, u'' = 3u^2 - u, stepped with RK4
vec3 trace(vec3 rd) {
  float r0 = length(pos), u = 1.0 / r0;
  vec3 e1 = pos / r0;
  float cp = dot(rd, e1), sp2 = max(1.0 - cp * cp, 0.0);
  if (sp2 < 1e-10) return vec3(0);
  vec3 e2 = normalize(rd - cp * e1);
  float b2 = r0 * r0 * sp2 / (1.0 - 2.0 / r0);
  float v = sqrt(max(1.0 / b2 - u * u + 2.0 * u * u * u, 1e-12));
  float phi = 0.0, zp = pos.z, up_ = u, vp = v, pp = 0.0;

  for (int i = 0; i < 600; i++) {
    if (u >= 0.5) return vec3(0);
    float z = (cos(phi) * e1.z + sin(phi) * e2.z) / u;
    if (i > 0 && zp * z < 0.0) {
      float t = zp / (zp - z), um = mix(up_, u, t), r = 1.0 / um;
      if (r >= R_IN && r <= R_OUT) {
        float pm = mix(pp, phi, t);
        vec3 rh = cos(pm) * e1 + sin(pm) * e2, th = cos(pm) * e2 - sin(pm) * e1;
        return vec3(disk(r, r * rh, -mix(vp, v, t) / (um * um) * rh + r * th));
      }
    }
    float h = min(0.35 / (1.0 + 200.0 * u * u), 0.25);
    float q1 = 3.0 * u * u - u;
    float u2 = u + 0.5 * h * v, v2 = v + 0.5 * h * q1, q2 = 3.0 * u2 * u2 - u2;
    float u3 = u + 0.5 * h * v2, v3 = v + 0.5 * h * q2, q3 = 3.0 * u3 * u3 - u3;
    float u4 = u + h * v3, v4 = v + h * q3, q4 = 3.0 * u4 * u4 - u4;
    up_ = u; vp = v; pp = phi; zp = z;
    u += h / 6.0 * (v + 2.0 * v2 + 2.0 * v3 + v4);
    v += h / 6.0 * (q1 + 2.0 * q2 + 2.0 * q3 + q4);
    phi += h;
    if (v < 0.0 && 1.0 / max(u, 1e-9) > 110.0) {
      vec3 rh = cos(phi) * e1 + sin(phi) * e2, th = cos(phi) * e2 - sin(phi) * e1;
      return sky(physDir(-v / (u * u) * rh + th / u, u, rh));
    }
  }
  return vec3(0);
}

void main() {
  vec2 res = vec2(${W}, ${H}), cell = floor(gl_FragCoord.xy);
  vec3 sum = vec3(0);
  for (int i = 0; i < 4; i++) {
    vec2 s = vec2(i & 1, i >> 1);
    float jx = hash21(cell * 2.0 + s + vec2(SEED * 3.71, time * 17.0));
    float jy = hash21(vec2(jx * 91.7 + s.x * 7.0, cell.y + time) + vec2(SEED * 5.19, 11.3));
    vec2 p = ((cell + (s + vec2(jx, jy)) / 2.0) / res * 2.0 - 1.0) * FOV_TAN * vec2(res.x / res.y, 1);
    sum += trace(normalize(fwd + right * p.x + up * p.y));
  }
  float light = dot(sum, vec3(1)) / 12.0;
  color = vec4(1.0 - exp(-3.5 * light), 0, 0, 1);
}`;

const PALETTE = [[0, .14, .02, .35], [.35, .5, .05, 1], [.65, .92, .05, .6], [.88, 1, .1, .15],
  [.97, 1, .28, .02], [1, 1, .45, 0]];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const colors = [];
for (let i = 0; i < 256; i++) {
  const t = i / 255, k = Math.max(1, PALETTE.findIndex(s => t <= s[0]));
  const a = PALETTE[k - 1], b = PALETTE[k], f = (t - a[0]) / (b[0] - a[0]);
  colors.push([1, 2, 3].map(c => a[c] + (b[c] - a[c]) * f));
}
const lum = colors.map((c, i) => (i / 255) ** 1.4);

function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
  return s;
}

function start() {
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, `#version 300 es
    void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }`));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, SHADER));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
  gl.useProgram(prog);
  gl.canvas.width = W;
  gl.canvas.height = H;
  gl.viewport(0, 0, W, H);

  const ctx = screen.getContext("2d");
  const pixels = new Uint8Array(W * H * 4);
  const set = (name, v) => gl.uniform3fv(gl.getUniformLocation(prog, name), v);
  let az = 0, el = 30, time = 0, last = 0;

  function draw() {
    const a = az * Math.PI / 180, e = el * Math.PI / 180, d = 66;
    const ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e);
    set("pos", [d * ce * ca, d * ce * sa, d * se]);
    set("fwd", [-ce * ca, -ce * sa, -se]);
    set("right", [-sa, ca, 0]);
    set("up", [-se * ca, -se * sa, ce]);
    gl.uniform1f(gl.getUniformLocation(prog, "time"), time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    ctx.fillStyle = "#171717";
    ctx.fillRect(0, 0, screen.width, screen.height);
    for (let cy = 0; cy < ROWS; cy++) {
      for (let cx = 0; cx < COLS; cx++) {
        const lit = [], sum = [0, 0, 0];
        for (let i = 0; i < 8; i++) {
          const x = cx * 2 + i % 2, y = cy * 4 + (i >> 1);
          const v = pixels[((H - 1 - y) * W + x) * 4];
          if (lum[v] >= (BAYER[(y & 3) * 4 + (x & 3)] + .5) / 16 * .9) {
            lit.push([x, y]);
            for (let c = 0; c < 3; c++) sum[c] += colors[v][c];
          }
        }
        if (!lit.length) continue;
        ctx.fillStyle = `rgb(${sum.map(s => Math.round(255 * (s / lit.length) ** .75))})`;
        for (const [x, y] of lit) ctx.fillRect(x * DOT, y * DOT, DOT - 1, DOT - 1);
      }
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const box = screen.getBoundingClientRect();
    if (now - last < 50 || box.bottom < 0 || box.top > innerHeight) return;
    last = now;
    time = (time + .06) % 600;
    az += .4;
    draw();
  }

  let from;
  screen.addEventListener("pointerdown", e => {
    screen.setPointerCapture(e.pointerId);
    from = e;
  });
  screen.addEventListener("pointermove", e => {
    if (!e.buttons || e.pointerId != from?.pointerId) return;
    az -= (e.clientX - from.clientX) * .5;
    el = Math.max(-85, Math.min(85, el + (e.clientY - from.clientY) * .5));
    from = e;
  });
  draw();
  requestAnimationFrame(frame);
  return true;
}

// no webgl: show a recording instead
if (!gl || !start()) {
  const img = new Image();
  img.src = "images/blackhole.gif";
  screen.replaceWith(img);
}
