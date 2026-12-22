(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const J = async (u, o) => (await fetch(u, o)).json();
  const hubs = await J('/api/manage/hubs').catch(() => null);
  const out = {};
  // saved password: only its length leaves this page, never the text
  const hubId = 'hub-36e5b48182' || (hubs && (hubs.hubs || hubs)[0]?.id);
  out.hubId = hubId;
  if (hubId) { const pw = await J(`/api/manage/hubs/${hubId}/password`); out.savedPasswordLength = (pw.password || '').length; window.__pwLen = out.savedPasswordLength; }
  // error messages, using addresses that are NOT the NVR (no login attempt on the real NVR)
  const post = b => J('/api/manage/hubs/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  out.unreachable = (await post({ name: 't', brand: 'dahua', host: '10.255.255.1', https: false, http_port: 80, rtsp_port: 554, username: 'admin', password: 'x', channels: 1 })).error;
  out.refused = (await post({ name: 't', brand: 'dahua', host: '127.0.0.1', https: false, http_port: 1, rtsp_port: 2, username: 'admin', password: 'x', channels: 1 })).error;
  return JSON.stringify(out, null, 1);
})()
