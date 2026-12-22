(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  location.hash = '#/staff'; await wait(4000);
  const out = {};
  const edit = Array.from(document.querySelectorAll('button')).find(b => /^Edit /.test(b.getAttribute('aria-label') || ''));
  out.editFor = edit?.getAttribute('aria-label');
  edit.click(); await wait(1500);
  out.label = (document.body.innerText.match(/Face photos \([^)]*\)/) || [''])[0];
  const thumb = Array.from(document.querySelectorAll('img')).find(i => i.title === 'Click to see it big' && i.className.includes('h-14'));
  out.thumbShown = thumb ? `${thumb.width}x${thumb.height}` : null;
  thumb.click(); await wait(1200);
  const ov = Array.from(document.body.children).find(d => d.tagName === 'DIV' && d.style.position === 'fixed' && d.style.zIndex === '9999');
  const big = ov?.querySelector('img');
  out.overlayOpen = !!ov; out.bigShown = big ? `${Math.round(big.getBoundingClientRect().width)}x${Math.round(big.getBoundingClientRect().height)}` : null;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait(400);
  out.closedByEsc = !document.body.contains(ov);
  const avatar = Array.from(document.querySelectorAll('img')).find(i => i.title === 'Click to see it big' && i.className.includes('h-12'));
  avatar.click(); await wait(800);
  const ov2 = Array.from(document.body.children).find(d => d.tagName === 'DIV' && d.style.zIndex === '9999');
  out.listPhotoOpens = !!ov2; ov2?.click(); await wait(300);
  out.closedByClick = !document.body.contains(ov2);
  const cancel = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Cancel'); cancel?.click();
  return JSON.stringify(out, null, 1);
})()
