const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const chooseBtn = document.getElementById('choose-btn');
const convertBtn = document.getElementById('convert-btn');
const statusEl = document.getElementById('status');
const dlBtn = document.getElementById('download-btn');
const fnInput = document.getElementById('filename-input');
const fmtBtns = document.querySelectorAll('.fmt-btn');
const platformPill = document.getElementById('platform-pill');

let selectedFile = null;
let selectedFmt = 'html';
let pendingExport = null;
let pendingObjectUrl = null;
let selectedFileHandle = null;

fmtBtns.forEach(btn => {
  btn.onclick = () => {
    fmtBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedFmt = btn.dataset.fmt;
    dlBtn.style.display = 'none';
  };
});

dropzone.ondragover = e => { e.preventDefault(); dropzone.classList.add('hovering'); };
dropzone.ondragleave = () => dropzone.classList.remove('hovering');
dropzone.ondrop = e => {
  e.preventDefault();
  dropzone.classList.remove('hovering');
  const file = e.dataTransfer.files && e.dataTransfer.files.length ? e.dataTransfer.files[0] : null;
  if (!file) return;
  const item = e.dataTransfer.items && e.dataTransfer.items.length ? e.dataTransfer.items[0] : null;
  if (item && typeof item.getAsFileSystemHandle === 'function') {
    item.getAsFileSystemHandle()
      .then(handle => setFile(file, handle && handle.kind === 'file' ? handle : null))
      .catch(() => setFile(file));
    return;
  }
  setFile(file);
};
dropzone.onclick = e => { if (!e.target.closest('#choose-btn')) return; openFileChooser(); };
chooseBtn.onclick = e => { e.stopPropagation(); openFileChooser(); };
fileInput.onchange = e => { if (e.target.files.length) setFile(e.target.files[0]); };

dlBtn.onclick = async e => {
  if (!pendingExport) return;
  e.preventDefault();
  try {
    if (pendingExport.assets.length && pendingExport.format !== 'txt') {
      await saveExportWithAssets(pendingExport);
    } else {
      await saveBlob(pendingExport.filename, new Blob([pendingExport.content], { type: pendingExport.mime }), pendingExport.mime);
      setStatus('done', `저장 완료: ${pendingExport.filename}`);
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.error(err);
      setStatus('error', '저장 실패: ' + err.message);
    }
  }
};

convertBtn.onclick = async () => {
  if (!selectedFile) return;
  convertBtn.disabled = true;
  dlBtn.style.display = 'none';
  setPlatformPill('분석 중...');
  setStatus('working', '파일을 분석하고 있습니다...');

  try {
    const rawBytes = new Uint8Array(await selectedFile.arrayBuffer());
    const input = MhtmlConverterCore.parseSelectedInput(selectedFile.name, rawBytes);
    const assets = input.assets;
    const htmlContent = input.htmlContent;
    const doc = new DOMParser().parseFromString(htmlContent, 'text/html');
    MhtmlConverterCore.rewriteAssetReferences(doc, assets);
    const svgAssets = MhtmlConverterCore.replaceDynamicVisuals(doc, selectedFmt);

    const source = MhtmlConverterCore.detectPlatform(doc);
    setPlatformPill(`감지됨: ${source.label}`);
    setStatus('working', `${source.label} ${input.inputLabel}을 변환 중...`);

    const title = MhtmlConverterCore.cleanTitle(doc.title || selectedFile.name.replace(/\.(mhtml|mht|html?)$/i, ''));
    const turns = source.extract(doc);
    if (!turns.length && source.id !== 'webpage') throw new Error(`${source.label} 메시지를 찾지 못했습니다.`);

    const baseName = getOutputBaseName();
    pendingExport = MhtmlConverterCore.buildExportPackage(selectedFmt, title, turns, baseName, source, assets, svgAssets);

    const totalAssets = pendingExport.assets.length;
    dlBtn.textContent = totalAssets && selectedFmt !== 'txt'
      ? `⬇ ${pendingExport.filename} + media ${totalAssets}개 (ZIP)`
      : `⬇ ${pendingExport.filename} 저장`;
    dlBtn.style.display = 'block';
    setStatus('done', `변환 완료: ${source.label} ${input.inputLabel}${totalAssets ? ` / 미디어 ${totalAssets}개` : ''}`);
  } catch (err) {
    console.error(err);
    setPlatformPill('감지 실패');
    setStatus('error', '오류: ' + err.message);
  }

  convertBtn.disabled = false;
};

async function openFileChooser() {
  if (typeof window.showOpenFilePicker === 'function') {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [{
          description: 'HTML or MHTML file',
          accept: {
            'text/html': ['.html', '.htm'],
            'multipart/related': ['.mhtml', '.mht'],
            'message/rfc822': ['.mhtml', '.mht']
          }
        }]
      });
      if (!handle) return;
      const file = await handle.getFile();
      setFile(file, handle);
      return;
    } catch (err) {
      if (err.name !== 'AbortError') console.warn('showOpenFilePicker failed, falling back to input', err);
    }
  }
  fileInput.click();
}

function setFile(file, handle = null) {
  selectedFile = file;
  selectedFileHandle = handle;
  pendingExport = null;
  const base = file.name.replace(/\.[^.]+$/, '');
  document.getElementById('drop-title').textContent = '📎 ' + file.name;
  document.getElementById('drop-sub').textContent = (file.size / 1024).toFixed(1) + ' KB';
  if (!fnInput.value) fnInput.placeholder = base;
  setPlatformPill('감지 대기 중');
  convertBtn.disabled = false;
  dlBtn.style.display = 'none';
  setStatus('idle', '변환 버튼을 누르면 파일 형식과 서비스 종류를 자동 판별합니다');
}

function getOutputBaseName() {
  const customName = fnInput.value.trim();
  if (customName) return MhtmlConverterCore.sanitizeFilename(customName, 'converted');

  const sourceBase = selectedFile ? selectedFile.name.replace(/\.[^.]+$/, '') : 'converted';
  return MhtmlConverterCore.sanitizeFilename(sourceBase, 'converted');
}

function setStatus(type, msg) {
  statusEl.className = 'status ' + type;
  statusEl.textContent = msg;
}

function setPlatformPill(text) {
  platformPill.textContent = text;
}

async function saveExportWithAssets(exportData) {
  exportData = await MhtmlConverterCore.materializeEmbeddedAssets(exportData, rasterizeSvgBytes);

  // Package main file + media assets into a ZIP
  await saveAsZip(exportData);
}

async function saveAsZip(exportData) {
  const baseName = exportData.filename.replace(/\.[^.]+$/, '');
  const files = [];

  // Main file (md, html, etc.)
  const mainBytes = new TextEncoder().encode(exportData.content);
  files.push({ name: exportData.filename, data: mainBytes });

  // Media assets
  for (const asset of exportData.assets) {
    files.push({ name: `media/${asset.filename}`, data: asset.bytes });
  }

  const zipBlob = buildZipBlob(files);
  const zipName = `${baseName}.zip`;

  // Try showSaveFilePicker for nice save dialog
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker(buildSavePickerOptions(zipName, [{
        description: 'ZIP archive',
        accept: { 'application/zip': ['.zip'] }
      }]));
      const writable = await handle.createWritable();
      await writable.write(zipBlob);
      await writable.close();
      setStatus('done', `ZIP 저장 완료: ${zipName} (${exportData.assets.length}개 미디어 포함)`);
      return;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      console.warn('showSaveFilePicker failed, falling back to download link');
    }
  }

  // Ultimate fallback: anchor download
  if (pendingObjectUrl) URL.revokeObjectURL(pendingObjectUrl);
  pendingObjectUrl = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = pendingObjectUrl;
  a.download = zipName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setStatus('done', `ZIP 다운로드: ${zipName} (${exportData.assets.length}개 미디어 포함)`);
}

function buildZipBlob(files) {
  // Minimal ZIP builder (store method, no compression)
  const utf8FilenameFlag = 1 << 11;
  const localHeaders = [];
  const centralHeaders = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name);
    const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    const crc = crc32(data);

    // Local file header (30 + name + data)
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);   // signature
    lv.setUint16(4, 20, true);            // version needed
    lv.setUint16(6, utf8FilenameFlag, true); // flags
    lv.setUint16(8, 0, true);             // compression (store)
    lv.setUint16(10, 0, true);            // mod time
    lv.setUint16(12, 0, true);            // mod date
    lv.setUint32(14, crc, true);          // crc32
    lv.setUint32(18, data.length, true);  // compressed size
    lv.setUint32(22, data.length, true);  // uncompressed size
    lv.setUint16(26, nameBytes.length, true); // name length
    lv.setUint16(28, 0, true);            // extra length
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    localHeaders.push(local);

    // Central directory header (46 + name)
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);    // signature
    cv.setUint16(4, 20, true);            // version made by
    cv.setUint16(6, 20, true);            // version needed
    cv.setUint16(8, utf8FilenameFlag, true); // flags
    cv.setUint16(10, 0, true);            // compression
    cv.setUint16(12, 0, true);            // mod time
    cv.setUint16(14, 0, true);            // mod date
    cv.setUint32(16, crc, true);          // crc32
    cv.setUint32(20, data.length, true);  // compressed size
    cv.setUint32(24, data.length, true);  // uncompressed size
    cv.setUint16(28, nameBytes.length, true); // name length
    cv.setUint16(30, 0, true);            // extra length
    cv.setUint16(32, 0, true);            // comment length
    cv.setUint16(34, 0, true);            // disk start
    cv.setUint16(36, 0, true);            // internal attrs
    cv.setUint32(38, 0, true);            // external attrs
    cv.setUint32(42, offset, true);       // local header offset
    central.set(nameBytes, 46);
    centralHeaders.push(central);

    offset += local.length;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  centralHeaders.forEach(h => centralDirSize += h.length);

  // End of central directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);               // disk number
  ev.setUint16(6, 0, true);               // central dir disk
  ev.setUint16(8, files.length, true);     // entries on disk
  ev.setUint16(10, files.length, true);    // total entries
  ev.setUint32(12, centralDirSize, true);  // central dir size
  ev.setUint32(16, centralDirOffset, true);// central dir offset
  ev.setUint16(20, 0, true);              // comment length

  return new Blob([...localHeaders, ...centralHeaders, eocd], { type: 'application/zip' });
}

function crc32(data) {
  let crc = 0xFFFFFFFF;
  if (!crc32.table) {
    crc32.table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crc32.table[i] = c;
    }
  }
  for (let i = 0; i < data.length; i++) {
    crc = crc32.table[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

async function saveBlob(filename, blob, mime) {
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker(buildSavePickerOptions(filename, [{
        description: mime === 'text/html' ? 'HTML file' : 'Text file',
        accept: { [mime]: ['.' + filename.split('.').pop()] }
      }]));
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      console.warn('showSaveFilePicker failed, falling back to anchor download');
    }
  }
  if (pendingObjectUrl) URL.revokeObjectURL(pendingObjectUrl);
  pendingObjectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = pendingObjectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function buildSavePickerOptions(suggestedName, types) {
  const options = { suggestedName, types };
  if (selectedFileHandle) options.startIn = selectedFileHandle;
  return options;
}

// SVG -> PNG rasterization for embedded data: images (HTML/TXT export only;
// Markdown keeps SVGs as-is). Canvas-based, so this stays browser-only —
// passed into MhtmlConverterCore.materializeEmbeddedAssets as a callback.
async function rasterizeSvgBytes(bytes) {
  try {
    const svgText = new TextDecoder('utf-8').decode(bytes);
    const dims = inferSvgSize(svgText);
    const blob = new Blob([svgText], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadImage(url);
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, dims.width, dims.height);
      const pngBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!pngBlob) return null;
      return new Uint8Array(await pngBlob.arrayBuffer());
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function inferSvgSize(svgText) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const svg = doc.documentElement;
  const width = parseDimension(svg.getAttribute('width'));
  const height = parseDimension(svg.getAttribute('height'));
  const viewBox = (svg.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
  const vbWidth = viewBox.length === 4 ? viewBox[2] : 0;
  const vbHeight = viewBox.length === 4 ? viewBox[3] : 0;
  const safeWidth = Math.max(1, Math.round(width || vbWidth || 960));
  const safeHeight = Math.max(1, Math.round(height || vbHeight || 520));
  return { width: safeWidth, height: safeHeight };
}

function parseDimension(value) {
  if (!value) return 0;
  const match = String(value).match(/[\d.]+/);
  return match ? parseFloat(match[0]) : 0;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}
