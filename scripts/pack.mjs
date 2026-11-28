// 零依赖跨平台 Skill 校验与标准 ZIP 打包工具（使用正斜杠与 Deflate 压缩，兼容 Windows/macOS/Linux）
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { SKILL_ROOT } from './core.mjs';

const SKILL_DIR_NAME = path.basename(SKILL_ROOT);
const DEFAULT_OUT_ZIP = path.resolve(SKILL_ROOT, '..', `${SKILL_DIR_NAME}-skill.zip`);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(mtime) {
  const d = mtime instanceof Date ? mtime : new Date();
  const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, d.getFullYear()) - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * 构建纯标准 PKZIP 归档缓冲区。
 */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const rawBuf = ent.data;
    const compBuf = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compBuf.length < rawBuf.length;
    const dataBuf = useDeflate ? compBuf : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);
    const { dosTime, dosDate } = toDosTimeDate(ent.mtime);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 文件名标识
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const localChunk = Buffer.concat([lfh, nameBuf, dataBuf]);
    localParts.push(localChunk);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(Buffer.concat([cdh, nameBuf]));
    offset += localChunk.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function collectFiles(rootDir) {
  const out = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name.endsWith('.tmp')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else {
        out.push(full);
      }
    }
  };
  walk(rootDir);
  return out;
}

function validateSkillPackage(files) {
  const skillMd = path.join(SKILL_ROOT, 'SKILL.md');
  if (!fs.existsSync(skillMd)) throw new Error('Missing SKILL.md');
  const mdText = fs.readFileSync(skillMd, 'utf8');
  if (!/^---\s*\nname:\s*antigravity-prompt-optimizer\b/m.test(mdText)) {
    throw new Error('SKILL.md frontmatter missing valid name: antigravity-prompt-optimizer');
  }
  const secretLeakRe = /(?:sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,})/;
  for (const fp of files) {
    if (/\.(c?js|mjs)$/.test(fp)) {
      execFileSync(process.execPath, ['--check', fp], { stdio: 'pipe' });
    }
    const txt = fs.readFileSync(fp, 'utf8');
    if (secretLeakRe.test(txt)) {
      throw new Error(`Potential hardcoded API key detected in ${path.relative(SKILL_ROOT, fp)}`);
    }
  }
}

function main() {
  const outArg = process.argv[2] && !process.argv[2].startsWith('-') ? path.resolve(process.argv[2]) : DEFAULT_OUT_ZIP;
  const files = collectFiles(SKILL_ROOT);
  validateSkillPackage(files);

  const entries = files.map((fp) => {
    const rel = path.relative(SKILL_ROOT, fp).replace(/\\/g, '/');
    const stat = fs.statSync(fp);
    return {
      name: `${SKILL_DIR_NAME}/${rel}`,
      data: fs.readFileSync(fp),
      mtime: stat.mtime,
    };
  });

  const zipBuf = buildZipBuffer(entries);
  fs.mkdirSync(path.dirname(outArg), { recursive: true });
  fs.writeFileSync(outArg, zipBuf);

  const rawBytes = entries.reduce((acc, e) => acc + e.data.length, 0);
  console.log(JSON.stringify({
    ok: true,
    outputZip: outArg,
    fileCount: entries.length,
    rawBytes,
    zipBytes: zipBuf.length,
    files: entries.map((e) => e.name),
  }, null, 2));
}

main();
