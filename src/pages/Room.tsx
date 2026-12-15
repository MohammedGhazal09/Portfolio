import { PerformanceMonitor, useProgress } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { ArrowUpRight, DoorOpen, Download, Github, Moon, Package, Sun, Volume2, VolumeX, X } from "lucide-react";
import { useTheme } from "next-themes";
import { Fragment, Suspense, useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";
import { HalfFloatType, NoToneMapping, WebGLRenderTarget } from "three";
import { CHANNELS, CV, ROLES } from "../lib/content";
import { Fire, Pool, Sunbeams, Underfloor } from "../room/Atmosphere";
import { Life } from "../room/Life";
import { Markers } from "../room/Markers";
import { Outdoors } from "../room/Outdoors";
import { Player } from "../room/Player";
import { Post } from "../room/Post";
import { density, initialQuality, lower, type Quality } from "../room/quality";
import { Resume } from "../room/Resume";
import { RoomModel } from "../room/RoomModel";
import { START } from "../room/spot-points";
import { openSound, startSound, stopSound } from "../room/sound";
import { NAV, spot, type SpotId } from "../room/spots";
import { activate, grab, reset, set, TOTAL, toggleSound, useRoom } from "../room/store";
import { watch } from "../room/visitor";
import { U } from "../room/world";

const hasWebGL2 = () => !!document.createElement("canvas").getContext("webgl2");
const glass = "bg-black/35 backdrop-blur-xl border border-white/15 text-white";
const focus = "outline-none focus-visible:ring-2 focus-visible:ring-white/80";
const eyebrow = "font-mono text-[11px] uppercase tracking-[0.22em] text-white/60";

const Pill = ({ href, children, primary, download }: { href: string; children: ReactNode; primary?: boolean; download?: string }) => (
  <a
    href={href}
    download={download}
    target="_blank"
    rel="noreferrer"
    className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium transition-colors ${focus} ${
      primary ? "bg-white text-neutral-900 hover:bg-white/85" : "border border-white/25 hover:bg-white/10"
    }`}
  >
    {children}
  </a>
);

const Body = ({ id }: { id: SpotId }) => {
  const { project: p } = spot(id);
  if (p)
    return (
      <>
        <p className={eyebrow}>
          {p.year} <span className="mx-1 text-white/30">/</span> {p.signal}
        </p>
        <h2 className="mt-3 font-display text-4xl font-bold tracking-tight">{p.title}</h2>
        <p className="mt-2 text-lg text-white/85">{p.tagline}</p>
        <img src={p.image} alt={`${p.title} preview`} decoding="async" className="mt-5 aspect-[16/8.2] w-full rounded-2xl border border-white/10 object-cover" />
        <p className="mt-5 text-[15px] leading-normal text-white/75">{p.description}</p>
        <ul className="mt-4 flex flex-wrap gap-2">
          {p.stack.map((s) => (
            <li key={s} className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/80">
              {s}
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-wrap gap-3">
          {p.demo ? (
            <Pill href={p.demo} primary>
              Open live site <ArrowUpRight className="h-4 w-4" />
            </Pill>
          ) : (
            p.demoFallbackLabel && <span className="rounded-full border border-dashed border-white/25 px-5 py-2.5 text-sm text-white/60">{p.demoFallbackLabel}</span>
          )}
          {p.packageUrl && (
            <Pill href={p.packageUrl} primary>
              {p.packageLabel} <Package className="h-4 w-4" />
            </Pill>
          )}
          <Pill href={p.github}>
            {p.sourceLabel ?? "Source"} <Github className="h-4 w-4" />
          </Pill>
        </div>
      </>
    );
  if (id === "experience")
    return (
      <>
        <p className={eyebrow}>Experience</p>
        {ROLES.map((r) => (
          <article key={r.company} className="mt-3 [&+&]:mt-9">
            <h2 className="font-display text-4xl font-bold tracking-tight">{r.company}</h2>
            <p className="mt-2 text-lg text-white/85">{r.title}</p>
            <p className="mt-1 font-mono text-xs text-white/60">{r.period}</p>
            <ul className="mt-6 space-y-4 text-[15px] leading-relaxed text-white/75">
              {r.highlights.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </article>
        ))}
      </>
    );
  if (id === "cv")
    return (
      <>
        <p className={eyebrow}>CV</p>
        <h2 className="mt-3 font-display text-4xl font-bold tracking-tight">Full-Stack Engineer</h2>
        <p className="mt-4 hidden text-[15px] leading-relaxed text-white/75 md:block">
          Responsive web applications, API-driven workflows and cloud-backed platforms. Forward deployed engineering, client integration, DevOps
          automation and code review.
        </p>
        <p className="mt-4 text-[15px] text-white/60">
          {matchMedia("(pointer: coarse)").matches ? "Drag to move the page, pinch to zoom." : "Drag to move the page, scroll to zoom."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Pill href={CV} primary>
            Open PDF <ArrowUpRight className="h-4 w-4" />
          </Pill>
          <Pill href={CV} download="Mohammed_Ghazal_Full_Stack_Engineer_Resume.pdf">
            Download <Download className="h-4 w-4" />
          </Pill>
        </div>
      </>
    );
  if (id === "contact")
    return (
      <>
        <p className={eyebrow}>Contact</p>
        <h2 className="mt-3 font-display text-4xl font-bold tracking-tight">Say hello</h2>
        <ul className="mt-6 divide-y divide-white/10">
          {CHANNELS.map(({ icon: Icon, label, value, href }) => (
            <li key={label}>
              {href ? (
                <a href={href} {...(/^(mailto|tel):/.test(href) ? {} : { target: "_blank", rel: "noreferrer" })} className={`-mx-2 flex items-center gap-4 rounded-xl px-2 py-4 transition-colors hover:bg-white/10 ${focus}`}>
                  <Icon className="h-5 w-5 text-white/60" />
                  <span className="sr-only">{label}</span>
                  <span className="text-[15px]">{value}</span>
                </a>
              ) : (
                <span className="flex items-center gap-4 py-4 text-[15px]">
                  <Icon className="h-5 w-5 text-white/60" />
                  <span className="sr-only">{label}</span>
                  {value}
                </span>
              )}
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <>
      <p className={eyebrow}>About</p>
      <h2 className="mt-3 font-display text-4xl font-bold leading-[1.05] tracking-tight">Code that ships. Interfaces that stay.</h2>
      <p className="mt-6 text-lg leading-relaxed text-white/85">
        I'm a Full-Stack Engineer who treats the browser like a craft, not a checkbox.
      </p>
      <p className="mt-4 text-[15px] leading-relaxed text-white/75">
        Skilled in modern UI/UX design, RESTful API integration, responsive layouts, and web accessibility. Committed to writing clean,
        maintainable code and shipping interfaces with intent.
      </p>
      <dl className="mt-6 space-y-3 border-t border-white/10 pt-5 text-[15px]">
        <div>
          <dt className="text-white/55">Education</dt>
          <dd>B.Sc Computer Science, Islamic University, Madinah, 2023–2028</dd>
        </div>
        <div>
          <dt className="text-white/55">Based in</dt>
          <dd>Madinah, KSA · GMT+3</dd>
        </div>
      </dl>
    </>
  );
};

const Panel = ({ id }: { id: SpotId }) => {
  const ref = useRef<HTMLElement>(null);
  const held = useRef(false);
  useEffect(() => {
    held.current ||= !!document.pointerLockElement;
    document.exitPointerLock?.();
    ref.current?.focus({ preventScroll: true });
  }, [id]);
  // whoever was looking around with the mouse goes on doing so
  useEffect(() => {
    const canvas = document.querySelector("canvas")!;
    return () => void (held.current && canvas.isConnected && grab(canvas)); // not when the panel closes because the visitor left the room
  }, []);
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label={NAV.find((n) => n.id === id)?.text}
      key={id}
      className={`room-panel absolute inset-x-3 bottom-20 max-h-[56vh] overflow-y-auto rounded-3xl p-6 shadow-2xl outline-none md:inset-x-auto md:bottom-24 md:right-6 md:top-20 md:max-h-none md:w-[27rem] md:p-7 ${glass} !bg-neutral-950/55`}
    >
      <button onClick={() => set({ open: null })} aria-label="Close" className={`absolute right-4 top-4 rounded-full p-2 text-white/70 hover:bg-white/10 hover:text-white ${focus}`}>
        <X className="h-5 w-5" />
      </button>
      <Body id={id} />
    </aside>
  );
};

/** The projects at the bottom. Its list must not clip on wide screens: a pill cut by the round ends needs a GPU program of its own. */
const Bar = ({ open, className = "" }: { open: SpotId | SpotId[] | null; className?: string }) => (
  <ul className={`flex max-w-full gap-1 overflow-x-auto rounded-full p-1.5 [scrollbar-width:none] lg:overflow-visible ${glass} ${className}`}>
    {NAV.map((n) => {
      const on = Array.isArray(open) ? open.includes(n.id) : open === n.id;
      return (
        <li key={n.id}>
          <button
            onClick={() => activate(n.id)}
            aria-current={on}
            className={`whitespace-nowrap rounded-full px-4 py-2 text-sm transition-colors ${focus} ${on ? "bg-white text-neutral-900" : "text-white/85 hover:bg-white/15"}`}
          >
            {n.text}
          </button>
        </li>
      );
    })}
  </ul>
);

const Hud = () => {
  const entered = useRoom((s) => s.entered);
  const locked = useRoom((s) => s.locked);
  const hover = useRoom((s) => s.hover);
  const open = useRoom((s) => s.open);
  const night = useRoom((s) => s.night);
  const door = useRoom((s) => s.door);
  const sound = useRoom((s) => s.sound);
  const flying = useRoom((s) => s.flying);
  const scope = useRoom((s) => s.scope);
  const music = useRoom((s) => s.music);
  const fire = useRoom((s) => s.fire);
  const finale = useRoom((s) => s.finale);
  const found = useRoom((s) => s.found.length);
  const { setTheme } = useTheme();
  const first = useRef(true);
  const last = useRef("");
  const coarse = matchMedia("(pointer: coarse)").matches;
  useEffect(() => {
    // the lamp is the site's theme switch too, but only once someone uses it
    if (first.current) first.current = false;
    else setTheme(night ? "dark" : "light");
  }, [night, setTheme]);
  if (!entered) return null;
  if (flying)
    return <p className="room-hud pointer-events-none absolute inset-x-0 bottom-8 text-center text-sm text-white/60">{coarse ? "Tap" : "Press any key"} to skip</p>;
  const says: Partial<Record<SpotId, string>> = {
    door: door ? "Close the door" : "Slide the door",
    lamp: night ? "Let the day back in" : "Bring on the night",
    record: music ? "Stop the record" : "Play the record",
    fire: fire || night ? "Feed the fire" : "Light the fire",
  };
  const label = hover && (says[hover] ?? spot(hover).label);
  if (label) last.current = label; // the hint keeps its words while it fades
  return (
    <div className="room-hud">
      <div aria-hidden className={`room-scope pointer-events-none absolute inset-0 transition-opacity duration-500 ${scope ? "opacity-100 delay-500" : "opacity-0"}`} />
      {scope && (
        <p className={`pointer-events-none absolute bottom-24 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-4 py-2 text-sm ${glass}`}>
          <kbd className="mr-2 rounded bg-white/90 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-neutral-900">{coarse ? "Tap" : "E"}</kbd>
          Step back
        </p>
      )}
      {!open && !scope && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className={`rounded-full border border-white/80 transition-all duration-300 ${hover ? "h-7 w-7 bg-white/10" : "h-1.5 w-1.5 bg-white/80"}`} />
          <div className={`absolute left-1/2 top-12 -translate-x-1/2 whitespace-nowrap rounded-full px-4 py-2 text-sm transition-opacity duration-300 ${glass} ${label ? "opacity-100" : "opacity-0"}`}>
            <kbd className="mr-2 rounded bg-white/90 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-neutral-900">{coarse ? "Tap" : "E"}</kbd>
            {last.current}
          </div>
        </div>
      )}
      {!locked && !scope && !open && !coarse && (
        <p className={`pointer-events-none absolute bottom-24 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-4 py-2 text-sm ${glass}`}>Click to look around</p>
      )}
      <nav aria-label="Room" className="absolute inset-x-0 bottom-5 flex justify-center px-3">
        <Bar open={open} />
      </nav>
      <div className="absolute right-4 top-4 flex gap-2 md:right-6 md:top-5">
        <button onClick={toggleSound} aria-label={sound ? "Turn sound off" : "Turn sound on"} className={`rounded-full p-3 ${glass} hover:bg-black/50 ${focus}`}>
          {sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>
        <button onClick={() => activate("door")} aria-label={door ? "Close the terrace door" : "Open the terrace door"} className={`rounded-full p-3 ${glass} hover:bg-black/50 ${focus}`}>
          <DoorOpen className="h-4 w-4" />
        </button>
        <button onClick={() => activate("lamp")} aria-label={night ? "Switch to day" : "Switch to night"} className={`rounded-full p-3 ${glass} hover:bg-black/50 ${focus}`}>
          {night ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
        <Link to="/work" className={`rounded-full px-5 py-2.5 text-sm ${glass} hover:bg-black/50 ${focus}`}>
          Skip to work
        </Link>
      </div>
      <p className="pointer-events-none absolute left-5 top-6 hidden font-display text-sm font-bold tracking-tight text-white drop-shadow-[0_1px_6px_rgba(0,0,0,.6)] sm:block md:left-7">Mohammed Ghazal</p>
      <p className="pointer-events-none absolute left-5 top-12 hidden font-mono text-[11px] text-white/75 drop-shadow-[0_1px_5px_rgba(0,0,0,.7)] sm:block md:left-7">
        {found} of {TOTAL} things found
      </p>
      <p role="status" className={`room-finale pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 whitespace-nowrap rounded-full px-5 py-2.5 text-sm ${glass} ${finale ? "room-finale-on" : "hidden"}`}>
        {finale && "You found everything. Look up."}
      </p>
      <p className="absolute bottom-1 left-4 hidden text-[10px] text-white/45 md:block">Models: Poly Haven (CC0). Sounds and music: made for this room. Sneaker © 2021 Shopify, CC BY 4.0.</p>
      {open && <Panel id={open} />}
    </div>
  );
};

const Title = ({ ready }: { ready: boolean }) => {
  const entered = useRoom((s) => s.entered);
  // it counts files and starts again whenever it runs dry; the last tenth is for the shaders
  const best = useRef(0);
  const progress = (best.current = Math.max(best.current, useProgress((s) => s.progress) * 0.9));
  const [gone, setGone] = useState(false);
  const coarse = matchMedia("(pointer: coarse)").matches;
  if (gone) return null;
  return (
    <div
      className={`absolute inset-0 flex flex-col justify-end bg-[radial-gradient(110%_100%_at_0%_100%,rgba(0,0,0,.78),rgba(0,0,0,.3)_42%,transparent_68%)] p-6 text-white transition-opacity duration-1000 md:p-14 ${entered ? "pointer-events-none opacity-0" : ""}`}
      onTransitionEnd={(e) => entered && e.target === e.currentTarget && setGone(true)}
    >
      <div aria-hidden className={`absolute inset-0 -z-10 bg-[#0b0d0a] transition-opacity duration-[1600ms] ${ready ? "opacity-0" : ""}`} />
      {/* painted once while the house loads, too faint to see: the first panel to open would otherwise wait for the browser's own shaders */}
      <div aria-hidden {...{ inert: "" }} className="pointer-events-none absolute inset-0 -z-10 overflow-hidden opacity-[0.02]">
        <div className={`absolute right-6 top-20 w-[27rem] rounded-3xl p-7 shadow-2xl ${glass}`}>
          <Body id="chatify" />
        </div>
        <div className={`absolute right-[30rem] top-20 w-[27rem] rounded-3xl p-7 shadow-2xl ${glass}`}>
          <Body id="clutch" />
        </div>
        <Bar open={[NAV[0].id, NAV[NAV.length - 1].id]} className="absolute bottom-5 left-1/2 w-max -translate-x-1/2" />
      </div>
      <h1 className="font-display text-[clamp(2.8rem,9vw,8rem)] font-bold leading-[0.92] tracking-[-0.045em]">
        Mohammed
        <br />
        Ghazal
      </h1>
      <p className="mt-5 max-w-md text-lg text-white/80">Full-Stack Engineer in Madinah. Everything I build lives in that house. Come in and touch things.</p>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <button
          disabled={!ready}
          onClick={() => {
            set({ entered: true, flying: true });
            startSound();
            const canvas = document.querySelector("canvas");
            if (!coarse && canvas) grab(canvas);
          }}
          className={`relative overflow-hidden rounded-full bg-white px-8 py-4 font-medium text-neutral-900 transition-opacity disabled:opacity-70 ${focus}`}
        >
          <span aria-hidden className="absolute inset-y-0 left-0 bg-neutral-900/15 transition-[width] duration-300" style={{ width: ready ? 0 : `${progress}%` }} />
          <span className="relative">{ready ? "Step inside" : progress < 89 ? `Opening the house ${Math.round(progress)}%` : "Lighting the house"}</span>
        </button>
        <Link to="/work" className={`rounded-full border border-white/30 px-7 py-4 hover:bg-white/10 ${focus}`}>
          Skip to work
        </Link>
        <p className="text-sm text-white/60">{coarse ? "Left thumb walks, right thumb looks, tap to use." : "WASD to walk, mouse to look, E to use, Shift to hurry, M to mute."}</p>
      </div>
    </div>
  );
};

/** longest the title picture may take, in milliseconds: the rest of a 60th of a second is for everything else on the page */
const ENOUGH = 14;

/**
 * Gets the house ready under the loading cover: links every shader on the driver's own threads (one by one they hold the page
 * for seconds), draws everything once, then times a few frames and lowers the quality until the machine keeps up.
 */
const Compile = ({ q, onSlow, onReady }: { q: Quality; onSlow: (by: number) => void; onReady: () => void }) => {
  const { gl, scene, camera, advance } = useThree();
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    // the same kind of target the composer draws to, or every program would be built twice
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    gl.setRenderTarget(target);
    const todo = gl.compile(scene, camera);
    gl.setRenderTarget(null);
    target.dispose();
    openSound(); // takes the browser up to a second or two: better while the driver is busy than in the middle of "Step inside"
    const id = setInterval(() => {
      for (const m of todo) if ((gl.properties.get(m) as { currentProgram: { isReady: () => boolean } }).currentProgram.isReady()) todo.delete(m);
      if (todo.size) return;
      clearInterval(id);
      setLinked(true);
    }, 30);
    return () => clearInterval(id);
  }, [gl, scene, camera]);
  useEffect(() => {
    if (!linked) return;
    const id = setTimeout(() => {
      const ctx = gl.getContext();
      const frame = () => {
        const t = performance.now();
        advance(0);
        ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the card to finish
        return performance.now() - t;
      };
      U.uFade.value = 0;
      frame();
      frame();
      U.uFade.value = 1;
      const ms = Array.from({ length: 9 }, frame).sort((a, b) => a - b)[4];
      U.uFade.value = 0.1;
      if (capture || ms < ENOUGH || lower(q) === q) onReady();
      else onSlow(ms > ENOUGH * 3 ? 3 : ms > ENOUGH * 1.8 ? 2 : 1);
    }, 60);
    return () => clearTimeout(id);
  }, [linked, q, gl, advance, onSlow, onReady]);
  return null;
};

/** DEV only: lets the recorder step frames by hand. */
const params = new URLSearchParams(location.search);
const capture = import.meta.env.DEV && params.has("capture");

const Room = () => {
  // `born` is the quality the scene was built for: under the cover it is built again for a lower one, in mid-walk it is only thinned out
  const [{ q, k, born }, setLoad] = useState(() => {
    const first = initialQuality();
    return { q: first, k: 1, born: first };
  });
  const [ready, setReady] = useState(false);
  const [gl2] = useState(hasWebGL2);
  const onSlow = useCallback((by: number) => setLoad((l) => ({ q: lower(l.q, by), k: 1, born: lower(l.q, by) })), []);
  // fewer pixels first: that costs nothing but sharpness
  const onDecline = useCallback(() => setLoad((l) => (l.k > 0.75 ? { ...l, k: l.k * 0.85 } : lower(l.q) === l.q ? l : { ...l, q: lower(l.q), k: Math.min(0.85, density(l.q, l.k) / density(lower(l.q), 1)) })), []);
  const onReady = useCallback(() => setReady(true), []);
  const [, resized] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    document.documentElement.classList.add("room-open");
    const unwatch = watch();
    addEventListener("resize", resized); // a larger window may need fewer pixels per point
    return () => {
      unwatch();
      removeEventListener("resize", resized);
      document.documentElement.classList.remove("room-open");
      stopSound();
      reset();
    };
  }, []);
  if (!gl2) return <Navigate to="/work" replace />;
  return (
    <main data-ready={ready || undefined} className="fixed inset-0 isolate touch-none select-none overflow-hidden bg-[#0b0d0a] font-body">
      <Canvas
        flat
        dpr={capture ? Number(params.get("dpr") ?? 1) : density(q, k)}
        frameloop={capture || !ready ? "never" : "always"}
        gl={{ antialias: false, stencil: false, powerPreference: "high-performance", toneMapping: NoToneMapping }}
        camera={{ fov: 62, near: 0.05, far: 5000, position: START }}
        aria-label="A first-person room overlooking a meadow"
        onCreated={(s) => capture && Object.assign(window, { __room: s })}
      >
        {!capture && <PerformanceMonitor bounds={() => [48, Infinity]} onDecline={onDecline} />}
        <Suspense fallback={null}>
          <Player />
          <Fragment key={JSON.stringify(born)}>
            <Outdoors q={q} />
            <RoomModel q={q} />
            <Pool q={q} />
            <Underfloor />
            <Sunbeams q={q} />
            <Fire q={q} />
            <Life />
            <Resume />
            <Markers />
            <Post q={q} />
            <Compile q={born} onSlow={onSlow} onReady={onReady} />
          </Fragment>
        </Suspense>
      </Canvas>
      <Title ready={ready} />
      <Hud />
    </main>
  );
};

export default Room;
