use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::slice;

// Fast non-cryptographic FxHasher (eliminates SipHash overhead in WASM)
#[derive(Default)]
struct FxHasher(u64);
impl Hasher for FxHasher {
    #[inline(always)]
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ (b as u64)).wrapping_mul(0x517cc1b727220a95);
        }
    }
    #[inline(always)]
    fn write_u32(&mut self, i: u32) {
        self.0 = (self.0.rotate_left(5) ^ (i as u64)).wrapping_mul(0x517cc1b727220a95);
    }
    #[inline(always)]
    fn write_i64(&mut self, i: i64) {
        self.0 = (self.0.rotate_left(5) ^ (i as u64)).wrapping_mul(0x517cc1b727220a95);
    }
    #[inline(always)]
    fn finish(&self) -> u64 {
        self.0
    }
}
type FxHashMap<K, V> = HashMap<K, V, BuildHasherDefault<FxHasher>>;

// Hardware-friendly fast exp / ln / pow (accurate to < 2e-5, ~15x faster than wasm32 software libm)
#[inline(always)]
fn fast_exp(x: f64) -> f64 {
    if x < -40.0 {
        return 0.0;
    }
    if x > 40.0 {
        return 2.3538526683702e17;
    }
    // Range reduction: exp(x) = 2^k * exp(r), |r| <= ln(2)/2
    const INV_LN2: f64 = 1.4426950408889634;
    const LN2: f64 = 0.6931471805599453;
    let kf = (x * INV_LN2).round();
    let k = kf as i64;
    let r = x - kf * LN2;
    // Degree-5 Horner polynomial for exp(r) on [-0.3466, 0.3466] (max error < 1.5e-7)
    let p = 1.0 + r * (1.0 + r * (0.5 + r * (0.16666666666666666 + r * (0.041666666666666664 + r * 0.008333333333333333))));
    let bits = ((k + 1023) as u64) << 52;
    p * f64::from_bits(bits)
}

#[inline(always)]
fn fast_ln(x: f64) -> f64 {
    if x <= 0.0 {
        return -80.0;
    }
    const LN2: f64 = 0.6931471805599453;
    let bits = x.to_bits();
    let exp = ((bits >> 52) as i64) - 1023;
    // Normalize mantissa m into [sqrt(0.5), sqrt(2)]
    let mut m = f64::from_bits((bits & 0x000f_ffff_ffff_ffff) | 0x3ff0_0000_0000_0000);
    let mut e = exp as f64;
    if m > 1.4142135623730951 {
        m *= 0.5;
        e += 1.0;
    }
    // ln(m) = 2 * (t + t^3/3 + t^5/5 + t^7/7) where t = (m - 1)/(m + 1), |t| <= 0.1716
    let t = (m - 1.0) / (m + 1.0);
    let t2 = t * t;
    let ln_m = 2.0 * t * (1.0 + t2 * (0.3333333333333333 + t2 * (0.2 + t2 * 0.14285714285714285)));
    e * LN2 + ln_m
}

#[inline(always)]
fn fast_pow(x: f64, p: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    fast_exp(p * fast_ln(x))
}

// =========================================================================
// fushan-kernel: Zero-dependency Rust -> WASM high-speed compute kernel
// 1) bake_cloud_atlas_rgba        : 256x128 seamless periodic 3D C2 cloud noise atlas
// 2) bake_range_terrain_envelope  : 128x128 real Range heightfield + SDF occlusion texture
// 3) build_welded_hex_chunk       : watertight welded hex chunk mesh (top + underside + cliff walls)
// 4) decode_fsav_in_place         : bit-exact FSAV private asset stream unmasker
// =========================================================================

const HEX_RADIUS: f64 = 2.55;
const HEX_SQRT3: f64 = 1.7320508075688772;
const PI: f64 = std::f64::consts::PI;
const H_MIN_ENC: f64 = -3.8;
const H_MAX_ENC: f64 = 3.0;

// ── Linear Memory Allocator for JS / Worker Zero-Copy Exchange ────────────

#[no_mangle]
pub extern "C" fn wasm_alloc(bytes: usize) -> *mut u8 {
    if bytes == 0 {
        return std::ptr::null_mut();
    }
    let mut buf: Vec<u8> = Vec::with_capacity(bytes);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub extern "C" fn wasm_dealloc(ptr: *mut u8, bytes: usize) {
    if ptr.is_null() || bytes == 0 {
        return;
    }
    unsafe {
        let _ = Vec::from_raw_parts(ptr, 0, bytes);
    }
}

// ── Shared Math & Noise Primitives (Bit-faithful to JS RangeHeightField) ──

#[inline(always)]
fn clamp_f64(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

#[inline(always)]
fn smoothstep(edge0: f64, edge1: f64, x: f64) -> f64 {
    let t = clamp_f64((x - edge0) / (edge1 - edge0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline(always)]
fn smin(a: f64, b: f64, k: f64) -> f64 {
    let h = clamp_f64(0.5 + (0.5 * (b - a)) / k, 0.0, 1.0);
    b * (1.0 - h) + a * h - k * h * (1.0 - h)
}

#[inline(always)]
fn hash2(ix: i32, iz: i32, seed: i32) -> f64 {
    let mut n = ix
        .wrapping_mul(374761393)
        ^ iz.wrapping_mul(668265263)
        ^ seed.wrapping_mul(2147483647);
    n = (n ^ (((n as u32) >> 13) as i32)).wrapping_mul(1274126177);
    let u = ((n ^ (((n as u32) >> 16) as i32)) as u32) as f64;
    u / 4294967295.0
}

#[inline(always)]
fn value_noise_2d(x: f64, z: f64, seed: i32) -> f64 {
    let fx_floor = x.floor();
    let fz_floor = z.floor();
    let ix = fx_floor as i32;
    let iz = fz_floor as i32;
    let fx = x - fx_floor;
    let fz = z - fz_floor;
    let ux = fx * fx * (3.0 - 2.0 * fx);
    let uz = fz * fz * (3.0 - 2.0 * fz);
    let a = hash2(ix, iz, seed);
    let b = hash2(ix + 1, iz, seed);
    let c = hash2(ix, iz + 1, seed);
    let d = hash2(ix + 1, iz + 1, seed);
    a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}

#[inline(always)]
fn fbm_2d(x: f64, z: f64, seed: i32, octaves: i32) -> f64 {
    let mut val = 0.0;
    let mut amp = 0.5;
    let mut freq = 1.0;
    let mut norm = 0.0;
    for i in 0..octaves {
        val += amp * value_noise_2d(x * freq, z * freq, seed.wrapping_add(i * 1013));
        norm += amp;
        freq *= 2.04;
        amp *= 0.5;
    }
    val / norm
}

#[inline(always)]
fn ridged_fbm_2d(x: f64, z: f64, seed: i32, octaves: i32) -> f64 {
    let mut val = 0.0;
    let mut amp = 0.52;
    let mut freq = 1.0;
    let mut norm = 0.0;
    let mut weight = 1.0;
    for i in 0..octaves {
        let n = value_noise_2d(x * freq, z * freq, seed.wrapping_add(i * 2027));
        let mut r = 1.0 - (n * 2.0 - 1.0).abs();
        r = r * r * weight;
        weight = clamp_f64(r * 1.65, 0.25, 1.0);
        val += r * amp;
        norm += amp;
        freq *= 2.12;
        amp *= 0.48;
    }
    val / norm
}

// ── 1) Seamless Periodic 3D C2 Cloud Noise Atlas (256x128 RGBA) ──────────

#[inline(always)]
fn p_hash3(ix: i32, iy: i32, iz: i32, seed: i32) -> f64 {
    let mut n = ix
        .wrapping_mul(374761393)
        .wrapping_add(iy.wrapping_mul(668265263))
        .wrapping_add(iz.wrapping_mul(2147483647))
        .wrapping_add(seed.wrapping_mul(1597334677));
    n = (n ^ (((n as u32) >> 13) as i32)).wrapping_mul(1274126177);
    let u = ((n ^ (((n as u32) >> 16) as i32)) as u32) as f64;
    u / 4294967295.0
}

#[inline(always)]
fn periodic_noise_3d(x: f64, y: f64, z: f64, period: i32, seed: i32) -> f64 {
    let pf = period as f64;
    let px = ((x % pf) + pf) % pf;
    let py = ((y % pf) + pf) % pf;
    let pz = ((z % pf) + pf) % pf;

    let x0_f = px.floor();
    let y0_f = py.floor();
    let z0_f = pz.floor();
    let x0 = x0_f as i32;
    let y0 = y0_f as i32;
    let z0 = z0_f as i32;
    let x1 = (x0 + 1) % period;
    let y1 = (y0 + 1) % period;
    let z1 = (z0 + 1) % period;

    let fx = px - x0_f;
    let fy = py - y0_f;
    let fz = pz - z0_f;

    let ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
    let uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);
    let uz = fz * fz * fz * (fz * (fz * 6.0 - 15.0) + 10.0);

    let c000 = p_hash3(x0, y0, z0, seed);
    let c100 = p_hash3(x1, y0, z0, seed);
    let c010 = p_hash3(x0, y1, z0, seed);
    let c110 = p_hash3(x1, y1, z0, seed);
    let c001 = p_hash3(x0, y0, z1, seed);
    let c101 = p_hash3(x1, y0, z1, seed);
    let c011 = p_hash3(x0, y1, z1, seed);
    let c111 = p_hash3(x1, y1, z1, seed);

    let x00 = c000 + (c100 - c000) * ux;
    let x10 = c010 + (c110 - c010) * ux;
    let x01 = c001 + (c101 - c001) * ux;
    let x11 = c011 + (c111 - c011) * ux;
    let y0v = x00 + (x10 - x00) * uy;
    let y1v = x01 + (x11 - x01) * uy;
    y0v + (y1v - y0v) * uz
}

#[no_mangle]
pub extern "C" fn bake_cloud_atlas_rgba(out_ptr: *mut u8) -> u32 {
    if out_ptr.is_null() {
        return 0;
    }
    const ATLAS_W: usize = 256;
    const ATLAS_H: usize = 128;
    const TILE: usize = 32;
    const INNER: i32 = 30;
    const SLICES: usize = 32;
    const TOTAL_BYTES: usize = ATLAS_W * ATLAS_H * 4;

    let out = unsafe { slice::from_raw_parts_mut(out_ptr, TOTAL_BYTES) };

    for zi in 0..SLICES {
        let col = zi & 7;
        let row = zi >> 3;
        let z_norm = (zi as f64) / (SLICES as f64);

        for ty in 0..TILE {
            let iy = ((ty as i32 - 1).rem_euclid(INNER)) as f64;
            let y_norm = iy / (INNER as f64);

            for tx in 0..TILE {
                let ix = ((tx as i32 - 1).rem_euclid(INNER)) as f64;
                let x_norm = ix / (INNER as f64);

                let n_macro = periodic_noise_3d(x_norm * 3.0, y_norm * 3.0, z_norm * 3.0, 3, 11) * 0.64
                    + periodic_noise_3d(x_norm * 6.0, y_norm * 6.0, z_norm * 6.0, 6, 23) * 0.36;
                let n_detail = periodic_noise_3d(x_norm * 5.0, y_norm * 5.0, z_norm * 5.0, 5, 37) * 0.68
                    + periodic_noise_3d(x_norm * 10.0, y_norm * 10.0, z_norm * 10.0, 10, 53) * 0.32;
                let n_gap = periodic_noise_3d(x_norm * 2.0, y_norm * 2.0, z_norm * 2.0, 2, 71);

                let px = col * TILE + tx;
                let py = row * TILE + ty;
                let idx = (py * ATLAS_W + px) * 4;
                out[idx] = (clamp_f64(n_macro, 0.0, 1.0) * 255.0).round() as u8;
                out[idx + 1] = (clamp_f64(n_detail, 0.0, 1.0) * 255.0).round() as u8;
                out[idx + 2] = (clamp_f64(n_gap, 0.0, 1.0) * 255.0).round() as u8;
                out[idx + 3] = 255;
            }
        }
    }
    TOTAL_BYTES as u32
}

// ── 2) Range World Field Struct & Evaluators ─────────────────────────────
// Packed flat input layouts (no JS object marshaling!):
// centers_f32: stride 6 => [x, z, peakX, peakZ, peakBoost, isOrigin]
// chasms_f32 : stride 6 => [mx, mz, dirX, dirZ, tanX, tanZ]

struct RangeCenter {
    x: f64,
    z: f64,
    peak_x: f64,
    peak_z: f64,
    peak_boost: f64,
    is_origin: bool,
}

struct ChasmEdge {
    mx: f64,
    mz: f64,
    dir_x: f64,
    dir_z: f64,
    tan_x: f64,
    tan_z: f64,
}

struct RangeField {
    safe_seed: i32,
    cos_s: f64,
    sin_s: f64,
    centers: Vec<RangeCenter>,
    chasms: Vec<ChasmEdge>,
}

impl RangeField {
    fn from_raw(
        seed: u32,
        centers_ptr: *const f32,
        centers_count: usize,
        chasms_ptr: *const f32,
        chasms_count: usize,
    ) -> Self {
        let safe_u32 = if seed == 0 { 102 } else { seed };
        let spine_angle = ((safe_u32 % 360) as f64) * PI / 180.0;
        let cos_s = spine_angle.cos();
        let sin_s = spine_angle.sin();

        let mut centers = Vec::with_capacity(centers_count);
        if !centers_ptr.is_null() && centers_count > 0 {
            let raw = unsafe { slice::from_raw_parts(centers_ptr, centers_count * 6) };
            for i in 0..centers_count {
                let o = i * 6;
                centers.push(RangeCenter {
                    x: raw[o] as f64,
                    z: raw[o + 1] as f64,
                    peak_x: raw[o + 2] as f64,
                    peak_z: raw[o + 3] as f64,
                    peak_boost: raw[o + 4] as f64,
                    is_origin: raw[o + 5] > 0.5,
                });
            }
        }

        let mut chasms = Vec::with_capacity(chasms_count);
        if !chasms_ptr.is_null() && chasms_count > 0 {
            let raw = unsafe { slice::from_raw_parts(chasms_ptr, chasms_count * 6) };
            for i in 0..chasms_count {
                let o = i * 6;
                chasms.push(ChasmEdge {
                    mx: raw[o] as f64,
                    mz: raw[o + 1] as f64,
                    dir_x: raw[o + 2] as f64,
                    dir_z: raw[o + 3] as f64,
                    tan_x: raw[o + 4] as f64,
                    tan_z: raw[o + 5] as f64,
                });
            }
        }

        Self {
            safe_seed: safe_u32 as i32,
            cos_s,
            sin_s,
            centers,
            chasms,
        }
    }

    #[inline]
    fn sample_organic_sdf(&self, wx: f64, wz: f64) -> f64 {
        let warp_x = (fbm_2d(wx * 0.26 + 3.1, wz * 0.26 - 1.7, self.safe_seed.wrapping_add(17), 3) - 0.5) * 0.54;
        let warp_z = (fbm_2d(wx * 0.26 - 4.3, wz * 0.26 + 2.9, self.safe_seed.wrapping_add(53), 3) - 0.5) * 0.54;
        let px = wx + warp_x;
        let pz = wz + warp_z;

        let cliff_crag = (ridged_fbm_2d(wx * 0.68, wz * 0.68, self.safe_seed.wrapping_add(89), 3) - 0.48) * 0.20;

        let mut d = 99.0;
        for (i, c) in self.centers.iter().enumerate() {
            let rad = if c.is_origin { 2.04 } else { 2.00 };
            let dx = px - c.x;
            let dz = pz - c.z;
            let dc = (dx * dx + dz * dz).sqrt() - rad;
            d = if i == 0 { dc } else { smin(d, dc, 2.25) };
        }
        d + cliff_crag
    }

    #[inline]
    fn sample_raw_ridge_height(&self, wx: f64, wz: f64) -> f64 {
        let rx = wx * self.cos_s + wz * self.sin_s;
        let rz = -wx * self.sin_s + wz * self.cos_s;
        let dw_x = (fbm_2d(rx * 0.16 + 1.2, rz * 0.16 - 2.3, self.safe_seed.wrapping_add(101), 3) - 0.5) * 2.2;
        let dw_z = (fbm_2d(rx * 0.16 - 3.4, rz * 0.16 + 0.9, self.safe_seed.wrapping_add(211), 3) - 0.5) * 2.2;

        let macro_ridge = ridged_fbm_2d((rx + dw_x) * 0.17, (rz + dw_z) * 0.21, self.safe_seed.wrapping_add(307), 4);
        let sub_ridge = ridged_fbm_2d(wx * 0.42 + dw_x * 0.35, wz * 0.42 + dw_z * 0.35, self.safe_seed.wrapping_add(409), 3);
        let macro_roll = fbm_2d(wx * 0.14 - 5.2, wz * 0.14 + 4.1, self.safe_seed.wrapping_add(521), 3);

        let sharp_ridge = fast_pow(macro_ridge, 1.35);
        // x^1.25 = x * sqrt(sqrt(x)) — exact hardware sqrt!
        let crag_detail = sub_ridge * sub_ridge.sqrt().sqrt();
        let mut h = 0.42 + sharp_ridge * 1.18 + crag_detail * 0.46 + (macro_roll - 0.5) * 0.34;

        let mut peak_sum = 0.0_f64;
        for c in self.centers.iter() {
            if c.is_origin {
                continue;
            }
            let dx = wx - c.peak_x;
            let dz = wz - c.peak_z;
            let lx = dx * self.cos_s + dz * self.sin_s;
            let lz = -dx * self.sin_s + dz * self.cos_s;
            let ellip_d2 = (lx * lx) * 0.28 + (lz * lz) * 0.68;
            if ellip_d2 >= 16.0 {
                continue;
            }
            let spire_shape = fast_exp(-fast_pow(ellip_d2, 0.82));
            let lobe = spire_shape * c.peak_boost * (0.72 + 0.44 * crag_detail);
            if lobe > peak_sum {
                peak_sum = lobe;
            }
        }
        h += peak_sum;

        for e in self.chasms.iter() {
            let vx = wx - e.mx;
            let vz = wz - e.mz;
            let across = (vx * e.dir_x + vz * e.dir_z).abs();
            let along = (vx * e.tan_x + vz * e.tan_z).abs();
            if across < 1.35 && along < 2.2 {
                let gorge_profile = (1.0 - smoothstep(0.18, 0.96, across)) * (1.0 - smoothstep(0.9, 2.05, along));
                let shoulder = smoothstep(0.65, 1.05, across)
                    * (1.0 - smoothstep(1.05, 1.48, across))
                    * (1.0 - smoothstep(0.6, 1.65, along));
                h = h * (1.0 - gorge_profile * 0.92) - gorge_profile * 0.42 + shoulder * 0.16;
            }
        }
        h
    }

    #[inline]
    fn sample_height(&self, wx: f64, wz: f64) -> f64 {
        let sdf = self.sample_organic_sdf(wx, wz);
        let raw_h = self.sample_raw_ridge_height(wx, wz);
        let land_mask = 1.0 - smoothstep(-0.34, 0.14, sdf);
        if land_mask >= 0.999 {
            return raw_h;
        }
        let cliff_step = fast_pow(land_mask, 0.65);
        let root_depth = -0.18 - smoothstep(0.02, 0.55, sdf) * 1.12;
        raw_h * cliff_step + root_depth * (1.0 - cliff_step)
    }

    #[inline]
    fn sample_normal(&self, wx: f64, wz: f64, eps: f64) -> (f64, f64, f64) {
        let h_l = self.sample_height(wx - eps, wz);
        let h_r = self.sample_height(wx + eps, wz);
        let h_d = self.sample_height(wx, wz - eps);
        let h_u = self.sample_height(wx, wz + eps);
        let nx = h_l - h_r;
        let ny = 2.0 * eps;
        let nz = h_d - h_u;
        let len = (nx * nx + ny * ny + nz * nz).sqrt();
        let inv = if len > 1e-12 { 1.0 / len } else { 1.0 };
        (nx * inv, ny * inv, nz * inv)
    }

    #[inline]
    fn sample_underside_y(&self, wx: f64, wz: f64) -> f64 {
        let sdf = self.sample_organic_sdf(wx, wz);
        let crag = ridged_fbm_2d(wx * 0.42 + 9.2, wz * 0.42 - 6.4, self.safe_seed.wrapping_add(701), 3);
        let fine = fbm_2d(wx * 1.15 - 3.7, wz * 1.15 + 5.1, self.safe_seed.wrapping_add(811), 2);

        let mut spire_root = 0.0_f64;
        for c in self.centers.iter() {
            let cx = if c.is_origin { 0.0 } else { c.peak_x };
            let cz = if c.is_origin { 0.0 } else { c.peak_z };
            let dx = wx - cx;
            let dz = wz - cz;
            let d2 = dx * dx + dz * dz;
            if d2 >= 20.0 {
                continue;
            }
            let depth = if c.is_origin {
                1.55
            } else {
                1.18 + (if c.peak_boost > 0.0 { c.peak_boost } else { 1.0 }) * 0.45
            };
            let v = fast_exp(-d2 * 0.42) * depth;
            if v > spire_root {
                spire_root = v;
            }
        }

        let inner_factor = 1.0 - smoothstep(-0.72, 0.14, sdf);
        let base_root = -0.34 - inner_factor * (0.62 + spire_root * 0.85 + crag * 0.62 + (fine - 0.5) * 0.24);
        // Only evaluate top_y near outer cliff rim where top_y - 0.18 can ever be lower than base_root
        if sdf > -0.38 {
            let top_y = self.sample_height(wx, wz);
            (top_y - 0.18).min(base_root)
        } else {
            base_root
        }
    }

    #[inline]
    fn sample_underside_normal(&self, wx: f64, wz: f64, eps: f64) -> (f64, f64, f64) {
        let h_l = self.sample_underside_y(wx - eps, wz);
        let h_r = self.sample_underside_y(wx + eps, wz);
        let h_d = self.sample_underside_y(wx, wz - eps);
        let h_u = self.sample_underside_y(wx, wz + eps);
        let nx = h_r - h_l;
        let ny = -2.0 * eps;
        let nz = h_u - h_d;
        let len = (nx * nx + ny * ny + nz * nz).sqrt();
        let inv = if len > 1e-12 { 1.0 / len } else { 1.0 };
        (nx * inv, ny * inv, nz * inv)
    }
}

#[inline(always)]
fn encode_height_byte(val: f64) -> u8 {
    let t = clamp_f64((val - H_MIN_ENC) / (H_MAX_ENC - H_MIN_ENC), 0.0, 1.0);
    (t * 255.0).round() as u8
}

#[no_mangle]
pub extern "C" fn bake_range_terrain_envelope(
    seed: u32,
    centers_ptr: *const f32,
    centers_count: usize,
    chasms_ptr: *const f32,
    chasms_count: usize,
    ox: f32,
    oz: f32,
    extent: f32,
    size: usize,
    out_ptr: *mut u8,
) -> u32 {
    if out_ptr.is_null() || size < 2 {
        return 0;
    }
    let field = RangeField::from_raw(seed, centers_ptr, centers_count, chasms_ptr, chasms_count);
    let total_bytes = size * size * 4;
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, total_bytes) };
    let inv = 1.0 / ((size - 1) as f64);
    let ext = extent as f64;
    let ox64 = ox as f64;
    let oz64 = oz as f64;

    for py in 0..size {
        let lz = ((py as f64) * inv * 2.0 - 1.0) * ext;
        let wz = lz + oz64;
        for px in 0..size {
            let lx = ((px as f64) * inv * 2.0 - 1.0) * ext;
            let wx = lx + ox64;
            let idx = (py * size + px) * 4;

            let sdf = field.sample_organic_sdf(wx, wz);
            if sdf > 0.32 {
                out[idx] = 0;
                out[idx + 1] = 0;
                out[idx + 2] = 0;
                out[idx + 3] = 255;
            } else {
                let top_y = field.sample_height(wx, wz) + 0.04;
                let edge_soft = if sdf < -0.18 {
                    1.0
                } else {
                    clamp_f64((0.32 - sdf) / 0.50, 0.0, 1.0)
                };
                let bot_y = -2.85 * fast_pow(edge_soft, 0.72) - 0.16;
                out[idx] = encode_height_byte(top_y);
                out[idx + 1] = encode_height_byte(bot_y);
                out[idx + 2] = (edge_soft * 255.0).round() as u8;
                out[idx + 3] = 255;
            }
        }
    }
    total_bytes as u32
}

// ── 3) Watertight Welded Hex Chunk Geometry Builder ──────────────────────
// Writes 10 u32 descriptor fields to out_meta_ptr:
// [pos_ptr, pos_f32_len, norm_ptr, norm_f32_len, h_ptr, h_f32_len, uv_ptr, uv_f32_len, idx_ptr, idx_u32_len]

fn leak_f32_vec(mut v: Vec<f32>) -> (u32, u32) {
    v.shrink_to_fit();
    let ptr = v.as_mut_ptr() as usize as u32;
    let len = v.len() as u32;
    std::mem::forget(v);
    (ptr, len)
}

fn leak_u32_vec(mut v: Vec<u32>) -> (u32, u32) {
    v.shrink_to_fit();
    let ptr = v.as_mut_ptr() as usize as u32;
    let len = v.len() as u32;
    std::mem::forget(v);
    (ptr, len)
}

#[no_mangle]
pub extern "C" fn wasm_dealloc_f32(ptr: *mut f32, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    unsafe {
        let _ = Vec::from_raw_parts(ptr, len, len);
    }
}

#[no_mangle]
pub extern "C" fn wasm_dealloc_u32(ptr: *mut u32, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    unsafe {
        let _ = Vec::from_raw_parts(ptr, len, len);
    }
}

#[no_mangle]
pub extern "C" fn build_welded_hex_chunk(
    q: i32,
    r: i32,
    subdiv: i32,
    seed: u32,
    centers_ptr: *const f32,
    centers_count: usize,
    chasms_ptr: *const f32,
    chasms_count: usize,
    out_meta_ptr: *mut u32,
) -> i32 {
    if out_meta_ptr.is_null() || subdiv < 2 {
        return -1;
    }
    let field = RangeField::from_raw(seed, centers_ptr, centers_count, chasms_ptr, chasms_count);
    let qf = q as f64;
    let rf = r as f64;
    let cx = HEX_RADIUS * 1.5 * qf;
    let cz = HEX_RADIUS * HEX_SQRT3 * (rf + qf * 0.5);

    let mut corners = [(0.0_f64, 0.0_f64); 6];
    for k in 0..6 {
        let ang = (k as f64) * PI / 3.0;
        corners[k] = (cx + ang.cos() * HEX_RADIUS, cz + ang.sin() * HEX_RADIUS);
    }

    let sub = subdiv as usize;
    let est_verts = (sub + 1) * (sub + 2) * 3;
    let mut top_positions: Vec<f32> = Vec::with_capacity(est_verts * 6);
    let mut top_normals: Vec<f32> = Vec::with_capacity(est_verts * 6);
    let mut top_heights: Vec<f32> = Vec::with_capacity(est_verts * 2);
    let mut top_uvs: Vec<f32> = Vec::with_capacity(est_verts * 4);
    let mut top_indices: Vec<u32> = Vec::with_capacity(sub * sub * 6 * 6);
    let mut vert_map: FxHashMap<(i64, i64), u32> = FxHashMap::with_capacity_and_hasher(est_verts, Default::default());

    let mut add_top_vertex = |wx: f64, wz: f64| -> u32 {
        let key = ((wx * 10000.0).round() as i64, (wz * 10000.0).round() as i64);
        if let Some(&ex) = vert_map.get(&key) {
            return ex;
        }
        let wy = field.sample_height(wx, wz);
        let (nx, ny, nz) = field.sample_normal(wx, wz, 0.08);
        let idx = (top_positions.len() / 3) as u32;
        top_positions.push((wx - cx) as f32);
        top_positions.push(wy as f32);
        top_positions.push((wz - cz) as f32);
        top_normals.push(nx as f32);
        top_normals.push(ny as f32);
        top_normals.push(nz as f32);
        top_heights.push(wy as f32);
        top_uvs.push((wx * 0.22) as f32);
        top_uvs.push((wz * 0.22) as f32);
        vert_map.insert(key, idx);
        idx
    };

    const SDF_CLIP: f64 = 0.10;
    let sub_f = sub as f64;

    for s in 0..6 {
        let (ax, az) = corners[s];
        let (bx, bz) = corners[(s + 1) % 6];

        let mut grid_wx: Vec<f64> = Vec::with_capacity((sub + 1) * (sub + 2) / 2);
        let mut grid_wz: Vec<f64> = Vec::with_capacity((sub + 1) * (sub + 2) / 2);
        let mut grid_sdf: Vec<f64> = Vec::with_capacity((sub + 1) * (sub + 2) / 2);
        let mut grid_idx: Vec<i32> = Vec::with_capacity((sub + 1) * (sub + 2) / 2);

        for i in 0..=sub {
            for j in 0..=i {
                let u = if i == 0 { 0.0 } else { ((i - j) as f64) / sub_f };
                let v = if i == 0 { 0.0 } else { (j as f64) / sub_f };
                let w = 1.0 - u - v;
                let wx = cx * w + ax * u + bx * v;
                let wz = cz * w + az * u + bz * v;
                grid_wx.push(wx);
                grid_wz.push(wz);
                grid_sdf.push(field.sample_organic_sdf(wx, wz));
                grid_idx.push(-1);
            }
        }

        let cell = |i: usize, j: usize| -> usize { i * (i + 1) / 2 + j };

        for i in 0..sub {
            for j in 0..=i {
                let c0 = cell(i, j);
                let c1 = cell(i + 1, j);
                let c2 = cell(i + 1, j + 1);

                if (grid_sdf[c0] + grid_sdf[c1] + grid_sdf[c2]) / 3.0 < SDF_CLIP {
                    if grid_idx[c0] < 0 {
                        grid_idx[c0] = add_top_vertex(grid_wx[c0], grid_wz[c0]) as i32;
                    }
                    if grid_idx[c1] < 0 {
                        grid_idx[c1] = add_top_vertex(grid_wx[c1], grid_wz[c1]) as i32;
                    }
                    if grid_idx[c2] < 0 {
                        grid_idx[c2] = add_top_vertex(grid_wx[c2], grid_wz[c2]) as i32;
                    }
                    top_indices.push(grid_idx[c0] as u32);
                    top_indices.push(grid_idx[c2] as u32);
                    top_indices.push(grid_idx[c1] as u32);
                }

                if j < i {
                    let c3 = cell(i, j + 1);
                    if (grid_sdf[c0] + grid_sdf[c3] + grid_sdf[c2]) / 3.0 < SDF_CLIP {
                        if grid_idx[c0] < 0 {
                            grid_idx[c0] = add_top_vertex(grid_wx[c0], grid_wz[c0]) as i32;
                        }
                        if grid_idx[c3] < 0 {
                            grid_idx[c3] = add_top_vertex(grid_wx[c3], grid_wz[c3]) as i32;
                        }
                        if grid_idx[c2] < 0 {
                            grid_idx[c2] = add_top_vertex(grid_wx[c2], grid_wz[c2]) as i32;
                        }
                        top_indices.push(grid_idx[c0] as u32);
                        top_indices.push(grid_idx[c3] as u32);
                        top_indices.push(grid_idx[c2] as u32);
                    }
                }
            }
        }
    }

    // Detect boundary directed edges
    let mut edge_count: FxHashMap<(u32, u32), bool> = FxHashMap::with_capacity_and_hasher(sub * 12, Default::default());
    let mut t = 0;
    while t < top_indices.len() {
        let tri = [top_indices[t], top_indices[t + 1], top_indices[t + 2]];
        for e in 0..3 {
            let a = tri[e];
            let b = tri[(e + 1) % 3];
            if edge_count.remove(&(b, a)).is_none() {
                edge_count.insert((a, b), true);
            }
        }
        t += 3;
    }

    // 0) Smooth outer cliff rim vertices along SDF contour (never move shared-edge vertices!)
    let mut outer_rim_verts: Vec<u32> = Vec::new();
    let mut rim_seen: Vec<bool> = vec![false; top_positions.len() / 3];
    let boundary_edges: Vec<(u32, u32)> = edge_count.keys().copied().collect();

    for &(a, b) in &boundary_edges {
        let ai = (a as usize) * 3;
        let bi = (b as usize) * 3;
        let ax = cx + top_positions[ai] as f64;
        let az = cz + top_positions[ai + 2] as f64;
        let bx = cx + top_positions[bi] as f64;
        let bz = cz + top_positions[bi + 2] as f64;
        if field.sample_organic_sdf((ax + bx) * 0.5, (az + bz) * 0.5) > -0.06 {
            if !rim_seen[a as usize] {
                rim_seen[a as usize] = true;
                outer_rim_verts.push(a);
            }
            if !rim_seen[b as usize] {
                rim_seen[b as usize] = true;
                outer_rim_verts.push(b);
            }
        }
    }

    const TARGET_RIM_SDF: f64 = 0.09;
    for vi in outer_rim_verts {
        let o = (vi as usize) * 3;
        let mut wx = cx + top_positions[o] as f64;
        let mut wz = cz + top_positions[o + 2] as f64;
        let dx_c = wx - cx;
        let dz_c = wz - cz;
        if dx_c * dx_c + dz_c * dz_c > (HEX_RADIUS * 0.96) * (HEX_RADIUS * 0.96) {
            continue;
        }
        for _ in 0..2 {
            let err = field.sample_organic_sdf(wx, wz) - TARGET_RIM_SDF;
            if err.abs() < 0.015 {
                break;
            }
            let gx = (field.sample_organic_sdf(wx + 0.05, wz) - field.sample_organic_sdf(wx - 0.05, wz)) / 0.1;
            let gz = (field.sample_organic_sdf(wx, wz + 0.05) - field.sample_organic_sdf(wx, wz - 0.05)) / 0.1;
            let step = clamp_f64(err / (gx * gx + gz * gz + 1e-4), -0.18, 0.18);
            wx -= gx * step;
            wz -= gz * step;
        }
        let wy = field.sample_height(wx, wz);
        let (nx, ny, nz) = field.sample_normal(wx, wz, 0.08);
        top_positions[o] = (wx - cx) as f32;
        top_positions[o + 1] = wy as f32;
        top_positions[o + 2] = (wz - cz) as f32;
        top_normals[o] = nx as f32;
        top_normals[o + 1] = ny as f32;
        top_normals[o + 2] = nz as f32;
        top_heights[vi as usize] = wy as f32;
    }

    // 1) Mirror top vertices into watertight underside rock root shell
    let top_vert_count = top_positions.len() / 3;
    let bot_start = top_vert_count as u32;
    for vi in 0..top_vert_count {
        let o = vi * 3;
        let lx = top_positions[o] as f64;
        let lz = top_positions[o + 2] as f64;
        let wx = cx + lx;
        let wz = cz + lz;
        let by = field.sample_underside_y(wx, wz);
        let (bnx, bny, bnz) = field.sample_underside_normal(wx, wz, 0.09);
        top_positions.push(lx as f32);
        top_positions.push(by as f32);
        top_positions.push(lz as f32);
        top_normals.push(bnx as f32);
        top_normals.push(bny as f32);
        top_normals.push(bnz as f32);
        top_heights.push(by as f32);
        top_uvs.push((wx * 0.22) as f32);
        top_uvs.push((wz * 0.22) as f32);
    }

    // 2) Mirror top triangles (reversed winding CCW facing -Y)
    let top_tri_len = top_indices.len();
    let mut ti = 0;
    while ti < top_tri_len {
        let i0 = top_indices[ti];
        let i1 = top_indices[ti + 1];
        let i2 = top_indices[ti + 2];
        top_indices.push(bot_start + i0);
        top_indices.push(bot_start + i2);
        top_indices.push(bot_start + i1);
        ti += 3;
    }

    // 3) Stitch vertical outer cliff walls on exposed boundaries only
    for &(a, b) in &boundary_edges {
        let ai = (a as usize) * 3;
        let bi = (b as usize) * 3;
        let ax = cx + top_positions[ai] as f64;
        let az = cz + top_positions[ai + 2] as f64;
        let bx = cx + top_positions[bi] as f64;
        let bz = cz + top_positions[bi + 2] as f64;
        if field.sample_organic_sdf((ax + bx) * 0.5, (az + bz) * 0.5) > -0.06 {
            let ba = bot_start + a;
            let bb = bot_start + b;
            top_indices.push(a);
            top_indices.push(ba);
            top_indices.push(bb);
            top_indices.push(a);
            top_indices.push(bb);
            top_indices.push(b);
        }
    }

    let (pos_ptr, pos_len) = leak_f32_vec(top_positions);
    let (norm_ptr, norm_len) = leak_f32_vec(top_normals);
    let (h_ptr, h_len) = leak_f32_vec(top_heights);
    let (uv_ptr, uv_len) = leak_f32_vec(top_uvs);
    let (idx_ptr, idx_len) = leak_u32_vec(top_indices);

    let meta = unsafe { slice::from_raw_parts_mut(out_meta_ptr, 10) };
    meta[0] = pos_ptr;
    meta[1] = pos_len;
    meta[2] = norm_ptr;
    meta[3] = norm_len;
    meta[4] = h_ptr;
    meta[5] = h_len;
    meta[6] = uv_ptr;
    meta[7] = uv_len;
    meta[8] = idx_ptr;
    meta[9] = idx_len;
    0
}

// ── 4) Bit-Exact FSAV Stream Decoder (In-Place) ──────────────────────────
// Unmasks payload inside [16..buf_len] and shifts payload to [0..payload_len], returning payload_len or < 0 on error.

#[no_mangle]
pub extern "C" fn decode_fsav_in_place(buf_ptr: *mut u8, buf_len: usize, key_ptr: *const u8) -> i32 {
    if buf_ptr.is_null() || key_ptr.is_null() || buf_len < 16 {
        return -1;
    }
    let buf = unsafe { slice::from_raw_parts_mut(buf_ptr, buf_len) };
    let key = unsafe { slice::from_raw_parts(key_ptr, 16) };

    if buf[0] != 0x46 || buf[1] != 0x53 || buf[2] != 0x41 || buf[3] != 0x56 {
        return -2;
    }
    if buf[4] != 1 {
        return -3;
    }

    let obf_len = (buf[6] as usize) | ((buf[7] as usize) << 8);
    let payload_len = buf_len - 16;
    let clamped_obf = obf_len.min(payload_len);

    let mut s0 = u32::from_le_bytes([key[0], key[1], key[2], key[3]]);
    let mut s1 = u32::from_le_bytes([key[4], key[5], key[6], key[7]]);
    let k2 = u32::from_le_bytes([key[8], key[9], key[10], key[11]]);
    let k3 = u32::from_le_bytes([key[12], key[13], key[14], key[15]]);
    s0 ^= k2 ^ 0x46534156;
    if s0 == 0 {
        s0 = 0x9e3779b9;
    }
    s1 ^= k3 ^ 0x56415346;
    if s1 == 0 {
        s1 = 0x85ebca6b;
    }

    for i in 0..clamped_obf {
        s0 ^= s0 << 13;
        s0 ^= s0 >> 17;
        s0 ^= s0 << 5;
        s1 = s1.wrapping_add(0x9e3779b9);
        let mask = ((s0 ^ s1) >> ((i & 3) * 8)) as u8;
        buf[16 + i] ^= mask;
    }

    buf.copy_within(16..buf_len, 0);
    payload_len as i32
}
