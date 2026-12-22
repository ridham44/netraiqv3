(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (location.hash !== '#/deptreport') { location.hash = '#/deptreport'; await wait(3000); }
  const box = Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes('Demo data'))?.querySelector('input');
  if (box && !box.checked) box.click();
  await wait(3500);
  const txt = () => document.body.innerText;
  const sels = () => Array.from(document.querySelectorAll('select')).filter(s => s.options[0] && /All (departments|people)/.test(s.options[0].text));
  const set = (s, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })); };
  const rows = () => Array.from(document.querySelectorAll('tbody tr')).slice(0, 4).map(r => r.innerText.replace(/\t/g, ' | '));
  const viewTabs = Array.from(document.querySelectorAll('button')).some(b => /^(Department|Person)$/.test(b.textContent.trim()));
  let [ds, ps] = sels();
  const out = { viewTabsGone: !viewTabs, deptOptions: Array.from(ds.options).map(o => o.text), peopleOptions: ps.options.length + ' (' + Array.from(ps.options).slice(0, 4).map(o => o.text).join(', ') + ' ...)' };
  out.all = { banner: txt().includes('made-up demo data'), title: txt().includes('All departments'), rows: rows() };
  set(ds, ds.options[2].value); await wait(3000);
  out.dept = { chosen: ds.options[ds.selectedIndex].text, title: (txt().match(/Who visited ([^\n]+)/) || [])[1], hourChart: txt().includes('People coming in by hour'), rows: rows() };
  [ds, ps] = sels(); set(ps, ps.options[1].value); await wait(3000);
  out.personInDept = { chosen: ps.options[ps.selectedIndex].text, summary: txt().includes('Summary'), tables: document.querySelectorAll('table').length, rows: rows() };
  [ds, ps] = sels(); set(ds, ''); await wait(3000);
  out.personAll = { tables: document.querySelectorAll('table').length, rows: rows() };
  [ds, ps] = sels(); set(ps, ''); await wait(2500);
  out.backToAll = txt().includes('Click a department');
  if (box && box.checked) box.click();
  return JSON.stringify(out, null, 1);
})()
