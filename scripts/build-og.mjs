// Icons and the Open Graph image from bolt.svg (spec §10: favicon, header glyph, OG image), in
// Paber colours. Run once after a design change; the outputs are committed in public/.
//
//   node scripts/build-og.mjs
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';

const BOLT = '<polygon points="99,299 299,85 256,242 413,242 213,455 256,299" fill="#E8590C"/>';
// Same glyph as the Android launcher icon: vermilion bolt on ink (Paber §8).
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="100" fill="#1B1D21"/>${BOLT}</svg>`;

const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#F6F2E9"/>
  <g transform="translate(435 150) scale(0.64)">
    <rect width="512" height="512" rx="100" fill="#1B1D21"/>${BOLT}
  </g>
  <rect x="0" y="606" width="1200" height="24" fill="#E8590C"/>
</svg>`;

writeFileSync('public/favicon.svg', icon + '\n');
await sharp(Buffer.from(icon)).resize(180, 180).png().toFile('public/apple-touch-icon.png');
await sharp(Buffer.from(icon)).resize(32, 32).png().toFile('public/favicon-32.png');
await sharp(Buffer.from(og)).png().toFile('public/og.png');
console.log('wrote favicon.svg, favicon-32.png, apple-touch-icon.png, og.png');
