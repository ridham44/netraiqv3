(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (location.hash !== '#/deptreport') { location.hash = '#/deptreport'; await wait(3000); }
  const box = Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes('Demo data'))?.querySelector('input');
  if (box && !box.checked) box.click();
  await wait(2500);
  const setIn = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const setSel = (s, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })); };
  const dates = document.querySelectorAll('input[type=date]');
  setIn(dates[0], '2026-12-16'); await wait(2500);
  const btn = () => Array.from(document.querySelectorAll('button')).find(b => /Download PDF|Making PDF/.test(b.textContent));
  const sels = () => Array.from(document.querySelectorAll('select')).filter(s => s.options[0] && /All (departments|people)/.test(s.options[0].text));
  const out = { button: !!btn() };
  const click = async (label) => { btn().click(); await wait(300); const making = btn().textContent; for (let i = 0; i < 60 && /Making/.test(btn().textContent); i++) await wait(500); out[label] = { sawMaking: /Making/.test(making), toast: (document.body.innerText.match(/PDF saved[^\n]*\n?[^\n]*/) || document.body.innerText.match(/Could not[^\n]*/) || [''])[0] }; await wait(1500); };
  await click('all');
  let [ds, ps] = sels(); setSel(ds, ds.options[2].value); await wait(2500);
  await click('dept');
  [ds, ps] = sels(); setSel(ps, Array.from(ps.options).find(o => o.text === 'Isha Desai').value); await wait(2500);
  await click('personInDept');
  [ds, ps] = sels(); setSel(ds, ''); await wait(2500);
  await click('person');
  [ds, ps] = sels(); setSel(ps, ''); setIn(document.querySelectorAll('input[type=date]')[0], new Date().toLocaleDateString('en-CA'));
  if (box && box.checked) box.click();
  return JSON.stringify(out, null, 1);
})()
