(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  location.hash = '#/cameras'; await wait(6000);
  const depSel = Array.from(document.querySelectorAll('select[aria-label="Department"]'));
  const rows = depSel.slice(0, 4).map(s => {
    const io = s.parentElement.querySelector('select[aria-label="In or out"]');
    const a = s.getBoundingClientRect(), b = io.getBoundingClientRect();
    const card = s.parentElement.parentElement;
    const title = card.querySelector('p.font-bold');
    return { name: title?.innerText, nameOneLine: title ? title.getBoundingClientRect().height < 30 : null, sameRow: Math.abs(a.top - b.top) < 2, widths: `${Math.round(a.width)}+${Math.round(b.width)}` };
  });
  return JSON.stringify({ cards: depSel.length, aiOffTextFound: document.body.innerText.includes('this door is not counted'), rows }, null, 1);
})()
