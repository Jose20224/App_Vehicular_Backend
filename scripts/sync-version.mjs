#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const version = args[0]?.replace(/^v/, '').trim();
const codeFlagIndex = args.indexOf('--code');
const explicitCode = codeFlagIndex >= 0 ? Number(args[codeFlagIndex + 1]) : undefined;

if (!version || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version)) {
  console.error('Uso: node scripts/sync-version.mjs <semver> [--code <entero>]');
  console.error('Ejemplo: node scripts/sync-version.mjs 0.1.1');
  process.exit(1);
}

if (explicitCode !== undefined && (!Number.isSafeInteger(explicitCode) || explicitCode < 1)) {
  console.error('El valor de --code debe ser un entero positivo.');
  process.exit(1);
}

const root = process.cwd();
const gradlePath = resolve(root, 'frontend/android/app/build.gradle');
const gradleContent = readFileSync(gradlePath, 'utf8');
const currentCodeMatch = gradleContent.match(/versionCode\s+(\d+)/);
if (!currentCodeMatch) {
  console.error('No se encontró versionCode en frontend/android/app/build.gradle');
  process.exit(1);
}

const currentCode = Number(currentCodeMatch[1]);
const nextCode = explicitCode ?? currentCode + 1;
if (nextCode <= currentCode) {
  console.error(`El nuevo versionCode (${nextCode}) debe ser mayor que el actual (${currentCode}).`);
  process.exit(1);
}

const packageFiles = ['package.json', 'backend/package.json', 'frontend/package.json'];
for (const rel of packageFiles) {
  const full = resolve(root, rel);
  const content = readFileSync(full, 'utf8');
  const updated = content.replace(/("version"\s*:\s*)"[^"]+"/, `$1"${version}"`);
  if (updated === content) {
    console.warn(`Aviso: no se actualizó "version" en ${rel}`);
  }
  writeFileSync(full, updated, 'utf8');
}

const updatedGradle = gradleContent
  .replace(/versionCode\s+\d+/, `versionCode ${nextCode}`)
  .replace(/versionName\s+"[^"]+"/, `versionName "${version}"`);
writeFileSync(gradlePath, updatedGradle, 'utf8');

console.log(`Versión sincronizada: ${version} (versionCode ${currentCode} -> ${nextCode})`);
console.log('Archivos actualizados:');
for (const rel of [...packageFiles, 'frontend/android/app/build.gradle']) {
  console.log(`- ${rel}`);
}
