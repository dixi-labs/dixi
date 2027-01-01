/* Uploading: ready-made builds, packages, zip reading, «Add report». Part of the cockpit page: see index.js. */
  // ── Upload a pre-built build ────────────────────────────────────────────────
  // Gzip in the browser, cut into ~800 KB chunks (the pod ingress caps at 1 MB),
  // send them in order; the last chunk carries the SHA-256 of the ORIGINAL file for the app to verify.
  //
  // State lives in S.up rather than being written straight into the DOM: the page auto-refreshes every
  // 10 seconds and redraws the Manage drawer, so a message written into the DOM vanishes before the
  // user's eyes — exactly the bug of 18/11/2026: upload finished but no way to tell if it worked.
  var mbOf = function (n: any) { return (Math.round(n / 1048576 * 100) / 100) + ' MB'; };
  function upBoxHtml() {
    var u = S.up;
    if (!u || u.id !== S.cur) return '';
    var asPeriod = hasData(rep(S.cur));                 // an app without data has files, not periods
    if (u.phase === 'chon') {
      return '<div class="callout info" style="margin:12px 0 0">Selected <b>' + esc(u.fileName) + '</b> · ' + mbOf(u.fileSize)
        + (asPeriod ? '. Click <b>Upload</b> to save it as period ' + esc(u.period || '(not selected)') + '.</div>' : '. Click <b>Upload</b> to replace the current file.</div>');
    }
    if (u.phase === 'dang') {
      return '<div class="callout info" style="margin:12px 0 0"><b>Uploading…</b> ' + esc(u.msg || '')
        + '<div class="tr" style="height:8px;background:var(--surface-2);border-radius:4px;overflow:hidden;margin-top:8px">'
        + '<i style="display:block;height:100%;width:' + (u.pct || 0) + '%;background:var(--brand)"></i></div></div>';
    }
    if (u.phase === 'xong') {
      return '<div class="callout" style="margin:12px 0 0;background:var(--ok-soft);color:var(--ok)">'
        + '<b>✓ Received</b> · ' + (asPeriod ? 'period <b>' + esc(fmtD(u.period)) + '</b> · ' : '') + mbOf(u.bytes) + ' · verified · ' + esc(u.at) + '</div>';
    }
    if (u.phase === 'hong') {
      return '<div class="callout" style="margin:12px 0 0;background:var(--err-soft);color:var(--err)">'
        + '<b>✗ Upload failed:</b> ' + esc(u.msg) + '<br>'
        + '<span class="note" style="color:inherit;opacity:.85">No changes were made.</span></div>';
    }
    return '';
  }
  function paintUp() { var b = $('#upBox'); if (b) b.innerHTML = upBoxHtml(); }

  // Upload a CODE PACKAGE: read the whole folder in the browser, bundle it as JSON and send it like a period upload.
  // Read with File.text() — keeps the builder's CRLF as is, no text-mode conversion
  // like the Python approach that once lost 14 thousand bytes.
  var PKG_OK = /^(spec\.json|queries\/[^/]+\.(mjs|md|sql)|builder\/[^/]+\.(mjs|html)|vendor\/[^/]+\.(js|css))$/;
  // ══ "Add report" dialog — two steps, following the mockup of 18.11.2026 ═══════════
  // Codes are DISPLAYED UPPERCASE for readability but STORED LOWERCASE: store paths are
  // case-sensitive, so saving "PNL" would spawn a second report next to "pnl".
  // ── Download a code package ───────────────────────────────────────────────────
  // The server returns the file list and the browser zips it. Node in the app image
  // has no zip compressor, but the browser has CompressionStream('deflate-raw') —
  // mirroring the .zip READ path used when uploading a package.
  var CRC_T: any = null;
  function crc32(u8: any) {
    if (!CRC_T) {
      CRC_T = new Uint32Array(256);
      for (var i = 0; i < 256; i++) {
        var c = i;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_T[i] = c >>> 0;
      }
    }
    var x = 0xFFFFFFFF;
    for (var j = 0; j < u8.length; j++) x = CRC_T[(x ^ u8[j]) & 0xFF] ^ (x >>> 8);
    return (x ^ 0xFFFFFFFF) >>> 0;
  }
  function downloadPackage(id: string, v: any) {
    var enc = new TextEncoder();
    toast('Fetching package ' + codeOf(id) + ' ' + v + '…');
    return fetch('_pkg_files?id=' + encodeURIComponent(id) + '&v=' + encodeURIComponent(v))
      .then(okJson)
      .then(function (d: any) {
        var parts: any[] = [], entries: any[] = [], off = 0;
        return d.files.reduce(function (sum: any, f: any) {
          return sum.then(function () {
            var nameBytes = enc.encode(f.path), content = enc.encode(f.content), crc = crc32(content);
            return new Response(new Blob([content]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
              .then(function (packedBuf) {
                var packed = new Uint8Array(packedBuf);
                var lh = new Uint8Array(30 + nameBytes.length), dv = new DataView(lh.buffer);
                dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true);
                dv.setUint16(6, 0x0800, true);                   // file names are UTF-8
                dv.setUint16(8, 8, true);                        // deflate
                dv.setUint32(14, crc, true); dv.setUint32(18, packed.length, true); dv.setUint32(22, content.length, true);
                dv.setUint16(26, nameBytes.length, true);
                lh.set(nameBytes, 30);
                parts.push(lh, packed);
                entries.push({ ten: nameBytes, crc: crc, nen: packed.length, tho: content.length, off: off });
                off += lh.length + packed.length;
              });
          });
        }, Promise.resolve()).then(function () {
          var cd: any[] = [], cdLen = 0;
          entries.forEach(function (m) {
            var h = new Uint8Array(46 + m.ten.length), dv = new DataView(h.buffer);
            dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 20, true);
            dv.setUint16(8, 0x0800, true); dv.setUint16(10, 8, true);
            dv.setUint32(16, m.crc, true); dv.setUint32(20, m.nen, true); dv.setUint32(24, m.tho, true);
            dv.setUint16(28, m.ten.length, true); dv.setUint32(42, m.off, true);
            h.set(m.ten, 46);
            cd.push(h); cdLen += h.length;
          });
          var eo = new Uint8Array(22), dv2 = new DataView(eo.buffer);
          dv2.setUint32(0, 0x06054b50, true);
          dv2.setUint16(8, entries.length, true); dv2.setUint16(10, entries.length, true);
          dv2.setUint32(12, cdLen, true); dv2.setUint32(16, off, true);
          var blob = new Blob(parts.concat(cd, [eo]), { type: 'application/zip' });
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = id + '-' + v + '.zip';
          document.body.appendChild(a); a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
          toast('Downloaded ' + a.download + ': ' + d.files.length + ' files, ' + mb(blob.size));
        });
      })
      .catch(function (e: any) { toast('Could not download package: ' + e.message, true); });
  }

  var AR: Dict = { kind: null, dangGui: false };
  var AR_TEXT: Dict = {
    file: ['Upload a finished report', 'Enter the details and select the .html file.', 'Add report'],
    pkg: ['Refresh from a data source', 'Upload a report package and review the preview before publishing.', 'Upload package'],
  };
  function arPane(p: string) { $$('#ar .ar-pane').forEach(function (x) { x.classList.toggle('on', x.dataset.p === p); }); }
  /** No argument = add a new report (two steps).
   *  With `cu` = { id, title }, open straight at the package step to UPDATE that report's code:
   *  the code is locked, because changing it makes a different report, not a new version of this one. */
  function arOpen(preset?: any) {
    var ar = $('#ar'); if (!ar) return;
    AR.kind = null; AR.dangGui = AR.app = false; AR.khoaMa = !!preset;
    $('#fPeriod').style.display = ''; $('#arFileL').textContent = 'Report file'; $('#arIdL').textContent = 'Report code'; $('#arName').placeholder = 'e.g. Weekly sales review'; $('#arId').placeholder = 'e.g. PNL-MONTHLY';
    ar.classList.remove('s2'); arPane('choose');
    $('#arTitle').textContent = 'Add report';
    $('#arSub').textContent = 'Select how the report is produced';
    $('#arStep').textContent = 'Step 1/2';
    $('#arOk').style.display = 'none';
    ['arId', 'arName', 'arPeriod', 'arNote'].forEach(function (k) { if ($('#' + k)) $('#' + k).value = ''; });
    ['arId', 'arName'].forEach(function (k) { $('#' + k).disabled = false; });
    $$('#ar .fp').forEach(arFpClear);
    ar.classList.add('on');
    document.body.style.overflow = 'hidden';          // lock scrolling of the page behind
    if (preset) {
      $('#arId').value = preset.id; $('#arName').value = preset.title || preset.id;
      $('#arId').disabled = true; $('#arName').disabled = true;
      arPick('pkg');
      ar.classList.remove('s2');                      // no step 1, so nothing to go back to
      $('#arTitle').textContent = 'Update package: ' + codeOf(preset.id);
      $('#arSub').textContent = 'Review the preview before publishing.';
      $('#arStep').textContent = '';
      $('#arOk').textContent = 'Upload package';
      return;
    }
    setTimeout(function () { var o = ar.querySelector('.ar-opt'); if (o) o.focus(); }, 0);
  }
  /** «Add app» on the Apps tab: one finished file and no period, because an app has no data of its own. An app with queries is a package, added like a report. */
  function arOpenApp() {
    arOpen(); AR.app = true; arPick('file');
    $('#ar').classList.remove('s2');
    $('#arTitle').textContent = $('#arOk').textContent = 'Add app';
    $('#arSub').textContent = 'A finished .html page that people use, such as a calculator. Nobody else sees it until you share it.';
    $('#arStep').textContent = '';
    $('#fPeriod').style.display = 'none'; $('#arPeriod').value = S.data.env.today;
    $('#arFileL').textContent = 'App file (.html)'; $('#arIdL').textContent = 'App code'; $('#arName').placeholder = 'e.g. Loan calculator'; $('#arId').placeholder = 'e.g. LOAN-CALCULATOR';
  }
  function arClose() {
    if (AR.dangGui) return;                           // do not close mid-upload
    $('#ar').classList.remove('on');
    document.body.style.overflow = '';
  }
  function arPick(k: any) {
    AR.kind = k;
    $('#ar').classList.add('s2'); arPane('form');
    $$('#ar [data-k]').forEach(function (x) { x.style.display = x.dataset.k === k ? '' : 'none'; });
    $('#arTitle').textContent = AR_TEXT[k][0];
    $('#arSub').textContent = AR_TEXT[k][1];
    $('#arOk').textContent = AR_TEXT[k][2];
    $('#arOk').style.display = '';
    $('#arStep').textContent = 'Step 2/2';
    arCheck();
    setTimeout(function () { $('#arId').focus(); }, 0);
  }
  function arCheck() {
    if (!$('#arId') || AR.dangGui) return;
    var id = $('#arId').value.trim().toUpperCase(), h = $('#arIdH'), f = $('#fId'), idOk = false;
    // Check BOTH the technical key AND the display code. A001 may be the display code of report `sales`;
    // comparing only against technical keys, typing A001 still says «Available», and once created two
    // reports share code A001 and every lookup by code points at the wrong one.
    var ds0 = S.data.reports || [];
    var have = ds0.map(function (r: any) { return String(r.id).toUpperCase(); })
      .concat(ds0.map(function (r: any) { return String(codeOf(r.id)).toUpperCase(); }));
    if (!id) { h.className = 'h'; h.textContent = 'Letters, digits and hyphens. Cannot be changed after creation.'; f.classList.remove('bad'); }
    else if (!/^[A-Z0-9][A-Z0-9-]{1,31}$/.test(id)) { h.className = 'h e'; h.textContent = 'Use letters, digits and hyphens only.'; f.classList.add('bad'); }
    else if (AR.khoaMa) { h.className = 'h'; h.textContent = 'The report code does not change.'; f.classList.remove('bad'); idOk = true; }
    else if (have.indexOf(id) >= 0) { h.className = 'h e'; h.textContent = 'Code ' + id + ' already exists. Enter a different code.'; f.classList.add('bad'); }
    else { h.className = 'h ok'; h.textContent = '✓ Available'; f.classList.remove('bad'); idOk = true; }
    var nameBytes = $('#arName').value.trim();
    var fp = $('#arFile1').closest('.fp'), fg = $('#arFile2').closest('.fp');
    var hasFile = AR.kind === 'file' ? !!(fp._file && $('#arPeriod').value) : !!(fg._file || fg._files);
    // Description is required for a code package (not for a hand-uploaded .html report: its source note
    // goes in later via the ✎ button). Turn red only once a file IS picked — red before anything is chosen is unfair.
    var noteIn = $('#arNote'), noteOk = true;
    if (AR.kind === 'pkg' && noteIn) {
      noteOk = noteIn.value.trim().length >= 5;
      var noteHint = $('#fNote') ? $('#fNote').querySelector('.h') : null;
      if (noteHint) noteHint.className = 'h' + (!noteOk && hasFile ? ' e' : '');
    }
    $('#arOk').disabled = !(idOk && nameBytes && hasFile && noteOk);
  }

  // ── File picker ────────────────────────────────────────────────────────────
  var FP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';
  function arSize(b: any) { return b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; }
  function arFpClear(fp: any) {
    var zone = fp.querySelector('.fp-zone');
    [].forEach.call(fp.querySelectorAll('input[type=file]'), function (i: any) { i.value = ''; });
    fp._file = null; fp._files = null;
    fp.classList.remove('has', 'bad');
    zone.innerHTML = fp._emptyHtml;
    zone.setAttribute('for', fp.querySelector('input[type=file]').id);
  }
  function arFpShow(fp: any, nameBytes: any, subText: string, infoLine: any) {
    var zone = fp.querySelector('.fp-zone');
    fp.classList.remove('bad'); fp.classList.add('has'); zone.removeAttribute('for');
    zone.innerHTML = '<span class="fp-ico">' + FP_ICON + '</span>'
      + '<span class="fp-txt"><span class="fp-name" title="' + esc(nameBytes) + '">' + esc(nameBytes) + '</span>'
      + '<span class="fp-hint">' + esc(subText) + '</span></span>'
      + '<button type="button" class="fp-x" data-arx="bo">Clear</button>';
    zone.querySelector('[data-arx]').onclick = infoLine;
    arCheck();
  }
  function arFpError(fp: any, msg: string) {
    fp.classList.add('bad');
    fp.querySelector('.fp-err').textContent = msg;
    fp._file = null; fp._files = null;
    arCheck();
  }
  function arTakeFile(fp: any, f: any) {
    var acc = (fp.dataset.accept || '').split(',').filter(Boolean);
    var max = Number(fp.dataset.maxMb) || 0;
    var nameBytes = f.name.toLowerCase();
    if (acc.length && !acc.some(function (a: any) { return nameBytes.slice(-a.length) === a; })) return arFpError(fp, 'Accepted file types: ' + acc.join(', ') + '.');
    if (max && f.size > max * 1048576) return arFpError(fp, 'The file is ' + arSize(f.size) + ' and exceeds the ' + max + ' MB limit.');
    fp._file = f; fp._files = null;
    var clear = function () { arFpClear(fp); arCheck(); };
    arFpShow(fp, f.name, arSize(f.size), clear);
    // A template somebody bought says for whom (lib/template-license.ts). Said here, never a reason to refuse the file.
    if (/\.html?$/.test(nameBytes)) f.slice(0, 20000).text().then(function (t: string) {
      var m = /<meta name="dixi-license" content="([A-Za-z0-9_-]{40,3000})">/.exec(t); if (!m || fp._file !== f) return;
      var l = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); })));
      if (l.to && l.order) arFpShow(fp, f.name, arSize(f.size) + ' · Licensed to ' + l.to + ' · ' + l.order, clear);
    }).catch(function () { /* not one of ours */ });
  }
  function arTakeFolder(fp: any, ds: any) {
    var packages = ds.filter(function (f: any) { return PKG_OK.test(String(f.webkitRelativePath || f.name).split('/').slice(1).join('/')); });
    if (!packages.length) return arFpError(fp, 'This folder has no package files (spec.json, and queries/ or builder/).');
    fp._files = packages; fp._file = null;
    var root = String(ds[0].webkitRelativePath || '').split('/')[0] || 'package folder';
    arFpShow(fp, root + '/', packages.length + ' files in package' + (ds.length > packages.length ? ' · skipped ' + (ds.length - packages.length) + ' other files' : ''),
      function () { arFpClear(fp); arCheck(); });
  }

  // ── Read the .zip right in the browser ───────────────────────────────────────
  // Node in the app image has no zip decompressor, but the browser has
  // DecompressionStream('deflate-raw') — so unpack here and upload exactly as when
  // a folder is picked. The server never needs to know about zip; no extra code there.
  function arUnzip(buf: any) {
    var dv = new DataView(buf), u8 = new Uint8Array(buf), eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Cannot read the .zip (missing central directory).');
    var entryCount = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true), entries: any[] = [];
    for (var k = 0; k < entryCount; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('.zip index is broken at entry ' + (k + 1) + '.');
      var pp = dv.getUint16(p + 10, true), cs = dv.getUint32(p + 20, true);
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      var lho = dv.getUint32(p + 42, true);
      var nameBytes = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl));
      p += 46 + nl + el + cl;
      if (cs === 0xFFFFFFFF || lho === 0xFFFFFFFF) throw new Error('Zip64 is not supported. Create a standard .zip file or select the folder.');
      if (nameBytes.slice(-1) === '/') continue;
      var n2 = dv.getUint16(lho + 26, true), e2 = dv.getUint16(lho + 28, true), d0 = lho + 30 + n2 + e2;
      entries.push({ ten: nameBytes, pp: pp, du: u8.subarray(d0, d0 + cs) });
    }
    if (!entries.length) throw new Error('Empty .zip file.');
    // Zipping a whole folder puts every file under one root — drop that root to match package paths.
    var root = entries[0].ten.split('/')[0];
    var sameRoot = entries.length > 0 && entries.every(function (m) { return m.ten.indexOf(root + '/') === 0; });
    var picked = entries.map(function (m) { return { m: m, p: sameRoot ? m.ten.slice(root.length + 1) : m.ten }; })
      .filter(function (x) { return PKG_OK.test(x.p); });
    if (!picked.length) throw new Error('The .zip has no package files (spec.json, and queries/ or builder/).');
    return Promise.all(picked.map(function (x) {
      return arInflate(x.m).then(function (content) { return { path: x.p, content: content }; });
    }));
  }
  function arInflate(m: any) {
    if (m.pp === 0) return Promise.resolve(new TextDecoder().decode(m.du));   // stored raw, not compressed
    if (m.pp !== 8) return Promise.reject(new Error('File ' + m.ten + ' in the .zip uses an unsupported compression (code ' + m.pp + ').'));
    if (!window.DecompressionStream) return Promise.reject(new Error('This browser cannot extract .zip files. Select the folder instead.'));
    return new Response(new Blob([m.du]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }

  // ── Send: compress, hash, cut into 800 KB chunks (the app ingress rejects bodies over 1 MB) ──
  function arSendChunk(route: string, bytes: any, progress: any) {
    var CH = 800 * 1024;
    return crypto.subtle.digest('SHA-256', bytes).then(function (h) {
      var sha = [].map.call(new Uint8Array(h), function (b: any) { return b.toString(16).padStart(2, '0'); }).join('');
      progress('compressing…', 8);
      return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer().then(function (gzb) {
        var gz = new Uint8Array(gzb), chunks = Math.max(1, Math.ceil(gz.length / CH)), i = 0;
        progress('sent 0/' + chunks + ' chunks', 10);
        function sendChunk(): any {
          if (i >= chunks) return null;
          var seq = i + 1;
          var q = route + '&seq=' + seq + '&total=' + chunks + (seq === chunks ? '&sha256=' + sha : '');
          return fetch(q, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: gz.subarray(i * CH, Math.min((i + 1) * CH, gz.length)) })
            .then(okJson)
            .then(function (j: any) { i++; progress('sent ' + i + '/' + chunks + ' chunks', 10 + Math.round(i / chunks * 88)); return i < chunks ? sendChunk() : j; });
        }
        return Promise.resolve(sendChunk());
      });
    });
  }
  function arSend() {
    var id = $('#arId').value.trim().toLowerCase(), nameBytes = $('#arName').value.trim();
    AR.dangGui = true; $('#arOk').disabled = true;
    var progress = function (text: string, pct: number) {
      $('#arStep').innerHTML = esc(text) + '<div class="ar-prog"><i style="width:' + (pct || 0) + '%"></i></div>';
    };
    var onDone = function (j: any) {
      AR.dangGui = false;
      $('#ar').classList.remove('on'); document.body.style.overflow = '';
      toast((!AR.app && j && j.message) || 'Added ' + id.toUpperCase() + '.');
      if (AR.app) tellBlocked(id);
      S.sig = ''; return load();
    };
    var failed = function (e: any) {
      AR.dangGui = false; $('#arOk').disabled = false;
      $('#arStep').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
      toast('Could not add: ' + e.message, true);
    };
    if (AR.kind === 'file') {
      var f = $('#arFile1').closest('.fp')._file;
      var period = $('#arPeriod').value;
      var added = false;
      progress(AR.app ? 'creating app…' : 'creating report…', 3);
      // The source note is added later via the ✎ button — at creation time people rarely know what to write.
      return post('_external', { id: id, title: nameBytes, note: '' })
        .then(function () { added = true; return AR.app ? post('_item', { id: id, type: 'app' }) : null; })
        .then(function () { progress('reading file…', 5); return f.arrayBuffer(); })
        .then(function (buf: any) { return arSendChunk('_upload_period?id=' + encodeURIComponent(id) + '&period=' + encodeURIComponent(period), buf, progress); })
        .then(function (j: any) {
          onDone(j);
        })
        .catch(function (e: any) {
          // If the report was created but the file upload failed, the report really exists — do not let the user think everything is lost.
          if (added) e = new Error(e.message + (AR.app ? '. The app was created; upload the file again from Manage.' : '. The report was created; upload the file again from Manage.'));
          failed(e);
        });
    }
    var fg = $('#arFile2').closest('.fp');
    progress('reading package…', 3);
    return Promise.resolve()
      .then(function () {
        if (fg._files) {
          return Promise.all(fg._files.map(function (x: any) {
            return x.text().then(function (c: any) { return { path: String(x.webkitRelativePath || x.name).split('/').slice(1).join('/'), content: c }; });
          }));
        }
        return fg._file.arrayBuffer().then(arUnzip);
      })
      .then(function (files: any) {
        progress('package has ' + files.length + ' files', 6);
        var noteEl = $('#arNote') ? $('#arNote').value.trim() : '';
        return arSendChunk('_upload_pkg?id=' + encodeURIComponent(id),
          new TextEncoder().encode(JSON.stringify({ files: files, title: nameBytes || id, note: noteEl })), progress);
      })
      .then(onDone).catch(failed);
  }

  function uploadPeriod() {
    var inp = $('#upFile'), btn = $('#upBtn');
    // An empty file input does NOT mean nothing was picked: when this drawer redraws the input loses the file
    // but S.up still holds it. Order: file just picked → remembered file.
    var f = (inp && inp.files && inp.files[0]) || (S.up && S.up.id === S.cur && S.up.file) || null;
    var period = $('#upPeriod') ? $('#upPeriod').value : '', snap = !!(rep(S.cur) || {}).snap;
    if (!f) return toast('Select an .html file first.', true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) return toast('Select a data period first.', true);
    if (snap && $('#upTime') && $('#upTime').value) period += 'T' + $('#upTime').value.replace(':', '').slice(0, 4);
    // If the period already has a build, say clearly that it is about to be REPLACED. The server can overwrite as usual —
    // what was missing is that nobody asked, so users thought they had to pick another period.
    var overwrite = $('#upGhiDe') && $('#upGhiDe').checked;
    var have = ((rep(S.cur) || {}).periods || []).some(function (p: any) { return p.date === period; });
    if (snap && have && !overwrite) {
      S.up = Object.assign({}, S.up || {}, { id: S.cur, phase: 'hong', period: period,
        msg: 'Period ' + fmtD(period) + ' already exists. Select "Overwrite existing period" or a different period.' });
      paintUp();
      return toast('Period ' + fmtD(period) + ' already exists. Select "Overwrite existing period" to replace it.', true);
    }
    if (!window.CompressionStream) return toast('This browser is not supported. Use a recent version of Chrome or Edge.', true);
    var id = S.cur, CH = 800 * 1024;
    if (btn) btn.disabled = true;
    S.uploading = true;                       // block redraws of the Manage drawer while sending
    var set = function (o: any) { S.up = Object.assign({ id: id, period: period, fileName: f.name, fileSize: f.size }, S.up || {}, o, { id: id, period: period }); paintUp(); };
    set({ phase: 'dang', pct: 2, msg: 'reading file…' });

    f.arrayBuffer().then(function (buf: any) {
      return crypto.subtle.digest('SHA-256', buf).then(function (h) {
        var sha = [].map.call(new Uint8Array(h), function (b: any) { return b.toString(16).padStart(2, '0'); }).join('');
        set({ phase: 'dang', pct: 8, msg: 'compressing…' });
        return new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
          .then(function (gz) { return { sha: sha, gz: new Uint8Array(gz), raw: buf.byteLength }; });
      });
    }).then(function (x: any) {
      var total = Math.max(1, Math.ceil(x.gz.length / CH));
      set({ phase: 'dang', pct: 12, msg: mbOf(x.raw) + ' → compressed to ' + mbOf(x.gz.length) + ' · ' + total + ' chunks' });
      var i = 0;
      function sendNext(): any {
        if (i >= total) return null;
        var seq = i + 1;
        var parts = x.gz.subarray(i * CH, Math.min((i + 1) * CH, x.gz.length));
        var q = '_upload_period?id=' + encodeURIComponent(id) + '&period=' + encodeURIComponent(period)
          + '&seq=' + seq + '&total=' + total + (overwrite ? '&overwrite=1' : '')
          + (seq === total ? '&sha256=' + x.sha : '');
        return fetch(q, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: parts })
          // The ingress returns an HTML page while the pod restarts (new version just deployed): `r.json()`
          // throws «Unexpected token '<'» — that helps nobody. Read the text first, then
          // translate it into plain language.
          .then(function (r) { return r.text().then(function (text) {
            var j: any = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
            var stillStarting = r.status === 502 || r.status === 503 || r.status === 504;
            if (!r.ok) throw new Error((j && j.error)
              || (stillStarting ? 'The app is restarting. Wait a minute, then upload again.'
                : 'HTTP ' + r.status));
            if (!j) throw new Error('Unexpected response (HTTP ' + r.status + '). Wait a minute and try again.');
            return j;
          }); })
          .then(function (j: any) {
            i++;
            set({ phase: 'dang', pct: 12 + Math.round(i / total * 80), msg: 'sent ' + i + '/' + total + ' chunks' });
            return i < total ? sendNext() : j;
          });
      }
      return sendNext();
    }).then(function (j: any) {
      S.uploading = false;
      if (btn) btn.disabled = false;
      if (!j) return;
      set({ phase: 'xong', pct: 100, bytes: (j && j.bytes) || f.size, at: new Date().toTimeString().slice(0, 5), msg: '' });
      toast(j.message || 'File received.');
      if (isApp(rep(id) || {})) tellBlocked(id);
      if (inp) inp.value = '';
      S.sig = '';                              // force a fresh status fetch
      return load();
    }).catch(function (e: any) {
      S.uploading = false;
      if (btn) btn.disabled = false;
      set({ phase: 'hong', msg: e.message });
      toast('Upload failed: ' + e.message, true);
    });
  }

  // okLabel/noLabel: the button text must match what is about to happen. "OK" on every dialog
  // is the fastest way to get users to click the wrong thing. Empty okLabel = the dialog is read/choose only.
  // Same as the server's ROUTE_NOTES constant: these strings are route labels the app fills in itself,
  // not change descriptions. Only treat them as "no description" so people are prompted to write one.
  var ROUTE_NOTES = ['uploaded from browser', 'uploaded via api', 'tải từ trình duyệt', 'tải qua api'];
