/* «Add a template I bought» in the Add report dialog, for admins (builder/bought.ts). Part of the cockpit page: see index.js. */
  function arBought() {
    AR.kind = 'bought'; $('#ar').classList.add('s2'); arPane('bought');
    $('#arTitle').textContent = 'Add a template I bought';
    $('#arSub').textContent = 'From usedixi.com/templates, with the code from your order.';
    $('#arStep').textContent = ''; $('#arOk').style.display = 'none'; $('#bgMsg').textContent = ''; $('#bgMsg').className = 'note';
    setTimeout(function () { $('#bgMail').focus(); }, 0);
    return boughtList();
  }
  function boughtList() {
    return fetch('_bought/list').then(okJson).then(function (j: any) {
      $('#bgList').innerHTML = j.items.length ? '<h4>Already here</h4>' + j.items.map(function (x: any) {
        return '<div class="bg-it"><div><b>' + esc(x.name) + '</b><span class="note">Licensed to ' + esc(x.to) + ' · ' + esc(x.order) + (x.version ? ' · version ' + x.version : '') + '</span></div>'
          + (x.target ? '<a class="btn sm" data-bg="open" href="' + esc(x.target.open) + '">' + esc(x.target.code) + '</a>' : '')
          + '<button class="btn sm" type="button" data-bg="update" data-o="' + esc(x.order) + '">' + (x.version && x.target ? 'Check for updates' : 'Fetch again') + '</button>'
          + '<button class="btn sm" type="button" data-bg="release" data-o="' + esc(x.order) + '">Release this server</button></div>';
      }).join('') : '';
    }, function (e: any) { boughtSay(e.message, true); });
  }
  function boughtSay(text: string, wrong?: boolean) { var m = $('#bgMsg'); m.textContent = text; m.className = 'callout' + (wrong ? ' loi' : ' info'); }
  function boughtDo(what: string, body: any, b: any) {
    var old = b.textContent; b.disabled = true; b.textContent = 'Working…'; AR.dangGui = true;
    fetch('_bought/' + what, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(okJson).then(function (r: any) {
      if (what === 'add') $('#bgCode').value = ''; boughtSay(r.message); return Promise.all([boughtList(), load()]);
    }).catch(function (e: any) { boughtSay(e.message, true); return boughtList(); }).then(function () { AR.dangGui = false; b.disabled = false; b.textContent = old; });
  }
  /** A click inside the pane. */
  function boughtClick(b: any) {
    var what = b.dataset.bg, o = b.dataset.o; if (what === 'open') return arClose();
    if (what === 'add') { var mail = $('#bgMail').value.trim(), code = $('#bgCode').value.trim(); if (!mail || !code) return boughtSay('Enter the e-mail address you bought with, and the code from the order.', true); return boughtDo('add', { email: mail, code: code }, b); }
    if (what === 'release' && !confirm('Release this server from order ' + o + '? The template stays here and keeps working. To fetch new versions later you need a new code.')) return;
    boughtDo(what, { order: o }, b);
  }
