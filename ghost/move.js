// Zuidert Ghost: moving ghost. The old clip plays see-through over the camera while you film the same movement,
// with big instructions (right / left / up / down / closer / farther / tilt). Everything stays on the phone.
const $ = (id) => document.getElementById(id);
const screens = ['home', 'pick', 'cam'];
function show(name) { for (const s of screens) $(s).classList.toggle('hidden', s !== name); }
const fmt = (t) => { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`; };
const fmtClock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const today = () => new Date().toISOString().slice(0, 10);
const safeName = (s) => String(s || 'Zuidert').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 40) || 'Zuidert';

// ---------- storage (IndexedDB, shared with the still ghost page) ----------
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('zuidert-ghost', 2);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['refs', 'clips']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('clips', mode);
    const out = fn(t.objectStore('clips'));
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
const listClips = () => tx('readonly', (s) => s.getAll());
const putClip = (c) => tx('readwrite', (s) => s.put(c));
const delClip = (id) => tx('readwrite', (s) => s.delete(id));

// Android: a direct download lands in the gallery (album "Download").
function autoSave(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
let toastTimer = null;
function toast(text) {
  $('toastText').textContent = text;
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 3000);
}
function once(el, ev, ms = 4000) {
  return new Promise((r) => { const t = setTimeout(r, ms); el.addEventListener(ev, () => { clearTimeout(t); r(); }, { once: true }); });
}
async function seekTo(v, t) {
  if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) return;
  const p = once(v, 'seeked', 3000);
  v.currentTime = t;
  await p;
}
async function thumbOf(src, w, h) {
  const s = Math.min(1, 480 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
}

// ---------- home ----------
const urls = [];
async function renderSaved() {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const clips = (await listClips()).sort((a, b) => b.created - a.created);
  $('savedTitle').classList.toggle('hidden', !clips.length);
  $('savedList').innerHTML = '';
  for (const c of clips) {
    const u = c.thumb ? URL.createObjectURL(c.thumb) : ''; if (u) urls.push(u);
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = `<img src="${u}" alt=""><span class="len">⏱ ${(c.end - c.start).toFixed(1)}ث</span><button class="del" title="احذف">✕</button>
      <div class="nm"></div><div class="nt"></div><div class="dt">${new Date(c.created).toLocaleDateString('nl-NL')}</div>`;
    el.querySelector('.nm').textContent = c.name;
    el.querySelector('.nt').textContent = c.note ? '📝 ' + c.note : '';
    el.querySelector('img').onclick = () => openCamera(c);
    el.querySelector('.nm').onclick = () => openCamera(c);
    el.querySelector('.del').onclick = async () => { if (confirm(`احذف «${c.name}»؟`)) { await delClip(c.id); renderSaved(); } };
    $('savedList').appendChild(el);
  }
}
$('newBeforeBtn').onclick = () => openCamera(null);

// ---------- choose the part of the old video ----------
const pv = $('pickVideo');
let pickFile = null, pickUrl = null, pStart = 0, pEnd = 0, segPlaying = false;
$('fileInput').addEventListener('change', () => {
  const f = $('fileInput').files[0];
  $('fileInput').value = '';
  if (!f) return;
  if (f.size > 500e6 && !confirm(`الفيديو كبير (${Math.round(f.size / 1e6)} MB) وينحفظ في الجوال. تكمل؟`)) return;
  pickFile = f;
  if (pickUrl) URL.revokeObjectURL(pickUrl);
  pickUrl = URL.createObjectURL(f);
  $('refName').value = f.name.replace(/\.[^.]+$/, '');
  $('refNote').value = '';
  pv.src = pickUrl;
  pv.onloadedmetadata = () => {
    pStart = 0; pEnd = isFinite(pv.duration) ? Math.min(pv.duration, 10) : 10;
    pv.currentTime = 0.05;
    updatePick();
  };
  show('pick');
});
function updatePick() {
  const d = pv.duration;
  if (!d || !isFinite(d)) return;
  $('pickRange').value = Math.round(pv.currentTime / d * 1000);
  $('pickTime').textContent = fmt(pv.currentTime);
  $('segFill').style.left = (pStart / d * 100) + '%';
  $('segFill').style.width = ((pEnd - pStart) / d * 100) + '%';
  $('segHead').style.left = (pv.currentTime / d * 100) + '%';
  $('segText').textContent = `المقطع: من ${fmt(pStart)} إلى ${fmt(pEnd)} · ${(pEnd - pStart).toFixed(1)} ثانية`;
}
pv.addEventListener('timeupdate', () => {
  if (segPlaying && pv.currentTime >= pEnd) { pv.pause(); segPlaying = false; $('playSeg').textContent = '▶ شوف المقطع'; }
  updatePick();
});
$('pickRange').addEventListener('input', () => { if (pv.duration) { pv.currentTime = $('pickRange').value / 1000 * pv.duration; updatePick(); } });
$('stepBack').onclick = () => { pv.currentTime = Math.max(0, pv.currentTime - 0.1); updatePick(); };
$('stepFwd').onclick = () => { pv.currentTime = Math.min(pv.duration, pv.currentTime + 0.1); updatePick(); };
$('setStart').onclick = () => {
  pStart = pv.currentTime;
  if (pEnd <= pStart + 0.5) pEnd = Math.min(pv.duration, pStart + 10);
  updatePick();
};
$('setEnd').onclick = () => {
  if (pv.currentTime <= pStart + 0.5) { alert('النهاية لازم تكون بعد البداية.'); return; }
  pEnd = pv.currentTime;
  updatePick();
};
$('playSeg').onclick = async () => {
  if (segPlaying) { pv.pause(); segPlaying = false; $('playSeg').textContent = '▶ شوف المقطع'; return; }
  await seekTo(pv, pStart);
  segPlaying = true; $('playSeg').textContent = '⏸ وقّف';
  pv.play();
};
$('pickBack').onclick = () => { pv.pause(); pv.removeAttribute('src'); pv.load(); show('home'); };
$('useClip').onclick = async () => {
  if (!pv.videoWidth) { alert('انتظر حتى يظهر الفيديو، ثم حاول مرة ثانية.'); return; }
  if (pEnd - pStart < 1) { alert('المقطع قصير: خلّه ثانية على الأقل.'); return; }
  pv.pause(); segPlaying = false;
  await seekTo(pv, pStart);
  const clip = {
    id: String(Date.now()), name: $('refName').value.trim() || 'بدون اسم', note: $('refNote').value.trim(),
    blob: pickFile, start: pStart, end: pEnd, w: pv.videoWidth, h: pv.videoHeight,
    thumb: await thumbOf(pv, pv.videoWidth, pv.videoHeight), tiltTrack: null, created: Date.now(),
  };
  $('useClip').textContent = '⏳ جاري الحفظ...';
  try { await putClip(clip); } catch (e) { alert('ما قدرت أحفظ المقطع في الجوال: ' + e.message); $('useClip').textContent = '✓ استعمل هذا المقطع'; return; }
  $('useClip').textContent = '✓ استعمل هذا المقطع';
  openCamera(clip);
};

// ---------- camera ----------
let stream = null;
let current = null;            // the «before» clip (null = new job)
let ghostUrl = null;
let ghostOn = true;
const live = $('live');
const gv = $('ghostVid');
const demo = new URLSearchParams(location.search).get('demo'); // computer testing only
let autoOn = localStorage.getItem('ghost.auto') !== 'off';
let state = 'idle';            // idle | count | practice | rec | done

async function openCamera(clip) {
  askMotion();
  current = clip;
  show('cam');
  $('camName').textContent = clip ? clip.name : 'شغلة جديدة: صوّر «قبل»';
  $('camError').classList.add('hidden');
  $('noteBtn').classList.toggle('hidden', !clip);
  $('noteBox').classList.add('hidden');
  for (const id of ['ghostToggle', 'ghostCtrl', 'practiceBtn', 'autoBtn']) $(id).classList.toggle('hidden', !clip);
  if (ghostUrl) { URL.revokeObjectURL(ghostUrl); ghostUrl = null; }
  gv.pause();
  if (clip) {
    ghostUrl = URL.createObjectURL(clip.blob);
    gv.src = ghostUrl;
    await once(gv, 'loadeddata', 6000);
    await seekTo(gv, clip.start);
    ghostOn = true;
  } else { gv.removeAttribute('src'); gv.load(); }
  applyLook();
  layout();
  await startStream();
  setState('idle');
}
async function startStream() {
  stopStream();
  try {
    if (demo) {
      live.src = demo; live.loop = true; live.muted = true;
    } else {
      const video = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      } catch (e) {
        if (e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.name === 'OverconstrainedError') stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        else throw e;
      }
      live.srcObject = stream;
    }
    await live.play();
    await new Promise((r) => (live.videoWidth ? r() : live.addEventListener('loadedmetadata', r, { once: true })));
    layout();
  } catch (err) {
    const e = $('camError');
    e.classList.remove('hidden');
    e.innerHTML = err && err.name === 'NotAllowedError'
      ? 'اسمح للصفحة باستعمال الكاميرا.<br><small>من إعدادات المتصفح، ثم ارجع وافتحها من جديد.</small>'
      : 'تعذّر فتح الكاميرا.<br><small>' + (window.isSecureContext ? (err && err.message || '') : 'الصفحة تحتاج عنوان https.') + '</small>';
  }
}
function stopStream() {
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  live.pause(); live.removeAttribute('src'); live.srcObject = null;
}
$('camBack').onclick = () => {
  if ((state === 'rec' || state === 'count') && !confirm('التصوير شغال. توقف وترجع؟')) return;
  stopAll(); stopStream(); gv.pause(); show('home'); renderSaved();
};

function stageAspect() {
  if (current) return current.w / current.h;
  if (live.videoWidth) return live.videoWidth / live.videoHeight;
  return window.innerWidth / window.innerHeight;
}
function layout() {
  const W = window.innerWidth, H = window.innerHeight;
  const r = stageAspect();
  let bw, bh;
  if (W / H > r) { bh = H; bw = H * r; } else { bw = W; bh = W / r; }
  Object.assign($('stage').style, { width: bw + 'px', height: bh + 'px', left: (W - bw) / 2 + 'px', top: (H - bh) / 2 + 'px' });
  const refPortrait = r < 1, screenPortrait = W / H < 1;
  $('rotateHint').classList.toggle('hidden', !current || refPortrait === screenPortrait || Math.abs(r - 1) < 0.15);
  $('rotateText').textContent = refPortrait ? 'الفيديو القديم عمودي' : 'الفيديو القديم أفقي';
}
window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 300));
function visibleCrop() {
  const vw = live.videoWidth, vh = live.videoHeight, r = stageAspect();
  if (vw / vh > r) { const sw = vh * r; return { sx: (vw - sw) / 2, sy: 0, sw, sh: vh }; }
  const sh = vw / r; return { sx: 0, sy: (vh - sh) / 2, sw: vw, sh };
}

// ---------- ghost look: see-through picture or bright outline ----------
let look = localStorage.getItem('ghost.look') || 'lines';
function applyLook() {
  const op = $('opacity').value / 100;
  $('opVal').textContent = $('opacity').value + '%';
  const vis = !!current && ghostOn;
  // the video keeps playing under the outline (opacity 0), so the outline can be drawn from it
  gv.classList.toggle('hidden', !vis);
  gv.style.opacity = look === 'pic' ? op : 0;
  $('edgeCv').classList.toggle('hidden', !vis || look !== 'lines');
  $('edgeCv').style.opacity = Math.min(1, 0.35 + op);
  $('lookPic').classList.toggle('on', look === 'pic');
  $('lookLines').classList.toggle('on', look === 'lines');
  $('ghostToggle').classList.toggle('off', !ghostOn);
}
$('opacity').addEventListener('input', applyLook);
$('ghostToggle').onclick = () => { ghostOn = !ghostOn; applyLook(); };
$('lookPic').onclick = () => { look = 'pic'; localStorage.setItem('ghost.look', look); applyLook(); };
$('lookLines').onclick = () => { look = 'lines'; localStorage.setItem('ghost.look', look); applyLook(); };
// outline of the old video, redrawn about 15 times a second
const EW = 220;
let lastEdge = 0;
function drawEdges(now) {
  const cv = $('edgeCv');
  if (cv.classList.contains('hidden') || !gv.videoWidth || now - lastEdge < 66) return;
  lastEdge = now;
  const h = Math.round(EW * gv.videoHeight / gv.videoWidth);
  if (cv.width !== EW || cv.height !== h) { cv.width = EW; cv.height = h; }
  const g = gradImg(gv, 0, 0, gv.videoWidth, gv.videoHeight, EW, h);
  const sorted = Float32Array.from(g.m).sort();
  const thr = Math.max(6, sorted[Math.floor(sorted.length * 0.88)]);
  const ctx = cv.getContext('2d');
  const out = ctx.createImageData(EW, h);
  for (let i = 0; i < EW * h; i++) {
    const v = g.m[i];
    if (v >= thr) { out.data[i * 4] = 0; out.data[i * 4 + 1] = 240; out.data[i * 4 + 2] = 255; out.data[i * 4 + 3] = Math.min(255, 150 + (v - thr) * 6); }
  }
  ctx.putImageData(out, 0, 0);
}
$('gridBtn').onclick = () => { $('grid').classList.toggle('hidden'); $('gridBtn').classList.toggle('on'); };
const hold = $('holdBtn');
hold.addEventListener('pointerdown', (e) => { e.preventDefault(); hold.classList.add('down'); gv.classList.remove('hidden'); gv.style.opacity = 1; $('edgeCv').classList.add('hidden'); });
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => hold.addEventListener(ev, () => { hold.classList.remove('down'); applyLook(); }));
hold.addEventListener('contextmenu', (e) => e.preventDefault());
$('rewindBtn').onclick = async () => { if (state === 'rec' || state === 'count') return; gv.pause(); await seekTo(gv, current.start); setState('idle'); };
function showAuto() { $('autoBtn').classList.toggle('on', autoOn); $('autoBtn').textContent = autoOn ? '🤖 تلقائي' : '🤖 يدوي'; }
$('autoBtn').onclick = () => { autoOn = !autoOn; localStorage.setItem('ghost.auto', autoOn ? 'on' : 'off'); showAuto(); okRun = 0; };
showAuto();
$('noteBtn').onclick = () => { $('noteEdit').value = current?.note || ''; $('noteBox').classList.toggle('hidden'); };
$('noteSave').onclick = async () => { if (!current) return; current.note = $('noteEdit').value.trim(); await putClip(current); $('noteBox').classList.add('hidden'); };

// ---------- tilt (spirit level) ----------
let tilt = null;
let motionAsked = false;
function askMotion() {
  if (motionAsked) return;
  motionAsked = true;
  const start = () => window.addEventListener('devicemotion', onMotion);
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
    DeviceMotionEvent.requestPermission().then((s) => { if (s === 'granted') start(); }).catch(() => {});
  } else start();
}
function onMotion(e) {
  const g = e.accelerationIncludingGravity;
  if (!g || g.x == null) return;
  const a = Math.atan2(g.x, g.y) * 180 / Math.PI;
  let roll = ((a % 90) + 90) % 90; if (roll > 45) roll -= 90;
  const pitch = Math.atan2(g.z, Math.hypot(g.x, g.y)) * 180 / Math.PI;
  tilt = tilt ? { roll: tilt.roll * 0.8 + roll * 0.2, pitch: tilt.pitch * 0.8 + pitch * 0.2 } : { roll, pitch };
}
// how far the phone is turned compared with the «before» recording at this moment (only for clips filmed in this app)
function tiltDiff() {
  const tr = current?.tiltTrack;
  if (!tr || !tr.length || !tilt) return null;
  const t = gv.currentTime - current.start;
  let best = tr[0];
  for (const s of tr) if (Math.abs(s.t - t) < Math.abs(best.t - t)) best = s;
  return tilt.roll - best.roll;
}
function drawLevel() {
  const lv = $('level');
  if (!tilt || $('cam').classList.contains('hidden')) { lv.classList.add('hidden'); return; }
  const d = tiltDiff();
  const a = d == null ? tilt.roll : d;
  lv.classList.remove('hidden');
  lv.style.transform = `rotate(${a}deg)`;
  lv.classList.toggle('good', Math.abs(a) < (d == null ? 0.7 : 1.2));
}

// ---------- guidance: compare the camera with the ghost's current frame ----------
const MW = 80;                // small grey copies of both pictures, 80 px wide
const SCALES = [0.86, 0.9, 0.95, 1, 1.05, 1.1, 1.16];
const R = 7;                 // how far to look sideways / up-down (in those 80 px)
// edge strength of a small blurred grey copy: works in light and shade, ignores colour changes (fresh paint)
function gradImg(src, sx, sy, sw, sh, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.filter = 'blur(1px)';
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const m = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; m[i] = Math.hypot(g[i + 1] - g[i - 1], g[i + w] - g[i - w]); }
  let mean = 0; for (let i = 0; i < w * h; i++) mean += m[i];
  return { m, mean: mean / (w * h) };
}
// similarity (-1..1) of the camera at p with the ghost at centre + (p - centre) * s - d
function ncc(A, B, w, h, s, dx, dy) {
  const cx = w / 2, cy = h / 2;
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
  for (let y = 2; y < h - 2; y++) {
    const gy = Math.round(cy + (y - cy) * s - dy); if (gy < 1 || gy >= h - 1) continue;
    for (let x = 2; x < w - 2; x++) {
      const gx = Math.round(cx + (x - cx) * s - dx); if (gx < 1 || gx >= w - 1) continue;
      const a = A[y * w + x], b = B[gy * w + gx];
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
    }
  }
  if (n < w * h * 0.4) return -1;
  const cov = sab / n - (sa / n) * (sb / n), va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
  return cov / Math.sqrt(va * vb + 1e-6);
}
function measure() {
  if (!current || !live.videoWidth || live.paused || !gv.videoWidth || gv.readyState < 2) return null;
  const w = MW, h = Math.max(24, Math.round(MW * current.h / current.w));
  const c = visibleCrop();
  const A = gradImg(live, c.sx, c.sy, c.sw, c.sh, w, h), B = gradImg(gv, 0, 0, gv.videoWidth, gv.videoHeight, w, h);
  if (A.mean < 2.5) return { weak: true };          // a plain wall or darkness: nothing to line up on
  const zero = ncc(A.m, B.m, w, h, 1, 0, 0);
  let best = zero, bdx = 0, bdy = 0, bs = 1;
  for (const s of SCALES) for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const v = ncc(A.m, B.m, w, h, s, dx, dy);
    if (v > best + 0.002) { best = v; bdx = dx; bdy = dy; bs = s; }
  }
  return { pct: Math.round(clamp((zero - 0.3) / 0.55, 0, 1) * 100), dx: bdx, dy: bdy, s: bs, gain: best - zero, best };
}
// Smooth the measurements, forgive small differences, and show one instruction at a time.
let sm = null;                 // smoothed {pct, dx, dy, s}
let isGood = false;            // easy to stay green, a bit harder to become green
let shown = null, shownAt = 0, cand = null, candRun = 0;
function smooth(r) {
  if (!sm) { sm = { ...r }; return sm; }
  const a = 0.45;
  for (const k of ['pct', 'dx', 'dy', 's', 'best']) sm[k] = sm[k] * (1 - a) + r[k] * a;
  sm.gain = r.gain;
  return sm;
}
function oneInstruction(r) {
  const opts = [];
  if (r.gain > 0.06) {
    // content shifted right in the camera = the camera points too far left = move right
    if (Math.abs(r.dx) >= 3) opts.push({ big: r.dx > 0 ? '→' : '←', word: r.dx > 0 ? 'يمين' : 'يسار', amount: Math.abs(r.dx) });
    if (Math.abs(r.dy) >= 3) opts.push({ big: r.dy > 0 ? '↓' : '↑', word: r.dy > 0 ? 'تحت' : 'فوق', amount: Math.abs(r.dy) });
    // things look smaller than in the old video = too far away = step closer
    if (Math.abs(r.s - 1) >= 0.07) opts.push({ big: r.s > 1 ? '🔍＋' : '🔍－', word: r.s > 1 ? 'قرّب' : 'بعّد', amount: Math.abs(r.s - 1) * 50 });
  }
  const td = tiltDiff();
  if (td != null && Math.abs(td) > 2.5) opts.push({ big: '⟲', word: 'عدّل الميلان', amount: Math.abs(td) });
  opts.sort((a, b) => b.amount - a.amount);
  return opts[0] || null;
}
let lastCheck = 0, okRun = 0;
function guide(now) {
  const g = $('guide'), f = $('frame');
  const active = current && !$('cam').classList.contains('hidden') && state !== 'done' && $('rotateHint').classList.contains('hidden');
  if (!active) { g.classList.add('hidden'); f.className = 'frame'; sm = null; isGood = false; shown = null; return; }
  if (now - lastCheck < 300) return;
  lastCheck = now;
  const raw = measure();
  if (!raw) { g.classList.add('hidden'); f.className = 'frame'; return; }
  g.classList.remove('hidden');
  g.classList.toggle('quiet', state === 'rec' || state === 'practice');
  if (raw.weak) {
    f.className = 'frame'; g.classList.remove('good'); okRun = 0;
    $('gBig').textContent = '🔍'; $('gWord').textContent = 'صوّب على مكان فيه تفاصيل';
    return;
  }
  const r = smooth(raw);
  // judged by how far off it is (a few percent is fine), as long as the picture clearly is the same place
  const close = r.best >= 0.45 && Math.abs(r.dx) <= 3.5 && Math.abs(r.dy) <= 3.5 && Math.abs(r.s - 1) <= 0.085;
  const far = r.best < 0.35 || Math.abs(r.dx) > 5.5 || Math.abs(r.dy) > 5.5 || Math.abs(r.s - 1) > 0.13;
  isGood = isGood ? !far : close;
  f.className = 'frame ' + (isGood ? 'good' : 'mid');
  g.classList.toggle('good', isGood);
  let next;
  if (isGood) next = { big: '✓', word: state === 'idle' ? (autoOn ? 'ثبّت… يبدأ وحده' : 'جاهز: اضغط الأحمر') : 'تمام، كمّل' };
  else next = oneInstruction(r) || { big: '', word: 'قرّب من الشبح بهدوء' };
  // change the words only when the new instruction holds for two checks, and keep each one at least 0.9 s
  const key = next.word;
  if (key === cand) candRun++; else { cand = key; candRun = 1; }
  if (!shown || (key !== shown && (isGood || (candRun >= 2 && now - shownAt > 900)))) {
    shown = key; shownAt = now;
    $('gBig').textContent = next.big;
    $('gWord').textContent = next.word;
  }
  if (state === 'idle') {
    okRun = isGood ? okRun + 1 : 0;
    if (autoOn && okRun >= 4) { okRun = 0; startRecFlow(); }
  }
}

// ---------- states, recording, practice ----------
const busyStates = ['count', 'rec'];
function setState(s) {
  state = s;
  $('recBtn').classList.toggle('on', s === 'rec');
  $('practiceBtn').classList.toggle('on', s === 'practice');
  $('practiceBtn').textContent = s === 'practice' ? '⏹' : '🏃';
  $('recBadge').classList.toggle('hidden', s !== 'rec' && s !== 'practice');
  for (const id of ['practiceBtn', 'rewindBtn', 'autoBtn']) $(id).disabled = busyStates.includes(s);
  const sb = $('stateBadge');
  sb.classList.toggle('hidden', !current || !['idle', 'practice'].includes(s));
  sb.textContent = s === 'practice' ? '🏃 تدريب (ما ينصوّر)' : '⏸ أول لقطة: طابق الخطوط';
  if (s === 'idle') { okRun = 0; $('progFill').style.width = '0%'; }
}
let counting = null;
async function runCountdown() {
  const el = $('countdown');
  counting = { cancelled: false };
  el.classList.remove('hidden');
  for (let i = 3; i >= 1; i--) {
    el.textContent = i;
    await sleep(1000);
    if (counting.cancelled) break;
  }
  el.classList.add('hidden');
  const ok = !counting.cancelled;
  counting = null;
  return ok;
}
let wake = null;
async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } }
function releaseAwake() { try { wake?.release(); } catch { /* ignore */ } wake = null; }

function pickMime() {
  const list = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return list.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}
const extOf = (mime) => (mime.includes('mp4') ? 'mp4' : 'webm');

$('recBtn').onclick = () => {
  if (state === 'count') { if (counting) counting.cancelled = true; return; }
  if (state === 'rec') { stopRecording(); return; }
  if (!live.videoWidth) return;
  startRecFlow();
};
async function startRecFlow() {
  if (state !== 'idle' && state !== 'practice') return;
  setState('count');
  if (current) { gv.pause(); await seekTo(gv, current.start); }
  if (!(await runCountdown())) { setState('idle'); return; }
  startRecording();
}

let recorder = null, recChunks = [], recStart = 0, recTimer = null, tiltTrack = [], firstThumb = null;
function startRecording() {
  const src = stream || (live.captureStream ? live.captureStream() : null);
  if (!src || !window.MediaRecorder) { alert('التصوير غير مدعوم في هذا المتصفح.'); setState('idle'); return; }
  const mime = pickMime();
  recorder = new MediaRecorder(src, { mimeType: mime || undefined, videoBitsPerSecond: 16e6, audioBitsPerSecond: 192000 });
  recChunks = []; tiltTrack = []; firstThumb = null;
  if (!current) thumbOf(live, live.videoWidth, live.videoHeight).then((b) => { firstThumb = b; });
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  recorder.onstop = () => {
    const type = recorder.mimeType || mime || 'video/mp4';
    const blob = new Blob(recChunks, { type });
    const secs = (performance.now() - recStart) / 1000;
    recorder = null;
    clearInterval(recTimer);
    releaseAwake();
    gv.pause();
    setState('done');
    const name = `${safeName(current?.name)} ${current ? 'NA' : 'VOOR'} ${today()} ${String(new Date().getHours()).padStart(2, '0')}${String(new Date().getMinutes()).padStart(2, '0')}.${extOf(type)}`;
    autoSave(blob, name);
    lastAfter = { blob, secs, w: live.videoWidth, h: live.videoHeight };
    showResult(blob, name, secs);
  };
  recorder.start(1000);
  recStart = performance.now();
  if (current) gv.play();
  setState('rec');
  keepAwake();
  recTimer = setInterval(() => {
    const t = (performance.now() - recStart) / 1000;
    if (!current && tilt) tiltTrack.push({ t, roll: tilt.roll, pitch: tilt.pitch });
    $('recTime').textContent = current ? `${t.toFixed(1)} / ${(current.end - current.start).toFixed(1)} ث` : fmtClock(t);
  }, 250);
}
function stopRecording() { if (recorder && recorder.state !== 'inactive') recorder.stop(); }

$('practiceBtn').onclick = async () => {
  if (state === 'practice') { stopPractice(); return; }
  if (state !== 'idle' || !current) return;
  await seekTo(gv, current.start);
  setState('practice');
  gv.play();
};
async function stopPractice() { gv.pause(); setState('idle'); await seekTo(gv, current.start); }

// progress bar + automatic stop at the end of the old clip
function track() {
  if (!current || (state !== 'rec' && state !== 'practice')) return;
  const len = current.end - current.start;
  const t = gv.currentTime - current.start;
  $('progFill').style.width = clamp(t / len * 100, 0, 100) + '%';
  if (state === 'practice') $('recTime').textContent = `🏃 ${Math.max(0, t).toFixed(1)} / ${len.toFixed(1)} ث`;
  if (t >= len - 0.03 || gv.ended) {
    if (state === 'rec') stopRecording();
    else stopPractice();
  }
}
function loop(now) { drawLevel(); drawEdges(now); guide(now); track(); requestAnimationFrame(loop); }
requestAnimationFrame(loop);
function stopAll() {
  if (counting) counting.cancelled = true;
  if (recorder) { recorder.onstop = null; try { recorder.stop(); } catch { /* ignore */ } recorder = null; }
  clearInterval(recTimer); releaseAwake(); gv.pause();
  setState('idle');
}

// ---------- result sheet ----------
let resultUrl = null, lastAfter = null;
function showResult(blob, name, secs) {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = URL.createObjectURL(blob);
  $('resultVideo').src = resultUrl;
  $('resultTitle').textContent = current ? '✓ فيديو «بعد» انحفظ في الاستوديو' : '✓ فيديو «قبل» انحفظ في الاستوديو';
  $('resultInfo').textContent = `${name} · ${secs.toFixed(1)} ث`;
  $('beforeForm').classList.toggle('hidden', !!current);
  $('againBtn').textContent = current ? '↺ صوّر «بعد» من جديد' : '↺ صوّر من جديد';
  $('bfName').value = ''; $('bfNote').value = '';
  $('result').classList.remove('hidden');
}
function closeResult() { $('result').classList.add('hidden'); $('resultVideo').pause(); }
$('discardBtn').onclick = () => { closeResult(); stopAll(); stopStream(); show('home'); renderSaved(); };
$('againBtn').onclick = () => { closeResult(); resetForNext(); };
async function resetForNext() {
  if (current) { gv.pause(); await seekTo(gv, current.start); }
  setState('idle');
}
$('bfSave').onclick = async () => {
  if (!lastAfter) return;
  const clip = {
    id: String(Date.now()), name: $('bfName').value.trim() || `شغلة ${today()}`, note: $('bfNote').value.trim(),
    blob: lastAfter.blob, start: 0, end: Math.max(1, lastAfter.secs - 0.2), w: lastAfter.w, h: lastAfter.h,
    thumb: firstThumb, tiltTrack: tiltTrack.length ? tiltTrack : null, created: Date.now(),
  };
  await putClip(clip);
  closeResult();
  alert('✓ محفوظ. ترجع له من الصفحة وقت ما تبي (بعد يوم، أسبوع أو شهر).');
  stopAll(); stopStream(); show('home'); renderSaved();
};

applyLook();
setState('idle');
renderSaved();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
