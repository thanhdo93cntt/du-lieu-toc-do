// Gắn danh sách camera (camera-*.txt) vào đường OpenStreetMap, ghi data/cameras.txt cho app web và app Android.
//   node build-cameras.mjs [thư mục dữ liệu OSM mà build-data.mjs đã tải]
// Mỗi dòng ra: vĩ độ, kinh độ, loại, tên, các đường có camera (cách nhau bằng |), chiều xe chạy được báo (độ, trống = mọi chiều).
// Loại: A = danh sách đang dùng 4/2026, B = đợt dự kiến 7/2026, C = camera tốc độ người dùng OpenStreetMap ghi, V = đầu một đoạn có camera mà danh sách không ghi rõ chỗ đặt.
// Chỉ ghi khi hai đường trong tên thật sự gặp nhau, hoặc có mốc tra được trên bản đồ. Không chắc thì bỏ và in ra.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = process.argv[2] ?? join(tmpdir(), 'osm-duong');
const KY = 111320, KX = 103950, CENTER = [21.025, 105.835];
const BOX = [20.85, 105.45, 21.32, 106.0]; // Hà Nội, để không khớp nhầm phố trùng tên ở tỉnh khác
const inBox = (y, x) => y > BOX[0] && y < BOX[2] && x > BOX[1] && x < BOX[3], cell = (y, x) => Math.floor(y * 100) + '_' + Math.floor(x * 100);

const fold = s => s.normalize('NFC').toLowerCase()
  .replace(/òa/g, 'oà').replace(/óa/g, 'oá').replace(/ủy/g, 'uỷ').replace(/úy/g, 'uý').replace(/ùy/g, 'uỳ').replace(/ụy/g, 'uỵ')
  .replace(/(?<![\p{L}\d])(ql|đt|đ|tl)\.?\s*(\d+[a-z]?)(?![\p{L}\d])/gu, (_, k, n) => (k === 'ql' ? 'quốc lộ ' : 'tỉnh ') + n)
  .replace(/^(đường tỉnh|đường|phố|đại lộ|đl)\s+(?=\S)/, '').replace(/[-–]/g, ' ').replace(/\s+/g, ' ').trim();
// Tên trong danh sách khác tên trên bản đồ
const ALIAS = { 'yecxanh': 'yec xanh', 'phạm tấn tài': 'phạm tuấn tài', 'dốc vạn kiếp': 'vạn kiếp', 'nghiêm xuân nham': 'nguyễn xuân nham', 'nguyễn bặc kéo dài': 'nguyễn bặc', 'hồ hố mẻ': 'ngõ hồ hố mẻ', 'ngã 3 tôn thất tùng': 'tôn thất tùng', 'xã đàn mới': 'xã đàn', 'bưởi': 'bưởi', 'láng': 'láng', 'vành đai 3': 'cao tốc vành đai 3 tp. hà nội', 'phan chu trinh': 'phan chu trinh',
  'thăng long': 'thăng long', '419': 'tỉnh 419', '420': 'tỉnh 420', '70': 'tỉnh 70', '23b': 'tỉnh 23b', '35': 'tỉnh 35', '242': 'tỉnh 72', 'đê nguyễn khoái': 'nguyễn khoái' };
// Đại lộ Thăng Long: số km đo dọc làn cao tốc từ mốc Km13+400 (cầu vượt Song Phương). Đo như vậy, đầu tuyến ra 2,05 (lý trình ghi 1+800) và cuối tuyến ra 30,98 (ghi 31+064).
const DLTL = 'Đại lộ Thăng Long (Láng - Hoà Lạc)', dl = (lat, lon) => [DLTL, lat, lon, [DLTL]];
// Vị trí chỉ ghi tên địa điểm: nút giao tương ứng, hoặc [đường, vĩ độ, kinh độ của địa điểm trên OpenStreetMap]
const PLACE = {
  A75: ['Kim Mã', 21.0313, 105.8161], A79: ['Âu Cơ', 21.0762, 105.8222], A101: 'Khâm Thiên - Tôn Đức Thắng', A107: ['Giải Phóng', 20.9804, 105.8417],
  A126: 'Hoàng Cầu - Vành đai 1', A133: 'Chùa Bộc - Ngõ 12 Phố Chùa Bộc', A141: 'Cổ Linh - Đàm Quang Trung', A142: 'Đàm Quang Trung - Đạc Tư Đình', A144: ['Cổ Linh', 21.01816, 105.91616], A145: ['Đàm Quang Trung', 21.02992, 105.89905],
  A149: 'An Dương Vương - Cầu Nhật Tân', B192: 'An Dương Vương - Cầu Nhật Tân', A153: 'Cầu Giấy - Đường Láng', A157: 'Tây Sơn - Trường Chinh', A182: ['Phạm Hùng', 21.00678, 105.79066],
  B52: ['Nguyễn Đức Thuận', 21.01342, 105.94887], B1: ['Trần Đại Nghĩa', 21.00619, 105.84731], B58: ['Nguyễn Văn Linh', 21.02889, 105.91833], B70: ['Lê Trọng Tấn', 20.96768, 105.75546],
  B131: 'Giải Phóng - Đỗ Mười', B133: ['Cầu Lủ', 20.98021, 105.81916], B135: ['Cầu Bắc Linh Đàm', 20.96625, 105.82246], B200: ['Cầu Tó', 20.95624, 105.8096],
  B211: ['Cầu Khương Đình', 20.99284, 105.81409], B221: ['Đường Láng', 21.02673, 105.79827], B241: ['Minh Khai', 20.99729, 105.86715],
  B243: ['Tôn Thất Tùng', 21.00286, 105.82986], B248: dl(21.0082, 105.7564), B256: dl(20.98792, 105.53638), B262: dl(21.00551, 105.68593),
  B250: dl(21.00817, 105.70381), B251: dl(21.00408, 105.67827), B252: dl(21.00345, 105.6706), B253: dl(21.00127, 105.61642), B254: dl(20.99872, 105.59717), B257: dl(20.99277, 105.5853),
  B258: dl(20.99838, 105.59649), B259: dl(21.00101, 105.60922), B260: dl(21.00305, 105.63701), B261: dl(21.00282, 105.66293), B263: dl(21.01078, 105.72369),
  B249: dl(21.0105, 105.7407), // đường sắt Bắc Hồng - Văn Điển cắt đại lộ
  // QL32: đo từ Km35+950 (nút đường 419), khớp Phụng Thượng và Ngọc Tảo; phía đông đo từ mốc Km22+100, khớp Lai Xá
  B184: ['QL32', 21.0915, 105.58441], B185: ['QL32', 21.08736, 105.60083], B187: ['QL32', 21.10349, 105.54943], B197: ['QL32', 21.09618, 105.57127], B108: ['QL32', 21.05802, 105.72712], B186: ['QL32', 21.06469, 105.71735],
  // QL5 đo từ Cầu Chui, khớp đúng hai ngã tư này
  B136: 'Nguyễn Văn Linh - Phố Sài Đồng', B137: 'Nguyễn Văn Linh - Thạch Bàn', B78: ['Tô Hiệu', 20.9629, 105.77336],
  // Trạm soát vé: giữa hai điểm dừng Km10+010 và Km10+230. Km 11+005: chỗ biển 90 xuống 60 trên bản đồ
  B274: ['Võ Văn Kiệt', 21.20245, 105.77971], B275: ['Võ Văn Kiệt', 21.20493, 105.77985], B270: ['Võ Nguyên Giáp', 21.20759, 105.82204, ['Đường Võ Nguyên Giáp']],
  // Hà Đông, An Khánh: đường đã đổi tên. Lê Trọng Tấn cũ = Lê Trọng Tấn + Dương Nội + Hoàng Tùng; Tố Hữu kéo dài = Nguyễn Thanh Bình.
  B76: ['Dương Nội', 20.96866, 105.75318, ['Đường Dương Nội', 'Phố Nguyễn Thanh Bình', 'Đường Lê Trọng Tấn', 'Phố Nguyễn Trác', 'Vòng xuyến La Khê']], B69: ['Dương Nội', 20.99332, 105.7357], B107: ['Hoàng Tùng', 21.00553, 105.73209],
  B82: ['Dương Nội', 20.98672, 105.7388], // cổng số 3 Geleximco = nút Đường 70 mới; đo km3+970 từ Quang Trung lệch 70 m
  B210: ['Dương Nội', 20.98187, 105.7425], // ba cổng Geleximco trên trục này: nút cạnh tòa ICID (cổng 1), nút giữa, nút Đường 70 mới (cổng 3); người dùng xác nhận có camera
  B81: ['Nguyễn Trác', 20.96286, 105.74825], // cổng Đại học Phenikaa, nút có đèn tín hiệu; người dùng xác nhận
  B77: ['Dương Nội', 20.97832, 105.74633], // làng La Cả = La Nội + Ỷ La, nút có đèn tín hiệu
  // Trục phía Nam: đo từ nút Văn Khê, cả ba rơi vào nút giao (lệch dưới 35 m)
  B86: ['trục phía Nam', 20.93929, 105.78387], B87: ['trục phía Nam', 20.93571, 105.78348], B88: ['trục phía Nam', 20.92849, 105.78362],
  // Tên cũ hoặc tên dân gian: Biến Thế = QL3 × Cao Lỗ × 23B; đường 6 cây = Bắc Thăng Long - Vực Dê (Đường 6); ngõ 15 Ngọc Hồi = Bùi Huy Đáp;
  // Sủi = Ỷ Lan × QL17; đường 100 = Mê Linh; Ngạch = ngã tư Gạch; đường 70 = Tây Mỗ; liên tỉnh Hưng Yên = Giáp Hải; Đông Dư - Trâu Quỳ = Lý Thánh Tông
  A81: ['Âu Cơ', 21.06295, 105.83222], // giữa số nhà 120 và 128
  B32: ['Cao Lỗ', 21.14147, 105.84485], B35: ['Trường Sa', 21.12259, 105.83695], B234: ['Trường Sa', 21.12259, 105.83695], B38: ['QL3', 21.12213, 105.84483],
  B37: ['Bắc Thăng Long - Hải Bối', 21.11825, 105.80174], B40: ['Võ Văn Kiệt', 21.12535, 105.78122], B54: ['Nguyễn Đức Thuận', 21.02093, 105.93812], B55: ['Lý Thánh Tông', 20.99122, 105.92196],
  B56: ['Đa Tốn', 20.98401, 105.92511], B57: ['Ỷ Lan', 21.01948, 105.96514], B141: ['Nguyễn Văn Linh', 21.03673, 105.89978], B156: ['Mê Linh', 21.16825, 105.74136], B159: ['Mê Linh', 21.16895, 105.7625],
  B179: ['Tây Mỗ', 21.00621, 105.74887], B182: ['QL32', 21.10692, 105.53822], B193: ['ĐT.419', 21.02934, 105.59755], B194: ['ĐT.419', 21.04671, 105.58472],
  B202: ['Đường Ngọc Hồi', 20.96095, 105.84225], B206: ['Trần Thủ Độ', 20.9614, 105.84582], B222: ['Văn Khê', 20.95316, 105.78185], B245: ['Nghiêm Xuân Yêm', 20.97233, 105.82056],
  A60: ['Hoàng Diệu', 21.0361, 105.8398], A128: ['Nguyễn Lương Bằng', 21.01556, 105.82679], A169: ['Xuân Thủy', 21.03648, 105.78523], A192: ['Phạm Văn Đồng', 21.06664, 105.7878],
  B28: ['QL6', 20.92366, 105.70171], B29: ['QL6', 20.92403, 105.70516], B33: ['QL3', 21.1768, 105.84702], B79: ['Nguyễn Văn Lộc', 20.98398, 105.78544], B105: ['QL32', 21.06989, 105.70774],
  B106: ['ĐT.422', 21.04723, 105.70403], B128: ['Đinh Tiên Hoàng', 21.03188, 105.85196], B143: 'Ngô Gia Tự - Vũ Đức Thận', B153: ['Nguyễn Văn Cừ', 21.03968, 105.86587],
  B189: ['QL2', 21.2194, 105.77343], B191: ['QL3', 21.2096, 105.8487], B198: ['ĐT.419', 21.08734, 105.5648], B201: ['Đường Ngọc Hồi', 20.95727, 105.84263], B216: ['Lê Trọng Tấn', 20.98707, 105.83579],
  B223: 'Kim Giang - Ngõ 460 Đường Khương Đình', B235: 'Trương Công Giai - Ngõ 45 Phố Trần Thái Tông', B246: ['Nghiêm Xuân Yêm', 20.97271, 105.82046],
};
// Chiều xe chạy ghi trong danh sách (hướng gần đúng, sẽ lấy theo hướng thật của đường). Vị trí khác không ghi chiều thì báo mọi chiều đi tới nút.
const DIR = { B250: 270, B252: 270, B253: 270, B254: 270, B256: 90, B257: 90, B258: 90, B259: 90, B260: 90, B261: 90, B262: 90, B263: 90, B270: 290, B274: 0, B275: 180 };
// Danh sách chỉ ghi "trên cầu", "trong đoạn 60 km/h": báo một lần khi sắp vào đoạn đó. [các vị trí, tên, vĩ độ, kinh độ, chiều, đường]
const RING = 'Đường cao tốc Vành đai 3 TP. Hà Nội', ZONES = [
  [['B265', 'B266', 'B267', 'B268'], 'trên cầu Thanh Trì', 20.98345, 105.89279, 40, ['Cầu Thanh Trì', RING, 'Quốc lộ 1']],
  [['B265', 'B266', 'B267', 'B268'], 'trên cầu Thanh Trì', 21.00492, 105.91169, 220, ['Cầu Thanh Trì', 'Quốc lộ 1']],
  [['B273', 'B276'], 'trên cầu Thăng Long', 21.08361, 105.78779, 355, ['Cầu Thăng Long', RING]],
  [['B273', 'B276'], 'trên cầu Thăng Long', 21.11285, 105.78554, 175, ['Cầu Thăng Long', 'Đường Võ Văn Kiệt']],
  [['B269', 'B271', 'B272'], 'đoạn 60 km/h gần sân bay Nội Bài', 21.21492, 105.79515, 105, ['Đường Võ Nguyên Giáp']],
  [['B73'], 'trên Tố Hữu, khu Mộ Lao', 20.98887, 105.78083, 236, ['Phố Tố Hữu']],
  [['B73'], 'trên Tố Hữu, khu Mộ Lao', 20.98693, 105.77805, 56, ['Phố Tố Hữu']],
  [['B75'], 'Tố Hữu cũ (Nguyễn Thanh Bình), khu Dương Nội', 20.98023, 105.76697, 236, ['Phố Nguyễn Thanh Bình']],
  [['B75'], 'Tố Hữu cũ (Nguyễn Thanh Bình), khu Dương Nội', 20.97589, 105.76145, 56, ['Phố Nguyễn Thanh Bình']],
  [['B12'], 'trên Văn Tiến Dũng, gần UBND quận Bắc Từ Liêm cũ', 21.04847, 105.74898, 15, ['Đường Văn Tiến Dũng']],
  [['B12'], 'trên Văn Tiến Dũng, gần UBND quận Bắc Từ Liêm cũ', 21.04948, 105.74902, 195, ['Đường Văn Tiến Dũng']],
  [['B67'], 'trên đường Yên Nghĩa, gần Quang Trung', 20.94424, 105.73834, 20, ['Đường Yên Nghĩa']],
  [['B67'], 'trên đường Yên Nghĩa, gần Quang Trung', 20.94883, 105.73934, 180, ['Đường Yên Nghĩa']],
  [['B83'], 'trên QL21B (Ba La - Xốm), khu The Verta', 20.95028, 105.7571, 180, ['Phố Ba La', 'Phố Xốm']],
  [['B83'], 'trên QL21B (Ba La - Xốm), khu The Verta', 20.94418, 105.75677, 0, ['Phố Ba La', 'Phố Xốm']],
  [['B146'], 'trên Hoàng Như Tiếp, gần phố Hoàng Minh Đạo', 21.04112, 105.87708, 140, ['Phố Hoàng Như Tiếp']],
  [['B146'], 'trên Hoàng Như Tiếp, gần phố Hoàng Minh Đạo', 21.03901, 105.87933, 320, ['Phố Hoàng Như Tiếp']],
  [['B161'], 'trên đường 23B, khu hành chính Mê Linh', 21.18392, 105.72459, 315, ['Đường 23B']],
  [['B161'], 'trên đường 23B, khu hành chính Mê Linh', 21.1868, 105.72135, 135, ['Đường 23B']],
  [['B181'], 'trên QL32, xã Tam Hiệp', 21.085, 105.6236, 90, ['Quốc lộ 32']],
  [['B181'], 'trên QL32, xã Tam Hiệp', 21.08549, 105.62764, 270, ['Quốc lộ 32']],
  [['B239'], 'trên Nguyễn Chánh, khu Nam Trung Yên', 21.01915, 105.78655, 140, ['Phố Nguyễn Chánh']],
  [['B239'], 'trên Nguyễn Chánh, khu Nam Trung Yên', 21.01806, 105.78743, 320, ['Phố Nguyễn Chánh']],
  // Danh sách chỉ ghi tên phố (nút đi bộ, số ngõ): báo từ đầu phố
  [['A59'], 'trên phố Quán Thánh (nút đi bộ)', 21.04279, 105.83875, 90, ['Phố Quán Thánh']],
  [['A59'], 'trên phố Quán Thánh (nút đi bộ)', 21.04096, 105.84487, 270, ['Phố Quán Thánh']],
  [['B121'], 'trên phố Đinh Tiên Hoàng (nút đi bộ)', 21.02771, 105.85363, 0, ['Phố Đinh Tiên Hoàng']],
  [['B122'], 'trên phố Hàng Trống (nút đi bộ)', 21.03034, 105.84982, 150, ['Phố Hàng Trống']],
  [['B122'], 'trên phố Hàng Trống (nút đi bộ)', 21.02899, 105.85069, 330, ['Phố Hàng Trống']],
  [['B49'], 'trên Tôn Thất Tùng, ngõ 10', 21.00106, 105.82917, 20, ['Phố Tôn Thất Tùng']],
  [['B49'], 'trên Tôn Thất Tùng, ngõ 10', 21.00412, 105.83033, 200, ['Phố Tôn Thất Tùng']],
  [['B80'], 'trên Văn Khê, khu đô thị Phú Lương', 20.9536, 105.776, 275, ['Phố Văn Khê']],
  [['B80'], 'trên Văn Khê, khu đô thị Phú Lương', 20.95445, 105.7725, 125, ['Phố Văn Khê']],
];
// Phố trùng tên trong Hà Nội: chọn nút gần Hà Đông thay vì gần trung tâm
const HA_DONG = new Set(['A175', 'A176', 'A177', 'B59', 'B60', 'B61', 'B62', 'B63', 'B64', 'B65', 'B66']);

// Điểm ngoài Hà Nội có sẵn toạ độ: chỉ cần các đường ở gần, để riêng cho khỏi lẫn với phố trùng tên trong Hà Nội
const spots = readdirSync('.').filter(f => /^camera-.*\.txt$/.test(f)).flatMap(f => [...readFileSync(f, 'utf8').matchAll(/@([\d.]+),([\d.]+)/g)].map(m => [+m[1], +m[2]]));
for (const f of readdirSync(dir)) if (/^camera_.*\.json$/.test(f)) for (const n of JSON.parse(readFileSync(join(dir, f), 'utf8')).elements) spots.push([n.lat, n.lon]);
const cells = new Set(spots.filter(([y, x]) => !inBox(y, x)).flatMap(([y, x]) => [-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => cell(y + i * .01, x + j * .01)))));
const all = [], outer = [], roads = new Map(), seen = new Set();
for (const f of readdirSync(dir)) if (/^\d.*\.json$/.test(f))
  for (const w of JSON.parse(readFileSync(join(dir, f), 'utf8')).elements) {
    const t = w.tags, g = (w.geometry ?? []).filter(Boolean);
    if (seen.has(w.id) || g.length < 2) continue;
    const home = g.some(p => inBox(p.lat, p.lon)), out = !home && w.tags && g.some((p, i) => cells.has(cell(p.lat, p.lon)) || (i && cells.has(cell((p.lat + g[i - 1].lat) / 2, (p.lon + g[i - 1].lon) / 2))));
    if (!home && !out) continue;
    seen.add(w.id);
    const p = g.map(q => [q.lat * KY, q.lon * KX]), way = { n: t.name, p, own: !/^(ngõ|ngách|hẻm|ngo)\s/i.test(t.name ?? '') && !/^motorway/.test(t.highway) && !(t.bridge && t.bridge !== 'no') && !(t.tunnel && t.tunnel !== 'no') };
    if (!home) { outer.push(way); continue; }
    all.push(way);
    for (const k of new Set([t.name, t.alt_name, t.old_name, ...(t.ref ?? '').split(';')].filter(Boolean).map(fold))) {
      if (!roads.has(k)) roads.set(k, []);
      roads.get(k).push(way);
    }
  }
const off = (p, w) => snap(p, w)[0];
/** [khoảng cách, y, x] của điểm gần nhất trên đường. */
const snap = (p, w) => {
  let best = [Infinity];
  for (let i = 1; i < w.p.length; i++) {
    const [a, b] = [w.p[i - 1], w.p[i]], dy = b[0] - a[0], dx = b[1] - a[1], l = dy * dy + dx * dx;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dy + (p[1] - a[1]) * dx) / l)) : 0;
    const y = a[0] + t * dy, x = a[1] + t * dx, d = Math.hypot(p[0] - y, p[1] - x);
    if (d < best[0]) best = [d, y, x];
  }
  return best;
};
const find = s => { const k = fold(s); return roads.get(ALIAS[k] ?? k); };
const boxOf = w => (w.box ??= [Math.min(...w.p.map(q => q[0])), Math.min(...w.p.map(q => q[1])), Math.max(...w.p.map(q => q[0])), Math.max(...w.p.map(q => q[1]))]);
/** Các điểm hai đường gặp nhau (cách nhau không quá max mét). */
function meet(A, B, max) {
  const hits = [];
  for (const [P, Q] of [[A, B], [B, A]]) for (const w of P) for (const v of w.p) for (const q of Q) {
    const [y0, x0, y1, x1] = boxOf(q);
    if (v[0] < y0 - max || v[0] > y1 + max || v[1] < x0 - max || v[1] > x1 + max) continue;
    const d = off(v, q);
    if (d <= max) hits.push([...v, d]);
  }
  const groups = [];
  for (const h of hits.sort((a, b) => a[2] - b[2])) {
    const g = groups.find(g => Math.hypot(g[0][0] - h[0], g[0][1] - h[1]) < 180);
    if (!g) groups.push([h]); else if (h[2] <= g[0][2] + 5) g.push(h);
  }
  return groups.map(g => [g.reduce((s, h) => s + h[0], 0) / g.length, g.reduce((s, h) => s + h[1], 0) / g.length]);
}

/** Hướng thật của đường tại p, chọn chiều gần với hint. */
function heading(p, ways, hint) {
  let best = [Infinity, hint];
  for (const w of ways) for (let i = 1; i < w.p.length; i++) {
    const [a, b] = [w.p[i - 1], w.p[i]], d = snap(p, { p: [a, b] })[0];
    if (d < best[0] && (a[0] !== b[0] || a[1] !== b[1])) best = [d, (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI + 360) % 360];
  }
  const gap = Math.abs((best[1] - hint + 540) % 360 - 180), h = Math.round(gap > 90 ? (best[1] + 180) % 360 : best[1]);
  if (Math.min(gap, 180 - gap) > 45) throw new Error('Chiều đường không khớp: ' + p + ' ' + best[1] + ' / ' + hint);
  return h;
}
const out = [], dropped = [], zoned = new Set(ZONES.flatMap(z => z[0])),
  MOVED = new Set(['B164']); // Lê Quang Đạo - ĐL Thăng Long: thật ra là hai ngã tư, ghi lại trong camera-nguoi-dung.txt
for (const file of readdirSync('.').filter(f => /^camera-.*\.txt$/.test(f)).sort())
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([ABCV]\d+) (.+)$/.exec(line.trim());
    if (!m || (file === 'camera-ha-noi.txt' && (zoned.has(m[1]) || MOVED.has(m[1])))) continue;
    const [, id, name] = m, place = file === 'camera-ha-noi.txt' ? PLACE[id] : undefined, at = /@([\d.]+),([\d.]+)(?: h(\d+))?(?: \[(.+)\])?$/.exec(name);
    let point = null, on = [];
    if (at) { // danh sách có sẵn toạ độ: "tên @vĩ,kinh h<chiều xe chạy> [đường|đường]", hai phần sau không bắt buộc
      point = [+at[1] * KY, +at[2] * KX]; on = [];
    } else if (Array.isArray(place)) {
      const p = [place[1] * KY, place[2] * KX], near = (find(place[0]) ?? []).map(w => snap(p, w)).sort((a, b) => a[0] - b[0])[0];
      if (near && near[0] < 350) { point = near.slice(1); on = find(place[0]); }
    } else {
      const parts = (place ?? name).replace(/\(.*?\)/g, '').split(/\s+-\s+/).map(find).filter(Boolean), ref = HA_DONG.has(id) ? [20.965, 105.775] : CENTER;
      for (const max of [15, 45, 80, 130]) {
        const met = [];
        for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (parts[i] !== parts[j]) met.push(...meet(parts[i], parts[j], max));
        if (!met.length) continue;
        if (max > 45) console.log(`(hai đường cách nhau ${max === 80 ? '45-80' : '80-130'} m: ${id} ${name})`);
        point = met.sort((a, b) => Math.hypot(a[0] - ref[0] * KY, a[1] - ref[1] * KX) - Math.hypot(b[0] - ref[0] * KY, b[1] - ref[1] * KX))[0];
        on = parts.flat(); break;
      }
    }
    if (!point) { dropped.push(`${id} ${name}`); continue; }
    // Đường nêu trong tên, cộng các nhánh khác cùng đổ về nút (phố đổi tên ngay tại nút). Không tính ngõ, cầu vượt, hầm, cao tốc.
    const names = at?.[4] ? at[4].split('|') : Array.isArray(place) && place[3] ? place[3] : [...new Set([...on.filter(w => w.n && off(point, w) < 150), ...(at && !inBox(+at[1], +at[2]) ? outer.filter(w => !/^Cầu vượt/.test(w.n)) : all).filter(w => w.n && (w.own || at) && off(point, w) < 35)].map(w => w.n))];
    if (!names.length) { dropped.push(`${id} ${name} (đường không tên)`); continue; }
    out.push([(point[0] / KY).toFixed(5), (point[1] / KX).toFixed(5), id[0] === 'B' || id[0] === 'V' ? id[0] : 'A', name.replace(/\s*@.*$/, ''), names.join('|'), file === 'camera-ha-noi.txt' && DIR[id] != null ? heading(point, on, DIR[id]) : at?.[3] ?? ''].join('\t'));
  }
for (const [, name, lat, lon, h, on] of ZONES) out.push([lat.toFixed(5), lon.toFixed(5), 'V', name, on.join('|'), h].join('\t'));
// Camera tốc độ trên OpenStreetMap, trừ chỗ đã có trong danh sách
const listed = out.map(l => l.split('\t')).map(f => [f[0] * KY, f[1] * KX]);
for (const f of readdirSync(dir)) if (/^camera_.*\.json$/.test(f))
  for (const n of JSON.parse(readFileSync(join(dir, f), 'utf8')).elements) {
    const p = [n.lat * KY, n.lon * KX], names = [...new Set((inBox(n.lat, n.lon) ? all : outer).filter(w => w.n && off(p, w) < 25).map(w => w.n))];
    if (!names.length || listed.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 100)) continue;
    listed.push(p); out.push([n.lat.toFixed(5), n.lon.toFixed(5), 'C', 'Camera tốc độ trên ' + names[0], names.join('|'), ''].join('\t'));
  }
writeFileSync('data/cameras.txt', out.join('\n') + '\n');
const n = k => out.filter(l => l.split('\t')[2] === k).length;
console.log(`Gắn được ${out.length} vị trí: ${n('A')} đang dùng, ${n('B')} dự kiến, ${n('C')} từ OpenStreetMap, ${n('V')} đầu đoạn (gộp ${zoned.size} vị trí). Bỏ ${dropped.length} vị trí không xác định được:\n${dropped.join('\n')}`);
