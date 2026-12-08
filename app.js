// app.js — UI wiring for Wasm Handcrafted Lab.
// Builds the hand-assembled module, runs the demos, and falls back to the
// pure-JS reference implementations if WebAssembly is unavailable or the
// module fails to validate (the demo never goes blank).
'use strict';

const $ = (id) => document.getElementById(id);
const Lab = window.WasmLab;

let wasm = null; // { bytes, exports } once instantiated
let lang = 'en';

function setLang(next) {
  lang = next;
  document.documentElement.lang = next === 'ja' ? 'ja' : 'en';
  $('langToggle').textContent = next === 'ja' ? 'English' : '日本語';
  document.querySelectorAll('[data-en]').forEach((el) => {
    el.textContent = el.dataset[next === 'ja' ? 'ja' : 'en'];
  });
}

function fmtMs(ms) {
  return ms < 1 ? ms.toFixed(3) + ' ms' : ms.toFixed(1) + ' ms';
}

async function init() {
  const badge = $('supportBadge');
  if (typeof WebAssembly === 'undefined') {
    badge.textContent = 'WebAssembly: NOT supported — JS fallback mode';
    badge.classList.add('warn');
    $('buildStatus').textContent = 'WebAssembly is not available in this browser. All demos below run with the pure-JS reference implementations.';
    return;
  }
  badge.textContent = 'WebAssembly: supported ✓';
  badge.classList.add('ok');
  try {
    const built = await Lab.instantiateModule();
    wasm = built;
    const info = Lab.inspectModule(built.bytes);
    $('buildStatus').textContent =
      `Module built in-browser: ${built.bytes.length} bytes, ${info.sections.length} sections, ` +
      `exports: ${info.exports.map((e) => e.name).join(', ')}. All functions validated by the browser.`;
    $('inspectOut').textContent =
      `Version ${info.version} · ${info.size} bytes\n` +
      info.sections.map((s) => `  section ${s.id} (${s.name}): ${s.size} bytes` + (s.count !== undefined ? `, ${s.count} entries` : '')).join('\n') +
      '\nExports:\n' +
      info.exports.map((e) => `  ${e.name} — ${e.kind} #${e.index}`).join('\n');
    $('hexOut').textContent = Lab.hexdump(built.bytes, 512);
  } catch (err) {
    badge.textContent = 'WebAssembly: module failed to validate';
    badge.classList.add('warn');
    $('buildStatus').textContent = 'The hand-built module failed validation: ' + err.message + ' — JS reference implementations are used instead.';
    $('inspectOut').textContent = 'Inspector unavailable: ' + err.message;
  }
}

// --- Playground ------------------------------------------------------------

$('runAdd').addEventListener('click', () => {
  const a = parseInt($('addA').value, 10) | 0;
  const b = parseInt($('addB').value, 10) | 0;
  const js = Lab.jsAdd(a, b);
  if (wasm) {
    const w = wasm.exports.add(a, b);
    $('addOut').textContent = `wasm add(${a}, ${b}) = ${w} · js = ${js} · ${w === js ? 'match ✓' : 'MISMATCH ✗'}`;
  } else {
    $('addOut').textContent = `js add(${a}, ${b}) = ${js} (wasm unavailable)`;
  }
});

$('runFib').addEventListener('click', () => {
  const n = Math.max(0, Math.min(45, parseInt($('fibN').value, 10) || 0));
  const t0 = performance.now();
  const js = Lab.jsFib(n);
  const tJs = performance.now() - t0;
  if (wasm) {
    const t1 = performance.now();
    const w = wasm.exports.fib(n);
    const tW = performance.now() - t1;
    $('fibOut').textContent =
      `fib(${n}) = ${w} · wasm ${fmtMs(tW)} vs js ${fmtMs(tJs)} · ${w === js ? 'match ✓' : 'MISMATCH ✗'}`;
  } else {
    $('fibOut').textContent = `fib(${n}) = ${js} · js ${fmtMs(tJs)} (wasm unavailable)`;
  }
});

// --- Mandelbrot ------------------------------------------------------------

const VIEW = { xMin: -2.2, xMax: 0.8, yMin: -1.25, yMax: 1.25 };

function colorFor(iter, maxIter) {
  if (iter >= maxIter) return [0, 0, 0, 255];
  const t = iter / maxIter;
  const r = Math.floor(9 * (1 - t) * t * t * t * 255);
  const g = Math.floor(15 * (1 - t) * (1 - t) * t * t * 255);
  const b = Math.floor(8.5 * (1 - t) * (1 - t) * (1 - t) * t * 255);
  return [r, g, b, 255];
}

function render(canvas, fn) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const img = ctx.createImageData(W, H);
  const maxIter = Math.max(10, Math.min(500, parseInt($('maxIter').value, 10) || 100));
  const t0 = performance.now();
  for (let py = 0; py < H; py++) {
    const y0 = VIEW.yMin + (VIEW.yMax - VIEW.yMin) * (py / H);
    for (let px = 0; px < W; px++) {
      const x0 = VIEW.xMin + (VIEW.xMax - VIEW.xMin) * (px / W);
      const iter = fn(x0, y0, maxIter);
      const [r, g, b, a] = colorFor(iter, maxIter);
      const off = (py * W + px) * 4;
      img.data[off] = r; img.data[off + 1] = g; img.data[off + 2] = b; img.data[off + 3] = a;
    }
  }
  const ms = performance.now() - t0;
  ctx.putImageData(img, 0, 0);
  return { ms, pixels: img.data };
}

function renderBoth() {
  const js = render($('canvasJs'), Lab.jsMandel);
  let msg = `JS: ${fmtMs(js.ms)}`;
  if (wasm) {
    const w = render($('canvasWasm'), wasm.exports.mandel);
    let diff = 0;
    for (let i = 0; i < js.pixels.length; i++) if (js.pixels[i] !== w.pixels[i]) diff++;
    msg += ` · Wasm: ${fmtMs(w.ms)} · pixel diff: ${diff} ${diff === 0 ? '✓ identical' : '✗ MISMATCH'}`;
  } else {
    msg += ' · Wasm unavailable — right canvas left blank';
  }
  $('mandelOut').textContent = msg;
}

$('renderJs').addEventListener('click', () => {
  const r = render($('canvasJs'), Lab.jsMandel);
  $('mandelOut').textContent = `JS: ${fmtMs(r.ms)}`;
});
$('renderWasm').addEventListener('click', () => {
  if (!wasm) { $('mandelOut').textContent = 'Wasm unavailable.'; return; }
  const r = render($('canvasWasm'), wasm.exports.mandel);
  $('mandelOut').textContent = `Wasm: ${fmtMs(r.ms)}`;
});
$('renderBoth').addEventListener('click', renderBoth);

// --- Memory lab ------------------------------------------------------------

$('runSum').addEventListener('click', () => {
  const len = Math.max(1, Math.min(100000, parseInt($('sumLen').value, 10) || 1024));
  const data = new Float32Array(len);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 200 - 100;
  const js = Lab.jsSum(data);
  if (wasm) {
    new Float32Array(wasm.exports.memory.buffer, 0, len).set(data);
    const w = wasm.exports.sum(0, len);
    const ok = Math.abs(w - js) < 1e-3 * Math.max(1, Math.abs(js));
    $('sumOut').textContent =
      `n=${len} · wasm sum = ${w.toFixed(4)} · js sum = ${js.toFixed(4)} · ${ok ? 'match ✓' : 'MISMATCH ✗'}`;
  } else {
    $('sumOut').textContent = `n=${len} · js sum = ${js.toFixed(4)} (wasm unavailable)`;
  }
});

// --- Language toggle -------------------------------------------------------

$('langToggle').addEventListener('click', () => setLang(lang === 'en' ? 'ja' : 'en'));

init();
