import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, '..', 'assets', 'products');
mkdirSync(outDir, { recursive: true });

const catalogArt = [
  { file: 'rice.svg', bg: '#F4EFE6', accent: '#1F5E3B', label: 'SONA MASOORI', sub: '1 KG PACK' },
  { file: 'milk.svg', bg: '#EAF3EE', accent: '#1F5E3B', label: 'FARM MILK', sub: '500 ML' },
  { file: 'tomato.svg', bg: '#FDECE8', accent: '#B43E2B', label: 'FRESH TOMATO', sub: '500 G' },
  { file: 'oil.svg', bg: '#FDF6E2', accent: '#9A6700', label: 'GROUNDNUT OIL', sub: '1 LITRE' },
  { file: 'dal.svg', bg: '#F9F0DF', accent: '#8A4F1D', label: 'TOOR DAL', sub: '1 KG' },
  { file: 'tea.svg', bg: '#EEF2EA', accent: '#274E2E', label: 'MASALA CHAI', sub: '250 G' },
];

for (const item of catalogArt) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <rect width="320" height="320" rx="32" fill="${item.bg}"/>
  <circle cx="160" cy="128" r="64" fill="${item.accent}" fill-opacity="0.14"/>
  <rect x="114" y="84" width="92" height="88" rx="18" fill="${item.accent}"/>
  <text x="160" y="135" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">GB</text>
  <text x="160" y="230" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" font-weight="700" fill="#1C241E">${item.label}</text>
  <text x="160" y="258" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="600" fill="#5A665E">${item.sub}</text>
</svg>`;
  writeFileSync(join(outDir, item.file), svg, 'utf8');
}
console.log('Generated product catalog SVG assets in', outDir);
