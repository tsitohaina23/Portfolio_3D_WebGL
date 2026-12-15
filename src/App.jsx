import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { CONTENT, LINKS } from './content.js'
import { ORDER, TIERS, initialTier, lowerTier, webglAvailable } from './lib/quality.js'
import useInView, { usePageVisible } from './lib/useInView.js'
import { BASE_COLORS, FINISHES, SHADE_COLORS, AMBIENCES } from './three/options.js'

// every scene is its own chunk, downloaded only when its section gets close to the screen
const FiberField = lazy(() => import('./three/FiberField.jsx'))
const ScrollStory = lazy(() => import('./three/ScrollStory.jsx'))
const Configurator = lazy(() => import('./three/Configurator.jsx'))
const Particles3D = lazy(() => import('./three/Particles.jsx'))
const TextureLab = lazy(() => import('./three/TextureLab.jsx'))

const WEBGL = typeof window !== 'undefined' && webglAvailable()

function storedLang() {
  try {
    const l = localStorage.getItem('lang')
    if (l === 'fr' || l === 'en') return l
  } catch { /* storage blocked: fall back to the browser language */ }
  return navigator.language?.startsWith('fr') ? 'fr' : 'en'
}

// a crashed scene must never take the page down: the text stays, the canvas is replaced by its poster
// After a new deployment, a page left open still asks for the old scene files, which no longer
// exist: reload once to get the new version instead of showing the poster.
const STALE = /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError/i
// the page stayed up after loading: allow one automatic reload again for a later deployment
setTimeout(() => { try { sessionStorage.removeItem('reloaded') } catch { /* storage blocked */ } }, 15000)
class Safe3D extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error) {
    console.error('3D scene failed:', error)
    try {
      if (STALE.test(String(error?.message)) && !sessionStorage.getItem('reloaded')) {
        sessionStorage.setItem('reloaded', '1')
        window.location.reload()
      }
    } catch { /* storage blocked: keep the poster */ }
  }
  render() { return this.state.failed ? <Poster text={this.props.fallback} /> : this.props.children }
}

function Poster({ text }) {
  return (
    <div className="poster" role="img" aria-label={text}>
      <p>{text}</p>
    </div>
  )
}

function Scene({ fallback, children }) {
  if (!WEBGL) return <Poster text={fallback} />
  return (
    <Safe3D fallback={fallback}>
      <Suspense fallback={<div className="loader" aria-hidden="true" />}>{children}</Suspense>
    </Safe3D>
  )
}

// on phones, long technical lists fold behind a button: the page stays short and readable
function Points({ items, label }) {
  const [wide] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 861px)').matches)
  const list = <ul className="points">{items.map((p) => <li key={p}>{p}</li>)}</ul>
  if (wide) return list
  return (
    <details className="more">
      <summary>{label} ({items.length})</summary>
      {list}
    </details>
  )
}

function SectionHead({ kicker, title, id }) {
  return (
    <header className="sec-head">
      <span className="kicker">{kicker}</span>
      <h2 id={id}>{title}</h2>
    </header>
  )
}

/* ---------- landing: fibres ---------- */
function Hero({ t, tier, setTier, quality }) {
  const { ref, near, visible } = useInView('0px')
  const shown = usePageVisible()
  const [width, setWidth] = useState(0.006)
  const [wind, setWind] = useState(0.6)
  const [pulse, setPulse] = useState(false)
  const decline = useCallback(() => setTier((x) => lowerTier(x)), [setTier])

  return (
    <section className="hero" ref={ref} aria-labelledby="hero-title">
      <div className="hero-canvas">
        {near && (
          <Scene fallback={t.fallback}>
            <FiberField tier={TIERS[tier]} active={visible && shown} width={width} wind={wind} pulse={pulse} onDecline={decline} />
          </Scene>
        )}
      </div>
      <div className="hero-text">
        <span className="kicker">{t.hero.kicker}</span>
        <h1 id="hero-title">{t.hero.title}</h1>
        <p className="lead">{t.hero.lead}</p>
        <div className="actions">
          <a className="btn" href="#demos">{t.hero.cta}</a>
          <a className="btn ghost" href="#contact">{t.hero.contact}</a>
          <a className="btn ghost" href={`./${t.cvFile}`} download>{t.cv}</a>
        </div>
        <p className="remote">{t.hero.remote}</p>
      </div>
      {WEBGL && (
        <details className="settings">
          <summary>{t.hero.settings}</summary>
          <label>{t.hero.width}
            <input type="range" min="0.002" max="0.02" step="0.0005" value={width} onChange={(e) => setWidth(+e.target.value)} />
          </label>
          <label>{t.hero.wind}
            <input type="range" min="0" max="1.5" step="0.05" value={wind} onChange={(e) => setWind(+e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={pulse} onChange={(e) => setPulse(e.target.checked)} /> {t.hero.pulse}
          </label>
          <label>{t.hero.quality}
            <select value={tier} onChange={(e) => setTier(e.target.value)}>
              {ORDER.map((q) => <option key={q} value={q}>{quality[q]}</option>)}
            </select>
          </label>
        </details>
      )}
    </section>
  )
}

function FibresText({ t, more }) {
  return (
    <article className="demo" aria-labelledby="d-fibres">
      <span className="tag">{t.tag}</span>
      <h3 id="d-fibres">{t.title}</h3>
      <p>{t.text}</p>
      <Points items={t.points} label={more} />
      <p className="hint"><a href="#top">↑ {t.try}</a></p>
    </article>
  )
}

/* ---------- scroll-driven story ---------- */
function Story({ t, fallback, tier, setTier }) {
  const wrap = useRef(null)
  const progress = useRef(0)
  const [step, setStep] = useState(0)
  const { ref, near, visible } = useInView('100% 0px')
  const shown = usePageVisible()
  const decline = useCallback(() => setTier((x) => lowerTier(x)), [setTier])

  useEffect(() => {
    const update = () => {
      const el = wrap.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)))
      progress.current = p
      const s = p < 0.45 ? 0 : p < 0.62 ? 1 : p < 0.8 ? 2 : 3
      setStep((prev) => (prev === s ? prev : s))
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => { window.removeEventListener('scroll', update); window.removeEventListener('resize', update) }
  }, [])

  return (
    <article className="story" aria-labelledby="d-story" ref={wrap}>
      <div className="story-sticky" ref={ref}>
        {near && (
          <Scene fallback={fallback}>
            <ScrollStory progressRef={progress} tier={TIERS[tier]} active={visible && shown} onDecline={decline} />
          </Scene>
        )}
        <div className="story-intro">
          <span className="tag">{t.tag}</span>
          <h3 id="d-story">{t.title}</h3>
          <p>{t.text}</p>
        </div>
        {/* phones: the current step sits in the pinned frame, above the progress bar */}
        <div className="story-card" aria-hidden="true" key={step}><h4>{t.steps[step].title}</h4><p>{t.steps[step].text}</p></div>
        <div className="story-bar" aria-hidden="true"><i style={{ transform: `scaleX(${(step + 1) / 4})` }} /></div>
      </div>
      <ol className="story-steps">
        {t.steps.map((s, i) => (
          <li key={s.title} className={i === step ? 'on' : ''}>
            <h4>{s.title}</h4>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>
    </article>
  )
}

/* ---------- UV unwrapping and textures ---------- */
function Texturing({ t, fallback, tier, more }) {
  const { ref, near, visible } = useInView('100% 0px')
  const shown = usePageVisible()
  return (
    <article className="demo wide" aria-labelledby="d-tex">
      <span className="tag">{t.tag}</span>
      <h3 id="d-tex">{t.title}</h3>
      <p>{t.text}</p>
      <Points items={t.points} label={more} />
      <div ref={ref} className="tex-wrap">
        {near && (
          <Scene fallback={fallback}>
            <TextureLab t={t} tier={TIERS[tier]} active={visible && shown} />
          </Scene>
        )}
      </div>
    </article>
  )
}

/* ---------- product configurator ---------- */function Lab({ t, fallback }) {
  const engine = useRef()
  const [state, setState] = useState({ shade: SHADE_COLORS[4], base: BASE_COLORS[0], finish: 'matte', ambience: 'apartment', lit: false })
  const [shots, setShots] = useState([])
  const [busy, setBusy] = useState(0)
  const [exporting, setExporting] = useState(false)
  const { ref, near, visible } = useInView('100% 0px')
  const shown = usePageVisible()
  const set = (patch) => setState((s) => ({ ...s, ...patch }))

  const run = async (all) => {
    if (!engine.current || busy) return
    const variants = all
      ? SHADE_COLORS.map((s, i) => ({ shade: s, base: BASE_COLORS[i % BASE_COLORS.length], finish: FINISHES[i % 3] }))
      : [state]
    setBusy(1)
    const res = await engine.current.batch(variants, (n) => setBusy(n))
    setShots((prev) => (all ? res : [...res, ...prev]).slice(0, 10))
    setBusy(0)
  }

  const downloadGLB = async () => {
    if (!engine.current || exporting) return
    setExporting(true)
    try {
      const url = await engine.current.exportGLB()
      const a = document.createElement('a')
      a.href = url
      a.download = `lamp_${state.shade.id}_${state.base.id}_${state.finish}.glb`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } finally { setExporting(false) }
  }

  return (
    <article className="demo wide" aria-labelledby="d-lab">
      <span className="tag">{t.tag}</span>
      <h3 id="d-lab">{t.title}</h3>
      <p>{t.text}</p>
      <div className="lab" ref={ref}>
        <div className="lab-view">
          {near && (
            <Scene fallback={fallback}>
              <Configurator ref={engine} state={state} active={(visible && shown) || busy > 0} />
            </Scene>
          )}
          <span className="lab-hint">{t.hint}</span>
          {busy > 0 && <div className="lab-busy" role="status">{t.generating} {busy}</div>}
        </div>
        <div className="lab-panel">
          <fieldset><legend>{t.shade}</legend>
            <div className="swatches">
              {SHADE_COLORS.map((c) => <button key={c.id} type="button" aria-label={c.id} aria-pressed={state.shade.id === c.id} style={{ '--c': c.hex }} onClick={() => set({ shade: c })} />)}
            </div>
          </fieldset>
          <fieldset><legend>{t.base}</legend>
            <div className="swatches">
              {BASE_COLORS.map((c) => <button key={c.id} type="button" aria-label={c.id} aria-pressed={state.base.id === c.id} style={{ '--c': c.hex }} onClick={() => set({ base: c })} />)}
            </div>
          </fieldset>
          <fieldset><legend>{t.finish}</legend>
            <div className="seg">
              {FINISHES.map((f) => <button key={f} type="button" aria-pressed={state.finish === f} onClick={() => set({ finish: f })}>{t.finishes[f]}</button>)}
            </div>
          </fieldset>
          <fieldset><legend>{t.ambience}</legend>
            <div className="seg wrap">
              {AMBIENCES.map((a) => <button key={a} type="button" aria-pressed={state.ambience === a} onClick={() => set({ ambience: a })}>{t.ambiences[a]}</button>)}
            </div>
          </fieldset>
          <button type="button" className={`toggle ${state.lit ? 'on' : ''}`} aria-pressed={state.lit} onClick={() => set({ lit: !state.lit })}>
            <i /> {state.lit ? t.lightOff : t.lightOn}
          </button>
          <div className="lab-actions">
            <button type="button" className="btn ghost" onClick={() => run(false)} disabled={!!busy || !WEBGL}>{t.shot}</button>
            <button type="button" className="btn" onClick={() => run(true)} disabled={!!busy || !WEBGL}>{t.auto}</button>
            <button type="button" className="btn ghost" onClick={downloadGLB} disabled={exporting || !!busy || !WEBGL}>{t.glb}</button>
          </div>
        </div>
      </div>
      {shots.length > 0 && (
        <div className="gallery">
          <h4>{t.gallery}</h4>
          <div className="shots">
            {shots.map((s, i) => (
              <a key={`${s.shade.id}-${s.base.id}-${s.finish}-${i}`} href={s.url} download={`render_${s.shade.id}_${s.base.id}_${s.finish}.jpg`} className="shot">
                <img src={s.url} alt={`${s.shade.id} / ${s.base.id} / ${t.finishes[s.finish]}`} />
                <span>{s.shade.id} · {s.base.id} · {t.finishes[s.finish]}</span>
              </a>
            ))}
          </div>
        </div>
      )}
    </article>
  )
}

/* ---------- particles ---------- */
function Particles({ t, fallback }) {
  const [shape, setShape] = useState(0)
  const { ref, near, visible } = useInView('100% 0px')
  const shown = usePageVisible()
  return (
    <article className="demo" aria-labelledby="d-particles">
      <span className="tag">{t.tag}</span>
      <h3 id="d-particles">{t.title}</h3>
      <p>{t.text}</p>
      <div className="particles-view" ref={ref}>
        {near && (
          <Scene fallback={fallback}>
            <Particles3D onShape={setShape} active={visible && shown} />
          </Scene>
        )}
        <span className="shape-name" aria-live="polite">{t.shapes[shape]}</span>
      </div>
    </article>
  )
}

export default function App() {
  const [lang, setLang] = useState(storedLang)
  const [tier, setTier] = useState(initialTier)
  const t = CONTENT[lang]

  useEffect(() => {
    document.documentElement.lang = lang
    document.title = CONTENT[lang].docTitle
    try { localStorage.setItem('lang', lang) } catch { /* ignore */ }
  }, [lang])

  return (
    <>
      <a className="skip" href="#main">{t.skip}</a>
      <header className="top" id="top">
        <a className="brand" href="#top">STR<span>·3D</span></a>
        <nav aria-label="Navigation">
          <a href="#demos">{t.nav.demos}</a>
          <a href="#method">{t.nav.method}</a>
          <a href="#path">{t.nav.path}</a>
          <a href="#contact">{t.nav.contact}</a>
        </nav>
        <button type="button" className="lang" onClick={() => setLang(lang === 'fr' ? 'en' : 'fr')} aria-label={lang === 'fr' ? 'Switch to English' : 'Passer en français'}>
          {lang === 'fr' ? 'EN' : 'FR'}
        </button>
      </header>

      <main id="main">
        <Hero t={t} tier={tier} setTier={setTier} quality={t.quality} />

        <section id="demos" className="section" aria-labelledby="demos-title">
          <SectionHead kicker={t.demos.kicker} title={t.demos.title} id="demos-title" />
          <FibresText t={t.demos.fibres} more={t.more} />
        </section>

        <Story t={t.demos.story} fallback={t.fallback} tier={tier} setTier={setTier} />

        <section className="section" aria-label={t.demos.texture.title}>
          <Texturing t={t.demos.texture} fallback={t.fallback} tier={tier} more={t.more} />
          <Lab t={t.demos.lab} fallback={t.fallback} />
          <Particles t={t.demos.particles} fallback={t.fallback} />
        </section>

        <section id="method" className="section" aria-labelledby="method-title">
          <SectionHead kicker={t.method.kicker} title={t.method.title} id="method-title" />
          <p className="lead">{t.method.intro}</p>
          <div className="table-wrap">
            <table>
              <thead><tr>{t.method.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
              <tbody>{t.method.rows.map((r) => <tr key={r[0]}>{r.map((c, i) => (i === 0 ? <th key={c} scope="row">{c}</th> : <td key={c} data-label={t.method.head[i]}>{c}</td>))}</tr>)}</tbody>
            </table>
          </div>
          <h3>{t.method.perfTitle}</h3>
          <Points items={t.method.perf} label={t.more} />
        </section>

        <section id="path" className="section" aria-labelledby="path-title">
          <SectionHead kicker={t.path.kicker} title={t.path.title} id="path-title" />
          <div className="cards">
            {t.path.items.map((it) => (
              <div className="card" key={it.role}>
                <h3>{it.role}</h3>
                <span className="org">{it.org}</span>
                <p>{it.text}</p>
              </div>
            ))}
          </div>
          <p><a className="link" href={LINKS.dataPortfolio} target="_blank" rel="noreferrer">{t.path.data} →</a></p>
        </section>

        <section id="contact" className="section contact" aria-labelledby="contact-title">
          <h2 id="contact-title">{t.contact.title}</h2>
          <p className="lead">{t.contact.text}</p>
          <div className="actions">
            <a className="btn" href={`mailto:${LINKS.email}`}>{t.contact.mail}</a>
            <a className="btn ghost" href={LINKS.linkedin} target="_blank" rel="noreferrer">LinkedIn</a>
            <a className="btn ghost" href={LINKS.github} target="_blank" rel="noreferrer">GitHub</a>
            <a className="btn ghost" href={`./${t.cvFile}`} download>{t.cv}</a>
          </div>
        </section>
      </main>

      <footer className="foot"><p>{t.footer}</p></footer>
    </>
  )
}
