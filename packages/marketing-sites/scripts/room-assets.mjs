import sharp from 'sharp';
import { resolve } from 'node:path';
const source = resolve(process.argv[2]);
const destination = resolve(process.argv[3]);
await sharp(source).webp({ quality: 90 }).toFile(resolve(destination, 'room.webp'));
await sharp(source)
  .resize({ width: 800, withoutEnlargement: true })
  .webp({ quality: 90 })
  .toFile(resolve(destination, 'room-small.webp'));
