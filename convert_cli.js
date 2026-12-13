#!/usr/bin/env node
/**
 * Node-side runner for mhtml-converter-core.js — converts a saved .mhtml (or
 * plain .html) file into HTML/Markdown/TXT the same way the browser tool
 * does, without a browser.
 *
 * Usage:
 *   echo '{"mhtmlPath":"...","format":"md","outDir":"..."}' | node convert_cli.js
 *
 * Writes:
 *   <outDir>/<baseName>.<ext>       — main document
 *   <outDir>/media/<asset files>    — any images/svg referenced by it
 *
 * Prints a JSON status line to stdout: {ok, mainFile, assetsDir, assetCount,
 * platform, title}. Errors go to stderr with a non-zero exit code.
 */

const fs = require('fs');
const path = require('path');
const core = require('./mhtml-converter-core.js');

async function readStdinJson() {
  return await new Promise((resolve, reject) => {
    let data = '';
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); }
      catch (e) { reject(e); }
    });
    process.stdin.on('error', reject);
  });
}

async function main() {
  const args = await readStdinJson();
  const mhtmlPath = args.mhtmlPath;
  const format = args.format || 'md'; // 'html' | 'md' | 'txt'
  const outDir = args.outDir;
  if (!mhtmlPath) { process.stderr.write('missing mhtmlPath\n'); process.exit(2); }
  if (!outDir) { process.stderr.write('missing outDir\n'); process.exit(2); }
  if (!['html', 'md', 'txt'].includes(format)) { process.stderr.write(`invalid format: ${format}\n`); process.exit(2); }

  const rawBytes = new Uint8Array(fs.readFileSync(mhtmlPath));
  const fileName = path.basename(mhtmlPath);

  const input = core.parseSelectedInput(fileName, rawBytes);
  const doc = core.parseHtmlDocument(input.htmlContent);
  core.rewriteAssetReferences(doc, input.assets);
  const svgAssets = core.replaceDynamicVisuals(doc, format);

  const source = core.detectPlatform(doc);
  const title = core.cleanTitle(doc.title || fileName.replace(/\.(mhtml|mht|html?)$/i, ''));
  const turns = source.extract(doc);
  if (!turns.length && source.id !== 'webpage') {
    throw new Error(`${source.label} 메시지를 찾지 못했습니다.`);
  }

  const baseName = core.sanitizeFilename(fileName.replace(/\.[^.]+$/, ''), 'converted');
  let pendingExport = core.buildExportPackage(format, title, turns, baseName, source, input.assets, svgAssets);
  // No canvas in Node — embedded SVG data-images are kept as SVG instead of
  // being rasterized to PNG (browser tool rasterizes for HTML/TXT export).
  pendingExport = await core.materializeEmbeddedAssets(pendingExport, null);

  fs.mkdirSync(outDir, { recursive: true });
  const mainFile = path.join(outDir, pendingExport.filename);
  fs.writeFileSync(mainFile, pendingExport.content, 'utf-8');

  let assetsDir = null;
  if (pendingExport.assets.length) {
    assetsDir = path.join(outDir, 'media');
    fs.mkdirSync(assetsDir, { recursive: true });
    for (const asset of pendingExport.assets) {
      fs.writeFileSync(path.join(assetsDir, asset.filename), Buffer.from(asset.bytes));
    }
  }

  process.stdout.write(JSON.stringify({
    ok: true,
    mainFile,
    assetsDir,
    assetCount: pendingExport.assets.length,
    platform: source.id,
    platformLabel: source.label,
    title,
  }));
  process.exitCode = 0;
}

main().catch((e) => {
  process.stderr.write(`${e.name || 'Error'}: ${e.message || e}\n`);
  process.exitCode = 1;
});
