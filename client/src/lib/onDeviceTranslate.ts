// Chrome's built-in translator: runs on the device, free and nearly instant (desktop Chrome 138+).
// Anything else (other browsers, a language pair it lacks, a model not downloaded yet, an API that hangs)
// gives null, and the caller asks the server instead.
type Translator = { translate(text: string): Promise<string> };
type Pair = { sourceLanguage: string; targetLanguage: string };
type TranslatorApi = { availability(p: Pair): Promise<string>; create(p: Pair): Promise<Translator> };

const FIND_MS = 1500; // some Chrome builds never answer availability(): don't hold a caption longer than this
const TRANSLATE_MS = 3000;
const RETRY_MS = 60_000; // after a miss, ask the server for a minute before checking this pair again

const api = () => (globalThis as unknown as { Translator?: TranslatorApi }).Translator;
const ready = new Map<string, Promise<Translator | null>>();
const missedAt = new Map<string, number>();
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

function get(from: string, to: string, allowDownload: boolean): Promise<Translator | null> {
  const key = `${from}>${to}`;
  const known = ready.get(key);
  if (known) return known;
  const T = api();
  if (!T || (!allowDownload && Date.now() - (missedAt.get(key) ?? -Infinity) < RETRY_MS)) return Promise.resolve(null);
  const pair = { sourceLanguage: from, targetLanguage: to };
  // create() may download a model, which Chrome only allows right after a click; otherwise use what's already there
  const made = allowDownload
    ? T.create(pair).catch(() => null)
    : within(T.availability(pair), FIND_MS)
        .then((a) => (a === "available" ? T.create(pair) : null))
        .catch(() => null);
  ready.set(key, made);
  void made.then((t) => {
    if (t) return;
    ready.delete(key); // a miss isn't final: the model may finish downloading later
    missedAt.set(key, Date.now());
  });
  return made;
}

/** The translation made on this device, or null when it can't be done here (quickly). */
export async function translateOnDevice(text: string, from: string, to: string): Promise<string | null> {
  if (from === to) return text;
  const t = await within(get(from, to, false), FIND_MS);
  if (!t) return null;
  try {
    return (await within(t.translate(text), TRANSLATE_MS)) || null;
  } catch {
    return null;
  }
}

/** Call from a click: starts downloading the language models for these pairs (Chrome needs a user action for that). */
export function prepareOnDevice(froms: string[], to: string) {
  for (const from of new Set(froms)) if (from !== to) void get(from, to, true);
}
