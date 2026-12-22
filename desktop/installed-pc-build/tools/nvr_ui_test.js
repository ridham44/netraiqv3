(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  location.hash = '#/setup'; await wait(3500);
  const editBtn = Array.from(document.querySelectorAll('button')).find(b => /^Edit$/.test(b.textContent.trim()) && b.closest('div')?.innerText.includes('192.168.0.200'));
  if (!editBtn) return JSON.stringify({ error: 'no NVR Edit button', buttons: Array.from(document.querySelectorAll('button')).map(b => b.textContent.trim()).filter(Boolean).slice(0, 40) });
  editBtn.click(); await wait(1500);
  const show = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Show');
  const input = show?.parentElement.querySelector('input');
  const out = { showButton: !!show, typeBefore: input?.type, hint: (document.body.innerText.match(/Leave empty[^\n]*/) || [''])[0] };
  if (show) { show.click(); await wait(1500); out.typeAfter = input.type; out.filledLength = input.value.length; out.button = show.textContent.trim(); }
  const cancel = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Cancel'); cancel && cancel.click();
  await wait(800);
  location.hash = '#/cameras'; await wait(15000);
  const t = document.body.innerText;
  out.cameraErrors = (t.match(/(No NVR password|refused the login|LOCKED|Cannot reach|blocked this PC|HTTP Error)[^\n]*/g) || []).slice(0, 3);
  out.pictures = Array.from(document.querySelectorAll('img, canvas')).filter(x => (x.naturalWidth || x.width) > 100).length;
  return JSON.stringify(out, null, 1);
})()
