/**
 * What the app actually says, captured from the page.
 *
 * Headless Chrome ships no voices, so a fake engine is installed
 * BEFORE the app boots: it reports one on-device voice and records
 * every utterance. That is enough to prove the wiring, the language
 * choice and the sentence, which is what can be wrong in the app and
 * right in the unit tests.
 *
 *   node speech-probe.mjs <baseUrl> "<sentence>" [--remote-only]
 */
const BASE = process.argv[2] ?? 'http://localhost:3123';
const SENTENCE = process.argv[3] ?? '30 birds died and I gave them 2 bags of feed';
const REMOTE_ONLY = process.argv.includes('--remote-only');

const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
const page = list.find((t) => t.type === 'page');
const c = await new Promise((resolve) => {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map(); let id = 0;
  ws.onopen = () => resolve({ send(m, p = {}) { id += 1; ws.send(JSON.stringify({ id, method: m, params: p })); return new Promise((res, rej) => pending.set(id, { res, rej })); }, close: () => ws.close() });
  ws.onmessage = (raw) => { const m = JSON.parse(raw.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (e) => c.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }).then((r) => r.result?.value);

await c.send('Page.enable'); await c.send('Runtime.enable');

const FAKE = `(() => {
  const voices = ${REMOTE_ONLY
    ? `[{ name: 'Google UK English', lang: 'en-GB', localService: false, default: true, voiceURI: 'g' }]`
    : `[{ name: 'Google UK English', lang: 'en-GB', localService: false, default: true, voiceURI: 'g' },
        { name: 'Nigeria', lang: 'en-NG', localService: true, default: false, voiceURI: 'ng' }]`};
  window.__spoken = [];
  window.SpeechSynthesisUtterance = function (text) { this.text = text; };
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      getVoices: () => voices,
      speak(u) { window.__spoken.push({ text: u.text, voice: u.voice && u.voice.name, lang: u.lang }); if (u.onend) setTimeout(u.onend, 10); },
      cancel() {},
      addEventListener() {}, removeEventListener() {},
    },
  });
})()`;
await c.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE });

await c.send('Page.navigate', { url: BASE + '/' });
await sleep(2500);
await ev(`(() => { localStorage.setItem('fsm.app.token','t'); localStorage.setItem('fsm.app.user',JSON.stringify({id:1,name:'v'})); localStorage.setItem('fsm.app.currentFarmId','farm-1'); return 1; })()`);
await c.send('Page.navigate', { url: BASE + '/cycles/cycle-1/record' });
await sleep(7000);

console.log(`=== "${SENTENCE}"${REMOTE_ONLY ? '  [only a server voice available]' : ''} ===`);
await ev(`(() => {
  const ta = document.querySelector('textarea');
  const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  set.call(ta, ${JSON.stringify(SENTENCE)});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
})()`);
await sleep(2000);

console.log('BUTTON:', await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => /read it back|^stop$/i.test(x.innerText.trim()));
  return b ? 'shown: ' + b.innerText.trim() : 'not shown';
})()`));

console.log('TAP:', await ev(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => /read it back/i.test(x.innerText));
  if (!b) return 'nothing to tap'; b.click(); return 'tapped';
})()`));
await sleep(1200);
console.log('SPOKEN:', await ev(`JSON.stringify(window.__spoken)`));
c.close();
