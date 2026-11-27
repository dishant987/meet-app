// Landing page pieces: the feature "bento" with small live demos, the language strip and the count-up numbers.
// Demos are decorative (aria-hidden); each card's title and text carry the meaning.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Aperture, CalendarPlus, Captions, Check, DoorOpen, Film, Languages, ListChecks, MessageCircleQuestion, NotebookPen, Presentation, Search, Users, Vote } from "lucide-react";
import { cn } from "cn";

const d = (ms: number) => ({ ["--d" as string]: `${ms}ms` }) as CSSProperties;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Moves the card light (.spotlight) to the pointer. One handler for the whole grid. */
function moveSpotlight(e: PointerEvent<HTMLElement>) {
  const card = (e.target as HTMLElement).closest<HTMLElement>(".spotlight");
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty("--mx", `${e.clientX - r.left}px`);
  card.style.setProperty("--my", `${e.clientY - r.top}px`);
}

function Card({ Icon, title, text, className, delay = 0, children }: { Icon: typeof Captions; title: string; text: string; className?: string; delay?: number; children?: ReactNode }) {
  return (
    <li
      className={cn("reveal spotlight group flex flex-col overflow-hidden rounded-3xl border border-border bg-card p-6 transition-colors duration-300 hover:border-brand/50", className)}
      style={{ ["--reveal-delay" as string]: `${delay}ms` }}
    >
      <span className="mb-4 flex size-10 items-center justify-center rounded-2xl bg-brand/15 text-brand-ink transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6">
        <Icon className="size-5" aria-hidden />
      </span>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{text}</p>
      {children && (
        <div className="mt-6 flex-1" aria-hidden>
          {children}
        </div>
      )}
    </li>
  );
}

// ---------- demos ----------

const SAID = [
  { who: "Asha", from: "kal ka launch hum Friday ko karenge", lang: "English", to: "We'll do the launch on Friday." },
  { who: "Ravi", from: "Designs are ready, I'll start on Monday.", lang: "हिन्दी", to: "डिज़ाइन तैयार हैं, मैं सोमवार से शुरू करूँगा।" },
  { who: "Sara", from: "La API estará lista el miércoles.", lang: "English", to: "The API will be ready on Wednesday." },
];

function CaptionsDemo() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (reducedMotion()) return;
    const t = setInterval(() => setI((x) => (x + 1) % SAID.length), 3200);
    return () => clearInterval(t);
  }, []);
  const s = SAID[i]!;
  return (
    <div className="dark rounded-2xl bg-ink-950 p-4 text-white">
      <div className="mb-3 flex items-center justify-between text-[11px] text-ink-300">
        <span className="flex items-center gap-1.5">
          <Captions className="size-3.5 text-brand" /> Live captions
        </span>
        <span className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2 py-0.5">
          <Languages className="size-3" /> Show in {s.lang}
        </span>
      </div>
      <div key={i} className="tick-in space-y-1.5">
        <p className="text-xs text-ink-500">
          <span className="font-semibold text-ink-300">{s.who}</span> said: {s.from}
        </p>
        <p className="text-base leading-snug sm:text-lg">
          <span className="mr-2 font-semibold text-brand">{s.who}</span>
          {s.to}
        </p>
      </div>
    </div>
  );
}

function PollDemo() {
  const rows = [
    { o: "Monday", n: 2, w: 18 },
    { o: "Thursday", n: 7, w: 64 },
    { o: "Friday", n: 2, w: 18 },
  ];
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Which day do we launch?</p>
      {rows.map((r, k) => (
        <div key={r.o} className="relative overflow-hidden rounded-xl border border-border px-3 py-2 text-sm">
          <span className={cn("grow-x absolute inset-y-0 left-0", r.w > 50 ? "bg-brand/35" : "bg-muted")} style={{ width: `${r.w}%`, ...d(200 + k * 150) }} />
          <span className="relative flex justify-between">
            <span className={cn(r.w > 50 && "font-semibold")}>{r.o}</span>
            <span className="text-muted-foreground tabular-nums">
              {r.n} · {r.w}%
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

function WhiteboardDemo() {
  const stroke = "stroke-foreground/80";
  return (
    <svg viewBox="0 0 300 150" className="h-36 w-full rounded-2xl border border-dashed border-border bg-muted/30" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path pathLength={1} className={cn("draw-path", stroke)} style={{ ["--len" as string]: 1, ...d(100) }} d="M28 38 h84 a8 8 0 0 1 8 8 v40 a8 8 0 0 1 -8 8 h-84 a8 8 0 0 1 -8 -8 v-40 a8 8 0 0 1 8 -8z" />
      <path pathLength={1} className={cn("draw-path", stroke)} style={{ ["--len" as string]: 1, ...d(700) }} d="M126 66 C150 62 162 60 182 64" />
      <path pathLength={1} className={cn("draw-path", stroke)} style={{ ["--len" as string]: 1, ...d(1100) }} d="M174 56 l10 8 -10 8" />
      <path pathLength={1} className="draw-path stroke-brand" style={{ ["--len" as string]: 1, ...d(1300) }} d="M236 64 m-38 0 a38 30 0 1 0 76 0 a38 30 0 1 0 -76 0" />
      <path pathLength={1} className="draw-path stroke-brand" style={{ ["--len" as string]: 1, ...d(1900) }} d="M40 120 c18 -10 30 10 48 0 s30 -10 48 0 s30 10 48 0" />
      <text x="70" y="70" textAnchor="middle" className="fill-muted-foreground text-[12px]">idea</text>
      <text x="236" y="69" textAnchor="middle" className="fill-muted-foreground text-[12px]">launch</text>
    </svg>
  );
}

function NotesDemo() {
  const lines = ["Ship onboarding on Thursday", "Keep settings for next sprint", "Email the waitlist the same day"];
  return (
    <div className="space-y-2.5">
      <div className="space-y-1.5">
        <span className="block h-2 w-11/12 rounded-full bg-muted" />
        <span className="block h-2 w-3/4 rounded-full bg-muted" />
      </div>
      <p className="pt-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Decisions</p>
      {lines.map((t, k) => (
        <p key={t} className="rise flex items-center gap-2 text-sm" style={d(300 + k * 250)}>
          <span className="check-pop flex size-4 shrink-0 items-center justify-center rounded-full bg-brand text-ink-950" style={d(300 + k * 250)}>
            <Check className="size-3" strokeWidth={3} />
          </span>
          {t}
        </p>
      ))}
    </div>
  );
}

function ActionsDemo() {
  const items = [
    ["Build the welcome screens", "Ravi", true],
    ["Finish the invite API", "Sara", true],
    ["Test the release", "Aman", false],
  ] as const;
  return (
    <ul className="divide-y divide-border">
      {items.map(([task, owner, done], k) => (
        <li key={task} className="flex items-center gap-2.5 py-2 text-sm">
          <span className="flex size-4 shrink-0 items-center justify-center rounded-md border border-border">
            {done && (
              <span className="check-pop flex size-4 items-center justify-center rounded-md bg-brand text-ink-950" style={d(500 + k * 500)}>
                <Check className="size-3" strokeWidth={3} />
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">
            <span className={cn(done && "strike text-muted-foreground")} style={d(650 + k * 500)}>
              {task}
            </span>
          </span>
          <span className="rounded-md bg-brand/20 px-1.5 py-0.5 text-xs font-medium">{owner}</span>
        </li>
      ))}
    </ul>
  );
}

function AskDemo() {
  return (
    <div className="space-y-2.5 text-sm">
      <p className="rise ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-foreground px-3 py-2 text-background" style={d(200)}>
        What did we decide about the launch?
      </p>
      <p className="rise w-fit max-w-[90%] rounded-2xl rounded-bl-md border border-border bg-background px-3 py-2" style={d(900)}>
        Ship on Thursday. Ravi does the welcome screens by Monday <span className="text-muted-foreground">[10:42]</span>.
      </p>
    </div>
  );
}

const MORE = [
  { Icon: Film, title: "Recordings", text: "Record and replay on the notes page." },
  { Icon: DoorOpen, title: "Host controls", text: "Waiting room, lock, mute, remove." },
  { Icon: CalendarPlus, title: "Schedule & calendar", text: "Invites, repeats, calendar sync." },
  { Icon: Users, title: "Teams", text: "Shared meetings, notes and roles." },
  { Icon: Search, title: "Search everything", text: "Every word said, written or noted." },
  { Icon: Aperture, title: "Background blur", text: "Runs on your own device." },
];

/** Bento grid: the big features with live demos, then the rest as small tiles. */
export function FeatureBento() {
  return (
    <div onPointerMove={moveSpotlight}>
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card Icon={Captions} title="Captions in your language" text="Everyone reads along live. Each person picks a language, and what others say is translated for them, Hinglish included." className="lg:col-span-2">
          <CaptionsDemo />
        </Card>
        <Card Icon={Vote} title="Live polls" text="Ask the room, watch votes come in. Results land in the notes." delay={80}>
          <PollDemo />
        </Card>
        <Card Icon={Presentation} title="Shared whiteboard" text="Sketch it out together. The board is saved with the meeting." delay={0}>
          <WhiteboardDemo />
        </Card>
        <Card Icon={NotebookPen} title="AI notes" text="Summary, decisions and to-dos with owners, ready when the call ends." delay={80}>
          <NotesDemo />
        </Card>
        <Card Icon={ListChecks} title="Action items" text="Every to-do from every meeting in one list. Tick them off." delay={160}>
          <ActionsDemo />
        </Card>
        <Card Icon={MessageCircleQuestion} title="Ask AI about a meeting" text="Ask in plain words. Answers come only from what was said, with the time." className="lg:col-span-2">
          <AskDemo />
        </Card>
        <li className="reveal grid grid-cols-2 gap-3 rounded-3xl border border-border bg-muted/40 p-4" style={{ ["--reveal-delay" as string]: "80ms" }}>
          {MORE.map(({ Icon, title }) => (
            <div key={title} className="flex flex-col gap-2 rounded-2xl bg-card p-3">
              <Icon className="size-4 text-brand-ink" aria-hidden />
              <span className="text-sm leading-tight font-medium">{title}</span>
            </div>
          ))}
        </li>
      </ul>
    </div>
  );
}

// ---------- language strip ----------

const LANGS = ["English", "हिन्दी", "ગુજરાતી", "मराठी", "தமிழ்", "తెలుగు", "Español", "Français", "Deutsch"];

export function LanguageMarquee() {
  const row = (hidden: boolean) => (
    <ul className="flex shrink-0 items-center gap-10 pr-10" aria-hidden={hidden || undefined}>
      {LANGS.map((l) => (
        <li key={l} className="flex items-center gap-10 text-lg font-medium whitespace-nowrap text-muted-foreground sm:text-xl">
          {l}
          <span className="size-1.5 rounded-full bg-brand" aria-hidden />
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-label="Caption languages" className="border-y border-border bg-muted/30 py-6">
      <p className="mb-4 text-center text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">Captions and translation in 9 languages</p>
      <div className="marquee-wrap overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]">
        <div className="marquee flex w-max">
          {row(false)}
          {row(true)}
        </div>
      </div>
    </section>
  );
}

// ---------- numbers ----------

/** Counts from 0 to `to` once it's on screen (instantly with reduced motion). */
function CountUp({ to, suffix = "", prefix = "" }: { to: number; suffix?: string; prefix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      if (reducedMotion()) return setN(to);
      const start = performance.now();
      const step = (t: number) => {
        const p = Math.min(1, (t - start) / 1200);
        setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to]);
  return (
    <span ref={ref} className="tabular-nums">
      {prefix}
      {n}
      {suffix}
    </span>
  );
}

const STATS = [
  { to: 9, label: "caption languages, each person picks theirs" },
  { to: 1, label: "click to start a meeting" },
  { to: 0, label: "apps to install, for you or your guests" },
  { to: 2, prefix: "~", suffix: " s", label: "for a translated caption" },
];

export function Stats() {
  return (
    <section aria-label="MeetApp in numbers" className="px-4 py-14 sm:px-6 lg:px-10">
      <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-6 lg:grid-cols-4">
        {STATS.map((s, k) => (
          <div key={s.label} className="reveal border-l-2 border-brand pl-4" style={{ ["--reveal-delay" as string]: `${k * 80}ms` }}>
            <dt className="sr-only">{s.label}</dt>
            <dd className="text-4xl font-semibold tracking-tight sm:text-5xl">
              <CountUp to={s.to} prefix={s.prefix} suffix={s.suffix} />
            </dd>
            <dd className="mt-1 text-sm text-muted-foreground">{s.label}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
