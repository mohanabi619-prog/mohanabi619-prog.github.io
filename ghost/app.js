// Zuidert Ghost — line up a new shot with an old one, film it, compare before/after.
// Everything stays on the phone (IndexedDB); nothing is uploaded.
const $ = (id) => document.getElementById(id);
const screens = ['home', 'pick', 'cam', 'compare'];
function show(name) { for (const s of screens) $(s).classList.toggle('hidden', s !== name); }
const fmt = (t) => { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`; };
const fmtClock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const today = () => new Date().toISOString().slice(0, 10);

// ---------- storage (IndexedDB, on the phone only) ----------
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
    const t = d.transaction('refs', mode);
    const out = fn(t.objectStore('refs'));
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
const listRefs = () => tx('readonly', (s) => s.getAll());
const putRef = (r) => tx('readwrite', (s) => s.put(r));
const delRef = (id) => tx('readwrite', (s) => s.delete(id));

// ---------- saving a file to the phone ----------
async function saveFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// Android: a direct download lands in the gallery (album "Download") without any extra tap.
function autoSave(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
let toastTimer = null;
function toast(text, withCompare) {
  $('toastText').textContent = text;
  $('toastCmp').classList.toggle('hidden', !withCompare);
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), withCompare ? 7000 : 3000);
}
// after any capture: save to the gallery; a new job also asks to keep it as «before»
function afterCapture(r) {
  autoSave(r.blob, r.name);
  if (!current && lastStill && !$('cam').classList.contains('hidden')) { showResult({ ...r, info: '✓ انحفظ في الاستوديو · ' + (r.info || '') }); return; }
  toast('✓ انحفظ في الاستوديو' + (r.kind === 'video' ? ' (فيديو)' : ''), !!(current && lastStill && !$('cam').classList.contains('hidden')));
}
const safeName = (s) => String(s || 'Zuidert').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 40) || 'Zuidert';

// ---------- home ----------
const urls = [];
async function renderSaved() {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const refs = (await listRefs()).sort((a, b) => b.created - a.created);
  $('savedTitle').classList.toggle('hidden', !refs.length);
  $('savedList').innerHTML = '';
  for (const r of refs) {
    const u = URL.createObjectURL(r.blob); urls.push(u);
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = `<img src="${u}" alt=""><button class="del" title="احذف">✕</button>
      <div class="nm"></div><div class="nt"></div><div class="dt">${new Date(r.created).toLocaleDateString('nl-NL')}</div>`;
    el.querySelector('.nm').textContent = r.name;
    el.querySelector('.nt').textContent = r.note ? '📝 ' + r.note : '';
    el.querySelector('img').onclick = () => openCamera(r);
    el.querySelector('.nm').onclick = () => openCamera(r);
    el.querySelector('.del').onclick = async () => { if (confirm(`احذف «${r.name}»؟`)) { await delRef(r.id); renderSaved(); } };
    $('savedList').appendChild(el);
  }
}
$('newBeforeBtn').onclick = () => openCamera(null);

// ---------- pick a moment from an old video ----------
const pv = $('pickVideo');
const pimg = $('pickImage');
let pickKind = null;
let pickUrl = null;
$('fileInput').addEventListener('change', () => {
  const f = $('fileInput').files[0];
  if (!f) return;
  if (pickUrl) URL.revokeObjectURL(pickUrl);
  pickUrl = URL.createObjectURL(f);
  $('refName').value = f.name.replace(/\.[^.]+$/, '');
  $('refNote').value = '';
  pickKind = f.type.startsWith('image/') ? 'image' : 'video';
  pv.classList.toggle('hidden', pickKind !== 'video');
  pimg.classList.toggle('hidden', pickKind !== 'image');
  $('pickControls').classList.toggle('hidden', pickKind !== 'video');
  if (pickKind === 'video') {
    pv.src = pickUrl;
    pv.onloadedmetadata = () => { pv.currentTime = Math.min(0.5, pv.duration / 2); updatePickTime(); };
  } else pimg.src = pickUrl;
  show('pick');
  $('fileInput').value = '';
});
function updatePickTime() {
  if (!pv.duration) return;
  $('pickRange').value = Math.round(pv.currentTime / pv.duration * 1000);
  $('pickTime').textContent = fmt(pv.currentTime);
}
$('pickRange').addEventListener('input', () => { if (pv.duration) { pv.currentTime = $('pickRange').value / 1000 * pv.duration; $('pickTime').textContent = fmt(pv.currentTime); } });
$('stepBack').onclick = () => { pv.currentTime = Math.max(0, pv.currentTime - 0.1); updatePickTime(); };
$('stepFwd').onclick = () => { pv.currentTime = Math.min(pv.duration, pv.currentTime + 0.1); updatePickTime(); };
$('pickBack').onclick = () => { pv.pause(); pv.removeAttribute('src'); pv.load(); show('home'); };

async function blobFromSource(src, w, h, crop) {
  const scale = Math.min(1, 1600 / Math.max(crop ? crop.sw : w, crop ? crop.sh : h));
  const cw = Math.round((crop ? crop.sw : w) * scale), ch = Math.round((crop ? crop.sh : h) * scale);
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const ctx = c.getContext('2d');
  if (crop) ctx.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, cw, ch); else ctx.drawImage(src, 0, 0, cw, ch);
  return { blob: await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88)), w: cw, h: ch };
}
$('useFrame').onclick = async () => {
  const src = pickKind === 'video' ? pv : pimg;
  const w = pickKind === 'video' ? pv.videoWidth : pimg.naturalWidth;
  const h = pickKind === 'video' ? pv.videoHeight : pimg.naturalHeight;
  if (!w || !h) { alert('انتظر حتى يظهر الفيديو، ثم حاول مرة ثانية.'); return; }
  const b = await blobFromSource(src, w, h);
  const ref = { id: String(Date.now()), name: $('refName').value.trim() || 'بدون اسم', note: $('refNote').value.trim(), blob: b.blob, w: b.w, h: b.h, tilt: null, created: Date.now() };
  await putRef(ref);
  pv.pause();
  openCamera(ref);
};

// ---------- edge maps (used for the red lines and for the match score) ----------
function edgeData(src, sx, sy, sw, sh, w, h, keep) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const b = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += g[(y + dy) * w + x + dx];
    b[y * w + x] = s / 9;
  }
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = -b[i - w - 1] - 2 * b[i - 1] - b[i + w - 1] + b[i - w + 1] + 2 * b[i + 1] + b[i + w + 1];
    const gy = -b[i - w - 1] - 2 * b[i - w] - b[i - w + 1] + b[i + w - 1] + 2 * b[i + w] + b[i + w + 1];
    mag[i] = Math.hypot(gx, gy);
  }
  const sorted = Array.from(mag).filter((v) => v > 0).sort((a, z) => a - z);
  const thr = sorted[Math.floor(sorted.length * (1 - keep))] || 1;
  return { mag, thr, w, h, canvas: c, ctx };
}
function makeEdgesImage(img) {
  const s = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
  const e = edgeData(img, 0, 0, img.naturalWidth, img.naturalHeight, w, h, 0.09);
  const out = e.ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    if (e.mag[i] >= e.thr) {
      out.data[i * 4] = 255; out.data[i * 4 + 1] = 40; out.data[i * 4 + 2] = 50;
      out.data[i * 4 + 3] = Math.min(255, 140 + (e.mag[i] - e.thr) / e.thr * 160);
    }
  }
  e.ctx.putImageData(out, 0, 0);
  return e.canvas.toDataURL('image/png');
}

// ---------- camera ----------
let stream = null;
let current = null;          // the "before" reference (null = new job)
let ghostUrl = null;
let ghostOn = true;
const live = $('live');
const demo = new URLSearchParams(location.search).get('demo'); // computer testing only
let quality = localStorage.getItem('ghost.quality') || 'hd';
let timerOn = localStorage.getItem('ghost.timer') !== 'off';

async function openCamera(ref) {
  askMotion();
  current = ref;
  show('cam');
  $('camName').textContent = ref ? ref.name : 'شغلة جديدة: صوّر «قبل»';
  $('camError').classList.add('hidden');
  $('noteBtn').classList.toggle('hidden', !ref);
  $('noteBox').classList.add('hidden');
  $('ghostToggle').classList.toggle('hidden', !ref);
  $('ghostCtrl').classList.toggle('hidden', !ref);
  $('matchBadge').classList.add('hidden');
  $('ghost').classList.toggle('hidden', !ref);
  $('edges').classList.add('hidden');
  if (ghostUrl) { URL.revokeObjectURL(ghostUrl); ghostUrl = null; }
  ghostMap = null;
  if (ref) {
    ghostUrl = URL.createObjectURL(ref.blob);
    const g = $('ghost');
    g.src = ghostUrl;
    await g.decode().catch(() => {});
    $('edges').src = makeEdgesImage(g);
    buildGhostMap(g);
    ghostOn = true;
    applyLook();
  }
  layout();
  await startStream();
}
async function startStream() {
  stopStream();
  try {
    if (demo) {
      live.src = demo; live.loop = true; live.muted = true;
    } else {
      const big = quality === 'max';
      const video = { facingMode: { ideal: 'environment' }, width: { ideal: big ? 3840 : 1920 }, height: { ideal: big ? 2160 : 1080 }, frameRate: { ideal: 30 } };
      // with sound (work sounds matter); without the microphone if it is refused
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
    showQuality();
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
function showQuality() {
  const w = live.videoWidth, h = live.videoHeight;
  const p = Math.min(w, h);
  $('qualityBtn').textContent = p >= 2000 ? '4K' : p >= 1400 ? '1440p' : p >= 1000 ? '1080p' : p ? p + 'p' : 'HD';
}
$('qualityBtn').onclick = async () => {
  if (busy()) return;
  quality = quality === 'max' ? 'hd' : 'max';
  localStorage.setItem('ghost.quality', quality);
  $('qualityBtn').textContent = '…';
  await startStream();
};
$('timerBtn').classList.toggle('on', timerOn);
$('timerBtn').onclick = () => { timerOn = !timerOn; localStorage.setItem('ghost.timer', timerOn ? 'on' : 'off'); $('timerBtn').classList.toggle('on', timerOn); };
$('camBack').onclick = () => { if (busy() && !confirm('التصوير شغال. توقف وترجع؟')) return; stopAll(); stopStream(); show('home'); renderSaved(); };

// Stage = the picture's shape (old picture, or the camera's when there is none).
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
  for (const id of ['stage', 'cmpStage']) Object.assign($(id).style, { width: bw + 'px', height: bh + 'px', left: (W - bw) / 2 + 'px', top: (H - bh) / 2 + 'px' });
  const refPortrait = r < 1, screenPortrait = W / H < 1;
  $('rotateHint').classList.toggle('hidden', !current || refPortrait === screenPortrait || Math.abs(r - 1) < 0.15);
  $('rotateText').textContent = refPortrait ? 'الصورة القديمة عمودية' : 'الصورة القديمة أفقية';
}
window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 300));
// the part of the camera picture that is visible on the stage (object-fit: cover)
function visibleCrop() {
  const vw = live.videoWidth, vh = live.videoHeight, r = stageAspect();
  if (vw / vh > r) { const sw = vh * r; return { sx: (vw - sw) / 2, sy: 0, sw, sh: vh }; }
  const sh = vw / r; return { sx: 0, sy: (vh - sh) / 2, sw: vw, sh };
}

// ---------- ghost look ----------
let mode = 'ghost';
function applyLook() {
  const op = $('opacity').value / 100;
  $('opVal').textContent = $('opacity').value + '%';
  const vis = !!current && ghostOn;
  $('ghost').classList.toggle('hidden', !vis || mode !== 'ghost');
  $('edges').classList.toggle('hidden', !vis || mode !== 'edges');
  $('ghost').style.opacity = op;
  $('edges').style.opacity = Math.max(0.25, op * 1.6);
  $('modeGhost').classList.toggle('on', mode === 'ghost');
  $('modeEdges').classList.toggle('on', mode === 'edges');
  $('ghostToggle').classList.toggle('off', !ghostOn);
  $('ghostCtrl').classList.toggle('off', !ghostOn);
}
$('opacity').addEventListener('input', applyLook);
$('modeGhost').onclick = () => { mode = 'ghost'; applyLook(); };
$('modeEdges').onclick = () => { mode = 'edges'; applyLook(); };
$('ghostToggle').onclick = () => { ghostOn = !ghostOn; applyLook(); };
$('gridBtn').onclick = () => { $('grid').classList.toggle('hidden'); $('gridBtn').classList.toggle('on'); };
const hold = $('holdBtn');
const holdOn = (e) => { e.preventDefault(); hold.classList.add('down'); $('ghost').classList.remove('hidden'); $('edges').classList.add('hidden'); $('ghost').style.opacity = 1; };
const holdOff = () => { hold.classList.remove('down'); applyLook(); };
hold.addEventListener('pointerdown', holdOn);
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => hold.addEventListener(ev, holdOff));
hold.addEventListener('contextmenu', (e) => e.preventDefault());

// note on the job
$('noteBtn').onclick = () => { $('noteEdit').value = current?.note || ''; $('noteBox').classList.toggle('hidden'); };
$('noteSave').onclick = async () => { if (!current) return; current.note = $('noteEdit').value.trim(); await putRef(current); $('noteBox').classList.add('hidden'); };

// ---------- level (spirit level) ----------
let tilt = null;          // {roll, pitch} in degrees, smoothed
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
  let roll = ((a % 90) + 90) % 90; if (roll > 45) roll -= 90;     // tilt from the nearest straight position
  const pitch = Math.atan2(g.z, Math.hypot(g.x, g.y)) * 180 / Math.PI;
  tilt = tilt ? { roll: tilt.roll * 0.8 + roll * 0.2, pitch: tilt.pitch * 0.8 + pitch * 0.2 } : { roll, pitch };
}
function drawLevel() {
  const lv = $('level'), txt = $('levelText');
  if (!tilt || $('cam').classList.contains('hidden')) { lv.classList.add('hidden'); txt.classList.add('hidden'); return; }
  lv.classList.remove('hidden'); txt.classList.remove('hidden');
  const good = Math.abs(tilt.roll) < 0.7;
  lv.style.transform = `rotate(${tilt.roll}deg)`;
  lv.classList.toggle('good', good);
  let t = `📏 ${Math.abs(tilt.roll).toFixed(1)}°`;
  let ok = good;
  if (current && current.tilt) {
    const dr = tilt.roll - current.tilt.roll, dp = tilt.pitch - current.tilt.pitch;
    ok = Math.abs(dr) < 1 && Math.abs(dp) < 1.5;
    t = `📏 عن «قبل»: ميلان ${dr > 0 ? '+' : ''}${dr.toFixed(1)}° · انحناء ${dp > 0 ? '+' : ''}${dp.toFixed(1)}°`;
  }
  txt.textContent = t;
  txt.classList.toggle('good', ok);
}

// ---------- match score ----------
const MW = 120;
let ghostMap = null;     // dilated edge mask of the old picture at MW wide
function buildGhostMap(img) {
  const w = MW, h = Math.round(MW / (img.naturalWidth / img.naturalHeight));
  const e = edgeData(img, 0, 0, img.naturalWidth, img.naturalHeight, w, h, 0.12);
  const m = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (e.mag[y * w + x] >= e.thr) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m[(y + dy) * w + x + dx] = 1;
  }
  ghostMap = { m, w, h };
}
function matchScore() {
  if (!ghostMap || !live.videoWidth || live.paused) return null;
  const { m, w, h } = ghostMap;
  const c = visibleCrop();
  const e = edgeData(live, c.sx, c.sy, c.sw, c.sh, w, h, 0.12);
  const pts = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (e.mag[y * w + x] >= e.thr) pts.push(x, y);
  const n = pts.length / 2;
  if (n < 30) return null;
  const R = 10;
  let best = -1, bdx = 0, bdy = 0, zero = 0;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let s = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const gx = pts[i] - dx, gy = pts[i + 1] - dy;
      if (gx >= 0 && gy >= 0 && gx < w && gy < h) s += m[gy * w + gx];
    }
    if (dx === 0 && dy === 0) zero = s;
    if (s > best || (s === best && Math.abs(dx) + Math.abs(dy) < Math.abs(bdx) + Math.abs(bdy))) { best = s; bdx = dx; bdy = dy; }
  }
  const raw0 = zero / n, rawB = best / n;
  const pct = Math.round(clamp((raw0 - 0.25) / 0.45, 0, 1) * 100);
  // content shifted right in the camera = camera points too far left = move right
  let arrows = '';
  if (rawB - raw0 > 0.06) {
    if (bdx >= 2) arrows += '→'; else if (bdx <= -2) arrows += '←';
    if (bdy >= 2) arrows += '↓'; else if (bdy <= -2) arrows += '↑';
  }
  return { pct, arrows };
}
let lastMatch = 0;
function drawMatch(now) {
  const b = $('matchBadge');
  if (!current || !ghostMap || $('cam').classList.contains('hidden') || busyBuilding) { b.classList.add('hidden'); return; }
  if (now - lastMatch < 450) return;
  lastMatch = now;
  const r = matchScore();
  if (!r) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  b.textContent = `🎯 تطابق ${r.pct}%${r.arrows ? ' · حرّك ' + r.arrows : r.pct >= 75 ? ' ✓' : ''}`;
  b.classList.toggle('good', r.pct >= 75);
  b.classList.toggle('mid', r.pct >= 50 && r.pct < 75);
}
function loop(now) { drawLevel(); drawMatch(now); requestAnimationFrame(loop); }
requestAnimationFrame(loop);

// ---------- capture: countdown, photo, video, timelapse ----------
let captureMode = 'video';
let lapseEvery = 1;
let recorder = null, recChunks = [], recStart = 0, recTimer = null;
let lapse = null;            // {frames:[], timer, start}
let counting = null;         // countdown in progress
let busyBuilding = false;
let lastStill = null;        // {blob, w, h} of the newest photo / last frame
let lastResult = null;       // {blob, name, kind}
const busy = () => !!(recorder || lapse || counting || busyBuilding);

$('modeVideo').onclick = () => { if (busy()) return; captureMode = 'video'; updateModes(); };
$('modeLapse').onclick = () => { if (busy()) return; captureMode = 'lapse'; updateModes(); };
document.querySelectorAll('.iv').forEach((b) => b.onclick = () => { if (busy()) return; lapseEvery = +b.dataset.iv; updateModes(); });
function updateModes() {
  $('modeVideo').classList.toggle('on', captureMode === 'video');
  $('modeLapse').classList.toggle('on', captureMode === 'lapse');
  $('lapseOpts').classList.toggle('hidden', captureMode !== 'lapse');
  document.querySelectorAll('.iv').forEach((b) => b.classList.toggle('on', +b.dataset.iv === lapseEvery));
  $('recBtn').classList.toggle('lapse', captureMode === 'lapse');
}

async function runCountdown() {
  if (!timerOn) return true;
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
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && busy()) keepAwake(); });

function grabFrame(maxSide, crop) {
  const vw = live.videoWidth, vh = live.videoHeight;
  const c0 = crop || { sx: 0, sy: 0, sw: vw, sh: vh };
  const s = Math.min(1, maxSide / Math.max(c0.sw, c0.sh));
  const c = document.createElement('canvas');
  c.width = Math.round(c0.sw * s); c.height = Math.round(c0.sh * s);
  c.getContext('2d').drawImage(live, c0.sx, c0.sy, c0.sw, c0.sh, 0, 0, c.width, c.height);
  return c;
}
const toJpeg = (c, q = 0.92) => new Promise((r) => c.toBlob(r, 'image/jpeg', q));
function flash() { const f = $('flash'); f.style.opacity = 0.8; setTimeout(() => { f.style.opacity = 0; }, 120); }

// a still of the visible part, for "before" and for the comparison
async function stillForCompare() {
  const c = grabFrame(1600, visibleCrop());
  return { blob: await toJpeg(c, 0.9), w: c.width, h: c.height };
}

$('photoBtn').onclick = async () => {
  if (busy() || !live.videoWidth) return;
  if (!(await runCountdown())) return;
  const tiltNow = tilt && { ...tilt };
  const full = grabFrame(8000);
  flash();
  const blob = await toJpeg(full, 0.95);
  lastStill = await stillForCompare();
  lastStill.tilt = tiltNow;
  afterCapture({ blob, kind: 'image', name: `${safeName(current?.name)} ${today()} ${Date.now() % 100000}.jpg`, info: `${full.width}×${full.height}` });
};

function pickMime() {
  const list = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return list.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}
const extOf = (mime) => (mime.includes('mp4') ? 'mp4' : 'webm');

$('recBtn').onclick = async () => {
  if (counting) { counting.cancelled = true; return; }
  if (busyBuilding) return;
  if (recorder) return stopRecording();
  if (lapse) return stopLapse();
  if (!live.videoWidth) return;
  if (!(await runCountdown())) return;
  if (captureMode === 'lapse') startLapse(); else startRecording();
};

function startRecording() {
  const src = stream || (live.captureStream ? live.captureStream() : null);
  if (!src || !window.MediaRecorder) { alert('التصوير غير مدعوم في هذا المتصفح.'); return; }
  const mime = pickMime();
  const big = live.videoWidth * live.videoHeight >= 3000 * 1600;
  recorder = new MediaRecorder(src, { mimeType: mime || undefined, videoBitsPerSecond: big ? 40e6 : 16e6, audioBitsPerSecond: 192000 });
  recChunks = [];
  const tiltNow = tilt && { ...tilt };
  stillForCompare().then((s) => { lastStill = { ...s, tilt: tiltNow }; });
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  recorder.onstop = async () => {
    const type = recorder.mimeType || mime || 'video/mp4';
    const blob = new Blob(recChunks, { type });
    const secs = (Date.now() - recStart) / 1000;
    recorder = null;
    clearInterval(recTimer);
    setRecUi(false);
    releaseAwake();
    const endStill = await stillForCompare().catch(() => null);
    if (endStill && current) lastStill = { ...endStill, tilt: tilt && { ...tilt } };
    afterCapture({ blob, kind: 'video', name: `${safeName(current?.name)} ${today()} ${Date.now() % 100000}.${extOf(type)}`, info: `${live.videoWidth}×${live.videoHeight} · ${fmtClock(secs)}` });
  };
  recorder.start(1000);
  recStart = Date.now();
  setRecUi(true);
  keepAwake();
  recTimer = setInterval(() => { $('recTime').textContent = fmtClock((Date.now() - recStart) / 1000); }, 250);
}
function stopRecording() { if (recorder && recorder.state !== 'inactive') recorder.stop(); }
function setRecUi(on, label) {
  $('recBtn').classList.toggle('on', on);
  $('recBadge').classList.toggle('hidden', !on);
  if (on) $('recTime').textContent = label || '0:00';
  for (const id of ['photoBtn', 'qualityBtn', 'modeVideo', 'modeLapse']) $(id).disabled = on;
}

// timelapse: one photo every N seconds, then made into a 30 fps video
function startLapse() {
  const tiltNow = tilt && { ...tilt };
  stillForCompare().then((s) => { lastStill = { ...s, tilt: tiltNow }; });
  lapse = { frames: [], start: Date.now() };
  const take = async () => {
    if (!lapse) return;
    const c = grabFrame(1920);
    const b = await toJpeg(c, 0.85);
    if (lapse) { lapse.frames.push(b); lapse.w = c.width; lapse.h = c.height; }
  };
  take();
  lapse.timer = setInterval(take, lapseEvery * 1000);
  setRecUi(true);
  keepAwake();
  recTimer = setInterval(() => {
    if (!lapse) return;
    const secs = (Date.now() - lapse.start) / 1000;
    $('recTime').textContent = `⏱ ${fmtClock(secs)} · ${lapse.frames.length} صورة ≈ فيديو ${(lapse.frames.length / 30).toFixed(1)}ث`;
  }, 500);
}
async function stopLapse() {
  if (!lapse) return;
  const L = lapse;
  lapse = null;
  clearInterval(L.timer); clearInterval(recTimer);
  setRecUi(false);
  releaseAwake();
  if (L.frames.length < 2) { alert('قصير جدًا: صوّر مدة أطول.'); return; }
  if (current) { const s = await stillForCompare().catch(() => null); if (s) lastStill = { ...s, tilt: tilt && { ...tilt } }; }
  busyBuilding = true;
  $('recBadge').classList.remove('hidden');
  try {
    const blob = await framesToVideo(L.frames, L.w, L.h, 30, (p) => { $('recTime').textContent = `⚙️ جاري صنع الفيديو ${Math.round(p * 100)}%`; });
    afterCapture({ blob, kind: 'video', name: `${safeName(current?.name)} timelapse ${today()} ${Date.now() % 100000}.${extOf(blob.type)}`, info: `تايم لابس · ${L.frames.length} صورة · ${(L.frames.length / 30).toFixed(1)} ث` });
  } catch (e) {
    alert('تعذّر صنع الفيديو: ' + e.message);
  } finally {
    busyBuilding = false;
    $('recBadge').classList.add('hidden');
  }
}
function stopAll() { if (counting) counting.cancelled = true; stopRecording(); if (lapse) { clearInterval(lapse.timer); lapse = null; } clearInterval(recTimer); setRecUi(false); releaseAwake(); }

// draw pictures on a canvas at a fixed rate and record it
async function framesToVideo(frames, w, h, fps, onProgress, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const mime = pickMime();
  const s = c.captureStream(fps);
  const rec = new MediaRecorder(s, { mimeType: mime || undefined, videoBitsPerSecond: 16e6 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise((r) => { rec.onstop = r; });
  const first = await createImageBitmap(frames[0]);
  ctx.drawImage(first, 0, 0, w, h);
  rec.start(500);
  const step = 1000 / fps;
  let t0 = performance.now();
  const total = frames.length + Math.round(fps * 0.6); // hold the last picture a little
  let bmp = first;
  for (let i = 0; i < total; i++) {
    if (!draw && i < frames.length && i > 0) { bmp.close?.(); bmp = await createImageBitmap(frames[i]); }
    if (draw) draw(ctx, bmp, i, total); else ctx.drawImage(bmp, 0, 0, w, h);
    onProgress?.(i / total);
    const wait = t0 + (i + 1) * step - performance.now();
    if (wait > 0) await sleep(wait);
  }
  rec.stop();
  await done;
  return new Blob(chunks, { type: rec.mimeType || mime || 'video/webm' });
}

// ---------- result sheet ----------
let resultUrl = null;
function showResult(r) {
  lastResult = r;
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = URL.createObjectURL(r.blob);
  $('resultVideo').classList.toggle('hidden', r.kind !== 'video');
  $('resultImg').classList.toggle('hidden', r.kind !== 'image');
  if (r.kind === 'video') { $('resultVideo').src = resultUrl; } else { $('resultImg').src = resultUrl; $('resultVideo').removeAttribute('src'); }
  $('resultInfo').textContent = r.info || '';
  const fromCam = !$('cam').classList.contains('hidden');
  $('beforeForm').classList.toggle('hidden', !(fromCam && !current && lastStill));
  $('compareBtn').classList.toggle('hidden', !(fromCam && current && lastStill));
  $('againBtn').classList.toggle('hidden', !fromCam);
  $('bfName').value = ''; $('bfNote').value = '';
  $('result').classList.remove('hidden');
}
function closeResult() { $('result').classList.add('hidden'); $('resultVideo').pause(); }
$('discardBtn').onclick = closeResult;
$('againBtn').onclick = closeResult;
$('bfSave').onclick = async () => {
  if (!lastStill) return;
  const ref = {
    id: String(Date.now()), name: $('bfName').value.trim() || `شغلة ${today()}`, note: $('bfNote').value.trim(),
    blob: lastStill.blob, w: lastStill.w, h: lastStill.h, tilt: lastStill.tilt || null, created: Date.now(),
  };
  await putRef(ref);
  closeResult();
  alert('✓ محفوظة. ترجع لها من الصفحة الرئيسية وقت ما تريد.');
  stopAll(); stopStream(); show('home'); renderSaved();
};

// ---------- compare before / after ----------
let cmpBeforeUrl = null, cmpAfterUrl = null, cmpPos = 0.5;
$('toastCmp').onclick = () => { $('toast').classList.add('hidden'); openCompare(); };
$('compareBtn').onclick = () => openCompare();
async function openCompare() {
  if (!current || !lastStill) return;
  closeResult();
  stopAll(); stopStream();
  if (cmpBeforeUrl) URL.revokeObjectURL(cmpBeforeUrl);
  if (cmpAfterUrl) URL.revokeObjectURL(cmpAfterUrl);
  cmpBeforeUrl = URL.createObjectURL(current.blob);
  cmpAfterUrl = URL.createObjectURL(lastStill.blob);
  $('cmpBefore').src = cmpBeforeUrl;
  $('cmpAfter').src = cmpAfterUrl;
  show('compare');
  layout();
  setCmp(0.5);
}
function setCmp(p) {
  cmpPos = clamp(p, 0, 1);
  $('cmpAfter').style.clipPath = `inset(0 0 0 ${cmpPos * 100}%)`;
  $('cmpLine').style.left = cmpPos * 100 + '%';
}
$('cmpStage').addEventListener('pointerdown', (e) => {
  const st = $('cmpStage');
  st.setPointerCapture(e.pointerId);
  const move = (ev) => { const r = st.getBoundingClientRect(); setCmp((ev.clientX - r.left) / r.width); };
  move(e);
  st.onpointermove = move;
  st.onpointerup = () => { st.onpointermove = null; };
});
$('cmpBack').onclick = () => { show('cam'); startStream(); layout(); };

async function loadImg(blob) { const b = await createImageBitmap(blob); return b; }
function drawSplit(ctx, before, after, w, h, p) {
  ctx.drawImage(before, 0, 0, w, h);
  const x = Math.round(w * p);
  ctx.save(); ctx.beginPath(); ctx.rect(x, 0, w - x, h); ctx.clip(); ctx.drawImage(after, 0, 0, w, h); ctx.restore();
  ctx.fillStyle = '#e8111a'; ctx.fillRect(x - Math.max(3, w / 300), 0, Math.max(6, w / 150), h);
  const fs = Math.round(w / 16);
  ctx.font = `800 ${fs}px Arial, sans-serif`;
  const tag = (text, tx, bg) => {
    const tw = ctx.measureText(text).width + fs * 0.6;
    ctx.fillStyle = bg; ctx.fillRect(tx, fs * 0.5, tw, fs * 1.3);
    ctx.fillStyle = '#fff'; ctx.fillText(text, tx + fs * 0.3, fs * 1.5);
    return tw;
  };
  if (p > 0.12) tag('VOOR', fs * 0.5, 'rgba(0,0,0,.65)');
  if (p < 0.88) { ctx.font = `800 ${fs}px Arial, sans-serif`; const tw = ctx.measureText('NA').width + fs * 0.6; tag('NA', w - tw - fs * 0.5, '#e8111a'); }
}
$('cmpImage').onclick = async () => {
  const before = await loadImg(current.blob), after = await loadImg(lastStill.blob);
  const w = lastStill.w, h = lastStill.h;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  drawSplit(c.getContext('2d'), before, after, w, h, cmpPos);
  const blob = await toJpeg(c, 0.93);
  afterCapture({ blob, kind: 'image', name: `${safeName(current.name)} voor-na ${today()}.jpg`, info: 'صورة مقارنة قبل/بعد' });
};
$('cmpVideo').onclick = async () => {
  const before = await loadImg(current.blob), after = await loadImg(lastStill.blob);
  const w = lastStill.w - (lastStill.w % 2), h = lastStill.h - (lastStill.h % 2);
  const fps = 30, total = fps * 4;
  const frames = [current.blob]; // only used for the first frame size; drawing is custom
  $('cmpVideo').textContent = '⚙️ جاري الصنع...';
  try {
    const ease = (t) => 0.5 - Math.cos(Math.PI * t) / 2;
    const blob = await framesToVideo(new Array(total).fill(frames[0]), w, h, fps, null, (ctx, _b, i) => {
      const t = i / fps; // 0-1s before, 1-3s wipe, 3-4s after
      const p = t < 1 ? 1 : t < 3 ? 1 - ease((t - 1) / 2) : 0;
      drawSplit(ctx, before, after, w, h, p);
    });
    afterCapture({ blob, kind: 'video', name: `${safeName(current.name)} voor-na ${today()}.${extOf(blob.type)}`, info: 'فيديو مقارنة 4 ثوانٍ' });
  } catch (e) { alert('تعذّر: ' + e.message); }
  $('cmpVideo').textContent = '🎬 فيديو مقارنة';
};

updateModes();
applyLook();
renderSaved();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
