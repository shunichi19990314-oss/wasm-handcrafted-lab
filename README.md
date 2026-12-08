# 🧩 Wasm Handcrafted Lab

**Hand-assemble real WebAssembly modules in the browser — no toolchain, no compiler, just LEB128 and opcodes.**

[![CI](https://github.com/shunichi19990314-oss/wasm-handcrafted-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/shunichi19990314-oss/wasm-handcrafted-lab/actions/workflows/ci.yml)

**Live demo:** https://shunichi19990314-oss.github.io/wasm-handcrafted-lab/

Most WebAssembly demos start from Rust, Go, or C and a compiler. This one starts from nothing: `wasm.js` writes the binary itself — magic bytes, LEB128 integers, type/function/memory/export/code sections, and instruction streams (`local.get`, `i32.add`, `block`/`loop`/`br_if`, `f64.mul`, `f32.load`) — and the browser instantiates it on the spot. Open the demo and you can watch a module being born, call it, and inspect its bytes.

## What's new

- **A compiler backend, by hand, in ~600 lines of dependency-free JavaScript.** Instead of shipping a `.wasm` file produced elsewhere, the demo *is* the assembler: it emits a valid module containing four real functions (`add`, iterative `fib`, f64 Mandelbrot escape-time, and a linear-memory `sum` over a `Float32Array`) plus an exported memory.
- **Every Wasm result is cross-checked against a pure-JS reference** — fib values, Mandelbrot pixels (the two canvases must be pixel-identical), and memory sums. If the bytes are wrong, the demo shows the mismatch instead of silently failing.
- **A built-in module inspector** parses the binary back (sections, sizes, exports) and shows a hex dump starting with the `00 61 73 6d` magic — so the format itself becomes visible and learnable.
- **No toolchain to install, no model to download, nothing to upload.** The whole lab works offline once loaded, and every demo has a JS fallback, so the page never goes blank even where WebAssembly is unavailable or validation fails.

## Demos

1. **Playground** — call `add(a, b)` and `fib(n)` from the hand-built module, with JS-vs-Wasm timing for fib.
2. **Mandelbrot** — the same escape-time loop rendered once in JS and once in hand-built Wasm (f64 arithmetic). Compare timings and pixels.
3. **Memory lab** — write a random `Float32Array` into the module's exported linear memory, then let Wasm `sum()` read it back with `f32.load`.
4. **Inspector** — sections, exports, and a hex dump of the module you just built.

UI is in English, with a 日本語 toggle.

## How it works

- `wasm.js` encodes integers with LEB128 (`uleb`/`sleb`), doubles with `DataView`, and sections with a tiny `Writer` class. Each function body is emitted opcode by opcode.
- `WebAssembly.instantiate()` validates the bytes. If validation ever fails, the demo reports the error and keeps running on the JS references.
- `app.js` wires the demos; `index.html` + `styles.css` are the UI.

## Tests

```sh
npm test   # node --test, 14 tests
```

Covered: LEB128 round-trips (including the spec's own examples), module instantiation in Node, wasm-vs-JS equality for every export (`add`, `fib`, `mandel`, `sum` incl. non-zero memory offsets), inspector parsing, and hex dump format.

## Use it

Just open `index.html` — or the live demo above. No build step, no server needed.

## License

MIT — see [LICENSE](LICENSE).

---

## 日本語の説明

**ブラウザの中でWebAssemblyモジュールを手組みする実験場です。ツールチェーンもコンパイラも不要で、LEB128とオペコードだけで本物のバイナリを生成します。**

多くのWebAssemblyデモはRust・Go・Cとコンパイラから始まりますが、このツールはゼロから始めます。`wasm.js` がバイナリ自体を書き出し（マジックバイト、LEB128整数、type/function/memory/export/codeセクション、命令列）、ブラウザがその場でインスタンス化します。モジュールが生まれる様子を見て、呼び出し、バイト列を調べることができます。

### 何が新しいのか

- **約600行の依存ゼロJavaScriptによる、手書きのコンパイラバックエンド。** どこかで作った `.wasm` を配布するのではなく、デモ自体がアセンブラです。4つの本物の関数（`add`、反復版 `fib`、f64のマンデルブロ脱出時間計算、線形メモリ上の `Float32Array` を合計する `sum`）とエクスポートされたメモリを含むモジュールを生成します。
- **Wasmの結果はすべて純粋なJS実装と照合**します。fibの値、マンデルブロのピクセル（2つのキャンバスはピクセル単位で一致するはず）、メモリの合計値。バイト列が間違っていれば、黙って失敗するのではなく不一致を表示します。
- **内蔵のモジュールインスペクタ**がバイナリを解析し直し（セクション、サイズ、エクスポート）、`00 61 73 6d` のマジックから始まるhexダンプを表示します。フォーマット自体が目に見えて学べます。
- **インストールするツールチェーンも、ダウンロードするモデルも、アップロードするものもありません。** 読み込み後はオフラインで動作し、すべてのデモにJSフォールバックがあるため、WebAssemblyが使えない環境でも画面が真っ白になりません。

### 使い方

`index.html` を開くだけです。ビルドもサーバも不要です。
