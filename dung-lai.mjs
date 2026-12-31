// Để đăng app hoặc khoá máy mà không phải tải lại cả bản đồ:
//   node dung-lai.mjs <địa chỉ trang>    lấy dữ liệu đang đăng về data/ nếu các tệp tạo ra nó chưa đổi
//   node dung-lai.mjs ghi <thư mục gói>  ghi nguon.txt = dấu của các tệp đó, để lần sau so
// Không dùng lại được (tệp nguồn đã đổi, trang lỗi, tệp tải về sai sha256) thì chỉ báo lý do; quy trình sẽ tạo dữ liệu từ đầu.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const sha = b => createHash('sha256').update(b).digest('hex');
const workflow = '.github/workflows/cap-nhat-du-lieu.yml';
function mark() {
  const files = ['build-data.mjs', 'build-cameras.mjs', 'core.js', ...readdirSync('.').filter(f => /^camera-.*\.txt$/.test(f)).sort()];
  const area = readFileSync(workflow, 'utf8').split(/\r?\n/).filter(l => l.includes('build-data.mjs')).join('\n').trim(); // đổi vùng bản đồ cũng phải làm lại
  return sha([area, ...files.map(f => f + '\n' + readFileSync(f, 'utf8').replace(/\r/g, ''))].join('\n'));
}
async function get(url) {
  for (let i = 0; ; i++) try {
    const r = await fetch(`${url}?x=${Date.now()}`, { signal: AbortSignal.timeout(30000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return Buffer.from(await r.arrayBuffer());
  } catch (e) { if (i === 2) throw e; await new Promise(z => setTimeout(z, 2000)); }
}
async function reuse(site) {
  const old = await get(site + '/nguon.txt');
  if (!old) return 'trang chưa có nguon.txt';
  if (old.toString().trim() !== mark()) return 'tệp tạo dữ liệu đã đổi';
  const [first, ...rows] = (await get(site + '/danh-sach.txt'))?.toString().trim().split('\n').map(l => l.split('\t')) ?? [];
  if (first?.[0] !== '1' || !/^\d{4}-\d\d-\d\d$/.test(first[1]) || !rows.length) return 'danh-sach.txt không đúng';
  const got = [];
  for (let i = 0; i < rows.length; i += 8) got.push(...await Promise.all(rows.slice(i, i + 8).map(async ([name, , want]) => {
    if (!/^(\d+_\d+\.bin|cameras\.txt)$/.test(name)) throw new Error('tên tệp lạ: ' + name);
    const b = await get(`${site}/${name}`); if (!b || sha(b) !== want) throw new Error('tệp trên trang không khớp: ' + name);
    return [name, b];
  })));
  mkdirSync('data', { recursive: true });
  for (const [name, b] of got) writeFileSync(join('data', name), b);
  writeFileSync('data/info.json', JSON.stringify({ osmDate: first[1] }));
  console.log(`Dùng lại ${got.length} tệp dữ liệu ngày ${first[1]}`);
}
if (process.argv[2] === 'ghi') writeFileSync(join(process.argv[3], 'nguon.txt'), mark() + '\n');
else {
  const why = await reuse(process.argv[2]).catch(e => e.message);
  if (why) console.log('Tạo lại dữ liệu từ đầu: ' + why);
  else if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'dung-lai=co\n');
}
