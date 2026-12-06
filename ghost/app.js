// Zuidert Ghost — line up a new shot with an old one. Everything stays on the phone.
const $ = (id) => document.getElementById(id);
const screens = ['home', 'pick', 'cam'];
function show(name) { for (const s of screens) $(s).classList.toggle('hidden', s !== name); }
const fmt = (t) => { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`; };

// ---------- storage (IndexedDB, on the phone only) ----------
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('zuidert-ghost', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('refs', { keyPath: 'id' });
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
      <div class="nm"></div><div class="dt">${new Date(r.created).toLocaleDateString('nl-NL')}</div>`;
    el.querySelector('.nm').textContent = r.name;
    el.querySelector('img').onclick = () => openCamera(r);
    el.querySelector('.nm').onclick = () => openCamera(r);
    el.querySelector('.del').onclick = async () => { if (confirm(`احذف «${r.name}»؟`)) { await delRef(r.id); renderSaved(); } };
    $('savedList').appendChild(el);
  }
}

// ---------- pick a moment ----------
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
  pickKind = f.type.startsWith('image/') ? 'image' : 'video';
  pv.classList.toggle('hidden', pickKind !== 'video');
  pimg.classList.toggle('hidden', pickKind !== 'image');
  $('pickControls').classList.toggle('hidden', pickKind !== 'video');
  if (pickKind === 'video') {
    pv.src = pickUrl;
    pv.onloadedmetadata = () => { pv.currentTime = Math.min(0.5, pv.duration / 2); updatePickTime(); };
  } else {
    pimg.src = pickUrl;
  }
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

$('useFrame').onclick = async () => {
  const src = pickKind === 'video' ? pv : pimg;
  const w = pickKind === 'video' ? pv.videoWidth : pimg.naturalWidth;
  const h = pickKind === 'video' ? pv.videoHeight : pimg.naturalHeight;
  if (!w || !h) { alert('انتظر حتى يظهر الفيديو، ثم حاول مرة ثانية.'); return; }
  const scale = Math.min(1, 1600 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
  const ref = { id: String(Date.now()), name: $('refName').value.trim() || 'بدون اسم', blob, w: c.width, h: c.height, created: Date.now() };
  await putRef(ref);
  pv.pause();
  openCamera(ref);
};

// ---------- edges: red outlines of the old picture ----------
function makeEdges(img) {
  const max = 900;
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const src = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];
  // light blur so texture noise (wood grain, plaster) does not become lines
  const b = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += g[(y + dy) * w + x + dx];
    b[y * w + x] = sum / 9;
  }
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = -b[i - w - 1] - 2 * b[i - 1] - b[i + w - 1] + b[i - w + 1] + 2 * b[i + 1] + b[i + w + 1];
    const gy = -b[i - w - 1] - 2 * b[i - w] - b[i - w + 1] + b[i + w - 1] + 2 * b[i + w] + b[i + w + 1];
    mag[i] = Math.hypot(gx, gy);
  }
  // keep the strongest ~9% as lines
  const sorted = Array.from(mag).filter((v) => v > 0).sort((a, z) => a - z);
  const thr = sorted[Math.floor(sorted.length * 0.91)] || 1;
  const out = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    if (mag[i] >= thr) {
      const a = Math.min(255, 140 + (mag[i] - thr) / thr * 160);
      out.data[i * 4] = 255; out.data[i * 4 + 1] = 40; out.data[i * 4 + 2] = 50; out.data[i * 4 + 3] = a;
    }
  }
  ctx.putImageData(out, 0, 0);
  return c.toDataURL('image/png');
}

// ---------- camera ----------
let stream = null;
let current = null;
let ghostUrl = null;
const live = $('live');
const demo = new URLSearchParams(location.search).get('demo'); // for testing on a computer

async function openCamera(ref) {
  current = ref;
  show('cam');
  $('camName').textContent = ref.name;
  $('camError').classList.add('hidden');
  if (ghostUrl) URL.revokeObjectURL(ghostUrl);
  ghostUrl = URL.createObjectURL(ref.blob);
  const g = $('ghost');
  g.src = ghostUrl;
  await g.decode().catch(() => {});
  $('edges').src = makeEdges(g);
  layout();
  try {
    if (demo) {
      live.srcObject = null; live.src = demo; live.loop = true;
    } else {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      live.srcObject = stream;
    }
    await live.play();
  } catch (err) {
    const e = $('camError');
    e.classList.remove('hidden');
    e.innerHTML = err && err.name === 'NotAllowedError'
      ? 'اسمح للصفحة باستعمال الكاميرا.<br><small>من إعدادات المتصفح، ثم ارجع وافتحها من جديد.</small>'
      : 'تعذّر فتح الكاميرا.<br><small>' + (window.isSecureContext ? (err && err.message || '') : 'الصفحة تحتاج عنوان https.') + '</small>';
  }
}
function stopCamera() {
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  live.pause(); live.removeAttribute('src'); live.srcObject = null;
}
$('camBack').onclick = () => { stopCamera(); show('home'); renderSaved(); };

// Fit the stage to the old picture's shape, so ghost and camera line up 1:1.
function layout() {
  if (!current) return;
  const W = window.innerWidth, H = window.innerHeight;
  const r = current.w / current.h;
  let bw, bh;
  if (W / H > r) { bh = H; bw = H * r; } else { bw = W; bh = W / r; }
  const st = $('stage');
  Object.assign(st.style, { width: bw + 'px', height: bh + 'px', left: (W - bw) / 2 + 'px', top: (H - bh) / 2 + 'px' });
  const refPortrait = r < 1, screenPortrait = W / H < 1;
  $('rotateHint').classList.toggle('hidden', refPortrait === screenPortrait || Math.abs(r - 1) < 0.15);
  $('rotateText').textContent = refPortrait ? 'الصورة القديمة عمودية' : 'الصورة القديمة أفقية';
}
window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 300));

// controls
let mode = 'ghost';
function applyLook() {
  const op = $('opacity').value / 100;
  $('opVal').textContent = $('opacity').value + '%';
  $('ghost').classList.toggle('hidden', mode !== 'ghost');
  $('edges').classList.toggle('hidden', mode !== 'edges');
  $('ghost').style.opacity = op;
  $('edges').style.opacity = Math.max(0.25, op * 1.6);
  $('modeGhost').classList.toggle('on', mode === 'ghost');
  $('modeEdges').classList.toggle('on', mode === 'edges');
}
$('opacity').addEventListener('input', applyLook);
$('modeGhost').onclick = () => { mode = 'ghost'; applyLook(); };
$('modeEdges').onclick = () => { mode = 'edges'; applyLook(); };
$('gridBtn').onclick = () => $('grid').classList.toggle('hidden');
// hold: show the old picture fully (to compare)
const hold = $('holdBtn');
const holdOn = (e) => { e.preventDefault(); hold.classList.add('down'); $('ghost').classList.remove('hidden'); $('edges').classList.add('hidden'); $('ghost').style.opacity = 1; };
const holdOff = () => { hold.classList.remove('down'); applyLook(); };
hold.addEventListener('pointerdown', holdOn);
hold.addEventListener('pointerup', holdOff);
hold.addEventListener('pointerleave', holdOff);
hold.addEventListener('pointercancel', holdOff);
hold.addEventListener('contextmenu', (e) => e.preventDefault());

// keep the screen awake while lining up (where supported)
let wake = null;
async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('cam').classList.contains('hidden')) keepAwake();
  if (document.visibilityState === 'hidden' && stream) { /* camera keeps running; browser pauses it */ }
});
$('cam').addEventListener('click', keepAwake, { once: true });

applyLook();
renderSaved();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
