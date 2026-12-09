// Copy Capacitor's standalone runtime into www/ (no bundler in this project).
// Run after upgrading @capacitor/core: `npm run vendor`.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const src = new URL('../node_modules/@capacitor/core/dist/capacitor.js', import.meta.url);
const dest = new URL('../www/vendor/capacitor.js', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('../node_modules/@capacitor/core/package.json', import.meta.url)));
const code = readFileSync(src, 'utf8').replace(/\n\/\/# sourceMappingURL=.*$/m, '');
mkdirSync(new URL('../www/vendor/', import.meta.url), { recursive: true });
writeFileSync(dest, `/* @capacitor/core ${version} */\n${code}\n`);
console.log(`Vendored @capacitor/core ${version} -> www/vendor/capacitor.js`);
