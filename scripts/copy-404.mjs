import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist');
const indexFile = path.join(distDir, 'index.html');
const notFoundFile = path.join(distDir, '404.html');

if (fs.existsSync(indexFile)) {
  fs.copyFileSync(indexFile, notFoundFile);
  console.log('✓ Generated dist/404.html from index.html for SPA deep-link fallbacks');
} else {
  console.warn('⚠ dist/index.html not found — skipped 404.html generation');
}
