import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://binji.github.io/wasm-clang';
const OUT = path.resolve('public/wasm-clang');
const FILES = ['shared.js', 'memfs', 'clang', 'lld', 'sysroot.tar'];

await mkdir(OUT, { recursive: true });

for (const name of FILES) {
  const dest = path.join(OUT, name);
  try {
    const s = await stat(dest);
    if (s.size > 0) {
      console.log(`skip ${name} (${s.size} bytes)`);
      continue;
    }
  } catch {
    // missing
  }
  console.log(`download ${name}...`);
  const res = await fetch(`${BASE}/${name}`);
  if (!res.ok) throw new Error(`Failed ${name}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, buf);
  console.log(`ok ${name} (${buf.length} bytes)`);
}
console.log('wasm-clang assets ready in public/wasm-clang/');
