//! The state vector of up to 20 qubits and the one operation every gate is made of.
//!
//! Amplitudes are pairs of 32-bit floats (real, imaginary). A slot is one whole state: 0 is the
//! state now, 1 the state before the step being shown, 2 and up are spare copies for sampling.
//! Memory is claimed once per slot and never freed.
#![no_std]
use core::arch::wasm32::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

const MAX: usize = 20;
const SLOTS: usize = 24;
static mut AT: [usize; SLOTS] = [0; SLOTS];
static mut ROOM: [usize; SLOTS] = [0; SLOTS];

/// Claims `bytes` of fresh memory, aligned to 64 KiB.
fn claim(bytes: usize) -> usize {
    let pages = (bytes + 65535) >> 16;
    let old = memory_grow(0, pages);
    if old == usize::MAX { unreachable() }
    old << 16
}

/// Where a slot starts, with room for at least `n` qubits.
#[no_mangle]
pub unsafe extern "C" fn slot(s: usize, n: usize) -> *mut f32 {
    if n > MAX || s >= SLOTS { unreachable() }
    let need = 8usize << n;
    if ROOM[s] < need {
        AT[s] = claim(need);
        ROOM[s] = need;
    }
    AT[s] as *mut f32
}

/// A separate piece of memory for pictures, lists and tables.
#[no_mangle]
pub extern "C" fn space(bytes: usize) -> *mut u8 {
    claim(bytes) as *mut u8
}

/// Every qubit 0.
#[no_mangle]
pub unsafe extern "C" fn reset(a: *mut f32, n: usize) {
    core::ptr::write_bytes(a, 0, 2 << n);
    *a = 1.0;
}

#[no_mangle]
pub unsafe extern "C" fn copy(to: *mut f32, from: *const f32, n: usize) {
    core::ptr::copy_nonoverlapping(from, to, 2 << n);
}

/// Multiplies two amplitudes at once by the complex number (r, i).
#[inline(always)]
fn mul(v: v128, r: v128, i: v128) -> v128 {
    let turned = i32x4_shuffle::<1, 0, 3, 2>(v, v);
    f32x4_add(f32x4_mul(v, r), f32x4_mul(turned, i))
}

/// The one gate. For every index k with `k & mask == value`, the amplitudes at k and k ^ flip are
/// mixed by the 2 by 2 matrix m (row by row, real then imaginary). With `flip == 0` the amplitude
/// at k is multiplied by m[0]. `flip` must lie inside `mask`.
#[no_mangle]
pub unsafe extern "C" fn apply(a: *mut f32, n: usize, mask: usize, value: usize, flip: usize, m: *const f32) {
    let size = 1usize << n;
    let c = |k: usize| *m.add(k);
    let sign = f32x4(-1.0, 1.0, -1.0, 1.0);
    let re = |k: usize| f32x4_splat(c(2 * k));
    let im = |k: usize| f32x4_mul(f32x4_splat(c(2 * k + 1)), sign);
    let (r0, i0, r1, i1, r2, i2, r3, i3) = (re(0), im(0), re(1), im(1), re(2), im(2), re(3), im(3));
    let real = c(1) == 0.0 && c(3) == 0.0 && c(5) == 0.0 && c(7) == 0.0;
    let run = if mask == 0 { size } else { mask & mask.wrapping_neg() }; // free amplitudes in a row
    let high = mask | (run - 1);
    let mut base = 0usize;
    loop {
        let i = base | value;
        let p = a.add(2 * i);
        if flip == 0 {
            if run == 1 {
                let v = v128_load64_zero(p as *const u64);
                v128_store64_lane::<0>(mul(v, r0, i0), p as *mut u64);
            } else {
                let mut k = 0;
                while k < run {
                    let at = p.add(2 * k) as *mut v128;
                    v128_store(at, mul(v128_load(at), r0, i0));
                    k += 2;
                }
            }
        } else {
            let q = a.add(2 * (i ^ flip));
            if run == 1 {
                let x = v128_load64_zero(p as *const u64);
                let y = v128_load64_zero(q as *const u64);
                v128_store64_lane::<0>(f32x4_add(mul(x, r0, i0), mul(y, r1, i1)), p as *mut u64);
                v128_store64_lane::<0>(f32x4_add(mul(x, r2, i2), mul(y, r3, i3)), q as *mut u64);
            } else if real {
                let mut k = 0;
                while k < run {
                    let (s, t) = (p.add(2 * k) as *mut v128, q.add(2 * k) as *mut v128);
                    let (x, y) = (v128_load(s), v128_load(t));
                    v128_store(s, f32x4_add(f32x4_mul(x, r0), f32x4_mul(y, r1)));
                    v128_store(t, f32x4_add(f32x4_mul(x, r2), f32x4_mul(y, r3)));
                    k += 2;
                }
            } else {
                let mut k = 0;
                while k < run {
                    let (s, t) = (p.add(2 * k) as *mut v128, q.add(2 * k) as *mut v128);
                    let (x, y) = (v128_load(s), v128_load(t));
                    v128_store(s, f32x4_add(mul(x, r0, i0), mul(y, r1, i1)));
                    v128_store(t, f32x4_add(mul(x, r2, i2), mul(y, r3, i3)));
                    k += 2;
                }
            }
        }
        base = ((base | high) + 1) & !high; // the next index with the masked bits clear
        if base >= size || base == 0 { break }
    }
}

/// Modular multiplication on the lowest `w` qubits, where all bits of `control` are 1:
/// |y> becomes |mult * y mod modulus>. Values from `modulus` up stay as they are.
#[no_mangle]
pub unsafe extern "C" fn times(a: *mut f32, n: usize, w: usize, control: usize, mult: usize, modulus: usize) {
    if w > 6 || modulus > (1 << w) { unreachable() }
    let mut old = [0u64; 64];
    let mut base = 0usize;
    while base < 1 << n {
        if base & control == control {
            let p = (a as *mut u64).add(base);
            for (y, o) in old.iter_mut().enumerate().take(modulus) { *o = *p.add(y) }
            for y in 0..modulus { *p.add(y * mult % modulus) = old[y] }
        }
        base += 1 << w;
    }
}

/// The chance that the qubits in `mask` read as `value`.
#[no_mangle]
pub unsafe extern "C" fn chance(a: *const f32, n: usize, mask: usize, value: usize) -> f64 {
    let mut sum = 0f64;
    for k in 0..1usize << n {
        if k & mask == value {
            let (r, i) = (*a.add(2 * k) as f64, *a.add(2 * k + 1) as f64);
            sum += r * r + i * i;
        }
    }
    sum
}

/// What one qubit looks like on its own: its Bloch vector (x, y, z).
#[no_mangle]
pub unsafe extern "C" fn bloch(a: *const f32, n: usize, bit: usize, out: *mut f64) {
    let (mut x, mut y, mut z) = (0f64, 0f64, 0f64);
    let step = 1usize << bit;
    let mut base = 0;
    while base < 1 << n {
        for k in base..base + step {
            let (r0, i0) = (*a.add(2 * k) as f64, *a.add(2 * k + 1) as f64);
            let (r1, i1) = (*a.add(2 * (k + step)) as f64, *a.add(2 * (k + step) + 1) as f64);
            x += r0 * r1 + i0 * i1;
            y += r0 * i1 - i0 * r1;
            z += r0 * r0 + i0 * i0 - r1 * r1 - i1 * i1;
        }
        base += 2 * step;
    }
    *out = 2.0 * x;
    *out.add(1) = 2.0 * y;
    *out.add(2) = z;
}

/// The density matrix of two qubits on their own, 4 by 4 complex, row by row. Bit `p` is the higher digit.
#[no_mangle]
pub unsafe extern "C" fn pair(a: *const f32, n: usize, p: usize, q: usize, out: *mut f64) {
    for k in 0..32 { *out.add(k) = 0.0 }
    let (hp, hq) = (1usize << p, 1usize << q);
    for k in 0..1usize << n {
        if k & (hp | hq) != 0 { continue }
        let at = [k, k | hq, k | hp, k | hp | hq];
        for r in 0..4 {
            let (rr, ri) = (*a.add(2 * at[r]) as f64, *a.add(2 * at[r] + 1) as f64);
            for c in 0..4 {
                let (cr, ci) = (*a.add(2 * at[c]) as f64, *a.add(2 * at[c] + 1) as f64);
                *out.add(8 * r + 2 * c) += rr * cr + ri * ci;
                *out.add(8 * r + 2 * c + 1) += ri * cr - rr * ci;
            }
        }
    }
}

/// Draws measurements. `dice` holds `count` random numbers in ascending order; each is replaced by
/// the index of the outcome it lands on.
#[no_mangle]
pub unsafe extern "C" fn sample(a: *const f32, n: usize, dice: *mut f64, count: usize) {
    let total = chance(a, n, 0, 0);
    let (mut sum, mut d, mut last) = (0f64, 0, 0);
    for k in 0..1usize << n {
        let (r, i) = (*a.add(2 * k) as f64, *a.add(2 * k + 1) as f64);
        let p = r * r + i * i;
        if p > 0.0 { last = k }
        sum += p;
        while d < count && *dice.add(d) * total < sum {
            *dice.add(d) = k as f64;
            d += 1;
        }
        if d == count { return }
    }
    while d < count {
        *dice.add(d) = last as f64;
        d += 1;
    }
}

/// An angle as a fraction of a turn, 0 to 255, good to about half a step.
#[inline(always)]
fn hue(r: f32, i: f32) -> usize {
    let (x, y) = (if r < 0.0 { -r } else { r }, if i < 0.0 { -i } else { i });
    let (lo, hi) = if x < y { (x, y) } else { (y, x) };
    if hi == 0.0 { return 0 }
    let t = lo / hi;
    let s = t * t;
    let mut turn = t * (0.15886 + s * (-0.05175 + s * 0.01806)); // atan(t) / 2 pi
    if x < y { turn = 0.25 - turn }
    if r < 0.0 { turn = 0.5 - turn }
    if i < 0.0 { turn = 1.0 - turn }
    (turn * 256.0 + 0.5) as usize & 255
}

/// One pixel for every amplitude: the colour is its phase (looked up in `wheel`), the brightness
/// grows with its size, `gain` times the square root of its chance.
#[no_mangle]
pub unsafe extern "C" fn picture(a: *const f32, n: usize, gain: f32, wheel: *const u8, out: *mut u32) {
    for k in 0..1usize << n {
        let (r, i) = (*a.add(2 * k), *a.add(2 * k + 1));
        let p = f32x4_extract_lane::<0>(f32x4_sqrt(f32x4_splat(r * r + i * i))) * gain;
        let v = if p > 1.0 { 256.0 } else { p * 256.0 } as u32;
        let w = wheel.add(3 * hue(r, i));
        *out.add(k) = 0xff00_0000 | (*w.add(2) as u32 * v >> 8) << 16 | (*w.add(1) as u32 * v >> 8) << 8 | (*w as u32 * v >> 8);
    }
}

/// Lists every amplitude whose chance is above `least`: index, real, imaginary. Returns how many.
#[no_mangle]
pub unsafe extern "C" fn large(a: *const f32, n: usize, least: f32, out: *mut f32, room: usize) -> usize {
    let mut count = 0;
    for k in 0..1usize << n {
        let (r, i) = (*a.add(2 * k), *a.add(2 * k + 1));
        if r * r + i * i > least && count < room {
            *(out.add(3 * count) as *mut u32) = k as u32;
            *out.add(3 * count + 1) = r;
            *out.add(3 * count + 2) = i;
            count += 1;
        }
    }
    count
}
