// wasm.js — Hand-assemble real WebAssembly modules in pure JavaScript.
// No toolchain, no dependencies, no build step: LEB128 + section builders
// + a tiny instruction emitter produce a valid .wasm binary that the
// browser (or Node) can instantiate directly.
//
// The module built by buildModule() exports:
//   add(a, b)                 i32 add
//   fib(n)                    iterative Fibonacci (i32)
//   mandel(x0, y0, maxIter)   Mandelbrot escape-time iterations (f64 math)
//   sum(ptr, len)             f64 sum of a Float32 array in linear memory
//   memory                    the module's linear memory (1 page)
//
// Everything here also runs in Node, which is what the test suite uses.
'use strict';

// ---------------------------------------------------------------------------
// LEB128
// ---------------------------------------------------------------------------

function uleb(n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('uleb expects a non-negative integer, got ' + n);
  const out = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
}

function sleb(n) {
  if (!Number.isInteger(n)) throw new RangeError('sleb expects an integer, got ' + n);
  const out = [];
  let more = true;
  while (more) {
    let b = n & 0x7f;
    n >>= 7; // arithmetic shift keeps the sign (32-bit)
    if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
}

function readUleb(bytes, pos) {
  let result = 0;
  let shift = 0;
  let b;
  do {
    if (pos >= bytes.length) throw new RangeError('uleb read past end of buffer');
    b = bytes[pos++];
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
  } while (b & 0x80);
  return { value: result, next: pos };
}

function readSleb(bytes, pos) {
  let result = 0;
  let shift = 0;
  let b;
  do {
    if (pos >= bytes.length) throw new RangeError('sleb read past end of buffer');
    b = bytes[pos++];
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
  } while (b & 0x80);
  if (b & 0x40) result -= 2 ** shift; // sign-extend
  return { value: result, next: pos };
}

function f64bytes(v) {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, v, true);
  return [...new Uint8Array(buf)];
}

// ---------------------------------------------------------------------------
// Byte writer
// ---------------------------------------------------------------------------

class Writer {
  constructor() { this.bytes = []; }
  u8(b) { this.bytes.push(b & 0xff); return this; }
  raw(...bs) { this.bytes.push(...bs); return this; }
  uleb(n) { return this.raw(...uleb(n)); }
  sleb(n) { return this.raw(...sleb(n)); }
  // Write a vector: length prefix + each item's bytes.
  vec(items) {
    this.uleb(items.length);
    for (const it of items) this.raw(...it);
    return this;
  }
  // Write a whole section: id + size prefix + payload bytes.
  section(id, payload) {
    this.u8(id);
    this.uleb(payload.length);
    this.raw(...payload);
    return this;
  }
  out() { return new Uint8Array(this.bytes); }
}

// ---------------------------------------------------------------------------
// Opcodes (only the ones this module uses)
// ---------------------------------------------------------------------------

const OP = {
  end: 0x0b, block: 0x02, loop: 0x03, if: 0x04, else: 0x05,
  br: 0x0c, brIf: 0x0d,
  localGet: 0x20, localSet: 0x21,
  f32Load: 0x2a,
  i32Const: 0x41, f64Const: 0x44,
  i32Eqz: 0x45, i32GeS: 0x4e,
  f64Gt: 0x64,
  i32Add: 0x6a, i32Sub: 0x6b, i32Mul: 0x6c,
  f64Add: 0xa0, f64Sub: 0xa1, f64Mul: 0xa2,
  f64PromoteF32: 0xbb,
};

// Value types
const I32 = 0x7f;
const F64 = 0x7c;
const EMPTY = 0x40; // empty block type

// ---------------------------------------------------------------------------
// Function bodies (hand-emitted instruction streams)
// ---------------------------------------------------------------------------

// add(a: i32, b: i32) -> i32
function buildAddBody() {
  const w = new Writer();
  w.u8(0); // no locals
  w.u8(OP.localGet).uleb(0);
  w.u8(OP.localGet).uleb(1);
  w.u8(OP.i32Add);
  w.u8(OP.end);
  return w.bytes;
}

// fib(n: i32) -> i32 — iterative, locals: a=1, b=2, i=3, t=4
function buildFibBody() {
  const w = new Writer();
  w.u8(0x01).u8(0x04).u8(I32); // 1 group: 4 x i32
  w.u8(OP.localGet).uleb(0);
  w.u8(OP.i32Eqz);
  w.u8(OP.if).u8(I32); // if (result i32)
  w.u8(OP.i32Const).sleb(0);
  w.u8(OP.else);
  // a = 0; b = 1; i = 1
  w.u8(OP.i32Const).sleb(0); w.u8(OP.localSet).uleb(1);
  w.u8(OP.i32Const).sleb(1); w.u8(OP.localSet).uleb(2);
  w.u8(OP.i32Const).sleb(1); w.u8(OP.localSet).uleb(3);
  w.u8(OP.block).u8(EMPTY);
  w.u8(OP.loop).u8(EMPTY);
  // if (i >= n) break out of the block
  w.u8(OP.localGet).uleb(3);
  w.u8(OP.localGet).uleb(0);
  w.u8(OP.i32GeS);
  w.u8(OP.brIf).uleb(1);
  // t = a + b; a = b; b = t; i++
  w.u8(OP.localGet).uleb(1);
  w.u8(OP.localGet).uleb(2);
  w.u8(OP.i32Add);
  w.u8(OP.localSet).uleb(4);
  w.u8(OP.localGet).uleb(2);
  w.u8(OP.localSet).uleb(1);
  w.u8(OP.localGet).uleb(4);
  w.u8(OP.localSet).uleb(2);
  w.u8(OP.localGet).uleb(3);
  w.u8(OP.i32Const).sleb(1);
  w.u8(OP.i32Add);
  w.u8(OP.localSet).uleb(3);
  w.u8(OP.br).uleb(0);
  w.u8(OP.end); // loop
  w.u8(OP.end); // block
  w.u8(OP.localGet).uleb(2); // result: b
  w.u8(OP.end); // if
  w.u8(OP.end); // function body
  return w.bytes;
}

// mandel(x0: f64, y0: f64, maxIter: i32) -> i32
// locals: x=3, y=4 (f64), iter=5 (i32), x2=6, y2=7 (f64)
function buildMandelBody() {
  const w = new Writer();
  w.u8(0x03) // 3 local groups
    .u8(0x03).u8(F64) // 3 x f64 (x, y, x2) — see note below
    .u8(0x01).u8(I32) // 1 x i32 (iter)
    .u8(0x01).u8(F64); // 1 x f64 (y2)
  // NOTE on local indices: groups are laid out in order, so the indices are
  // x=3, y=4, x2=5 (f64), iter=6 (i32), y2=7 (f64). The emitter below uses
  // these exact indices.
  const X = 3, Y = 4, X2 = 5, ITER = 6, Y2 = 7;
  // x = 0; y = 0; iter = 0
  w.u8(OP.f64Const).raw(...f64bytes(0)); w.u8(OP.localSet).uleb(X);
  w.u8(OP.f64Const).raw(...f64bytes(0)); w.u8(OP.localSet).uleb(Y);
  w.u8(OP.i32Const).sleb(0); w.u8(OP.localSet).uleb(ITER);
  w.u8(OP.block).u8(EMPTY);
  w.u8(OP.loop).u8(EMPTY);
  // if (iter >= maxIter) break
  w.u8(OP.localGet).uleb(ITER);
  w.u8(OP.localGet).uleb(2);
  w.u8(OP.i32GeS);
  w.u8(OP.brIf).uleb(1);
  // x2 = x*x; y2 = y*y
  w.u8(OP.localGet).uleb(X); w.u8(OP.localGet).uleb(X);
  w.u8(OP.f64Mul); w.u8(OP.localSet).uleb(X2);
  w.u8(OP.localGet).uleb(Y); w.u8(OP.localGet).uleb(Y);
  w.u8(OP.f64Mul); w.u8(OP.localSet).uleb(Y2);
  // if (x2 + y2 > 4) break
  w.u8(OP.localGet).uleb(X2); w.u8(OP.localGet).uleb(Y2);
  w.u8(OP.f64Add);
  w.u8(OP.f64Const).raw(...f64bytes(4));
  w.u8(OP.f64Gt);
  w.u8(OP.brIf).uleb(1);
  // y = 2*x*y + y0
  w.u8(OP.f64Const).raw(...f64bytes(2));
  w.u8(OP.localGet).uleb(X); w.u8(OP.f64Mul);
  w.u8(OP.localGet).uleb(Y); w.u8(OP.f64Mul);
  w.u8(OP.localGet).uleb(1); w.u8(OP.f64Add);
  w.u8(OP.localSet).uleb(Y);
  // x = x2 - y2 + x0
  w.u8(OP.localGet).uleb(X2); w.u8(OP.localGet).uleb(Y2);
  w.u8(OP.f64Sub);
  w.u8(OP.localGet).uleb(0); w.u8(OP.f64Add);
  w.u8(OP.localSet).uleb(X);
  // iter++
  w.u8(OP.localGet).uleb(ITER);
  w.u8(OP.i32Const).sleb(1);
  w.u8(OP.i32Add);
  w.u8(OP.localSet).uleb(ITER);
  w.u8(OP.br).uleb(0);
  w.u8(OP.end); // loop
  w.u8(OP.end); // block
  w.u8(OP.localGet).uleb(ITER);
  w.u8(OP.end);
  return w.bytes;
}

// sum(ptr: i32, len: i32) -> f64 — sums a Float32 array in linear memory.
// locals: sum=2 (f64), i=3 (i32)
function buildSumBody() {
  const w = new Writer();
  w.u8(0x02).u8(0x01).u8(F64).u8(0x01).u8(I32); // 1 x f64, 1 x i32
  const SUM = 2, I = 3;
  // sum = 0; i = 0
  w.u8(OP.f64Const).raw(...f64bytes(0)); w.u8(OP.localSet).uleb(SUM);
  w.u8(OP.i32Const).sleb(0); w.u8(OP.localSet).uleb(I);
  w.u8(OP.block).u8(EMPTY);
  w.u8(OP.loop).u8(EMPTY);
  // if (i >= len) break
  w.u8(OP.localGet).uleb(I);
  w.u8(OP.localGet).uleb(1);
  w.u8(OP.i32GeS);
  w.u8(OP.brIf).uleb(1);
  // sum += f32.load(ptr + i * 4)
  w.u8(OP.localGet).uleb(SUM);
  w.u8(OP.localGet).uleb(0);
  w.u8(OP.localGet).uleb(I);
  w.u8(OP.i32Const).sleb(4);
  w.u8(OP.i32Mul);
  w.u8(OP.i32Add);
  w.u8(OP.f32Load).uleb(2).uleb(0); // align 2 (4 bytes), offset 0
  w.u8(OP.f64PromoteF32);
  w.u8(OP.f64Add);
  w.u8(OP.localSet).uleb(SUM);
  // i++
  w.u8(OP.localGet).uleb(I);
  w.u8(OP.i32Const).sleb(1);
  w.u8(OP.i32Add);
  w.u8(OP.localSet).uleb(I);
  w.u8(OP.br).uleb(0);
  w.u8(OP.end); // loop
  w.u8(OP.end); // block
  w.u8(OP.localGet).uleb(SUM);
  w.u8(OP.end);
  return w.bytes;
}

// ---------------------------------------------------------------------------
// Whole-module assembly
// ---------------------------------------------------------------------------

function buildModule() {
  const w = new Writer();
  // Magic + version
  w.raw(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);

  // Type section (id 1)
  const types = [
    [0x60, 0x02, I32, I32, 0x01, I32], // (i32, i32) -> i32
    [0x60, 0x01, I32, 0x01, I32], // (i32) -> i32
    [0x60, 0x03, F64, F64, I32, 0x01, I32], // (f64, f64, i32) -> i32
    [0x60, 0x02, I32, I32, 0x01, F64], // (i32, i32) -> f64
  ];
  w.section(1, new Writer().vec(types).bytes);

  // Function section (id 3): type index per function
  w.section(3, new Writer().vec([[0], [1], [2], [3]]).bytes);

  // Memory section (id 5): 1 memory, min 1 page, no max
  const ms = new Writer();
  ms.uleb(1).u8(0x00).uleb(1);
  w.section(5, ms.bytes);

  // Export section (id 7)
  const ex = new Writer();
  const exports = [
    ['add', 0, 0], ['fib', 0, 1], ['mandel', 0, 2], ['sum', 0, 3],
    ['memory', 2, 0],
  ];
  ex.uleb(exports.length);
  for (const [name, kind, index] of exports) {
    const nameBytes = [...name].map((c) => c.charCodeAt(0));
    ex.uleb(nameBytes.length).raw(...nameBytes);
    ex.u8(kind).uleb(index);
  }
  w.section(7, ex.bytes);

  // Code section (id 10)
  const bodies = [buildAddBody(), buildFibBody(), buildMandelBody(), buildSumBody()];
  const cs = new Writer();
  cs.uleb(bodies.length);
  for (const b of bodies) cs.uleb(b.length).raw(...b);
  w.section(10, cs.bytes);

  return w.out();
}

async function instantiateModule() {
  const bytes = buildModule();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return { bytes, instance, exports: instance.exports };
}

// ---------------------------------------------------------------------------
// Module inspector (parse the binary back: sections + exports)
// ---------------------------------------------------------------------------

const SECTION_NAMES = {
  0: 'custom', 1: 'type', 2: 'import', 3: 'function', 4: 'table',
  5: 'memory', 6: 'global', 7: 'export', 8: 'start', 9: 'element',
  10: 'code', 11: 'data', 12: 'dataCount',
};

function inspectModule(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 ||
      bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error('Not a WebAssembly module (bad magic)');
  }
  const version = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
  const sections = [];
  const exportsList = [];
  let pos = 8;
  while (pos < bytes.length) {
    const id = bytes[pos++];
    const size = readUleb(bytes, pos);
    const payloadStart = size.next;
    const payloadEnd = payloadStart + size.value;
    if (payloadEnd > bytes.length) throw new Error('Section overruns module');
    const section = {
      id,
      name: SECTION_NAMES[id] || 'unknown(' + id + ')',
      size: size.value,
      offset: pos - 1,
    };
    if (id === 7) {
      // Export section: vec of {name, kind, index}
      let p = payloadStart;
      const count = readUleb(bytes, p); p = count.next;
      for (let i = 0; i < count.value; i++) {
        const nameLen = readUleb(bytes, p); p = nameLen.next;
        const name = String.fromCharCode(...bytes.slice(p, p + nameLen.value));
        p += nameLen.value;
        const kind = bytes[p++];
        const idx = readUleb(bytes, p); p = idx.next;
        exportsList.push({ name, kind: ['func', 'table', 'memory', 'global'][kind] || kind, index: idx.value });
      }
    }
    if (id === 1 || id === 3 || id === 5 || id === 10) {
      const count = readUleb(bytes, payloadStart);
      section.count = count.value;
    }
    sections.push(section);
    pos = payloadEnd;
  }
  return { version, size: bytes.length, sections, exports: exportsList };
}

// ---------------------------------------------------------------------------
// Hex dump
// ---------------------------------------------------------------------------

function hexdump(bytes, maxBytes = 512) {
  const n = Math.min(bytes.length, maxBytes);
  const lines = [];
  for (let off = 0; off < n; off += 16) {
    const chunk = bytes.slice(off, Math.min(off + 16, n));
    const hex = [...chunk].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const ascii = [...chunk].map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
    lines.push(off.toString(16).padStart(8, '0') + '  ' + hex.padEnd(48, ' ') + '  |' + ascii + '|');
  }
  if (bytes.length > maxBytes) lines.push('... (' + (bytes.length - maxBytes) + ' more bytes)');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Pure-JS reference implementations (used for cross-checks + no-wasm fallback)
// ---------------------------------------------------------------------------

function jsAdd(a, b) { return (a + b) | 0; }

function jsFib(n) {
  if (n === 0) return 0;
  let a = 0, b = 1;
  for (let i = 1; i < n; i++) { const t = a + b; a = b; b = t; }
  return b;
}

function jsMandel(x0, y0, maxIter) {
  let x = 0, y = 0, iter = 0;
  while (iter < maxIter) {
    const x2 = x * x, y2 = y * y;
    if (x2 + y2 > 4) break;
    y = 2 * x * y + y0;
    x = x2 - y2 + x0;
    iter++;
  }
  return iter;
}

function jsSum(arr) {
  let s = 0;
  for (const v of arr) s += v;
  return s;
}

// ---------------------------------------------------------------------------
// Exports (Node + browser)
// ---------------------------------------------------------------------------

const api = {
  uleb, sleb, readUleb, readSleb, f64bytes, Writer, OP,
  buildAddBody, buildFibBody, buildMandelBody, buildSumBody,
  buildModule, instantiateModule, inspectModule, hexdump,
  jsAdd, jsFib, jsMandel, jsSum,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof window !== 'undefined') {
  window.WasmLab = api;
}
