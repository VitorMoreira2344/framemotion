/* FrameMotion — codecs: GIF (decode/encode), WebM muxer (VP9 + alpha), ZIP (store).
   Pure JS, no dependencies. Works as a classic <script> and in Node (for tests). */
'use strict';

/* ---------------- byte writer ---------------- */
class ByteWriter {
  constructor(size = 1 << 16) { this.buf = new Uint8Array(size); this.len = 0; }
  ensure(n) {
    if (this.len + n <= this.buf.length) return;
    let s = this.buf.length * 2;
    while (s < this.len + n) s *= 2;
    const b = new Uint8Array(s); b.set(this.buf.subarray(0, this.len)); this.buf = b;
  }
  byte(v) { this.ensure(1); this.buf[this.len++] = v & 255; }
  u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
  bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
  str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
  result() { return this.buf.slice(0, this.len); }
}

/* ======================= GIF ======================= */
const GIFCodec = (() => {

  function lzwDecode(minCodeSize, data, pixelCount) {
    const out = new Uint8Array(pixelCount);
    const clear = 1 << minCodeSize, eoi = clear + 1;
    let codeSize = minCodeSize + 1, codeMask = (1 << codeSize) - 1, next = eoi + 1;
    const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
    for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; }
    let datum = 0, bits = 0, op = 0, old = -1, first = 0, pi = 0;
    while (op < pixelCount) {
      if (bits < codeSize) {
        if (pi >= data.length) break;
        datum |= data[pi++] << bits; bits += 8; continue;
      }
      let code = datum & codeMask; datum >>= codeSize; bits -= codeSize;
      if (code === clear) { codeSize = minCodeSize + 1; codeMask = (1 << codeSize) - 1; next = eoi + 1; old = -1; continue; }
      if (code === eoi) break;
      if (old === -1) {
        if (code >= clear) break; // corrupt
        out[op++] = suffix[code]; old = code; first = code; continue;
      }
      const inCode = code; let sp = 0;
      if (code >= next) { stack[sp++] = first; code = old; }
      while (code >= clear) {
        if (sp >= 4096) break;
        stack[sp++] = suffix[code]; code = prefix[code];
      }
      first = suffix[code]; stack[sp++] = first;
      if (next < 4096) {
        prefix[next] = old; suffix[next] = first; next++;
        if ((next & codeMask) === 0 && next < 4096) { codeSize++; codeMask = (1 << codeSize) - 1; }
      }
      old = inCode;
      while (sp > 0 && op < pixelCount) out[op++] = stack[--sp];
    }
    return out;
  }

  /** Decode a GIF into fully composited RGBA frames. */
  function decode(arrayBuffer) {
    const b = new Uint8Array(arrayBuffer);
    const sig = String.fromCharCode(b[0], b[1], b[2]);
    if (sig !== 'GIF') throw new Error('Arquivo não é um GIF válido');
    let p = 6;
    const W = b[p] | (b[p + 1] << 8), H = b[p + 2] | (b[p + 3] << 8);
    const flags = b[p + 4]; p += 7;
    let gct = null;
    if (flags & 0x80) { const n = 2 << (flags & 7); gct = b.subarray(p, p + n * 3); p += n * 3; }
    const frames = [];
    let canvas = new Uint8ClampedArray(W * H * 4);
    let gce = { disposal: 0, delay: 0, trans: -1 };
    while (p < b.length) {
      const block = b[p++];
      if (block === 0x3B) break;
      if (block === 0x21) {
        const label = b[p++];
        if (label === 0xF9) {
          const size = b[p++]; const pf = b[p];
          gce = { disposal: (pf >> 2) & 7, delay: (b[p + 1] | (b[p + 2] << 8)) * 10, trans: (pf & 1) ? b[p + 3] : -1 };
          p += size;
          while (p < b.length) { const s = b[p++]; if (s === 0) break; p += s; }
        } else {
          while (p < b.length) { const s = b[p++]; if (s === 0) break; p += s; }
        }
      } else if (block === 0x2C) {
        const ix = b[p] | (b[p + 1] << 8), iy = b[p + 2] | (b[p + 3] << 8);
        const iw = b[p + 4] | (b[p + 5] << 8), ih = b[p + 6] | (b[p + 7] << 8);
        const f2 = b[p + 8]; p += 9;
        let lct = null;
        if (f2 & 0x80) { const n = 2 << (f2 & 7); lct = b.subarray(p, p + n * 3); p += n * 3; }
        const interlaced = !!(f2 & 0x40);
        const minCode = b[p++];
        // gather sub-blocks
        let total = 0; const parts = [];
        while (p < b.length) { const s = b[p++]; if (s === 0) break; parts.push(b.subarray(p, p + s)); total += s; p += s; }
        const data = new Uint8Array(total); let o = 0;
        for (const part of parts) { data.set(part, o); o += part.length; }
        const idx = lzwDecode(minCode, data, iw * ih);
        const pal = lct || gct;
        const prevSnapshot = gce.disposal === 3 ? canvas.slice() : null;
        // row order (interlace)
        const rows = [];
        if (interlaced) {
          for (let y = 0; y < ih; y += 8) rows.push(y);
          for (let y = 4; y < ih; y += 8) rows.push(y);
          for (let y = 2; y < ih; y += 4) rows.push(y);
          for (let y = 1; y < ih; y += 2) rows.push(y);
        } else for (let y = 0; y < ih; y++) rows.push(y);
        if (pal) {
          for (let r = 0; r < ih; r++) {
            const y = iy + rows[r]; if (y >= H) continue;
            for (let x = 0; x < iw; x++) {
              const cx = ix + x; if (cx >= W) continue;
              const ci = idx[r * iw + x];
              if (ci === gce.trans) continue;
              const k = (y * W + cx) * 4, pk = ci * 3;
              if (pk + 2 >= pal.length) continue;
              canvas[k] = pal[pk]; canvas[k + 1] = pal[pk + 1]; canvas[k + 2] = pal[pk + 2]; canvas[k + 3] = 255;
            }
          }
        }
        frames.push({ data: canvas.slice(), delay: gce.delay <= 10 ? 100 : gce.delay });
        if (gce.disposal === 2) {
          for (let y = iy; y < Math.min(H, iy + ih); y++)
            canvas.fill(0, (y * W + ix) * 4, (y * W + Math.min(W, ix + iw)) * 4);
        } else if (gce.disposal === 3 && prevSnapshot) canvas = prevSnapshot;
        gce = { disposal: 0, delay: 0, trans: -1 };
      } else break;
    }
    return { width: W, height: H, frames };
  }

  /* ---------- palette ---------- */
  // Builds one global palette (max 255 colors + 1 transparent slot) from many frames.
  function createPaletteBuilder(alphaThreshold, matte) {
    const exact = new Map(); let exactOverflow = false;
    const cnt = new Float64Array(32768), sr = new Float64Array(32768), sg = new Float64Array(32768), sb = new Float64Array(32768);
    function prep(d, i, out) {
      const a = d[i + 3];
      if (a < alphaThreshold) return false;
      let r = d[i], g = d[i + 1], bb = d[i + 2];
      if (matte && a < 255) {
        const t = a / 255;
        r = Math.round(r * t + matte[0] * (1 - t)); g = Math.round(g * t + matte[1] * (1 - t)); bb = Math.round(bb * t + matte[2] * (1 - t));
      }
      out[0] = r; out[1] = g; out[2] = bb; return true;
    }
    const tmp = [0, 0, 0];
    return {
      prep,
      add(rgba) {
        const n = rgba.length / 4;
        const stride = n > 600000 ? Math.ceil(n / 600000) : 1;
        for (let p = 0; p < n; p += stride) {
          if (!prep(rgba, p * 4, tmp)) continue;
          const [r, g, b] = tmp;
          if (!exactOverflow) {
            const key = (r << 16) | (g << 8) | b;
            if (!exact.has(key)) { if (exact.size >= 255) exactOverflow = true; else exact.set(key, exact.size); }
          }
          const h = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
          cnt[h] += stride; sr[h] += r * stride; sg[h] += g * stride; sb[h] += b * stride;
        }
      },
      build() {
        const palette = new Uint8Array(768);
        if (!exactOverflow && stride1Exact()) {
          let i = 0; const lut = new Map();
          for (const key of exact.keys()) {
            palette[i * 3] = (key >> 16) & 255; palette[i * 3 + 1] = (key >> 8) & 255; palette[i * 3 + 2] = key & 255;
            lut.set(key, i); i++;
          }
          return { palette, count: i, exact: true, map: (r, g, b) => { const v = lut.get((r << 16) | (g << 8) | b); return v === undefined ? nearest(palette, i, r, g, b) : v; } };
        }
        const cols = medianCut(cnt, sr, sg, sb, 255);
        cols.forEach((c, i) => { palette[i * 3] = c[0]; palette[i * 3 + 1] = c[1]; palette[i * 3 + 2] = c[2]; });
        const count = cols.length;
        const cache = new Int16Array(1 << 24).fill(-1);
        return {
          palette, count, exact: false,
          map(r, g, b) {
            const key = (r << 16) | (g << 8) | b;
            let v = cache[key];
            if (v < 0) { v = nearest(palette, count, r, g, b); cache[key] = v; }
            return v;
          }
        };
      }
    };
    function stride1Exact() { return true; }
  }

  function nearest(pal, count, r, g, b) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < count; i++) {
      const dr = pal[i * 3] - r, dg = pal[i * 3 + 1] - g, db = pal[i * 3 + 2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bd) { bd = d; best = i; if (d === 0) break; }
    }
    return best;
  }

  function medianCut(cnt, sr, sg, sb, maxColors) {
    const items = [];
    for (let h = 0; h < 32768; h++) if (cnt[h] > 0)
      items.push({ c: cnt[h], r: sr[h] / cnt[h], g: sg[h] / cnt[h], b: sb[h] / cnt[h] });
    if (!items.length) return [[0, 0, 0]];
    const makeBox = (arr) => {
      let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0, total = 0;
      for (const it of arr) {
        if (it.r < rmin) rmin = it.r; if (it.r > rmax) rmax = it.r;
        if (it.g < gmin) gmin = it.g; if (it.g > gmax) gmax = it.g;
        if (it.b < bmin) bmin = it.b; if (it.b > bmax) bmax = it.b;
        total += it.c;
      }
      const rr = (rmax - rmin) * 1.0, gr = (gmax - gmin) * 1.2, br = (bmax - bmin) * 0.9;
      const axis = rr >= gr && rr >= br ? 'r' : gr >= br ? 'g' : 'b';
      return { arr, total, axis, range: Math.max(rr, gr, br) };
    };
    const boxes = [makeBox(items)];
    while (boxes.length < maxColors) {
      let bi = -1, bs = 0;
      for (let i = 0; i < boxes.length; i++) {
        const bx = boxes[i]; if (bx.arr.length < 2) continue;
        const s = bx.range * Math.sqrt(bx.total);
        if (s > bs) { bs = s; bi = i; }
      }
      if (bi < 0) break;
      const bx = boxes[bi]; const ax = bx.axis;
      bx.arr.sort((a, b) => a[ax] - b[ax]);
      let acc = 0, cut = 1; const half = bx.total / 2;
      for (let i = 0; i < bx.arr.length - 1; i++) { acc += bx.arr[i].c; if (acc >= half) { cut = i + 1; break; } cut = i + 1; }
      boxes.splice(bi, 1, makeBox(bx.arr.slice(0, cut)), makeBox(bx.arr.slice(cut)));
    }
    return boxes.map(bx => {
      let t = 0, r = 0, g = 0, b = 0;
      for (const it of bx.arr) { t += it.c; r += it.r * it.c; g += it.g * it.c; b += it.b * it.c; }
      return [Math.round(r / t), Math.round(g / t), Math.round(b / t)];
    });
  }

  /* ---------- LZW encode ---------- */
  function lzwEncode(minCodeSize, indices, w) {
    w.byte(minCodeSize);
    const clear = 1 << minCodeSize, eoi = clear + 1;
    let codeSize = minCodeSize + 1, next = eoi + 1;
    const dict = new Map();
    let cur = 0, bits = 0;
    const block = new Uint8Array(255); let bl = 0;
    const emit = (code) => {
      cur |= code << bits; bits += codeSize;
      while (bits >= 8) {
        block[bl++] = cur & 255; cur >>>= 8; bits -= 8;
        if (bl === 255) { w.byte(255); w.bytes(block); bl = 0; }
      }
    };
    emit(clear);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const c = indices[i];
      const key = (prefix << 8) | c;
      const v = dict.get(key);
      if (v !== undefined) { prefix = v; continue; }
      emit(prefix);
      if (next < 4096) {
        dict.set(key, next++);
        if (next > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clear); dict.clear(); codeSize = minCodeSize + 1; next = eoi + 1;
      }
      prefix = c;
    }
    emit(prefix); emit(eoi);
    if (bits > 0) { block[bl++] = cur & 255; if (bl === 255) { w.byte(255); w.bytes(block); bl = 0; } }
    if (bl > 0) { w.byte(bl); w.bytes(block.subarray(0, bl)); }
    w.byte(0);
  }

  /** Streaming GIF encoder with one global palette. Index 255 = transparent. */
  function createEncoder(W, H, palette, loop = true) {
    const w = new ByteWriter(1 << 20);
    w.str('GIF89a'); w.u16(W); w.u16(H);
    w.byte(0xF7); w.byte(255); w.byte(0);
    w.bytes(palette);
    if (loop) { w.byte(0x21); w.byte(0xFF); w.byte(11); w.str('NETSCAPE2.0'); w.byte(3); w.byte(1); w.u16(0); w.byte(0); }
    return {
      addFrame(indices, delayMs) {
        const cs = Math.max(2, Math.round(delayMs / 10));
        w.byte(0x21); w.byte(0xF9); w.byte(4); w.byte((2 << 2) | 1); w.u16(cs); w.byte(255); w.byte(0);
        w.byte(0x2C); w.u16(0); w.u16(0); w.u16(W); w.u16(H); w.byte(0);
        lzwEncode(8, indices, w);
      },
      finish() { w.byte(0x3B); return w.result(); }
    };
  }

  function toIndices(rgba, pb, pal, alphaThreshold) {
    const n = rgba.length / 4; const out = new Uint8Array(n); const tmp = [0, 0, 0];
    for (let p = 0; p < n; p++) {
      if (!pb.prep(rgba, p * 4, tmp)) { out[p] = 255; continue; }
      out[p] = pal.map(tmp[0], tmp[1], tmp[2]);
    }
    return out;
  }

  return { decode, createPaletteBuilder, createEncoder, toIndices, lzwDecode };
})();

/* ======================= WebM muxer ======================= */
const WebMMuxer = (() => {
  const te = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function idBytes(id) { const a = []; while (id > 0) { a.unshift(id % 256); id = Math.floor(id / 256); } return a; }
  function sizeBytes(n) {
    for (let len = 1; len <= 8; len++) {
      if (n < Math.pow(2, 7 * len) - 1) {
        const out = new Array(len); let v = n;
        for (let i = len - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
        out[0] |= (1 << (8 - len)); return out;
      }
    }
    throw new Error('size too big');
  }
  const uint = (n) => { const a = []; do { a.unshift(n % 256); n = Math.floor(n / 256); } while (n > 0); return new Uint8Array(a); };
  const int16 = (n) => { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, n); return b; };
  const f64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n); return b; };
  const str = (s) => te.encode(s);
  function el(id, payload) {
    const parts = Array.isArray(payload) ? payload : [payload];
    let len = 0; for (const p of parts) len += p.length;
    const head = [...idBytes(id), ...sizeBytes(len)];
    const out = new Uint8Array(head.length + len); out.set(head, 0);
    let o = head.length; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  /** frames: [{data:Uint8Array, alpha:Uint8Array|null, ts:ms, dur:ms, key:bool}] */
  function mux({ width, height, frames, durationMs, codec = 'V_VP9' }) {
    const hasAlpha = frames.some(f => f.alpha);
    const header = el(0x1A45DFA3, [el(0x4286, uint(1)), el(0x42F7, uint(1)), el(0x42F2, uint(4)), el(0x42F3, uint(8)),
      el(0x4282, str('webm')), el(0x4287, uint(4)), el(0x4285, uint(2))]);
    const info = el(0x1549A966, [el(0x2AD7B1, uint(1000000)), el(0x4D80, str('FrameMotion')), el(0x5741, str('FrameMotion')), el(0x4489, f64(durationMs))]);
    const videoEls = [el(0xB0, uint(width)), el(0xBA, uint(height))];
    if (hasAlpha) videoEls.push(el(0x53C0, uint(1)));
    const trackEls = [el(0xD7, uint(1)), el(0x73C5, uint(1)), el(0x9C, uint(0)), el(0x86, str(codec)), el(0x83, uint(1))];
    if (hasAlpha) trackEls.push(el(0x55EE, uint(1)));
    trackEls.push(el(0xE0, videoEls));
    const tracks = el(0x1654AE6B, [el(0xAE, trackEls)]);
    const clusters = [];
    let cur = null, cStart = 0, prevTs = 0;
    const flush = () => { if (cur) clusters.push(el(0x1F43B675, cur)); cur = null; };
    for (const f of frames) {
      const ts = Math.round(f.ts);
      if (!cur || f.key || ts - cStart > 30000) { flush(); cStart = ts; cur = [el(0xE7, uint(ts))]; }
      const rel = ts - cStart;
      const blockHead = new Uint8Array([0x81, (rel >> 8) & 255, rel & 255, 0]);
      const block = new Uint8Array(4 + f.data.length); block.set(blockHead, 0); block.set(f.data, 4);
      const g = [el(0xA1, block)];
      if (f.alpha) g.push(el(0x75A1, [el(0xA6, [el(0xEE, uint(1)), el(0xA5, f.alpha)])]));
      if (!f.key) g.push(el(0xFB, int16(Math.max(-32768, prevTs - ts))));
      if (f.dur) g.push(el(0x9B, uint(Math.max(1, Math.round(f.dur)))));
      cur.push(el(0xA0, g));
      prevTs = ts;
    }
    flush();
    const segment = el(0x18538067, [info, tracks, ...clusters]);
    return [header, segment];
  }
  return { mux };
})();

/* ======================= ZIP (store) ======================= */
const ZipStore = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); table[i] = c >>> 0; }
  function crc32(d) { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = table[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  /** files: [{name, data:Uint8Array}] → array of Uint8Array parts */
  function zip(files) {
    const parts = [], central = []; let offset = 0;
    const enc = new TextEncoder();
    for (const f of files) {
      const name = enc.encode(f.name); const crc = crc32(f.data); const size = f.data.length;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true);
      h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, f.data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(10, 0, true); c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true);
      c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + size;
    }
    let csize = 0; for (const c of central) csize += c.length;
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, csize, true); e.setUint32(16, offset, true);
    return [...parts, ...central, new Uint8Array(e.buffer)];
  }
  return { zip, crc32 };
})();

if (typeof module !== 'undefined') module.exports = { GIFCodec, WebMMuxer, ZipStore, ByteWriter };
