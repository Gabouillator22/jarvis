import { describe, expect, it } from 'vitest';
import { KokoroTts } from '../src/speech/kokoro.js';

/** Faux moteur : renvoie le texte reçu, meurt sur « boom ». */
const FAKE = `require('readline').createInterface({input:process.stdin}).on('line',l=>{const r=JSON.parse(l);
if(r.text==='boom')process.exit(1);console.log(JSON.stringify({id:r.id,audio:Buffer.from(r.voice+':'+r.text+':'+process.pid).toString('base64')}))})`;
const make = () => new KokoroTts({ dir: '/absent', command: [process.execPath, '-e', FAKE] });
const signal = () => AbortSignal.timeout(5000);

describe('voix Kokoro', () => {
  it('garde un seul processus chaud et met les répliques courtes en cache', async () => {
    const tts = make();
    const a = await tts.speak('One moment, sir.', signal());
    const b = await tts.speak('Let me check.', signal());
    expect(a.mime).toBe('audio/wav');
    expect(a.audio.toString().startsWith('bm_george:One moment, sir.:')).toBe(true);
    expect(a.audio.toString().split(':').pop()).toBe(b.audio.toString().split(':').pop());
    expect(await tts.speak('One moment, sir.', signal())).toBe(a);
    tts.close();
  });
  it('redémarre après un plantage, puis renonce au bout de trois', async () => {
    const tts = make();
    await expect(tts.speak('boom', signal())).rejects.toThrow();
    await expect(tts.speak('Still here.', signal())).resolves.toBeTruthy();
    for (let i = 0; i < 3; i++) await expect(tts.speak('boom', signal())).rejects.toThrow();
    expect(tts.ready()).toBe(false);
    expect(tts.notice).toContain('navigateur');
    tts.close();
  });
  it('ne calcule pas une phrase déjà interrompue', async () => {
    await expect(make().speak('Never heard.', AbortSignal.abort())).rejects.toThrow('interrompu');
  });
  it('n’est pas prête sans installation', () => {
    expect(new KokoroTts({ dir: '/absent' }).ready()).toBe(false);
  });
});
