import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const source = path.resolve('apps/web/src/assets');
const target = path.resolve('apps/web/public/photos');
await fs.mkdir(target, { recursive: true });
const files = (await fs.readdir(source)).filter((name) => name.toLowerCase().endsWith('.png'));

for (const file of files) {
  const name = path.parse(file).name;
  const input = path.join(source, file);
  for (const width of [480, 864]) {
    await sharp(input)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 78, effort: 5 })
      .toFile(path.join(target, `${name}-${width}.webp`));
  }
}

console.log(`Generated responsive, metadata-free WebP copies for ${files.length} photographs.`);
