(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  location.hash = '#/staff'; await wait(5000);
  const sels = Array.from(document.querySelectorAll('select')).filter(s => s.options[0] && /This is/.test(s.options[0].text));
  const cards = sels.map(s => {
    let card = s; for (let k = 0; k < 6 && card && !/Looks like|Not recognised|Unknown/i.test(card.innerText.split('\n')[0] || ''); k++) card = card.parentElement;
    const title = (card?.innerText.match(/Looks like [^\n]+/) || [card?.innerText.split('\n')[0] || ''])[0];
    const save = Array.from(s.parentElement.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save');
    return { title, selected: s.options[s.selectedIndex]?.text, saveButton: !!save, saveEnabled: save ? !save.disabled : null };
  });
  return JSON.stringify({ groups: cards.length, withGuess: cards.filter(c => /Looks like/.test(c.title)).length,
    guessPreselected: cards.filter(c => /Looks like/.test(c.title) && c.title.replace('Looks like ', '').trim() === (c.selected || '').replace(' ✓', '').trim()).length,
    sample: cards.slice(0, 5) }, null, 1);
})()
