// Gom dữ liệu trong data/ thành gói để app Android tự tải:  node dong-goi.mjs [thư mục ra]
// danh-sach.txt: dòng đầu "1<tab>ngày dữ liệu", mỗi dòng sau "tên<tab>số byte<tab>sha256". App chỉ tải tệp có sha256 khác bản đang có.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeRoads, RoadIndex, parseCameras } from './core.js';

const data = fileURLToPath(new URL('./data/', import.meta.url));
export function manifest() {
  const info = JSON.parse(readFileSync(join(data, 'info.json'), 'utf8')), files = readdirSync(data).filter(f => /^\d+_\d+\.bin$/.test(f)).sort();
  files.push('cameras.txt');
  return { files, text: `1\t${info.osmDate.slice(0, 10)}\n` + files.map(f => { const b = readFileSync(join(data, f)); return `${f}\t${b.length}\t${createHash('sha256').update(b).digest('hex')}\n`; }).join('') };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ?? 'goi-cap-nhat', { files, text } = manifest();
  // Chặn gói hỏng: dữ liệu tải về bị cụt thì thà giữ bản cũ.
  const ways = files.filter(f => f.endsWith('.bin')).reduce((n, f) => n + new RoadIndex(decodeRoads(readFileSync(join(data, f)))).ways.length, 0), cams = parseCameras(readFileSync(join(data, 'cameras.txt'), 'utf8')).length;
  if (!(files.length >= 100 && ways >= 560000 && cams >= 450)) throw new Error(`Dữ liệu thiếu: ${files.length} tệp, ${ways} đoạn, ${cams} camera`);
  mkdirSync(out, { recursive: true });
  for (const f of files) copyFileSync(join(data, f), join(out, f));
  writeFileSync(join(out, 'danh-sach.txt'), text);
  // Máy bị khoá mã kích hoạt: dòng đầu "1", mỗi dòng một mã máy (công cụ cap-ma tạo). Sai định dạng thì dừng, đừng lỡ mở khoá cho ai.
  const lock = existsSync('may-bi-khoa.txt') ? readFileSync('may-bi-khoa.txt', 'utf8').replace(/\r/g, '').trim() : '1';
  if (!/^1(\n[A-Z2-7]{16})*$/.test(lock)) throw new Error('may-bi-khoa.txt không đúng định dạng');
  writeFileSync(join(out, 'may-bi-khoa.txt'), lock + '\n');
  if (!existsSync(join(out, 'index.html'))) writeFileSync(join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Dữ liệu cảnh báo tốc độ</title><p>Dữ liệu đường © những người đóng góp <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, giấy phép ODbL.</p>\n');
  console.log(`${files.length} tệp, ${ways} đoạn, ${cams} camera → ${out}`);
  // Bản cài mới, nếu có trong kho: chỉ đăng khi tệp APK đúng với ban-moi.txt. Thiếu hoặc lệch thì vẫn đăng dữ liệu.
  const apk = 'canh-bao-toc-do.apk', note = 'ban-moi.txt';
  if (existsSync(apk) && existsSync(note)) {
    const b = readFileSync(apk), f = readFileSync(note, 'utf8').split('\n')[0].trim().split('\t');
    if (+f[3] === b.length && f[4] === createHash('sha256').update(b).digest('hex')) { for (const x of [apk, note]) copyFileSync(x, join(out, x)); console.log('Kèm bản app ' + f[2]); }
    else console.log('BỎ QUA bản app: canh-bao-toc-do.apk không khớp ban-moi.txt, hãy tải lên lại cả hai tệp');
  } else console.log('Kho chưa có bản app để báo');
}
