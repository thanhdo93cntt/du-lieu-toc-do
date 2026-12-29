// Tải đường từ OpenStreetMap và ghi thành các ô 0,2° trong data/ (app web và app Android dùng chung).
//   node build-data.mjs                                             (Hà Nội và các tỉnh lân cận)
//   node build-data.mjs "TP.HCM" 10.30,106.30,11.20,107.10          (vùng khác: nam,tây,bắc,đông)
//   node build-data.mjs "<tên>" <vùng> <thư mục>                    (giữ tệp đã tải ở đó, chạy lại không tải nữa)
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSpeed, limitFor, KINDS, TILE, PAD } from './core.js';

const [name = 'Hà Nội và các tỉnh lân cận', bbox = '19.88,105.25,21.42,107.15', dir = join(tmpdir(), 'osm-duong')] = process.argv.slice(2);
const box = bbox.split(',').map(Number), [S, W, N, E] = box;
if (box.length !== 4 || box.some(Number.isNaN) || S >= N || W >= E) throw new Error('Vùng phải là nam,tây,bắc,đông');
mkdirSync(dir, { recursive: true });
/** Phần nối thêm vào vùng mặc định: trục Hà Nội - Lào Cai (cao tốc, QL2, QL70, Sa Pa). Cạnh nằm trên lưới ô 0,2°. */
const MORE = bbox === '19.88,105.25,21.42,107.15' ? [[21.2, 104.6, 21.8, 105.4], [21.8, 104.2, 22.2, 105.0], [22.2, 103.8, 22.6, 104.6]] : [];

/* ---------- Tải, chia nhỏ để máy chủ không quá tải ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Máy chủ chính hay bận (HTTP 429, 504): chờ rồi thử lại, xen kẽ máy chủ dự phòng. Dự phòng cũ quá 3 ngày thì không dùng.
const SERVERS = (process.env.OVERPASS ?? 'https://overpass-api.de/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter').split(',');
const START = Date.now(), PAUSE = Number(process.env.PAUSE ?? 30000);
async function download(body, file) {
  if (existsSync(file)) return;
  const query = `[out:json][timeout:170];${body}`;
  for (let i = 1; Date.now() - START < 70 * 60000 && i <= 24; i++) {
    const url = SERVERS[i % 3 ? 0 : SERVERS.length - 1]; // cứ hai lần máy chủ chính thì một lần dự phòng
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'User-Agent': 'osm-speed-limit-builder/0.1' }, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(240000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text(), { remark, osm3s } = JSON.parse(text);
      if (remark) throw new Error(remark); // hết giờ/bộ nhớ, dù HTTP vẫn là 200
      if (!(Date.now() - Date.parse(osm3s?.timestamp_osm_base) < 3 * 86400000)) throw new Error('dữ liệu máy chủ quá cũ');
      writeFileSync(file, text); console.log(`đã tải ${file}`);
      return await sleep(PAUSE / 10);
    } catch (e) { console.log(`${file}: ${new URL(url).host} ${String(e.message).slice(0, 100)}, thử lại lần ${i}`); await sleep(Math.min(i, 4) * PAUSE); }
  }
  throw new Error(`Không tải được ${file}. Máy chủ bản đồ đang quá tải, hãy chạy lại sau vài giờ`);
}
const found = new Map();
let osmDate = null;
for (const [S, W, N, E] of [box, ...MORE]) for (let ny = Math.ceil((N - S) / 0.4 - 1e-9), nx = Math.ceil((E - W) / 0.5 - 1e-9), j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
  const b = [S + (N - S) * j / ny, W + (E - W) * i / nx, S + (N - S) * (j + 1) / ny, W + (E - W) * (i + 1) / nx].map(v => v.toFixed(4)).join(',');
  const file = join(dir, b.replaceAll(',', '_') + '.json');
  await download(`way(${b})[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$"];out tags geom;`, file);
  const raw = JSON.parse(readFileSync(file, 'utf8')), date = raw.osm3s?.timestamp_osm_base;
  if (date && (!osmDate || date < osmDate)) osmDate = date;
  for (const e of raw.elements) if (!found.has(e.id)) found.set(e.id, e);
}
const extra = async (what, body) => {
  const all = new Map();
  for (const b of [bbox, ...MORE.map(String)]) {
    const file = join(dir, `${what}_${b.replaceAll(',', '_')}.json`); await download(body(b), file);
    for (const e of JSON.parse(readFileSync(file, 'utf8')).elements) all.set(e.id, e);
  }
  return [...all.values()];
};
const cities = await extra('thanh-pho', b => `node(${b})[place=city];out;`);
const lands = await extra('dat-o', b => `way(${b})[landuse~"^(residential|commercial|retail)$"];out geom qt;`);
await extra('camera', b => `node(${b})[highway=speed_camera];out;`); // build-cameras.mjs dùng
if (!found.size) throw new Error('Không có đường nào trong vùng này');

/* ---------- Đọc thẻ ---------- */
const KX = 111320 * Math.cos((S + N) / 2 * Math.PI / 180), KY = 111320;
/** Số mới theo thông báo, thay số cũ trên OpenStreetMap. Mỗi dòng phải có nguồn.
 *  Cầu Nhật Tân: thí điểm 27/9/2026 - 27/3/2027, ô tô 80 cả ba làn, làn xe máy 40. Hết thí điểm thì xem lại.
 *  https://nhandan.vn/ha-noi-thi-diem-dieu-chinh-toc-do-tren-cau-nhat-tan-tu-ngay-279-post990859.html
 *  Cao tốc Nội Bài - Yên Bái: tối đa 100 từ 10/11/2025, thay 120 (hầm QL2, cầu Sông Lô, cầu Sông Hồng 80); 2026 camera Km20 vẫn phạt từ 105.
 *  https://baolaocai.vn/thi-diem-phan-lan-tren-cao-toc-noi-bai-lao-cai-post886564.html
 *  https://congthuong.vn/camera-ai-bat-loi-gan-3-800-chu-xe-bi-phat-nguoi-tren-cao-toc-454389.html
 *  Yên Bái, đường Âu Cơ và Nguyễn Tất Thành: 60, trừ xe gắn máy.
 *  https://www.baoyenbai.com.vn/228/259190/Tu-13-Yen-Bai-chinh-thuc-phat-nguoi-vi-pham-giao-thong-tai-9-diem-lap-dat-camera-giam-sat-giao-thong.aspx */
const YB = p => p[0][0] > 2164000 && p[0][0] < 2175000 && p[0][1] > 10486000 && p[0][1] < 10498000;
const NEWS = [
  ['Cầu Nhật Tân', () => true, { s: 80, sc: 80, sm: 40 }],
  ['Đường cao tốc Hà Nội - Lào Cai', (p, w) => w.s === 120, { s: 100 }],
  ['Đường Âu Cơ', YB, { s: 60 }], ['Đường Nguyễn Tất Thành', YB, { s: 60 }],
];
/** Làn không có tên trên bản đồ, nằm song song và cùng đường với làn ngược chiều đã có tên. */
const NAMES = { 777614207: 'Đường 70 mới' }; // chiều Aeon Mall Hà Đông ra Lê Trọng Tấn
const ways = [];
for (const { id, tags: t, geometry } of [...found.values()].sort((a, b) => a.id - b.id)) {
  const p = [];
  for (const q of geometry.filter(Boolean)) { // toạ độ nguyên 1e-5 độ (~1 m)
    const c = [Math.round(q.lat * 1e5), Math.round(q.lon * 1e5)], z = p.at(-1);
    if (!z || z[0] !== c[0] || z[1] !== c[1]) p.push(c);
  }
  if (p.length < 2) continue;
  const w = { i: id, h: KINDS.includes(t.highway) ? t.highway : t.highway.replace('_link', ''), p, ref: t.ref };
  if (t.name || NAMES[id]) w.n = t.name || NAMES[id];
  if (t.oneway === '-1') w.o = -1; else if (t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || t.highway === 'motorway') w.o = 1;
  if (parseInt(t.lanes) > 0) w.l = Math.min(99, parseInt(t.lanes));
  for (const [key, tag] of [['s', 'maxspeed'], ['sf', 'maxspeed:forward'], ['sb', 'maxspeed:backward'], ['sc', 'maxspeed:motorcar'], ['sm', 'maxspeed:motorcycle']]) {
    const v = t[tag] && parseSpeed(t[tag]);
    if (v && v >= 5 && v % 5 === 0) w[key] = v; // số lẻ như 87, 89, 2 là gõ nhầm, coi như chưa có
  }
  Object.assign(w, NEWS.find(([name, when]) => t.name?.startsWith(name) && when(p, w))?.[2]);
  w.km = 0;
  for (let k = 1; k < p.length; k++) w.km += Math.hypot((p[k][0] - p[k - 1][0]) * KY, (p[k][1] - p[k - 1][1]) * KX) / 1e8;
  ways.push(w);
}

/* ---------- Khu đông dân: nhiều phố (từ 10 km/km² quanh đường), hoặc 30% xung quanh là đất ở, hoặc cách tâm thành phố dưới 2 km ---------- */
const C = 250, near = ([y, x], f) => { const a = Math.floor(y / 1e5 * KY / C), b = Math.floor(x / 1e5 * KX / C); return f(a, b); }, streets = new Map();
for (const w of ways) if (w.h === 'residential' || w.h === 'living_street')
  for (let k = 1; k < w.p.length; k++) {
    const a = w.p[k - 1], b = w.p[k], key = near([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], (y, x) => y * 1e5 + x);
    streets.set(key, (streets.get(key) ?? 0) + Math.hypot((b[0] - a[0]) * KY, (b[1] - a[1]) * KX) / 1e8);
  }
const L = 100, land = new Set(); // ô 100 m nằm trong vùng đất ở
for (const { geometry } of lands) {
  const g = (geometry ?? []).filter(Boolean).map(p => [p.lat * KY / L, p.lon * KX / L]);
  if (g.length < 4) continue;
  const ys = g.map(p => p[0]);
  for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
    const cut = [];
    for (let i = 1; i < g.length; i++) { const [a, b] = [g[i - 1], g[i]]; if ((a[0] > y + .5) !== (b[0] > y + .5)) cut.push(a[1] + (y + .5 - a[0]) / (b[0] - a[0]) * (b[1] - a[1])); }
    cut.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cut.length; i += 2) for (let x = Math.ceil(cut[i] - .5); x + .5 < cut[i + 1]; x++) land.add(y * 1e6 + x);
  }
}
const landShare = w => {
  let n = 0;
  for (const q of w.p) { const y = Math.floor(q[0] / 1e5 * KY / L), x = Math.floor(q[1] / 1e5 * KX / L); for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (land.has((y + i) * 1e6 + x + j)) n++; }
  return n / w.p.length / 25;
};
const inCity = w => { const q = w.p[w.p.length >> 1]; return cities.some(c => Math.hypot((q[0] / 1e5 - c.lat) * KY, (q[1] / 1e5 - c.lon) * KX) < 2000); };
for (const w of ways) {
  let sum = 0;
  for (const q of w.p) near(q, (y, x) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) sum += streets.get((y + i) * 1e5 + x + j) ?? 0; });
  if (sum / w.p.length / (9 * C * C / 1e6) >= 10 || landShare(w) >= 0.3 || inCity(w)) w.u = 1;
}

/* ---------- Đoạn chưa có số: lấy theo đoạn có số gần nhất của cùng con đường, trong 3 km ---------- */
const MAIN = /^(trunk|primary|secondary|tertiary)$/, ends = new Map(), at = q => q[0] * 1e8 + q[1];
const mains = ways.filter(w => MAIN.test(w.h));
for (const w of mains) for (const q of [w.p[0], w.p.at(-1)]) { const k = at(q); if (!ends.has(k)) ends.set(k, []); ends.get(k).push(w); }
const same = (a, b) => a.h === b.h && (a.o ?? 0) === (b.o ?? 0) && ((a.n && a.n === b.n) || (a.ref && a.ref === b.ref));
function follow(w, q, known) { // số gần nhất về một phía; 0 = không có, -1 = các nhánh mâu thuẫn
  const seen = new Set([w]);
  for (let km = 0; km < 3;) {
    const next = ends.get(at(q)).filter(x => !seen.has(x) && same(w, x));
    if (!next.length) return 0;
    const v = next.map(known).filter(Boolean);
    if (v.length) return Math.max(...v) === Math.min(...v) ? v[0] : -1;
    seen.add(next[0]); km += next[0].km;
    q = at(next[0].p[0]) === at(q) ? next[0].p.at(-1) : next[0].p[0];
  }
  return 0;
}
function inherit(w, known) {
  const a = follow(w, w.p[0], known), b = follow(w, w.p.at(-1), known);
  return a < 0 || b < 0 || (a && b && a !== b) ? 0 : a || b;
}
const tagged = w => w.s || w.sf || w.sb || w.sc || w.sm;
for (const w of mains) if (!tagged(w)) { const v = inherit(w, x => x.s); if (v) w.e = v; }

/* ---------- Bớt điểm thừa (lệch dưới 1 m), giữ mọi điểm chung giữa các đường ---------- */
const uses = new Map();
for (const w of ways) for (const k of new Set(w.p.map(at))) uses.set(k, (uses.get(k) ?? 0) + 1);
let before = 0, after = 0;
for (const w of ways) {
  const p = w.p, keep = p.map((q, i) => i === 0 || i === p.length - 1 || uses.get(at(q)) > 1);
  const split = (a, b) => {
    let far = 1, m = -1;
    const dx = (p[b][1] - p[a][1]) * KX, dy = (p[b][0] - p[a][0]) * KY, l2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const x = (p[i][1] - p[a][1]) * KX, y = (p[i][0] - p[a][0]) * KY, t = l2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / l2)) : 0;
      const d = Math.hypot(x - t * dx, y - t * dy) / 1e5;
      if (d > far) { far = d; m = i; }
    }
    if (m > 0) { keep[m] = true; split(a, m); split(m, b); }
  };
  let a = 0;
  for (let i = 1; i < p.length; i++) if (keep[i]) { split(a, i); a = i; }
  before += p.length; w.p = p.filter((_, i) => keep[i]); after += w.p.length;
}

/* ---------- Ghi từng ô. Định dạng khớp với decodeRoads (core.js) và RoadIndex.load (Core.java) ---------- */
function encode(list, bb) {
  const parts = [], num = (method, size) => v => { const b = Buffer.alloc(size); b[method](v); parts.push(b); };
  const u8 = num('writeUInt8', 1), u16 = num('writeUInt16BE', 2), i32 = num('writeInt32BE', 4), f64 = num('writeDoubleBE', 8);
  const utf = s => { const b = Buffer.from(s, 'utf8'); u16(b.length); parts.push(b); };
  const varint = n => { // zigzag, 7 bit mỗi byte
    let v = n < 0 ? -2 * n - 1 : 2 * n; const b = [];
    do { b.push(v % 128 + (v >= 128 ? 128 : 0)); v = Math.floor(v / 128); } while (v);
    parts.push(Buffer.from(b));
  };
  if (list.length >= 1 << 17) throw new Error('Một ô có quá nhiều đường');
  const names = [...new Set(list.map(w => w.n ?? ''))], nameAt = new Map(names.map((n, i) => [n, i]));
  i32(0x54443033); utf(name); utf(osmDate ?? ''); bb.forEach(f64);
  i32(names.length); names.forEach(utf); i32(list.length); i32(list.reduce((n, w) => n + w.p.length, 0));
  let id = 0, sy = 0, sx = 0;
  for (const w of list) {
    varint(w.i - id); id = w.i; varint(nameAt.get(w.n ?? ''));
    u8(KINDS.indexOf(w.h) | ((w.o ?? 0) + 1) << 4 | (w.u ? 64 : 0)); u8(w.l ?? 0);
    const speeds = ['s', 'sf', 'sb', 'sc', 'sm', 'e'].map(k => w[k] ?? 0);
    u8(speeds.reduce((m, v, i) => m | (v ? 1 << i : 0), 0)); speeds.filter(Boolean).forEach(u8);
    varint(w.p.length);
    let [y, x] = [sy, sx];
    for (const q of w.p) { varint(q[0] - y); varint(q[1] - x); [y, x] = q; }
    [sy, sx] = w.p[0];
  }
  return Buffer.concat(parts);
}
const out = new URL('./data/', import.meta.url), tiles = new Map();
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (/^\d+_\d+\.bin$/.test(f)) unlinkSync(new URL(f, out));
for (const w of ways) {
  let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
  for (const [y, x] of w.p) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
  for (let j = Math.floor((y0 / 1e5 - PAD) * TILE); j <= Math.floor((y1 / 1e5 + PAD) * TILE); j++)
    for (let i = Math.floor((x0 / 1e5 - PAD) * TILE); i <= Math.floor((x1 / 1e5 + PAD) * TILE); i++) {
      const k = `${j}_${i}`; if (!tiles.has(k)) tiles.set(k, []); tiles.get(k).push(w);
    }
}
let bytes = 0, count = 0;
for (const [k, list] of tiles) {
  const [j, i] = k.split('_').map(Number);
  const over = [box, ...MORE].filter(([S, W, N, E]) => !(j / TILE >= N - 1e-9 || (j + 1) / TILE <= S + 1e-9 || i / TILE >= E - 1e-9 || (i + 1) / TILE <= W + 1e-9));
  if (!over.length) continue; // ô nằm hẳn ngoài vùng
  const side = (f, k) => f(...over.map(b => b[k])), bb = [Math.max(side(Math.min, 0), j / TILE - PAD), Math.max(side(Math.min, 1), i / TILE - PAD), Math.min(side(Math.max, 2), (j + 1) / TILE + PAD), Math.min(side(Math.max, 3), (i + 1) / TILE + PAD)];
  const b = encode(list, bb); writeFileSync(new URL(k + '.bin', out), b); bytes += b.length; count++;
}
writeFileSync(new URL('info.json', out), JSON.stringify({ name, bbox: box, more: MORE, osmDate, ways: ways.length }));

/* ---------- Báo cáo ---------- */
const km = f => Math.round(ways.reduce((n, w) => n + (f(w) ? w.km : 0), 0)), main = w => MAIN.test(w.h);
console.log(`${name}: ${ways.length} đoạn, ${count} ô, ${(bytes / 1e6).toFixed(1)} MB, điểm ${before} → ${after}, dữ liệu ngày ${osmDate}`);
console.log(`Đường chính ${km(main)} km: có số ${km(w => main(w) && tagged(w))} km, suy từ đoạn liền kề thêm ${km(w => w.e)} km`);
const check = (title, f, guess) => { const c = [0, 0, 0]; for (const w of mains) if (w.s && f(w)) { const g = guess(w); if (g) c[Math.sign(g - w.s) + 1] += w.km; } const n = c[0] + c[1] + c[2]; console.log(`${title}: đúng ${(100 * c[1] / n).toFixed(0)}%, thấp hơn ${(100 * c[0] / n).toFixed(0)}%, cao hơn ${(100 * c[2] / n).toFixed(0)}% (${Math.round(n)} km)`); };
const law = w => limitFor({ h: w.h, o: w.o, l: w.l }).limit;
check('Ước tính theo luật, khu đông dân', w => w.u, law);
check('Ước tính theo luật, ngoài khu đông dân', w => !w.u, law);
// Giấu ngẫu nhiên 40% số ô 3 km rồi đoán lại từ đoạn liền kề.
const hidden = w => { const h = Math.imul(Math.floor(w.p[0][0] / 2700) * 7919 + Math.floor(w.p[0][1] / 2900), 2654435761) >>> 0; return h % 100 < 40; };
check('Suy từ đoạn liền kề (giấu số rồi đoán lại)', hidden, w => inherit(w, x => hidden(x) ? 0 : x.s));
