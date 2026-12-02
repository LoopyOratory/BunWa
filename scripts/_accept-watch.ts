const API = process.env.BUNWA_URL || 'http://127.0.0.1:3001';
const SESSION = process.env.BUNWA_SESSION || 'personal';
const KEY = process.env.BUNWA_API_KEY || '';

async function getActive(): Promise<any> {
  const res = await fetch(`${API}/api/${SESSION}/calls/active`, {
    headers: { 'X-Api-Key': KEY },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { call?: any };
  return body.call ?? null;
}

console.log(`watching ${SESSION} for incoming calls (accept-only)`);
for (;;) {
  try {
    const call = await getActive();
    if (call && call.outgoing === false && !call.connected) {
      const res = await fetch(`${API}/api/${SESSION}/calls/accept`, {
        method: 'POST',
        headers: { 'X-Api-Key': KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId: call.id, video: false, injectAudio: false }),
      });
      console.log(`accept ${call.id} -> ${res.status}`);
    }
  } catch (err) {
    console.log('watch error', String(err));
  }
  await Bun.sleep(1000);
}
