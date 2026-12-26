import { useEffect, useRef, useState } from 'react';
import { browserStt, enableMic, getMic, player, selectMic, setSettings, useStore } from '../store';
import { loadFree, setProgress } from '../voice/free';
import { FREE_VOICES, type Engine } from '../voice/settings';
import type { Features } from '../voice/personal';

const TAKES = 4;
const SENTENCE = 'Ce matin je prépare trois relances, puis je regarde mon agenda et mes messages.';
interface Voice { id: string; name: string; detail: string; french: boolean }

/** Quel micro, et est-ce qu'il capte : la jauge bouge quand on parle. */
function Microphone() {
  const micOn = useStore((s) => s.micOn);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void enableMic();
  }, []);
  useEffect(() => {
    if (!micOn) return;
    void navigator.mediaDevices.enumerateDevices().then((all) => setDevices(all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default')));
    const data = new Uint8Array(512);
    let frame = 0;
    const draw = () => {
      const analyser = getMic()?.analyser;
      if (analyser && bar.current) {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        bar.current.style.width = `${Math.min(100, Math.sqrt(sum / data.length) * 500)}%`;
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [micOn]);
  const current = getMic();
  const selected = devices.find((d) => d.deviceId === current?.deviceId || d.label === current?.label)?.deviceId ?? '';
  return (
    <section className="connection">
      <h2>Ton micro</h2>
      {micOn ? (
        <>
          <select value={selected} onChange={(e) => void selectMic(e.target.value)} aria-label="Micro">
            {!selected && <option value="">{current?.label}</option>}
            {devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
          </select>
          <div className="meter"><div ref={bar} /></div>
          <p className="meta">Parle : la barre doit bouger nettement. Sinon, choisis un autre micro.</p>
        </>
      ) : <p className="meta">Autorise le micro dans le navigateur.</p>}
    </section>
  );
}

/** Trois moteurs interchangeables, pour la même voix d'homme britannique. */
function Engines() {
  const settings = useStore((s) => s.settings);
  const status = useStore((s) => s.status);
  const [loading, setLoading] = useState('');
  const test = async () => {
    setLoading('Préparation…');
    try {
      setProgress((p) => setLoading(`Téléchargement ${p} %`));
      player.unlock();
      player.say(`test-${Date.now()}`, 0, 'At your service, sir. I have been practising sounding impressed.');
      if (useStore.getState().settings.engine === 'free') await loadFree();
      setLoading('');
    } catch (e) { setLoading((e as Error).message); }
  };
  return (
    <section className="connection">
      <h2>Moteur de voix</h2>
      <select value={settings.engine} onChange={(e) => setSettings({ engine: e.target.value as Engine })} aria-label="Moteur de voix">
        <option value="free">Gratuit : Kokoro, calculé sur cet ordinateur (open source)</option>
        <option value="server">{status?.tts === 'kokoro' ? 'Jarvis : Kokoro sur ton serveur (gratuit)' : 'Payant : ElevenLabs'}</option>
        <option value="browser">Secours : voix du navigateur</option>
      </select>
      {settings.engine === 'free' && (
        <>
          <select value={settings.freeVoice} onChange={(e) => setSettings({ freeVoice: e.target.value })} aria-label="Voix gratuite">
            {FREE_VOICES.map(([id, name]) => <option key={id} value={id}>{name} (britannique)</option>)}
          </select>
          <p className="meta">Premier essai : télécharge le modèle depuis huggingface.co (environ 330 Mo avec carte graphique, 90 Mo sinon), une fois par navigateur. Anglais uniquement.</p>
        </>
      )}
      <div className="row"><button onClick={() => void test()}>Écouter un essai</button>{loading && <span className="meta">{loading}</span>}</div>
      <h2>Ce que tu dis</h2>
      <select value={settings.stt} onChange={(e) => setSettings({ stt: e.target.value as 'browser' | 'server' })} aria-label="Transcription">
        <option value="browser">Gratuit : reconnaissance du navigateur (Chrome envoie l’audio à Google)</option>
        <option value="server">ElevenLabs ou OpenAI (consomme des crédits)</option>
      </select>
      <select value={settings.lang} onChange={(e) => setSettings({ lang: e.target.value as 'en-GB' | 'fr-FR' })} aria-label="Langue parlée">
        <option value="en-GB">Je parle anglais</option>
        <option value="fr-FR">Je parle français</option>
      </select>
    </section>
  );
}

/** Accès à l'ordinateur : une commande à lancer sur le Mac, à arrêter quand on veut. */
function MacAccess() {
  const [mac, setMac] = useState<{ connected: boolean; command: string }>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const read = () => void fetch('/api/mac').then((r) => r.json()).then(setMac).catch(() => {});
    read();
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, []);
  if (!mac?.command) return null;
  return (
    <section className="connection">
      <h2>Accès à mon Mac · {mac.connected ? 'connecté' : 'éteint'}</h2>
      <p className="meta">Ouvrir pages, applications et documents ; chercher et lire les fichiers texte de Documents, Bureau et Téléchargements. Ce qu’il lit part vers le modèle. Lance la commande dans le Terminal du Mac ; Ctrl+C coupe l’accès.</p>
      <div className="row"><button onClick={() => void navigator.clipboard.writeText(mac.command).then(() => setCopied(true))}>{copied ? 'Copiée' : 'Copier la commande'}</button></div>
    </section>
  );
}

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
      {status?.stt === false && <p className="error">{browserStt ? 'Transcription de secours par le navigateur (Chrome envoie l’audio à Google). La clé OpenAI la rend plus fiable.' : 'Pour te comprendre, il faut une clé ElevenLabs ou OpenAI.'}</p>}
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
        <Engines />
        <Microphone />
        <Training />
        <Voices onConnections={onConnections} />
        <MacAccess />
      </div>
    </div>
  );
}
