import { resolve } from 'node:path';
import sharp from 'sharp';

const sourceArg = process.argv[2];
const destinationArg = process.argv[3];
if (!sourceArg || !destinationArg) {
  throw new Error('Usage: node room-assets.ts <source-image> <destination-dir>');
}

const source = resolve(sourceArg);
const destination = resolve(destinationArg);
await sharp(source).webp({ quality: 90 }).toFile(resolve(destination, 'room.webp'));
await sharp(source)
  .resize({ width: 800, withoutEnlargement: true })
  .webp({ quality: 90 })
  .toFile(resolve(destination, 'room-small.webp'));
