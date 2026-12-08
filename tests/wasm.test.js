const test = require('node:test');
const assert = require('node:assert/strict');
const {
  uleb, sleb, readUleb, readSleb,
  buildModule, inspectModule, hexdump,
  jsAdd, jsFib, jsMandel, jsSum,
} = require('../wasm.js');

test('uleb encodes small and large values', () => {
  assert.deepEqual(uleb(0), [0x00]);
  assert.deepEqual(uleb(1), [0x01]);
  assert.deepEqual(uleb(63), [0x3f]);
  assert.deepEqual(uleb(127), [0x7f]);
  assert.deepEqual(uleb(128), [0x80, 0x01]);
  assert.deepEqual(uleb(300), [0xac, 0x02]);
  assert.deepEqual(uleb(624485), [0xe5, 0x8e, 0x26]);
});

test('uleb round-trips through readUleb', () => {
  for (const n of [0, 1, 63, 64, 127, 128, 300, 624485, 1000000]) {
    const bytes = uleb(n);
    const { value, next } = readUleb(bytes, 0);
    assert.equal(value, n);
    assert.equal(next, bytes.length);
  }
});

test('sleb encodes signed values (spec examples)', () => {
  assert.deepEqual(sleb(0), [0x00]);
  assert.deepEqual(sleb(-1), [0x7f]);
  assert.deepEqual(sleb(63), [0x3f]);
  assert.deepEqual(sleb(-64), [0x40]);
  assert.deepEqual(sleb(64), [0xc0, 0x00]);
  assert.deepEqual(sleb(-65), [0xbf, 0x7f]);
  assert.deepEqual(sleb(624485), [0xe5, 0x8e, 0x26]);
  assert.deepEqual(sleb(-123456), [0xc0, 0xbb, 0x78]);
});

test('sleb round-trips through readSleb', () => {
  for (const n of [0, 1, -1, 63, -64, 64, -65, 300, -300, -123456, 1000000, -1000000]) {
    const bytes = sleb(n);
    const { value, next } = readSleb(bytes, 0);
    assert.equal(value, n);
    assert.equal(next, bytes.length);
  }
});

test('uleb rejects negative input', () => {
  assert.throws(() => uleb(-1), RangeError);
});

test('hand-built module instantiates in Node', async () => {
  const bytes = buildModule();
  assert.equal(bytes[0], 0x00);
  assert.equal(bytes[1], 0x61); // 'a'
  assert.equal(bytes[2], 0x73); // 's'
  assert.equal(bytes[3], 0x6d); // 'm'
  const { instance } = await WebAssembly.instantiate(bytes, {});
  assert.ok(instance.exports.add);
  assert.ok(instance.exports.fib);
  assert.ok(instance.exports.mandel);
  assert.ok(instance.exports.sum);
  assert.ok(instance.exports.memory instanceof WebAssembly.Memory);
});

test('wasm add matches JS reference', async () => {
  const { instance } = await WebAssembly.instantiate(buildModule(), {});
  const { add } = instance.exports;
  for (const [a, b] of [[40, 2], [0, 0], [-5, 5], [2147483647, 1], [-100, -200]]) {
    assert.equal(add(a, b), jsAdd(a, b), `add(${a}, ${b})`);
  }
});

test('wasm fib matches JS reference', async () => {
  const { instance } = await WebAssembly.instantiate(buildModule(), {});
  const { fib } = instance.exports;
  for (const n of [0, 1, 2, 3, 5, 10, 20, 30]) {
    assert.equal(fib(n), jsFib(n), `fib(${n})`);
  }
  assert.equal(fib(20), 6765);
  assert.equal(fib(30), 832040);
});

test('wasm mandel matches JS reference', async () => {
  const { instance } = await WebAssembly.instantiate(buildModule(), {});
  const { mandel } = instance.exports;
  const points = [
    [0, 0], [2, 0], [-2, 0], [0.3, 0.5], [-0.7, 0.27015],
    [-1.5, 0], [0.285, 0.01], [-0.8, 0.156], [1, 1], [-0.4, 0.6],
  ];
  for (const [x, y] of points) {
    assert.equal(mandel(x, y, 100), jsMandel(x, y, 100), `mandel(${x}, ${y})`);
  }
  assert.equal(mandel(0, 0, 100), 100); // inside the set: never escapes
  assert.equal(mandel(2, 0, 100), 2);
});

test('wasm sum reads linear memory and matches JS', async () => {
  const { instance } = await WebAssembly.instantiate(buildModule(), {});
  const { sum, memory } = instance.exports;
  const data = new Float32Array([1.5, -2.25, 3.75, 100, 0.5, -0.25]);
  new Float32Array(memory.buffer, 0, data.length).set(data);
  const got = sum(0, data.length);
  assert.ok(Math.abs(got - jsSum(data)) < 1e-6, `sum ${got} vs ${jsSum(data)}`);
  assert.equal(sum(0, 0), 0);
  // Non-zero offset: write at byte offset 64 and sum from there.
  const data2 = new Float32Array([10, 20, 30]);
  new Float32Array(memory.buffer, 64, data2.length).set(data2);
  assert.ok(Math.abs(sum(64, 3) - 60) < 1e-6);
});

test('inspector parses sections and exports', () => {
  const info = inspectModule(buildModule());
  assert.equal(info.version, 1);
  assert.equal(info.size, buildModule().length);
  const names = info.sections.map((s) => s.name);
  for (const expected of ['type', 'function', 'memory', 'export', 'code']) {
    assert.ok(names.includes(expected), `missing ${expected} section`);
  }
  const typeSection = info.sections.find((s) => s.name === 'type');
  assert.equal(typeSection.count, 4);
  const funcSection = info.sections.find((s) => s.name === 'function');
  assert.equal(funcSection.count, 4);
  const exportNames = info.exports.map((e) => e.name);
  assert.deepEqual(exportNames, ['add', 'fib', 'mandel', 'sum', 'memory']);
  const mem = info.exports.find((e) => e.name === 'memory');
  assert.equal(mem.kind, 'memory');
});

test('inspector rejects non-wasm bytes', () => {
  assert.throws(() => inspectModule(new Uint8Array([1, 2, 3])), /Not a WebAssembly/);
});

test('hexdump shows the wasm magic and offsets', () => {
  const dump = hexdump(buildModule());
  const firstLine = dump.split('\n')[0];
  assert.ok(firstLine.startsWith('00000000'));
  assert.ok(firstLine.includes('00 61 73 6d'));
  assert.ok(firstLine.includes('01 00 00 00'));
  assert.ok(dump.split('\n')[1].startsWith('00000010'));
});

test('JS references are self-consistent', () => {
  assert.equal(jsFib(10), 55);
  assert.equal(jsMandel(0, 0, 50), 50);
  assert.equal(jsMandel(2, 0, 50), 2);
  assert.equal(jsSum([1, 2, 3]), 6);
});
