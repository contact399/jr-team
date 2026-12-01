/* Jupiter Rain \u00b7 Bins \u2014 non-stock items (customers' pieces, repairs, anything not in Uploadify).
 * Add-on to bins.html: load it with  <script src="bins-ns.js"></script>  just before </body>.
 * Adds an "Add non-stock item" button on the Put-in-bin screen. Each item gets its own ID (NS-001\u2026),
 * a required explanation, an optional owner and an optional photo. These items are never sent to Uploadify. */
(function () {
  if (typeof putBinScreen !== 'function' || typeof call !== 'function') return;

  // 1) Button on the "Put in bin" screen
  var _putBinScreen = putBinScreen;
  putBinScreen = function (preset) {
    _putBinScreen(preset);
    var body = $('body');
    if (body) body.insertAdjacentHTML('afterbegin',
      '<button type="button" class="btn" data-act="nsNew" data-sku="' + esc(preset || '') + '" style="margin-bottom:12px">' +
      '\ud83c\udff7\ufe0f Add non-stock item (no SKU)</button>');
  };

  // 2) The form
  function nsForm(preset) {
    cur.photo = null;
    var names = S.bins.bins.map(function (b) { return b.name; });
    $('body').innerHTML =
      '<div class="msg info">For things that aren\'t in Uploadify \u2014 a customer\'s piece, a repair, a sample. ' +
      'It gets its own number (NS-001\u2026) and stays out of Uploadify.</div>' +
      '<label>Bin</label>' + choices('nsbin', names, preset || '') +
      '<label>What is it? <span class="req">required</span></label>' +
      '<textarea id="nsNote" rows="3" style="width:100%;font:inherit;font-size:17px;padding:10px;border-radius:12px;border:1px solid var(--line)" ' +
      'placeholder="e.g. Mrs. Shah\'s sapphire ring \u2014 in for re-tipping, promised Dec 5"></textarea>' +
      '<label>Whose is it? (optional)</label><input id="nsOwner" placeholder="Customer / owner name">' +
      photoField(false, 'Photo so you remember it') +
      '<div style="height:14px"></div><button type="button" class="btn primary" data-act="nsSave">Save into bin</button>';
    $('nsNote').focus();
  }

  function nsSave(btn) {
    var bin = choiceVal('nsbin'), note = $('nsNote').value.trim(), owner = $('nsOwner').value.trim();
    if (!bin) return bad('Pick a bin');
    if (!note) { $('nsNote').focus(); return bad('Write what it is'); }
    btn.disabled = true; btn.textContent = 'Saving\u2026';
    call('BT_addNonStock', { bin: bin, note: note, owner: owner, photo: cur.photo || '' }).then(function (r) {
      good(r.msg);
      $('body').innerHTML =
        '<div class="msg ok" style="font-size:17px">Saved in <b>' + esc(bin) + '</b>.<br>' +
        'Write <b style="font-size:24px">' + esc(r.sku) + '</b> on its tag or bag.</div>' +
        '<div class="grid" style="margin-top:12px">' +
        '<button type="button" class="btn" data-act="nsNew" data-sku="' + esc(bin) + '">Add another</button>' +
        '<button type="button" class="btn" data-act="go" data-to="bin" data-sku="' + esc(bin) + '">Open ' + esc(bin) + '</button></div>';
      if (typeof load === 'function') load();
    }).catch(function (e) { bad(e.message); btn.disabled = false; btn.textContent = 'Save into bin'; });
  }

  // 3) Show non-stock items clearly; their photos load after the list is on screen (and are kept on this device)
  var nsPhotos = {};
  function getPhoto(sku) {
    if (nsPhotos[sku]) return Promise.resolve(nsPhotos[sku]);
    try { var c = localStorage.getItem('jr_nsph_' + sku); if (c) { nsPhotos[sku] = c; return Promise.resolve(c); } } catch (e) {}
    return call('BT_nsPhoto', sku).then(function (d) {
      if (d) { nsPhotos[sku] = d; try { localStorage.setItem('jr_nsph_' + sku, d); } catch (e) {} }
      return d;
    }).catch(function () { return ''; });
  }
  function dressText(it) {
    if (!it || !it._ns || it._nsDressed) return;
    it._nsDressed = true; it._nsNote = it.Description || '';
    it.Description = '\ud83c\udff7\ufe0f Non-stock \u00b7 ' + (it.Description || '') + (it.Owner ? ' \u00b7 Owner: ' + it.Owner : '');
  }
  /* Called by the bin page after it draws a list: puts each non-stock photo in its row when it arrives. */
  var nsItems = {};
  window.nsFillPhotos = function (r) {
    (r && r.items || []).forEach(function (it) {
      if (!it._ns) return;
      nsItems[it.SKU] = { item: it, bin: r.bin };
      document.querySelectorAll('.cl-item').forEach(function (row) {
        var b = row.querySelector('.tx b'); if (!b || b.textContent !== it.SKU || row.querySelector('[data-act="nsEdit"]')) return;
        var out = row.querySelector('[data-act="go"]');
        var ed = document.createElement('button'); ed.type = 'button'; ed.className = 'btn'; ed.setAttribute('data-act', 'nsEdit'); ed.setAttribute('data-sku', it.SKU); ed.textContent = 'Edit';
        if (out) out.parentNode.insertBefore(ed, out); else row.appendChild(ed);
      });
    });
    (r && r.items || []).forEach(function (it) {
      if (!it._ns || !it._nsPhoto) return;
      getPhoto(it.SKU).then(function (d) {
        if (!d) return; it._photo = d;
        document.querySelectorAll('.cl-item').forEach(function (row) {
          var b = row.querySelector('.tx b'); if (!b || b.textContent !== it.SKU) return;
          var ph = row.querySelector('.ph'); if (!ph) return;
          if (ph.tagName === 'IMG') ph.src = d; else { var im = document.createElement('img'); im.className = 'ph'; im.alt = ''; im.src = d; ph.replaceWith(im); }
        });
      });
    });
  };
  var _call = call;
  call = function (fn) {
    var p = _call.apply(null, arguments);
    if (fn === 'BT_binContents') return p.then(function (r) {
      (r.items || []).forEach(dressText);
      var need = (r.items || []).filter(function (it) { return it._ns && it._nsPhoto; });
      // for the PDF: a promise that settles when every non-stock photo is in
      Object.defineProperty(r, '_photosLoaded', { enumerable: false, get: function () {
        return Promise.all(need.map(function (it) { return getPhoto(it.SKU).then(function (d) { if (d) it._photo = d; }); }));
      } });
      return r;
    });
    if (fn === 'BT_lookupSku') return p.then(function (r) {
      if (!r || !r._ns) return r; dressText(r);
      return r._nsPhoto ? getPhoto(r.SKU).then(function (d) { if (d) r._photo = d; return r; }) : r;
    });
    if (fn === 'BT_bootstrap') return p.then(function (r) {
      (r && r.out || []).concat(r && r.needsBin || []).forEach(dressText);
      return r;
    });
    return p;
  };

  // 3b) Edit a non-stock item, or use its details for a new Uploadify item
  var NS_TA = 'width:100%;font:inherit;font-size:17px;padding:10px;border-radius:12px;border:1px solid var(--line)';
  function nsEdit(sku) {
    var x = nsItems[sku]; if (!x) return;
    var it = x.item; cur.photo = null; cur.nsEditing = sku;
    $('body').innerHTML =
      '<h3 style="margin-top:0">Edit ' + esc(sku) + '</h3>' +
      (it._photo ? '<img class="photo-prev" src="' + esc(it._photo) + '" alt="Current photo">' : '') +
      '<label>What is it? <span class="req">required</span></label><textarea id="nsNote" rows="3" style="' + NS_TA + '">' + esc(it._nsNote || '') + '</textarea>' +
      '<label>Whose is it? (optional)</label><input id="nsOwner" value="' + esc(it.Owner || '') + '" placeholder="Customer / owner name">' +
      photoField(false, it._nsPhoto ? 'Replace the photo' : 'Add a photo') +
      '<div style="height:14px"></div><button type="button" class="btn primary" data-act="nsEditSave" data-sku="' + esc(sku) + '">Save changes</button>' +
      (S.me && S.me.isAdmin ? '<div style="height:10px"></div><button type="button" class="btn" data-act="nsUpl" data-sku="' + esc(sku) + '">Use these details for a new Uploadify item</button>' +
        '<h3>Already in Uploadify?</h3><div class="meta" style="margin:-4px 0 8px">Type its Uploadify SKU to make this a stock item. It stays in ' + esc(x.bin) + '.</div>' +
        '<div class="row" style="display:flex;gap:8px"><input id="nsLinkSku" placeholder="Uploadify SKU" autocapitalize="characters" autocomplete="off" style="flex:1">' +
        '<button type="button" class="btn" data-act="nsLink" data-sku="' + esc(sku) + '" style="width:auto;padding:0 18px">Link</button></div>' : '') +
      '<div style="height:10px"></div><button type="button" class="btn ghost" data-act="go" data-to="bin" data-sku="' + esc(x.bin) + '">Back to ' + esc(x.bin) + '</button>';
    window.scrollTo(0, 0);
  }
  function nsEditSave(btn, sku) {
    var x = nsItems[sku]; if (!x) return;
    var note = $('nsNote').value.trim(), owner = $('nsOwner').value.trim();
    if (!note) { $('nsNote').focus(); return bad('Write what it is'); }
    btn.disabled = true; btn.textContent = 'Saving…';
    var p = { sku: sku, note: note, owner: owner }; if (cur.photo) p.photo = cur.photo;
    call('BT_editNonStock', p).then(function (r) {
      if (cur.photo) { delete nsPhotos[sku]; try { localStorage.removeItem('jr_nsph_' + sku); } catch (e) {} }
      good(r.msg); start('bin', x.bin);
    }).catch(function (e) { bad(e.message); btn.disabled = false; btn.textContent = 'Save changes'; });
  }
  function nsLink(btn, sku) {
    var x = nsItems[sku]; if (!x) return;
    var nk = $('nsLinkSku').value.trim().toUpperCase();
    if (!nk) { $('nsLinkSku').focus(); return bad('Type the Uploadify SKU'); }
    if (!window.confirm('Make ' + sku + ' the stock item ' + nk + '?\n\nIt stays in ' + x.bin + ' and stops being non-stock.')) return;
    btn.disabled = true;
    call('BT_linkNonStock', { sku: sku, newSku: nk }).then(function (r) {
      try { localStorage.removeItem('jr_nsph_' + sku); } catch (e) {}
      good(r.msg); start('bin', x.bin);
    }).catch(function (e) { bad(e.message); btn.disabled = false; });
  }
  var NS_KINDS = ['Ring', 'Necklace', 'Pendant', 'Earrings', 'Bracelet', 'Brooch', 'Watch', 'Loose stone', 'Other'];
  function nsUpl(sku) {
    var x = nsItems[sku]; if (!x) return;
    var it = x.item;
    $('body').innerHTML =
      '<h3 style="margin-top:0">New Uploadify item from ' + esc(sku) + '</h3>' +
      '<div class="msg info">Claude makes the listing in Uploadify with these details and the photo, then turns ' + esc(sku) + ' into that new stock item (same bin) and tells you the SKU.</div>' +
      '<label>Title / description <span class="req">required</span></label><textarea id="uTitle" rows="3" style="' + NS_TA + '">' + esc(it._nsNote || '') + '</textarea>' +
      '<label>Type</label>' + choices('uKind', NS_KINDS, '') +
      '<label>Price (USD) <span class="req">required</span></label><input id="uPrice" inputmode="decimal" placeholder="e.g. 2500">' +
      '<label>Gross weight in grams <span class="req">required</span></label><input id="uWeight" inputmode="decimal" placeholder="e.g. 6.4">' +
      '<label>Metal and stamp <span class="req">required</span></label><input id="uMetal" placeholder="e.g. 18K yellow gold, stamped 750">' +
      '<label>Stones</label>' + choices('uNat', ['Natural', 'Lab-grown', 'No stones', 'Not sure'], '') +
      '<input id="uStones" placeholder="Stone details, e.g. 1.02 ct round diamond, G VS2" style="margin-top:8px">' +
      '<label>Anything else for Claude (optional)</label><input id="uMore" placeholder="e.g. circa 1950s, signed Cartier, SKU to use">' +
      '<div style="height:14px"></div><button type="button" class="btn primary" data-act="nsUplGo" data-sku="' + esc(sku) + '">Send to Claude to list in Uploadify</button>' +
      '<div style="height:10px"></div><button type="button" class="btn ghost" data-act="nsEdit" data-sku="' + esc(sku) + '">Back</button><div id="res"></div>';
    window.scrollTo(0, 0);
  }
  function nsUplGo(btn, sku) {
    var x = nsItems[sku]; if (!x) return;
    var v = function (id) { return $(id).value.trim(); };
    var title = v('uTitle'), price = v('uPrice').replace(/[$,\s]/g, ''), weight = v('uWeight'), metal = v('uMetal');
    if (!title) return bad('Write a title');
    if (!/^\d+(\.\d+)?$/.test(price)) return bad('Enter the price as a number');
    if (!/^\d+(\.\d+)?$/.test(weight)) return bad('Enter the gross weight in grams');
    if (!metal) return bad('Enter the metal and stamp');
    var nat = choiceVal('uNat') || 'Not given', kind = choiceVal('uKind') || 'Not given';
    var tok = JR.token();
    var text = 'List ' + sku + ' in Uploadify';
    var notes = 'From bin ' + x.bin + ' (non-stock item ' + sku + ').';
    var API = 'https://script.google.com/macros/s/AKfycbxOzbHurdAYRDZyKhhbwucdx2fFdLX2hLass8LcaIbxJeYs9rIwNgJMqJIfPhRh2y8C/exec';
    var head = 'Create ONE new inventory item in Uploadify (photo-item-uploadify skill; not an invoice) from the details below. ' +
      'Photo: Photo Link of ' + sku + ' in sheet 1xImEE1iav8eNYMHkfbst-if4q06dG_AN5-c0prwfrDU, Bin Items tab (skip if none). ' +
      'Then link ' + sku + ' to the new SKU: key = that sheet\'s \'Sync Key\'!A2 (never show it); in an app.uploadify.ai tab run fetch(\'' + API +
      '\',{method:\'POST\',body:JSON.stringify({m:\'sync\',f:\'linkNS\',k:KEY,a:[{sku:\'' + sku + '\',newSku:NEWSKU}]})}) and report its reply. Reply with the new SKU. ';
    var det = 'Price: $' + price + ' | Gross weight: ' + weight + ' g | Metal/stamp: ' + metal.slice(0, 60) + ' | Type: ' + kind +
      ' | Stones: ' + nat + (v('uStones') ? ', ' + v('uStones').slice(0, 80) : '') + (v('uMore') ? ' | Notes: ' + v('uMore').slice(0, 100) : '') + ' | Title: ';
    var req = head + det + title.slice(0, Math.max(40, 1000 - head.length - det.length));
    btn.disabled = true; btn.textContent = 'Sending…';
    JR.rpc('tasks', 'api', [tok, 'add', { owner: 'Karan', category: 'Urgent Admin', text: text, notes: notes }]).then(function (r) {
      var t = (r && r.tasks || []).filter(function (t) { return t.text === text && !t.done; }).pop();
      if (!t) throw new Error(r && r.error || 'Could not make the task for Claude.');
      return JR.rpc('tasks', 'askClaude', [tok, t.id, req.slice(0, 1000)]);
    }).then(function (r) {
      if (r && r.error) throw new Error(r.error);
      var msg = r && r.queued ? 'Queued for the office computer. Claude will make the listing within the hour and link ' + sku + ' to it; the new SKU will show on the task "' + text + '" in Tasks.'
        : r && r.chatUrl ? 'Sent. Claude is making the listing now — the new SKU will show on the task "' + text + '" in Tasks.'
        : r && r.needsLink ? 'Saved as a task, but the Claude link isn\'t set up. Open Tasks and use Ask Claude on "' + text + '".'
        : 'Saved. Claude will pick it up shortly — see the task "' + text + '" in Tasks.';
      $('res').innerHTML = '<div class="msg ok" style="margin-top:12px">' + esc(msg) + '</div>';
      btn.textContent = 'Sent';
    }).catch(function (e) { bad(e.message); btn.disabled = false; btn.textContent = 'Send to Claude to list in Uploadify'; });
  }

  // 4) Tap a non-stock photo to see it big
  function bigPhoto(src) {
    var o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.88);z-index:9999;display:flex;align-items:center;justify-content:center;padding:12px';
    o.innerHTML = '<img src="' + src + '" style="max-width:100%;max-height:100%;border-radius:10px">';
    o.addEventListener('click', function () { o.remove(); });
    document.body.appendChild(o);
  }

  document.addEventListener('click', function (e) {
    var img = e.target.closest && e.target.closest('img.ph');
    if (img && /^data:image/.test(img.getAttribute('src') || '')) { e.stopPropagation(); return bigPhoto(img.getAttribute('src')); }
    var b = e.target.closest && e.target.closest('[data-act]');
    if (!b) return;
    var act = b.getAttribute('data-act');
    if (act === 'nsNew') { e.stopPropagation(); return nsForm(choiceVal('pbin') || b.getAttribute('data-sku')); }
    if (act === 'nsSave') { e.stopPropagation(); return nsSave(b); }
    if (act === 'nsEdit') { e.stopPropagation(); return nsEdit(b.getAttribute('data-sku')); }
    if (act === 'nsEditSave') { e.stopPropagation(); return nsEditSave(b, b.getAttribute('data-sku')); }
    if (act === 'nsUpl') { e.stopPropagation(); return nsUpl(b.getAttribute('data-sku')); }
    if (act === 'nsLink') { e.stopPropagation(); return nsLink(b, b.getAttribute('data-sku')); }
    if (act === 'nsUplGo') { e.stopPropagation(); return nsUplGo(b, b.getAttribute('data-sku')); }
  }, true);
})();
