import { useEffect, useRef, useState } from 'react';
import { browserStt, enableMic, getMic, useStore } from '../store';
import type { Features } from '../voice/personal';

const TAKES = 4;
const SENTENCE = 'Ce matin je prépare trois relances, puis je regarde mon agenda et mes messages.';
interface Voice { id: string; name: string; detail: string; french: boolean }

function Training() {
  const { micOn, wakeTrained } = useStore();
  const [step, setStep] = useState(-1);
  const [error, setError] = useState('');
  const [heard, setHeard] = useState(false);
  const busy = step >= 0;

  // Essai réel après l'apprentissage : on attend que le mot d'éveil soit reconnu.
  const [testing, setTesting] = useState(false);
  const listening = useStore((s) => s.listening);
  useEffect(() => { if (testing && listening) { setHeard(true); setTesting(false); } }, [listening, testing]);

  const train = async () => {
    setError('');
    setHeard(false);
    setTesting(false);
    try {
      await enableMic();
      const mic = getMic();
      if (!mic) throw new Error('Autorise le micro dans le navigateur, puis recommence.');
      const takes: Features[] = [];
      for (let i = 0; i < TAKES; i++) { setStep(i); takes.push(await mic.takeWake()); }
      setStep(TAKES);
      mic.train(takes, await mic.takeOrdinary());
      useStore.setState({ wakeTrained: true });
      setTesting(true);
    } catch (e) { setError((e as Error).message); } finally { setStep(-1); }
  };

  return (
    <section className="connection">
      <h2>« Hey Jarvis » avec ta voix</h2>
      <p className="meta">Le modèle d'origine ne reconnaît bien que l'accent anglais. Quatre prises suffisent. Rien ne quitte ton navigateur ; à refaire une fois par appareil.</p>
      {busy && <div className="takes">{Array.from({ length: TAKES + 1 }, (_, i) => <span key={i} className={i < step ? 'done' : ''} />)}</div>}
      {busy && <p className="big" aria-live="polite">{step < TAKES ? `Dis « Hey Jarvis » (${step + 1} sur ${TAKES})` : `Lis : ${SENTENCE}`}</p>}
      {testing && <p className="big">Appris. Essaie : dis « Hey Jarvis »</p>}
      {heard && <p className="big">Je t'ai reconnu.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="primary" disabled={busy} onClick={() => void train()}>{wakeTrained ? 'Refaire l’apprentissage' : micOn ? 'Commencer' : 'Activer le micro et commencer'}</button></div>
    </section>
  );
}

function Voices({ onConnections }: { onConnections: () => void }) {
  const status = useStore((s) => s.status);
  const [voices, setVoices] = useState<Voice[]>();
  const [current, setCurrent] = useState<string>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const playing = useRef<HTMLAudioElement>(undefined);
  const call = async (path: string, method = 'GET') => {
    const res = await fetch(path, { method });
    if (!res.ok) throw new Error((await res.json()).error ?? `Erreur ${res.status}`);
    return res;
  };
  useEffect(() => {
    call('/api/voices').then((r) => r.json()).then((r) => { setVoices(r.voices); setCurrent(r.current); }).catch((e: Error) => setError(e.message));
    return () => playing.current?.pause();
  }, []);
  const run = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    setError('');
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const listen = (id: string) => run(id, async () => {
    playing.current?.pause();
    const url = URL.createObjectURL(await (await call(`/api/voices/${id}/preview`, 'POST')).blob());
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    playing.current = audio;
    await audio.play();
  });
  return (
    <section className="connection">
      <h2>Sa voix</h2>
      {status?.tts === 'browser' && <p className="error">{status.ttsNotice ?? 'Tu entends la voix de secours du navigateur. La vraie voix demande une clé ElevenLabs.'}</p>}
      {status?.stt === false && <p className="error">{browserStt ? 'Transcription de secours par le navigateur (Chrome envoie l’audio à Google). La clé OpenAI la rend plus fiable.' : 'Pour te comprendre, il faut une clé OpenAI.'}</p>}
      {(status?.tts === 'browser' || status?.stt === false) && <div className="row"><button className="primary" onClick={onConnections}>Ajouter les clés</button></div>}
      {error && <p className="error" role="alert">{error}</p>}
      {voices?.map((v) => (
        <div key={v.id} className={`voice-row ${v.id === current ? 'current' : ''}`}>
          <span>{v.name}<span className="meta">{[v.french && 'français vérifié', v.detail].filter(Boolean).join(' · ')}</span></span>
          <span className="row">
            <button disabled={Boolean(busy)} onClick={() => void listen(v.id)}>{busy === v.id ? '…' : 'Écouter'}</button>
            <button disabled={Boolean(busy) || v.id === current} onClick={() => void run(v.id, async () => { await call(`/api/voices/${v.id}/select`, 'POST'); setCurrent(v.id); })}>{v.id === current ? 'Choisie' : 'Choisir'}</button>
          </span>
        </div>
      ))}
    </section>
  );
}

export function VoiceSetup({ onClose, onConnections }: { onClose: () => void; onConnections: () => void }) {
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Voix" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="sheet">
        <header><h2>Voix</h2><button autoFocus onClick={onClose}>Fermer</button></header>
        <Training />
        <Voices onConnections={onConnections} />
      </div>
    </div>
  );
}
