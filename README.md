# A quantum computer in your pocket

An exact simulator of up to 20 qubits that runs in a phone's browser. Drag gates into a circuit, step
through it, and watch every possible answer as a bubble: its area is its chance, its colour its phase.

**https://quantum.tsortanidis.app**

![Four screens: rings of phase over sixteen thousand answers, Grover's search with one large bubble, the four peaks of Shor's algorithm, and the circuit editor](docs/screens.jpg)

It is not a quantum computer. It is an ordinary program that does, number by number, what the laws of
quantum mechanics say a perfect one would do. Nothing is prerecorded.

## What it does

- **Editor.** H, X, Y, Z, S, T, rotations, CNOT, CZ, SWAP, Toffoli and measurement, on 1 to 20 wires. Drag a
  gate or tap a key and a place, tap a gate to set its angle and controls, undo, step back and forth, play.
  A link holds the whole circuit.
- **Six guided demos,** all run for real: a Bell pair, teleportation of a qubit you aim yourself, the
  Deutsch-Jozsa question, Grover's search for one answer among 1,048,576, Shor's algorithm for 15 and 21,
  and filling the memory from one qubit to twenty.
- **Entanglement you can see.** Each qubit has a globe with its Bloch arrow. When qubits become entangled the
  arrows shrink, and threads show how much information each pair shares.
- **Measurement.** One look collapses the state. Up to 10,000 runs are counted next to what theory expects.

## How it works

The state is a list of 2ⁿ complex numbers, two 32-bit floats each. Every gate is one operation, `Op` in
[`src/gates.ts`](src/gates.ts): take the amplitudes `k` and `k ^ flip` wherever `k & mask == value`, and mix
them by a 2 by 2 matrix. With `flip` zero it only turns phases. Controls cost nothing extra.

| | |
| --- | --- |
| [`core/`](core/src/lib.rs) | The WebAssembly engine: Rust without its standard library, SIMD, 4 KB. The built file is in `src/`. |
| [`src/gpu.ts`](src/gpu.ts) | The WebGPU engine. Joins gates into blocks that touch 16 amplitudes at a time. Used from 18 qubits on. |
| [`src/machine.ts`](src/machine.ts) | Picks the engine, runs circuits, measures, works out globes and shared information. |
| [`src/field.ts`](src/field.ts) | Draws the bubbles. They push each other apart, and always cover the same area in all. |
| [`src/demos.ts`](src/demos.ts), [`src/shor.ts`](src/shor.ts) | The guided demos and Shor's arithmetic. |
| [`src/track.ts`](src/track.ts), [`src/main.ts`](src/main.ts) | The circuit on its wires, the editor and the page. |

Between two steps the gate is applied in part. Half an H is a gate too, so what you see on the way are real
states. Two things are not: a measurement is slowed down, and the multiplications in Shor's algorithm are
blended from before to after. The app says so under "How it works".

## Running it

```sh
npm install
npm run dev
npm run build      # into dist/
npm test           # the simulator against a slow 64-bit one, the algorithms against theory
```

The checks in a browser need `npx playwright install webkit`:

```sh
node test/engines.mjs    # WebGPU against WebAssembly, and how long both take
node test/phones.mjs     # every screen at seven sizes: nothing sticks out, nothing too small to read or tap
node test/fps.mjs        # pictures a second
```

`npm run core` builds the WebAssembly file again. It needs Rust with the target `wasm32-unknown-unknown`.

## Accuracy

Random circuits agree with a plain 64-bit simulator to 3 parts in a million of the whole state. The two
engines agree with each other to 2 parts in a million of a typical amplitude at 20 qubits. After the 804
rounds of Grover's search in a million, some 34,000 operations later, the chances still add up to one
within one part in a million.

## Licence

[MIT](LICENSE). The typeface is Saira, under the SIL Open Font License: see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The look owes a lot to Mario Bellini's Divisumma 18
calculator of 1973, and the idea of a circuit editor with live state to Craig Gidney's
[Quirk](https://algassert.com/quirk).
