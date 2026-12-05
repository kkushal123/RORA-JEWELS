'use strict';
/* ==========================================================================
   Aurelia Virtual Studio: photographic try-on renderer
   --------------------------------------------------------------------------
   1. Loads the selected product's real image (CORS-clean, or via the FastAPI
      proxy /api/image-proxy) and removes the studio backdrop client-side.
   2. Anchors the cut-out to MediaPipe Face + Hand + Pose landmarks per category.
   3. Composites everything onto the canvas, so bangles can be layered
      back-arc / skin / front-arc and the saved image is exactly what you see.
   Loaded BEFORE app.js; it uses app.js globals ($, activeTryProduct, setStatus,
   lastFaceResult, ...) only inside functions, at call time.
   ========================================================================== */

const TRYON_MAX_PIXELS = 720;
const tryonState = {
  cutout: null, status: 'idle', url: '', via: '', token: 0,
  base: document.createElement('canvas')   // clean camera/photo frame, no jewellery
};
const tryonCutoutCache = new Map();
const tryonLayers = { back: document.createElement('canvas'), front: document.createElement('canvas') };

/* ---------- small math helpers ---------- */
const tClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const tSub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const tAdd = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
const tMul = (a, k) => ({ x: a.x * k, y: a.y * k });
const tUnit = (a) => { const l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; };
const tLerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/* ==========================================================================
   1. IMAGE LOADING + BACKGROUND REMOVAL
   ========================================================================== */
function tryonLoadImage(url, useCors) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = 'anonymous';
    img.onload = () => (img.naturalWidth > 0 ? resolve(img) : reject(new Error('empty image')));
    img.onerror = () => reject(new Error('image failed to load'));
    img.src = url;
  });
}
function tryonSameOrigin(url) {
  if (url.startsWith('data:') || url.startsWith('blob:')) return true;
  try { return new URL(url, location.href).origin === location.origin; } catch { return false; }
}
function tryonProbe(img) {            // throws if the canvas would be tainted
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, 1, 1); x.getImageData(0, 0, 1, 1);
}
/** direct (crossOrigin=anonymous) first; if CORS blocks pixel access, go through the backend proxy */
async function tryonFetchImage(url) {
  if (tryonSameOrigin(url)) return { img: await tryonLoadImage(url, false), via: 'same-origin' };
  try {
    const img = await tryonLoadImage(url, true);
    tryonProbe(img);
    return { img, via: 'direct (crossOrigin=anonymous)' };
  } catch { /* CORS blocked or host refused: use proxy */ }
  const img = await tryonLoadImage(`/api/image-proxy?url=${encodeURIComponent(url)}`, false);
  return { img, via: 'FastAPI proxy (/api/image-proxy)' };
}

/** generic 4-neighbour flood fill; `accept(pixel, fromPixel)` decides growth */
function tryonFlood(w, h, seeds, accept, visited, out) {
  const stack = [];
  for (const s of seeds) if (!visited[s] && accept(s, -1)) { visited[s] = 1; stack.push(s); }
  while (stack.length) {
    const p = stack.pop();
    if (out) out.push(p);
    const x = p % w, y = (p - x) / w;
    if (x > 0 && !visited[p - 1] && accept(p - 1, p)) { visited[p - 1] = 1; stack.push(p - 1); }
    if (x < w - 1 && !visited[p + 1] && accept(p + 1, p)) { visited[p + 1] = 1; stack.push(p + 1); }
    if (y > 0 && !visited[p - w] && accept(p - w, p)) { visited[p - w] = 1; stack.push(p - w); }
    if (y < h - 1 && !visited[p + w] && accept(p + w, p)) { visited[p + w] = 1; stack.push(p + w); }
  }
}

/**
 * Colour-key + edge flood fill. Works on a studio backdrop that is flat OR a soft
 * neutral gradient/vignette with a floor shadow, and also clears the enclosed
 * hole of a bangle/ring. Mutates the alpha channel of `d` (RGBA array).
 */
function tryonKeyBackground(d, w, h) {
  const n = w * h;
  const sat = (i) => { const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], mx = Math.max(r, g, b); return mx ? (mx - Math.min(r, g, b)) / mx : 0; };
  // reference backdrop colour = per-channel median of the 3px border ring
  const R = [], G = [], B = [], S = [];
  const take = (x, y) => { const i = y * w + x; R.push(d[i * 4]); G.push(d[i * 4 + 1]); B.push(d[i * 4 + 2]); S.push(sat(i)); };
  for (let k = 0; k < 3; k++) {
    for (let x = 0; x < w; x++) { take(x, k); take(x, h - 1 - k); }
    for (let y = 3; y < h - 3; y++) { take(k, y); take(w - 1 - k, y); }
  }
  const med = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
  const ref0 = [med(R), med(G), med(B)], bgSat = med(S);
  // multi-tone backdrops (e.g. a transparency checkerboard baked into the pixels): every border colour cluster
  // that covers >= 10% of the border is a backdrop colour
  const buckets = new Map();
  for (let k = 0; k < R.length; k++) {
    const key = ((R[k] >> 4) << 8) | ((G[k] >> 4) << 4) | (B[k] >> 4);
    const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 }; e.n++; e.r += R[k]; e.g += G[k]; e.b += B[k]; buckets.set(key, e);
  }
  const refs = [ref0];
  for (const e of [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, 3)) if (e.n >= R.length * 0.10) refs.push([e.r / e.n, e.g / e.n, e.b / e.n]);
  const multiTone = refs.length > 2;
  const dist = (i) => { let m = 1e9; for (const r of refs) { const v = Math.hypot(d[i * 4] - r[0], d[i * 4 + 1] - r[1], d[i * 4 + 2] - r[2]); if (v < m) m = v; } return m; };
  const step = (i, j) => Math.hypot(d[i * 4] - d[j * 4], d[i * 4 + 1] - d[j * 4 + 1], d[i * 4 + 2] - d[j * 4 + 2]);
  const bd = [];
  for (let k = 0; k < R.length; k++) { let m = 1e9; for (const r of refs) m = Math.min(m, Math.hypot(R[k] - r[0], G[k] - r[1], B[k] - r[2])); bd.push(m); }
  bd.sort((a, b) => a - b);
  const p90 = bd[Math.floor(bd.length * 0.9)] || 0;
  const satLimit = Math.max(0.14, Math.min(0.5, bgSat + 0.10));
  const borderSeeds = [];
  for (let x = 0; x < w; x++) { borderSeeds.push(x, (h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { borderSeeds.push(y * w, y * w + w - 1); }

  let best = null;
  for (const scale of [1, 0.6]) {
    const tol = Math.max(tClamp(p90 + 14, 26, 64), multiTone ? 52 : 0) * scale, stepTol = scale === 1 ? 6 : 4.5, far = 160;
    const bg = new Uint8Array(n);
    // pass 1: flood from the border (solid colour, or smooth neutral gradient / shadow)
    tryonFlood(w, h, borderSeeds, (i, from) => {
      const dr = dist(i);
      if (dr <= tol && sat(i) <= satLimit + 0.06) return true;
      return from >= 0 && dr <= far && sat(i) <= satLimit && step(i, from) <= stepTol;
    }, bg, null);
    // pass 2: enclosed holes (inside a kada / ring): smooth backdrop-coloured regions not reached above
    const seen = bg.slice(), minHole = n * 0.004;
    for (let i = 0; i < n; i++) {
      if (seen[i] || sat(i) > satLimit || dist(i) > far) continue;
      const comp = [];
      tryonFlood(w, h, [i], (p, from) => (from < 0) || (sat(p) <= satLimit + 0.06 && dist(p) <= tol) || (sat(p) <= satLimit && dist(p) <= far && step(p, from) <= stepTol), seen, comp);
      if (comp.length < minHole) continue;
      let mean = 0; for (const p of comp) mean += dist(p); mean /= comp.length;
      if (mean <= tol * 2) for (const p of comp) bg[p] = 1;
    }
    let removed = 0; for (let i = 0; i < n; i++) removed += bg[i];
    const frac = removed / n;
    best = { bg, frac, tol };
    if (frac >= 0.02 && frac <= 0.93) break;           // plausible cut-out
  }
  if (!best || best.frac < 0.02 || best.frac > 0.93) return { method: 'none (no clean backdrop found)', removed: 0 };

  // soft matte: grow the backdrop 1px (kills the light halo), then feather with a 3x3 box blur
  const bg = best.bg, grown = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    grown[i] = (bg[i] || (x > 0 && bg[i - 1]) || (x < w - 1 && bg[i + 1]) || (y > 0 && bg[i - w]) || (y < h - 1 && bg[i + w])) ? 1 : 0;
  }
  const fg = new Uint8Array(n);
  for (let i = 0; i < n; i++) fg[i] = grown[i] ? 0 : 1;
  for (let pass = 0; pass < 2; pass++) {                              // peel backdrop-coloured halo pixels hugging the edge
    const peel = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (fg[i] && (!fg[i - 1] || !fg[i + 1] || !fg[i - w] || !fg[i + w]) && dist(i) <= best.tol * 1.7 && sat(i) <= satLimit + 0.08) peel.push(i);
    }
    for (const i of peel) fg[i] = 0;
  }
  const trim = Math.max(2, Math.round(Math.min(w, h) * 0.015));        // picture frames / dotted borders baked into clip-art
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < trim || y < trim || x >= w - trim || y >= h - trim) fg[y * w + x] = 0;
  // drop tiny leftover specks (dust, shadow remnants), keep every blob >= 3% of the biggest (earring pairs survive)
  const seenFg = new Uint8Array(n), blobs = [];
  for (let i = 0; i < n; i++) {
    if (!fg[i] || seenFg[i]) continue;
    const comp = []; tryonFlood(w, h, [i], (p) => fg[p] === 1, seenFg, comp); blobs.push(comp);
  }
  const biggest = blobs.reduce((m, c) => Math.max(m, c.length), 0);
  for (const c of blobs) if (c.length < biggest * 0.03) for (const p of c) fg[p] = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, cnt = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) { cnt++; continue; }
      sum += fg[yy * w + xx]; cnt++;
    }
    d[(y * w + x) * 4 + 3] = Math.round(255 * sum / cnt);
  }
  return { method: 'colour-key + edge flood fill', removed: best.frac };
}

function tryonBuildCutout(img) {
  const k = Math.min(1, TRYON_MAX_PIXELS / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(8, Math.round(img.naturalWidth * k)), h = Math.max(8, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h), d = id.data;
  let clear = 0, total = 0;
  const probe = (x, y) => { total++; if (d[(y * w + x) * 4 + 3] < 40) clear++; };
  for (let x = 0; x < w; x++) { probe(x, 0); probe(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { probe(0, y); probe(w - 1, y); }
  let method = 'native transparency', removed = 0;
  if (clear / total <= 0.5) ({ method, removed } = tryonKeyBackground(d, w, h));
  ctx.putImageData(id, 0, 0);
  return tryonFinishCutout(c, method, removed);
}
/** tight crop to the opaque pixels + metadata */
function tryonFinishCutout(c, method, removed) {
  const w = c.width, h = c.height, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; }
  const padX = Math.round((x1 - x0) * 0.02), padY = Math.round((y1 - y0) * 0.02);
  x0 = Math.max(0, x0 - padX); y0 = Math.max(0, y0 - padY); x1 = Math.min(w - 1, x1 + padX); y1 = Math.min(h - 1, y1 + padY);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const out = document.createElement('canvas'); out.width = cw; out.height = ch;
  out.getContext('2d').drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch);
  return { canvas: out, w: cw, h: ch, aspect: ch / cw, method, removed, parts: null, straightened: 0 };
}
/** Clip-art necklaces are often photographed tilted. Find the rotation (-35..35 deg) that makes the silhouette most
 *  left/right symmetric and apply it, so the piece hangs level on the neck. */
function tryonStraighten(cut) {
  if (cut.straightenDone) return cut;
  cut.straightenDone = true;
  const S = 96, k = S / Math.max(cut.w, cut.h), sw = Math.max(8, Math.round(cut.w * k)), sh = Math.max(8, Math.round(cut.h * k));
  const side = Math.ceil(Math.hypot(sw, sh)) + 2;
  const work = document.createElement('canvas'); work.width = work.height = side;
  const g = work.getContext('2d', { willReadFrequently: true });
  const score = (deg) => {
    g.clearRect(0, 0, side, side); g.save(); g.translate(side / 2, side / 2); g.rotate(deg * Math.PI / 180);
    g.drawImage(cut.canvas, -sw / 2, -sh / 2, sw, sh); g.restore();
    const a = g.getImageData(0, 0, side, side).data; let sx = 0, tot = 0;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) { const v = a[(y * side + x) * 4 + 3] > 100 ? 1 : 0; sx += v * x; tot += v; }
    if (!tot) return 0;
    const cx = sx / tot; let overlap = 0;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      if (a[(y * side + x) * 4 + 3] <= 100) continue;
      const mx = Math.round(2 * cx - x); if (mx >= 0 && mx < side && a[(y * side + mx) * 4 + 3] > 100) overlap++;
    }
    return overlap / tot;
  };
  const base = score(0); let best = 0, bestScore = base;
  for (let deg = -35; deg <= 35; deg += 1) { const v = score(deg); if (v > bestScore) { bestScore = v; best = deg; } }
  if (Math.abs(best) < 2 || bestScore - base < 0.03) return cut;
  const sq = Math.ceil(Math.hypot(cut.w, cut.h)) + 4, big = document.createElement('canvas'); big.width = big.height = sq;
  const bg = big.getContext('2d'); bg.translate(sq / 2, sq / 2); bg.rotate(best * Math.PI / 180); bg.drawImage(cut.canvas, -cut.w / 2, -cut.h / 2);
  const out = tryonFinishCutout(big, cut.method, cut.removed); out.straightened = best; out.straightenDone = true;
  return out;
}

/** Prepare the selected product's cut-out. Falls back to the built-in SVG ONLY when the image cannot be loaded. */
async function updateProductOverlay() {
  const product = activeTryProduct(); if (!product) return;
  const url = tryonProductUrl(product), token = ++tryonState.token;
  tryonState.url = url;
  if (tryonCutoutCache.has(url)) {
    const hit = tryonCutoutCache.get(url);
    Object.assign(tryonState, { cutout: hit.cutout, status: hit.status, via: hit.via });
    tryonRedraw(); tryonSyncDebug(); return;
  }
  tryonState.cutout = null; tryonState.status = 'loading';
  tryonSyncDebug();
  let entry;
  try {
    const { img, via } = await tryonFetchImage(url);
    entry = { cutout: tryonBuildCutout(img), status: 'ready', via };
    if (product.category === 'Necklaces') entry.cutout = tryonStraighten(entry.cutout);
  } catch (error) {
    console.error(`[Aurelia try-on] Could not load product image ${url}; using built-in SVG as a last resort.`, error);
    try {
      const img = await tryonLoadImage(fallbackSvg(product), false);
      entry = { cutout: tryonBuildCutout(img), status: 'fallback', via: 'built-in SVG (product image failed to load)' };
    } catch (e2) { entry = { cutout: null, status: 'failed', via: 'none' }; }
  }
  if (token !== tryonState.token) return;               // user switched product meanwhile
  if (entry.cutout) tryonCutoutCache.set(url, entry);
  Object.assign(tryonState, entry);
  tryonRedraw(); tryonSyncDebug();
}
/** the selected product's own image; the category-level transparent PNG is only used when a product has none */
function tryonProductUrl(product) { return product.tryon_image || overlayAssetUrls[product.category] || product.photo; }

function tryonSyncDebug() {
  const node = $('#tryDebug'); if (!node) return;
  node.hidden = !/[?&]debug\b/.test(location.search);        // technical line only visible with ?debug=1
  const c = tryonState.cutout;
  const bg = !c ? '' : c.removed ? ` (${Math.round(c.removed * 100)}% backdrop removed)` : '';
  node.textContent = `Product image: ${tryonState.status === 'fallback' ? 'built-in SVG fallback' : tryonState.url} | ${tryonState.status} via ${tryonState.via || '…'} | Background: ${c ? c.method + bg + (c.straightened ? `, straightened ${c.straightened}°` : '') : '…'} | Landmark: ${typeof trackingStatus !== 'undefined' ? trackingStatus : ''}`;
}

/* ==========================================================================
   2. SPRITE ANALYSIS (earring pair split)
   ========================================================================== */
function tryonEarringParts(cut) {
  if (cut.parts) return cut.parts;
  const { canvas: c, w, h } = cut;
  const a = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const col = new Uint8Array(w);
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (a[(y * w + x) * 4 + 3] > 40) { col[x] = 1; break; }
  // widest empty gap in the middle 70%: that is the space between the two earrings
  let bestStart = -1, bestLen = 0, run = 0, start = 0;
  for (let x = Math.floor(w * 0.15); x < Math.ceil(w * 0.85); x++) {
    if (!col[x]) { if (!run) start = x; run++; if (run > bestLen) { bestLen = run; bestStart = start; } } else run = 0;
  }
  const tight = (xa, xb) => {
    let y0 = h, y1 = -1, x0 = xb, x1 = xa;
    for (let x = xa; x < xb; x++) for (let y = 0; y < h; y++) if (a[(y * w + x) * 4 + 3] > 40) { if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; }
    return y1 < 0 ? null : { sx: x0, sy: y0, sw: x1 - x0 + 1, sh: y1 - y0 + 1 };
  };
  let parts;
  if (bestLen >= w * 0.03) {
    const left = tight(0, bestStart), right = tight(bestStart + bestLen, w);
    if (left && right && left.sw > w * 0.15 && right.sw > w * 0.15) parts = { pair: true, left, right };
  }
  if (!parts) { const one = tight(0, w) || { sx: 0, sy: 0, sw: w, sh: h }; parts = { pair: false, left: one, right: one }; }
  return (cut.parts = parts);
}

/* ==========================================================================
   3. CYLINDRICAL BANGLE LAYERS (front arc / back arc)
   ========================================================================== */
/** draw one half of the ring into a layer with a cylindrical horizontal compression toward the edges */
function tryonWarpHalf(g, src, sy, sh, dy, dh, Wd) {
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  const N = tClamp(Math.round(Wd / 4), 24, 96), kappa = 0.78, den = Math.sin(kappa * Math.PI / 2), sw = src.width / N;
  const edge = (i) => Wd / 2 + (Wd / 2) * Math.sin(kappa * (-1 + 2 * i / N) * Math.PI / 2) / den;
  for (let i = 0; i < N; i++) {
    const x0 = edge(i), x1 = edge(i + 1);
    g.drawImage(src, i * sw, sy, sw, sh, x0 - 0.4, dy, (x1 - x0) + 0.8, dh);
  }
}
function tryonRingLayers(cut, Wd, Hd, frontTop) {
  const { back, front } = tryonLayers;
  for (const c of [back, front]) { if (c.width !== Wd || c.height !== Hd) { c.width = Wd; c.height = Hd; } else c.getContext('2d').clearRect(0, 0, Wd, Hd); }
  const half = cut.canvas.height / 2;
  tryonWarpHalf(back.getContext('2d'), cut.canvas, frontTop ? half : 0, half, frontTop ? Hd / 2 : 0, Hd / 2, Wd);
  tryonWarpHalf(front.getContext('2d'), cut.canvas, frontTop ? 0 : half, half, frontTop ? 0 : Hd / 2, Hd / 2, Wd);
  // back arc = inner surface of the band: in shadow
  let g = back.getContext('2d');
  g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(28,14,3,0.5)'; g.fillRect(0, 0, Wd, Hd);
  // front arc: darken toward both ends so the band reads as turning away around the wrist
  g = front.getContext('2d');
  const grad = g.createLinearGradient(0, 0, Wd, 0);
  grad.addColorStop(0, 'rgba(20,10,2,0.55)'); grad.addColorStop(0.14, 'rgba(20,10,2,0.20)'); grad.addColorStop(0.32, 'rgba(20,10,2,0)');
  grad.addColorStop(0.68, 'rgba(20,10,2,0)'); grad.addColorStop(0.86, 'rgba(20,10,2,0.20)'); grad.addColorStop(1, 'rgba(20,10,2,0.55)');
  g.globalCompositeOperation = 'source-atop'; g.fillStyle = grad; g.fillRect(0, 0, Wd, Hd);
  g.globalCompositeOperation = 'source-over'; back.getContext('2d').globalCompositeOperation = 'source-over';
  return tryonLayers;
}

/* ==========================================================================
   4. CATEGORY DRAWERS
   ========================================================================== */
function tryonShadow(ctx, W, a = 0.42, blur = 6, dy = 4) {
  const s = W / 800;
  ctx.shadowColor = `rgba(35,20,5,${a})`; ctx.shadowBlur = blur * s; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = dy * s;
}
function tryonNoShadow(ctx) { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = ctx.shadowOffsetY = 0; }
function tryonSprite(ctx, cv, r, cx, cy, dw, dh, rot, ax, ay, flip, alpha) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(cx, cy); ctx.rotate(rot); if (flip) ctx.scale(-1, 1);
  ctx.drawImage(cv, r.sx, r.sy, r.sw, r.sh, -dw * ax, -dh * ay, dw, dh); ctx.restore();
}

/**
 * Shared "worn around a cylinder" compositor (bangles on a forearm, rings on a finger).
 * o = { C: centre, f: unit axis pointing away from the hand/fingertip, Wd: outer ring width, armHalf: half width of the limb,
 *       lenNear / lenFar: limb mask extent behind / ahead of C along f, down: direction the shadow falls, tracked }
 * The ring is split into a back arc (hidden by the limb mask, only the ends beside the limb stay visible) and a front arc
 * (drawn over the skin with cylindrical edge shading and a contact shadow clipped to the limb).
 */
function tryonWrapBand(ctx, W, H, cut, o) {
  const { C, f, armHalf } = o, Wd = Math.max(16, Math.round(o.Wd));
  const rt = tClamp(cut.aspect, 0.3, 0.66), Hd = Math.max(8, Math.round(Wd * rt));
  const toHand = tMul(f, -1);
  let theta = Math.atan2(-toHand.x, toHand.y), frontTop = false;        // front arc faces the hand; keep the piece upright
  if (Math.abs(theta) > Math.PI / 2) { theta += theta > 0 ? -Math.PI : Math.PI; frontTop = true; }
  if (o.stoneFront) { theta = Math.atan2(toHand.x, -toHand.y); frontTop = true; }   // rings: the stone (top of the photo) sits on top of the finger
  const L = tryonRingLayers(cut, Wd, Hd, frontTop);
  const n = { x: -f.y, y: f.x };
  const c0 = tSub(C, tMul(f, Hd * 0.5 + o.lenNear)), c1 = tAdd(C, tMul(f, Math.max(o.lenFar, Hd)));
  const capsule = (g) => {
    const q = [tAdd(c0, tMul(n, armHalf)), tAdd(c1, tMul(n, armHalf * 1.2)), tSub(c1, tMul(n, armHalf * 1.2)), tSub(c0, tMul(n, armHalf))];
    g.moveTo(q[0].x, q[0].y); for (let i = 1; i < 4; i++) g.lineTo(q[i].x, q[i].y); g.closePath();
  };
  const place = () => { ctx.translate(C.x, C.y); ctx.rotate(theta); };
  ctx.save();                                                           // (a) back arc: the limb hides it
  if (o.tracked) { ctx.beginPath(); ctx.rect(0, 0, W, H); capsule(ctx); ctx.clip('evenodd'); }
  place(); ctx.drawImage(L.back, -Wd / 2, -Hd / 2); ctx.restore();
  if (o.tracked) {                                                      // (b) contact shadow on the skin only
    ctx.save(); ctx.beginPath(); capsule(ctx); ctx.clip();
    ctx.shadowColor = 'rgba(40,20,6,0.55)'; ctx.shadowBlur = Wd * 0.06; ctx.shadowOffsetX = o.down.x * Wd * 0.03; ctx.shadowOffsetY = o.down.y * Wd * 0.03;
    place(); ctx.drawImage(L.front, -Wd / 2, -Hd / 2); ctx.restore();
  }
  ctx.save(); place(); ctx.drawImage(L.front, -Wd / 2, -Hd / 2); ctx.restore();   // (c) front arc over the skin
  return o.tracked;
}

/** BANGLES / BRACELETS: wrist anchor, palm-width scale, forearm rotation */
function tryonBangle(ctx, W, H, cut, hand, pose, size, offPx) {
  let C, f, palmW, elbowLen;
  if (hand) {
    const p = (i) => ({ x: hand[i].x * W, y: hand[i].y * H });
    const wrist = p(0), idx = p(5), pinky = p(17), mid = p(9);
    palmW = Math.max(tDist(idx, pinky), 0.6 * tDist(wrist, mid));
    f = tUnit(tSub(wrist, mid)); elbowLen = palmW * 2.4;                // fallback: hand axis continued down the arm
    if (pose) {                                                         // better: elbow->wrist from the Pose landmarker
      let bestK = -1, bestD = palmW * 1.3;
      for (const k of [15, 16]) if (pose[k] && (pose[k].visibility ?? 1) >= 0.3) { const dd = tDist({ x: pose[k].x * W, y: pose[k].y * H }, wrist); if (dd < bestD) { bestD = dd; bestK = k; } }
      if (bestK > 0 && pose[bestK - 2] && (pose[bestK - 2].visibility ?? 1) >= 0.4) {
        const v = tSub({ x: pose[bestK - 2].x * W, y: pose[bestK - 2].y * H }, wrist), l = Math.hypot(v.x, v.y);
        if (l > palmW * 0.8 && l < palmW * 8) { f = tUnit(v); elbowLen = l; }
      }
    }
    C = tAdd(wrist, tMul(f, palmW * 0.28));                             // just above the wrist bone
  } else { C = { x: W * 0.5, y: H * 0.63 }; f = { x: 0, y: -1 }; palmW = W * 0.34; elbowLen = palmW * 2.4; }
  const down = f.y <= 0 ? tMul(f, -1) : f;                              // slider +: lower on screen, along the forearm axis
  C = tAdd(C, tMul(down, offPx));
  return tryonWrapBand(ctx, W, H, cut, { C, f, Wd: palmW * 1.08 * size, armHalf: palmW * 0.42, lenNear: palmW * 0.15, lenFar: Math.max(elbowLen * 0.9, palmW * 2), down, tracked: !!hand });
}

/** EARRINGS: one cut-out per ear/jawline anchor, head-roll rotation, hides the far ear on head turn */
function tryonEarrings(ctx, W, H, cut, face, size, offPx) {
  const parts = tryonEarringParts(cut);
  let anchors;
  if (face) {
    const P = (i) => ({ x: face[i].x * W, y: face[i].y * H });
    const L = P(234), R = P(454), nose = P(1), mid = tLerp(L, R, 0.5), faceW = tDist(L, R);
    const roll = Math.atan2(R.y - L.y, R.x - L.x), dl = tDist(nose, L), dr = tDist(nose, R), yaw = (dl - dr) / ((dl + dr) || 1);
    const lobe = (edge, low) => { const base = tLerp(edge, low, 0.5), out = tUnit(tSub(edge, mid)); return tAdd(base, tMul(out, faceW * 0.04)); };
    anchors = [
      { at: lobe(L, P(93)), part: parts.left, flip: false, alpha: 1 - tClamp((-yaw - 0.16) / 0.16, 0, 1) },
      { at: lobe(R, P(323)), part: parts.right, flip: !parts.pair, alpha: 1 - tClamp((yaw - 0.16) / 0.16, 0, 1) }
    ];
    anchors.faceW = faceW; anchors.roll = roll; anchors.narrow = Math.max(0.6, 1 - Math.abs(yaw) * 0.8);
  } else {
    anchors = [{ at: { x: W * 0.36, y: H * 0.4 }, part: parts.left, flip: false, alpha: 1 }, { at: { x: W * 0.64, y: H * 0.4 }, part: parts.right, flip: !parts.pair, alpha: 1 }];
    anchors.faceW = W * 0.3; anchors.roll = 0; anchors.narrow = 1;
  }
  for (const a of anchors) {
    if (a.alpha <= 0.02) continue;
    const r = a.part, aspect = r.sh / r.sw;
    let dh = anchors.faceW * 0.34, dw = dh / aspect;
    if (dw > anchors.faceW * 0.24) { dw = anchors.faceW * 0.24; dh = dw * aspect; }
    dw *= size * anchors.narrow; dh *= size;
    const ay = aspect < 1.15 ? 0.5 : 0.1;                                 // studs/hoops centre on the lobe; drops hang from the post
    tryonShadow(ctx, W, 0.4, 5, 3);
    tryonSprite(ctx, cut.canvas, r, a.at.x, a.at.y + offPx, dw, dh, anchors.roll, 0.5, ay, a.flip, a.alpha);
    tryonNoShadow(ctx);
  }
  return !!face;
}

/** NECKLACES: below the chin, scaled to jaw / shoulder width, rolled with head + shoulders */
function tryonNecklace(ctx, W, H, cut, face, pose, size, offPx) {
  let x = W * 0.5, y = H * 0.46, width = W * 0.58, rot = 0;
  if (face) {
    const P = (i) => ({ x: face[i].x * W, y: face[i].y * H });
    const L = P(234), R = P(454), chin = P(152), top = P(10), faceW = tDist(L, R), faceH = tDist(chin, top);
    const sl = pose?.[11], sr = pose?.[12], seeShoulders = sl && sr && (sl.visibility ?? 1) >= 0.4 && (sr.visibility ?? 1) >= 0.4;
    let shoulderSpan = Infinity, shoulderRoll = null;
    x = chin.x; y = chin.y + faceH * 0.16;
    if (seeShoulders) {
      const a = { x: sl.x * W, y: sl.y * H }, b = { x: sr.x * W, y: sr.y * H };
      shoulderSpan = tDist(a, b); { let dx = b.x - a.x, dy = b.y - a.y; if (dx < 0) { dx = -dx; dy = -dy; } shoulderRoll = Math.atan2(dy, dx); }   // left->right on screen
      x = chin.x * 0.6 + (a.x + b.x) / 2 * 0.4;
    }
    width = tClamp(Math.min(faceW * 1.55, shoulderSpan * 0.72), faceW * 0.9, W * 0.7);
    const headRoll = Math.atan2(R.y - L.y, R.x - L.x);
    rot = tClamp((shoulderRoll === null ? headRoll : headRoll * 0.6 + shoulderRoll * 0.4), -0.245, 0.245);
  }
  const dw = width * size, dh = dw * cut.aspect;
  tryonShadow(ctx, W, 0.42, 7, 5);
  tryonSprite(ctx, cut.canvas, { sx: 0, sy: 0, sw: cut.w, sh: cut.h }, x, y + offPx, dw, dh, rot, 0.5, 0.08, false, 1);
  tryonNoShadow(ctx);
  return !!face;
}

/** RINGS: worn around the ring finger's proximal phalanx (back arc hidden behind the finger, front arc over it) */
function tryonRing(ctx, W, H, cut, hand, size, offPx) {
  let C = { x: W * 0.5, y: H * 0.63 }, f = { x: 0, y: -1 }, fingerW = W * 0.1;
  if (hand) {
    const p = (i) => ({ x: hand[i].x * W, y: hand[i].y * H });
    const a = p(13), b = p(14), palmW = Math.max(tDist(p(5), p(17)), 0.6 * tDist(p(0), p(9)));
    fingerW = palmW * 0.27; f = tUnit(tSub(a, b));                      // along the finger, towards the palm
    C = tLerp(a, b, 0.45);
  }
  const down = f.y <= 0 ? tMul(f, -1) : f;
  C = tAdd(C, tMul(down, offPx));
  return tryonWrapBand(ctx, W, H, cut, { C, f, Wd: fingerW * 1.45 * size, armHalf: fingerW * 0.5, lenNear: fingerW * 0.5, lenFar: fingerW * 1.6, down, tracked: !!hand, stoneFront: true });
}

/* ==========================================================================
   5. SCENE: base frame + jewellery. Sliders are live multipliers on the automatic result.
   ========================================================================== */
function tryonDrawJewellery(ctx, W, H) {
  const product = activeTryProduct(), cut = tryonState.cutout;
  if (!product || !cut) return false;
  const size = Number($('#fitSize')?.value || 100) / 100, offPx = Number($('#fitHeight')?.value || 0) / 1000 * H;
  const face = lastFaceResult?.faceLandmarks?.[0], hands = lastHandResult?.landmarks || [], pose = lastPoseResult?.landmarks?.[0];
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  switch (product.category) {
    case 'Bracelets': return hands.length ? hands.map((h) => tryonBangle(ctx, W, H, cut, h, pose, size, offPx)).some(Boolean) : tryonBangle(ctx, W, H, cut, null, null, size, offPx);
    case 'Rings': return hands.length ? tryonRing(ctx, W, H, cut, hands[0], size, offPx) : tryonRing(ctx, W, H, cut, null, size, offPx);
    case 'Earrings': return tryonEarrings(ctx, W, H, cut, face, size, offPx);
    default: return tryonNecklace(ctx, W, H, cut, face, pose, size, offPx);
  }
}

/** Draw the stored clean frame + jewellery. Used by every slider move, product switch and cut-out load. */
function tryonRedraw() {
  const base = tryonState.base, canvas = $('#tryCanvas');
  if (!base.width || !base.height || !canvas) return;
  const ctx = canvas.getContext('2d');
  canvas.width = base.width; canvas.height = base.height;
  ctx.clearRect(0, 0, base.width, base.height); ctx.drawImage(base, 0, 0);
  const found = tryonDrawJewellery(ctx, base.width, base.height);
  const category = activeTryProduct()?.category;
  trackingStatus = found ? 'Tracking active' : 'Using manual fallback';
  if (tryonState.status === 'loading') setStatus('Preparing the product image…');
  else if (tryonState.status === 'failed') setStatus('The product image could not be loaded.', true);
  else if (found) setStatus(`${trackingMode(category)} tracked on your device.`);
  else setStatus(category === 'Necklaces' ? 'Using centered necklace fallback. Adjust size or height below.' : 'No landmarks yet: showing a centered preview. Adjust size or height below.');
  tryonSyncDebug();
}

function renderTryOn(source, faceResult, handResult, poseResult) {
  lastSource = source; lastFaceResult = faceResult; lastHandResult = handResult; lastPoseResult = poseResult;
  const w = source.videoWidth || source.naturalWidth || source.width, h = source.videoHeight || source.naturalHeight || source.height;
  if (!w || !h) return;
  const base = tryonState.base;
  if (base.width !== w || base.height !== h) { base.width = w; base.height = h; }
  base.getContext('2d').drawImage(source, 0, 0, w, h);
  tryonRedraw();
  const canvas = $('#tryCanvas');
  $('.preview-placeholder').hidden = true; $('#cameraVideo').hidden = true; canvas.hidden = false;
  $('#previewCaption').hidden = false; $('#clearPhoto').hidden = false; $('#captureLook').hidden = !cameraStream; $('#downloadLook').hidden = false;
}
/** slider / product change: redraw the cached frame + landmarks, no re-detection needed */
function redrawTryOn() { tryonRedraw(); }

function saveTryOn() {
  const canvas = $('#tryCanvas'), out = document.createElement('canvas');
  out.width = canvas.width; out.height = canvas.height;
  const ctx = out.getContext('2d'), live = $('#previewWrap').classList.contains('is-live');
  if (live) { ctx.translate(out.width, 0); ctx.scale(-1, 1); }          // match the mirrored live preview
  ctx.drawImage(canvas, 0, 0);
  const link = document.createElement('a'); link.download = 'aurelia-virtual-try-on.png'; link.href = out.toDataURL('image/png'); link.click();
}
