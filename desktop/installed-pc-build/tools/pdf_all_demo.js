(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const day = new Date().toLocaleDateString('en-CA');
  const post = async b => (await fetch('/api/report-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
  const base = { from: '2026-12-16', to: '2026-12-22', demo: true };
  const ov = await (await fetch(`/api/dept-overview?from=${base.from}&to=${base.to}&demo=1`)).json();
  const ppl = (await (await fetch('/api/dept-people?demo=1')).json()).people;
  const res = [];
  res.push(await post({ ...base }));
  for (const d of ov.departments) res.push(await post({ ...base, dept: d.dept_id }));
  for (const n of ppl) res.push(await post({ ...base, person: n }));
  const real = await post({ from: day, to: day, demo: false });
  return JSON.stringify({ ok: res.filter(r => r.ok).length, total: res.length, errors: res.filter(r => !r.ok).map(r => r.error), real });
})()
