(async () => {
  const J = async (u) => (await fetch(u)).json();
  const from = '2026-12-16', to = '2026-12-22', q = `from=${from}&to=${to}&demo=1`;
  const esc = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const csv = rows => rows.map(r => r.map(esc).join(',')).join('\r\n') + '\r\n';
  const hm = s => s ? s.slice(0, 16) : '';
  const hr = h => String(h).padStart(2, '0') + ':00';
  const files = {};
  const ov = await J(`/api/dept-overview?${q}`);
  const head = t => [[t], ['Period', `${from} to ${to}`], ['Note', 'DEMO - made-up data for demonstration'], []];
  files['01 All departments.csv'] = csv([...head('All departments - visits report'),
    ['Rank', 'Department', 'Visits', 'Known people', 'Unknown people', 'Total time (min)', 'Average stay (min)', 'Busiest hour', 'Inside now'],
    ...ov.departments.map((d, i) => [i + 1, d.dept, d.visits, d.people, d.unknown, d.minutes, d.avg, hr(d.busiest), d.inside]),
    [], ['Total', '', ov.totals.visits, ov.totals.people, ov.totals.unknown],
    [], ['Most visited', ov.departments[0].dept]]);
  const ppl = (await J('/api/dept-people?demo=1')).people;
  let n = 2;
  for (const d of ov.departments) {
    const dt = await J(`/api/dept-detail?dept=${encodeURIComponent(d.dept_id)}&${q}`);
    files[`${String(n++).padStart(2, '0')} Department - ${dt.dept}.csv`] = csv([...head(`Department report - ${dt.dept}`),
      ['Visits', dt.visits], ['Known people', dt.people_count], ['Unknown people', dt.unknown], ['Average stay (min)', dt.avg], ['Busiest hour', hr(dt.busiest)], ['Inside now', dt.inside.join('; ')], [],
      ['Person', 'Visits', 'Total time (min)', 'First in', 'Last out'],
      ...dt.people.map(p => [p.name, p.visits, p.minutes, hm(p.first_in), hm(p.last_out)]),
      ['Unknown people', dt.unknown, '', '', ''], [],
      ['Hour', 'People coming in'], ...dt.hours.map((c, h) => [hr(h), c]).filter(r => r[1] > 0)]);
  }
  const allP = [['Person', 'Visits', 'Total time (min)', 'Departments visited', 'Most visited department']];
  for (const name of ppl) {
    const pr = await J(`/api/dept-report?person=${encodeURIComponent(name)}&${q}`);
    const sm = [...pr.summary].sort((a, b) => b.visits - a.visits);
    allP.push([name, pr.visits.length, pr.summary.reduce((s, x) => s + (x.minutes || 0), 0), sm.map(s => s.dept).join('; '), sm[0]?.dept || '']);
    files[`Person - ${name}.csv`] = csv([...head(`Person report - ${name}`),
      ['Summary'], ['Department', 'Visits', 'Total time (min)', 'First in', 'Last out'],
      ...sm.map(s => [s.dept, s.visits, s.minutes, hm(s.first_in), hm(s.last_out)]), [],
      ['Visits'], ['Date', 'Department', 'In', 'Out', 'Minutes', 'How it ended'],
      ...pr.visits.map(v => [v.day, v.dept, hm(v.in).slice(11), hm(v.out).slice(11), v.minutes ?? '', v.how])]);
  }
  files[`${String(n).padStart(2, '0')} All people summary.csv`] = csv([...head('All people - summary'), ...allP]);
  return JSON.stringify(files);
})()
