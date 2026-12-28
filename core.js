// Lõi thuần JS, không phụ thuộc trình duyệt: tra giới hạn, khớp đường, quyết định cảnh báo.

const M_LAT = 111320; // mét trên một độ vĩ
export const KINDS = ['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street'];
/** Dữ liệu chia thành ô 1/TILE độ; mỗi ô chứa thêm PAD độ (~2 km) quanh mép để chuyển ô không bị hụt. */
export const TILE = 5, PAD = 0.02;
export const tileKey = (lat, lon) => Math.floor(lat * TILE) + '_' + Math.floor(lon * TILE);

/** Đọc một ô do build-data.mjs ghi. Tệp hỏng thì ném lỗi. */
export function decodeRoads(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), utf8 = new TextDecoder();
  let at = 0;
  const u8 = () => v.getUint8(at++), i32 = () => (at += 4, v.getInt32(at - 4)), f64 = () => (at += 8, v.getFloat64(at - 8));
  const text = () => { const n = v.getUint16(at); at += 2 + n; if (at > bytes.length) throw new RangeError('Tệp cụt'); return utf8.decode(bytes.subarray(at - n, at)); };
  const varint = () => { let n = 0, m = 1, b; do { b = u8(); n += (b & 127) * m; m *= 128; } while (b > 127); return n % 2 ? -(n + 1) / 2 : n / 2; };
  if (i32() !== 0x54443033) throw new Error('Sai định dạng dữ liệu đường');
  const name = text(), osmDate = text(), bbox = [f64(), f64(), f64(), f64()];
  const names = Array.from({ length: i32() }, text), count = i32(); i32();
  const ways = []; let id = 0, sy = 0, sx = 0;
  for (let k = 0; k < count; k++) {
    const w = { i: id += varint() }, n = names[varint()], a = u8(), lanes = u8(), has = u8();
    if (n) w.n = n;
    w.h = KINDS[a & 15]; if ((a >> 4 & 3) !== 1) w.o = (a >> 4 & 3) - 1; if (a & 64) w.u = 1; if (lanes) w.l = lanes;
    ['s', 'sf', 'sb', 'sc', 'sm', 'e'].forEach((key, b) => { if (has & 1 << b) w[key] = u8(); });
    w.g = Array.from({ length: varint() * 2 }, () => varint() * 10); // tệp dùng 1e-5 độ, lõi dùng 1e-6
    w.g[0] += sy; w.g[1] += sx; sy = w.g[0]; sx = w.g[1];
    ways.push(w);
  }
  return { name, osmDate, bbox, ways };
}

/** Đọc giá trị maxspeed của OSM. Bỏ giá trị không thể có trên biển báo (87, 89, "walk"...). */
export function parseSpeed(text) {
  if (!/^\s*\d+\s*(km\/h)?\s*$/.test(String(text))) return null;
  const v = parseInt(text);
  return v >= 5 && v <= 120 && v % 5 === 0 ? v : null;
}

/**
 * Giới hạn cho một đoạn đường. source:
 *   'user' người dùng sửa · 'osm' gắn trong OpenStreetMap · 'near' lấy theo đoạn liền kề của cùng con đường
 *   'law' suy theo Thông tư 38/2024 · null không rõ
 * Khi suy theo luật luôn coi là khu đông dân cư (60/50, Điều 6): dữ liệu không cho biết
 * ranh giới khu dân cư, và đoán thấp an toàn hơn đoán cao.
 */
export function limitFor(way, vehicle = 'car', forward = true, overrides = {}) {
  const moped = vehicle === 'moped';
  if (overrides[way.i]) return { limit: overrides[way.i], source: 'user' };
  const directional = forward ? way.sf : way.sb;
  const own = vehicle === 'car' ? way.sc : way.sm;
  const tagged = own ?? directional ?? way.s;
  if (tagged) return moped && tagged > 40 ? { limit: 40, source: 'law' } : { limit: tagged, source: 'osm' };
  if (way.e) return moped && way.e > 40 ? { limit: 40, source: 'law' } : { limit: way.e, source: 'near' };
  // Cao tốc và nhánh nối: theo phương án tổ chức giao thông (Điều 9), không có mức chung để suy.
  if (/^motorway|^trunk_link$/.test(way.h)) return { limit: null, source: null };
  if (moped) return { limit: 40, source: 'law' }; // Điều 7
  return { limit: way.o && way.l >= 2 ? 60 : 50, source: 'law' };
}

/**
 * Số ước tính thì có nên kêu không. guess: 0 = chỉ trong khu đông dân · 1 = luôn kêu · 2 = không bao giờ.
 * Ngoài khu đông dân, số suy theo luật sai khoảng một nửa nên mặc định chỉ hiện. Xe gắn máy tối đa 40 ở mọi nơi.
 */
export function quietFor(way, source, vehicle, guess) {
  if (vehicle === 'moped') return false;
  return source === 'law' ? guess === 2 || (guess === 0 && !way.u) : source === 'near' && guess === 2;
}

const angleDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

export class RoadIndex {
  constructor(data) {
    this.bbox = data.bbox;
    this.kx = M_LAT * Math.cos(((data.bbox[0] + data.bbox[2]) / 2) * Math.PI / 180);
    this.cell = 100;
    this.grid = new Map();
    const nodes = new Map();
    this.ways = data.ways.map((w, idx) => {
      const pts = [];
      let y = 0, x = 0;
      for (let k = 0; k < w.g.length; k += 2) {
        y += w.g[k]; x += w.g[k + 1];
        const p = this.project(y / 1e6, x / 1e6);
        pts.push(p);
        const key = y + ',' + x;
        if (!nodes.has(key)) nodes.set(key, new Set());
        nodes.get(key).add(idx);
      }
      return { ...w, g: undefined, idx, pts, links: new Set() };
    });
    for (const set of nodes.values())
      if (set.size > 1) for (const a of set) for (const b of set) if (a !== b) this.ways[a].links.add(b);
    for (const w of this.ways)
      for (let s = 0; s < w.pts.length - 1; s++) {
        const [ax, ay] = w.pts[s], [bx, by] = w.pts[s + 1], c = this.cell;
        for (let gx = Math.floor(Math.min(ax, bx) / c); gx <= Math.floor(Math.max(ax, bx) / c); gx++)
          for (let gy = Math.floor(Math.min(ay, by) / c); gy <= Math.floor(Math.max(ay, by) / c); gy++) {
            const key = gx + ',' + gy;
            if (!this.grid.has(key)) this.grid.set(key, []);
            this.grid.get(key).push([w.idx, s]);
          }
      }
  }

  project(lat, lon) { return [(lon - this.bbox[1]) * this.kx, (lat - this.bbox[0]) * M_LAT]; }
  unproject([x, y]) { return { lat: y / M_LAT + this.bbox[0], lon: x / this.kx + this.bbox[1] }; }
  contains(lat, lon) {
    const [s, w, n, e] = this.bbox;
    return lat >= s && lat <= n && lon >= w && lon <= e;
  }

  /** Các đoạn đường trong bán kính r mét; mỗi đường một kết quả gần nhất. */
  near([x, y], r) {
    const best = new Map(), c = this.cell;
    for (let gx = Math.floor((x - r) / c); gx <= Math.floor((x + r) / c); gx++)
      for (let gy = Math.floor((y - r) / c); gy <= Math.floor((y + r) / c); gy++)
        for (const [idx, s] of this.grid.get(gx + ',' + gy) ?? []) {
          const [ax, ay] = this.ways[idx].pts[s], [bx, by] = this.ways[idx].pts[s + 1];
          const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
          const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
          const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
          const old = best.get(idx);
          // Gần nhất đúng khúc cua thì hai đoạn cách đều nhau: lấy đoạn đứng trước, không phụ thuộc thứ tự ô lưới.
          if (d <= r && (!old || d < old.d - 1e-6 || (d <= old.d + 1e-6 && s < old.s)))
            best.set(idx, { idx, s, d, bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 });
        }
    return [...best.values()];
  }
}

/** Khớp GPS vào đường kiểu Viterbi trực tuyến: khoảng cách + hướng + đường có nối với đường trước không. */
export class Matcher {
  constructor(index) { this.index = index; this.reset(); }
  reset() { this.prev = []; this.last = null; }

  update({ lat, lon, accuracy = 10, speed = 0, heading = null, time }) {
    if (this.last && time - this.last > 10000) this.prev = [];
    this.last = time;
    const sigma = Math.max(6, Math.min(accuracy, 30) * 0.7);
    const useHeading = heading != null && speed > 2.5; // dưới ~9 km/h hướng GPS không tin được
    const { ways } = this.index;
    const cands = this.index.near(this.index.project(lat, lon), Math.min(60, 20 + sigma * 2)).map(c => {
      const w = ways[c.idx];
      let cost = 0.5 * (c.d / sigma) ** 2, forward = true;
      if (useHeading) {
        const diff = angleDiff(heading, c.bearing);
        forward = w.o === -1 ? false : w.o === 1 ? true : diff <= 90;
        const off = w.o ? (w.o === 1 ? diff : 180 - diff) : Math.min(diff, 180 - diff);
        cost += 0.5 * (off / 20) ** 2;
      }
      return { ...c, cost, forward };
    });
    if (!cands.length) { this.prev = []; return null; }
    if (this.prev.length) for (const c of cands) {
      let best = Infinity;
      for (const p of this.prev) {
        const links = ways[p.idx].links;
        const hop = p.idx === c.idx ? 0 : links.has(c.idx) ? 1
          : [...links].some(k => ways[k].links.has(c.idx)) ? 2.5 : 8;
        best = Math.min(best, p.cost + hop);
      }
      c.cost += best;
    }
    // Ngang điểm (đúng nút giao) thì lấy đường có số thứ tự nhỏ, để kết quả luôn như nhau.
    cands.sort((a, b) => Math.round(a.cost * 1e6) - Math.round(b.cost * 1e6) || a.idx - b.idx);
    // Quên dần quá khứ để tự thoát khi đã bám nhầm đường.
    const base = cands[0].cost;
    this.prev = cands.map(c => ({ idx: c.idx, cost: Math.min(12, (c.cost - base) * 0.8) }));
    return cands.slice(0, 5).map(c => ({ way: ways[c.idx], forward: c.forward, distance: c.d, gap: c.cost - base }));
  }
}

/** Cảnh báo khi vượt liên tục đủ lâu, tránh kêu do một mẫu GPS nhiễu. */
export class Alerter {
  constructor({ margin = 0, holdMs = 1500, repeatMs = 12000 } = {}) {
    Object.assign(this, { margin, holdMs, repeatMs });
    this.reset();
  }
  reset() { this.since = null; this.spoke = -Infinity; this.over = false; }
  /** Trả về {over, sound}. kmh/limit có thể null. */
  update(kmh, limit, time) {
    if (kmh == null || limit == null) { this.reset(); return { over: false, sound: false }; }
    // Đang báo thì phải xuống dưới ngưỡng 2 km/h mới tắt, tránh nhấp nháy.
    const threshold = limit + this.margin - (this.over ? 2 : 0);
    if (kmh <= threshold) { this.since = null; this.over = false; this.spoke = -Infinity; return { over: false, sound: false }; }
    this.since ??= time;
    if (time - this.since < this.holdMs && !this.over) return { over: false, sound: false };
    this.over = true;
    const sound = time - this.spoke >= this.repeatMs;
    if (sound) this.spoke = time;
    return { over: true, sound };
  }
}

/** Đọc data/cameras.txt do build-cameras.mjs ghi. */
export const parseCameras = text => text.split('\n').filter(Boolean).map(line => {
  const [lat, lon, stage, name, roads, h] = line.split('\t'); // h = chiều xe chạy được báo; trống = mọi chiều
  return { lat: +lat, lon: +lon, stage, name, roads: roads.split('|'), h: h ? +h : null, zone: stage === 'V' };
});

/** Báo trước camera bao nhiêu mét: cao tốc 700, đường từ 70 km/h 500, còn lại (đường phố) 300. */
export const cameraRange = (way, limit) => way.h === 'motorway' ? 700 : limit >= 70 ? 500 : 300;

/**
 * Camera và biển báo gắn với một điểm trên đường.
 * cameras: danh sách công bố (mọi hướng vào nút). marks: người dùng ghi {lat, lon, h: hướng đi, v: số trên biển hoặc 0 = camera, way, forward, roads}.
 */
export class Points {
  constructor(cameras = [], marks = []) { this.cameras = cameras; this.marks = marks; this.on = true; this.reset(); }
  reset() { this.active = this.held = this.at = this.heading = null; this.off = 0; this.told = new Map(); this.pinged = -Infinity; }

  update(way, forward, limit, kmh, heading, lat, lon, time) {
    const kx = M_LAT * Math.cos(lat * Math.PI / 180);
    const same = p => p.way === way.i || (!!way.n && p.roads.includes(way.n));
    const dist = p => Math.hypot((p.lon - lon) * kx, (p.lat - lat) * M_LAT);
    const moving = heading != null && kmh > 9; // chậm hơn thì hướng GPS không tin được
    if (moving) this.heading = heading;

    // Biển đã ghi: có hiệu lực từ chỗ ghi, theo chiều đã đi, tới 2 km sau hoặc khi rời đường.
    if (this.active) {
      const dt = time - this.at.time;
      this.active.left -= dist(this.at);
      this.off = same(this.active.mark) ? 0 : this.off + dt;
      if (this.active.left <= 0 || this.off > 5000 || dt > 60000 || !this.marks.includes(this.active.mark)) this.active = null;
    }
    this.at = { lat, lon, time };
    if (moving) {
      let hit = null, near = 40;
      for (const m of this.marks) {
        if (!m.v || !same(m) || angleDiff(m.h, heading) > 45) continue;
        const d = dist(m);
        if (d <= near) { near = d; hit = m; }
      }
      if (hit) { this.active = { mark: hit, left: 2000 }; this.off = 0; }
    }
    let sign = this.active && same(this.active.mark) ? this.active.mark.v : null;
    if (!sign) for (const m of this.marks) if (m.v && m.way === way.i && m.forward === forward) sign = m.v; // vào đường giữa chừng

    // Camera: cùng con đường, nằm phía trước, trong tầm báo.
    const range = cameraRange(way, sign ?? limit), ahead = [];
    if (this.on) for (const list of [this.cameras, this.marks]) for (const c of list) {
      if (c.v || Math.abs(c.lat - lat) > 0.01 || Math.abs(c.lon - lon) > 0.01) continue;
      const d = dist(c);
      if (d > range || !same(c)) continue;
      if (moving) {
        if (c.h != null && angleDiff(c.h, heading) > 60) continue;
        const to = (Math.atan2((c.lon - lon) * kx, (c.lat - lat) * M_LAT) * 180 / Math.PI + 360) % 360;
        if (angleDiff(to, heading) > 60) continue;
      } else if (c !== this.held) continue; // đứng chờ đèn: giữ camera đang hiện
      ahead.push({ c, d });
    }
    let near = null, fresh = null, count = 0;
    for (const a of ahead) {
      if (!near || a.d < near.d) near = a;
      const last = this.told.get(a.c);
      if (last != null && time - last <= 60000) { this.told.set(a.c, time); continue; }
      count++;
      if (!fresh || a.d < fresh.d) fresh = a;
    }
    this.held = near?.c ?? null;
    let ping = null;
    // Nhiều nút sát nhau thì gộp một lần báo, cách nhau ít nhất 8 giây.
    if (fresh && time - this.pinged >= 8000) {
      ping = { d: Math.round(fresh.d), count };
      this.pinged = time;
      for (const a of ahead) this.told.set(a.c, time);
    }
    return { sign, camera: near && { d: Math.round(near.d), name: near.c.name, zone: !!near.c.zone }, ping };
  }
}

/** Gộp tất cả: một mẫu GPS vào, trạng thái hiển thị ra. */
export class Tracker {
  constructor(index, { vehicle = 'car', margin = 0, overrides = {}, guess = 0 } = {}) {
    this.index = index; this.vehicle = vehicle; this.overrides = overrides; this.guess = guess;
    this.matcher = new Matcher(index); this.alerter = new Alerter({ margin });
    this.prevFix = null;
  }
  reset() { this.matcher.reset(); this.alerter.reset(); this.prevFix = null; }
  update(fix) {
    const { lat, lon, accuracy, time } = fix;
    if (accuracy > 60 || Number.isNaN(accuracy)) return { status: 'weak', ...this.alerter.update(null, null, time) };
    let { speed, heading } = fix;
    if (!(speed >= 0 && speed < 150)) speed = null; // vài máy trả -1 hoặc số vô lý
    const p = this.index.project(lat, lon), q = this.prevFix;
    // Một số máy không trả tốc độ/hướng: tính từ hai mẫu cách nhau ít nhất 0,9 giây (gần hơn thì số bị giật).
    const dt = q ? time - q.time : -1;
    if (!(dt > 0 && dt < 900)) {
      const next = { p, time, accuracy, speed: null, heading: null, far: false };
      // Vị trí kém chính xác (Wi-Fi) có thể nhảy vài chục mét: không suy ra tốc độ, tránh báo nhầm.
      if (dt > 0 && dt < 5000 && !(accuracy > 30 || q.accuracy > 30)) {
        const dx = p[0] - q.p[0], dy = p[1] - q.p[1], dist = Math.hypot(dx, dy);
        next.speed = dist / (dt / 1000);
        next.far = dist > 10;
        if (dist > 5) next.heading = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
      }
      this.prevFix = next;
    }
    const own = this.prevFix; // tự tính
    speed ??= own.speed;
    // Vài máy luôn báo hướng 0 hoặc hướng cũ: xe đã đi rõ ràng theo hướng khác thì tin quãng đường vừa đi.
    if (heading == null || Number.isNaN(heading) || (own.far && angleDiff(heading, own.heading) > 60)) heading = own.heading;
    const kmh = speed == null ? null : speed * 3.6;
    if (!this.index.contains(lat, lon)) {
      this.matcher.reset();
      return { status: 'outside', kmh, ...this.alerter.update(null, null, time) };
    }
    const found = this.matcher.update({ lat, lon, accuracy, speed: speed ?? 0, heading, time });
    if (!found) return { status: 'offroad', kmh, ...this.alerter.update(null, null, time) };
    const lim = c => limitFor(c.way, this.vehicle, c.forward, this.overrides);
    const { way, forward } = found[0], rule = lim(found[0]);
    const here = this.points?.update(way, forward, rule.limit, kmh, heading, lat, lon, time);
    let { limit, source } = rule;
    if (here?.sign) { limit = this.vehicle === 'moped' ? Math.min(40, here.sign) : here.sign; source = 'user'; }
    // Có đường khác gần như ngang điểm nhưng giới hạn khác (đường trên cao, đường gom...).
    const uncertain = found.slice(1).some(c => c.gap < 1 && lim(c).limit !== limit);
    const quiet = quietFor(way, source, this.vehicle, this.guess);
    return { status: 'ok', kmh, way, forward, limit, source, uncertain, quiet, camera: here?.camera ?? null, ping: here?.ping ?? null, ...this.alerter.update(kmh, quiet ? null : limit, time) };
  }
}

/**
 * Tracker chạy qua nhiều ô dữ liệu, mỗi lúc chỉ giữ một ô (hai ô khi sắp chuyển).
 * request(key) được gọi khi cần một ô; nơi gọi nạp xong thì trả lại bằng give(key, RoadIndex), hoặc null nếu không có ô đó.
 */
export class Atlas {
  constructor(request, options = {}) { this.request = request; this.options = options; this.points = options.points ?? null; this.cur = this.next = this.want = null; }
  /** Đổi {vehicle, margin, guess} giữa chừng. */
  set(options) {
    Object.assign(this.options, options);
    for (const t of [this.cur, this.next]) if (t?.tracker) {
      t.tracker.vehicle = this.options.vehicle; t.tracker.guess = this.options.guess; t.tracker.alerter.margin = this.options.margin;
    }
  }
  reset() { this.cur?.tracker?.reset(); this.points?.reset(); this.next = null; }
  get index() { return this.cur?.tracker?.index ?? null; }
  give(key, index) {
    if (this.want !== key) return;
    this.want = null;
    this.next = { key, tracker: index && new Tracker(index, this.options), n: 0 };
    if (!this.cur?.tracker) { this.cur = this.next; this.next = null; }
  }
  /** Không nạp được (mất mạng): lần sau hỏi lại. */
  fail(key) { if (this.want === key) this.want = null; }
  static inside(key, lat, lon, pad) {
    const [j, i] = key.split('_').map(Number);
    return lat >= j / TILE - pad && lat <= (j + 1) / TILE + pad && lon >= i / TILE - pad && lon <= (i + 1) / TILE + pad;
  }
  update(fix) {
    const { lat, lon } = fix, key = tileKey(lat, lon), { cur } = this;
    const stay = cur && (cur.key === key || (cur.tracker && Atlas.inside(cur.key, lat, lon, PAD / 2)));
    if (stay) this.next = this.want = null;
    else if (this.next?.key !== key && this.want !== key) { this.next = null; this.want = key; this.request(key); }
    if (!this.cur) return { status: 'loading', kmh: null, over: false, sound: false };
    if (this.next) {
      // Ô mới chạy thử vài mẫu cho bám đúng đường rồi mới thay, giữ nguyên trạng thái cảnh báo.
      const { next } = this, old = this.cur.tracker;
      if (!next.tracker) this.cur = next;
      else if (next.n >= 5 || !Atlas.inside(this.cur.key, lat, lon, PAD * 0.9)) { next.tracker.alerter = old.alerter; this.cur = next; }
      else { next.n++; next.tracker.update(fix); }
      if (this.cur === next) this.next = null;
    }
    if (this.cur.tracker) { this.cur.tracker.points = this.points; return this.cur.tracker.update(fix); } // ô chạy thử không đụng tới điểm báo
    return { status: this.cur.key === key ? 'outside' : 'loading', kmh: fix.speed >= 0 && fix.speed < 150 ? fix.speed * 3.6 : null, over: false, sound: false };
  }
}
