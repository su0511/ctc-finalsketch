/* ATMOS: a mouse-painted atmosphere.
 * The domain-warped fBM paper and pigment shading are adapted from the supplied
 * Warp fBM Shader. Each cloud is painted into its own cached sprite, the sprites
 * are composited into one ink layer, and the GPU shades that layer onto the sky.
 * The vertical axis is altitude; the ruler shows where each cloud type lives.
 */
(() => {
  'use strict';
  // Height is fixed; width follows the window.
  let W = 1440;
  const H = 1000, TAU = Math.PI * 2;
  // The altitude ruler runs from the ground line (0 km) up to 12 km. The scale is
  // stretched near the ground (u^1.6) so the thin low-cloud layers stay drawable.
  const GROUND = .86, CEILING = .14, TOP_KM = 12, CURVE = 1.6;
  const BANDS = [['cirrus', 6], ['altocumulus', 2], ['cumulus', .8], ['stratus', -Infinity]];
  // Drift speed (px/s at the default wind) and vertical bob (px) per cloud type.
  // Cirrus rides the jet stream; altocumulus marches as a field; cumulus drifts
  // and bobs on its own convection; stratus is a stable layer that barely moves.
  const MOTION = {cirrus: {speed: 34, bob: 0}, altocumulus: {speed: 14, bob: 3}, cumulus: {speed: 7, bob: 7}, stratus: {speed: 1.5, bob: 0}};
  // How often (s) each type's sprite is repainted to animate its shape.
  const REFRESH = {cirrus: .1, altocumulus: .12, cumulus: .16, stratus: .6};
  const DEFAULT_WIND = .4;
  // A 24-hour day: the sun crosses the arc from 06:00 to 18:00, the moon from 18:00 to 06:00.
  // Time runs at 20 s per hour by day and faster through the night.
  const SUNRISE = 6, SUNSET = 18, DAY_RATE = .05, NIGHT_RATE = .12;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ss = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const hex = c => '#' + c.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
  const copy = value => JSON.parse(JSON.stringify(value));
  const validColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const rgba = (color, a) => `rgba(${rgb(color).join(',')},${a})`;
  const makeCanvas = (w = W, h = H) => Object.assign(document.createElement('canvas'), {width: w, height: h});
  function seed() { const data = new Uint32Array(1); crypto.getRandomValues(data); return data[0] || 1; }
  function random(value) { let a = value >>> 0; return () => { a += 0x6D2B79F5; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  const vertex = `attribute vec2 a_position;
    void main(){gl_Position=vec4(a_position,0.0,1.0);}`;
  const fragment = `
    precision highp float;
    uniform vec2 u_resolution;
    uniform float u_time;
    uniform vec2 u_seed;
    uniform sampler2D u_ink;
    uniform vec4 u_sun;
    uniform float u_aspect;
    uniform float u_day;
    uniform float u_glow;
    uniform vec3 u_skyTop;
    uniform vec3 u_skyBottom;
    uniform vec3 u_sunColor;
    float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
    float fbm(vec2 p){float a=.5,v=0.;for(int i=0;i<4;i++){v+=noise(p)*a;p=mat2(.8,.6,-.6,.8)*p*2.07+3.1;a*=.5;}return v;}
    void main(){
      vec2 uv=gl_FragCoord.xy/u_resolution;vec2 paperUV=uv*vec2(1000.*u_aspect,1000.);
      float grain=hash(floor(paperUV*1.5));
      float fibre=noise(paperUV*vec2(.12,1.6));
      float sunDistance=length((uv-u_sun.xy)*vec2(u_aspect,1.));
      float warm=exp(-sunDistance*sunDistance*2.8)*u_sun.z;
      // The sky gradient follows the time of day; the sun washes the sky around it.
      vec3 sky=mix(u_skyBottom,u_skyTop,smoothstep(0.,1.,uv.y));
      sky=mix(sky,u_sunColor,min(.45,warm*.4));
      vec3 paper=sky+(grain-.5)*.035+(fibre-.5)*.018;
      vec2 p=uv*vec2(u_aspect,1.);
      float n=fbm(p*20.+u_seed);
      vec2 warp=vec2(n-.5,fbm(p*23.+u_seed+9.)-.5)*.008;
      warp+=vec2(sin(u_time*.11+p.y*5.),cos(u_time*.09+p.x*5.))*.0008;
      vec4 ink=texture2D(u_ink,clamp(uv+warp,vec2(.001),vec2(.999)));
      float below=texture2D(u_ink,clamp(uv+warp-vec2(0.,.02),vec2(.001),vec2(.999))).a;
      float density=ink.a*(.97+n*.05);
      vec3 pigment=ink.rgb*(.97+n*.06)+(grain-.5)*.035;
      // Clouds fall into blue shadow at night.
      pigment*=mix(vec3(.30,.36,.52),vec3(1.),u_day);
      // A low sun lights clouds from below: the undersides glow rose and gold.
      float under=clamp((ink.a-below)*2.5+.3,0.,1.);
      pigment=mix(pigment,mix(u_sunColor,vec3(1.,.56,.52),.35),u_glow*under*.6);
      // Warm light stains the actual pigment, keeping paper and cloud shape intact.
      pigment=mix(pigment,u_sunColor,min(.28,warm*.28));
      pigment+=vec3(.055,.04,.012)*warm;
      vec3 color=mix(paper,pigment,clamp(density,0.,1.));
      gl_FragColor=vec4(color,1.);
    }
  `;

  class WeatherEngine {
    constructor(target, options = {}) {
      this.canvas = target; target.width = W; target.height = H; this.ctx = target.getContext('2d');
      this.onChange = typeof options === 'function' ? options : options.onChange || (() => {});
      this.onEvent = options.onEvent || (() => {});
      this.brush = {tool: 'cloud', kind: 'cumulus', color: '#8faebb', size: 40, energy: .55, opacity: .75};
      this.background = '#839eac';
      this.history = []; this.future = []; this.active = null; this.paused = false;
      this.clouds = []; this.lights = []; this.gestureCount = 0; this.message = 'Draw a cloud, then give it some weather.';
      this.time = 0; this.sceneSeed = seed(); this.dirty = true; this.texturesDirty = true;
      this.wind = DEFAULT_WIND;
      this.sprites = new WeakMap(); this.puffs = new Map(); this.emitted = new Set();
      this.halo = 0;
      this.ink = makeCanvas(); this.inkCtx = this.ink.getContext('2d');
      this.starLayer = makeCanvas(); this.starCtx = this.starLayer.getContext('2d');
      this.gpuCanvas = makeCanvas(960, Math.round(960 / 1.44)); this.gl = null; this.destroyed = false;
      this._initGL(); this.hour = 12; this._syncSun();
      this.lastFrame = 0; this._frame = this._frame.bind(this);
      this._resize = () => { this.dirty = true; }; window.addEventListener('resize', this._resize);
      this._raf = requestAnimationFrame(this._frame); this._notify();
    }
    _initGL() {
      const gl = this.gpuCanvas.getContext('webgl', {alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false});
      if (!gl) return;
      const compile = (type, source) => { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { const message = gl.getShaderInfoLog(shader); gl.deleteShader(shader); throw Error(message); } return shader; };
      try {
        this.program = gl.createProgram(); const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
        gl.attachShader(this.program, vs); gl.attachShader(this.program, fs); gl.linkProgram(this.program);
        if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(this.program));
        gl.deleteShader(vs); gl.deleteShader(fs); gl.useProgram(this.program);
        this.buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(this.program, 'a_position'); gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
        this.uniforms = {};
        ['resolution', 'time', 'seed', 'ink', 'sun', 'aspect', 'day', 'glow', 'skyTop', 'skyBottom', 'sunColor'].forEach(name => { this.uniforms[name] = gl.getUniformLocation(this.program, `u_${name}`); });
        this.texture = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.uniform1i(this.uniforms.ink, 0);
        this.gl = gl;
        this.gpuCanvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.gl = null; this.dirty = true; this._notify(); });
        this.gpuCanvas.addEventListener('webglcontextrestored', () => { this._initGL(); this.texturesDirty = true; this.dirty = true; });
      } catch (error) { console.warn('Using the simplified sky preview.', error.message); this.gl = null; }
    }

    /* ---------- Altitude, sky, sun, wind ---------- */
    altitudeAt(yFrac) { const u = clamp((GROUND - yFrac) / (GROUND - CEILING), 0, 1); return TOP_KM * Math.pow(u, CURVE); }
    kindAt(yFrac) { const km = this.altitudeAt(yFrac); return BANDS.find(([, min]) => km >= min)[0]; }
    _phases() { return [(this.sceneSeed % 997) * .01, (this.sceneSeed % 313) * .02]; }
    // The near ground line.
    groundY(x) { const [a, b] = this._phases(); return H * (GROUND + .045 + .01 * Math.sin(x * .0037 + a) + .006 * Math.sin(x * .0113 + b)); }
    _farHillY(x) { const [a, b] = this._phases(); return H * (GROUND + .012 - .03 * Math.pow(.5 + .5 * Math.sin(x * .0024 + b * 1.3), 2) - .008 * Math.sin(x * .009 + a)); }
    // Match the drawing surface to the window's proportions.
    setAspect(aspect) {
      const w = Math.round(clamp(aspect, .5, 2.8) * H / 2) * 2; if (w === W) return;
      W = w; this.canvas.width = W; this.ink.width = W; this.starLayer.width = W;
      this._syncSun(); this._rebuild(); this._render(this.ctx, W, H);
    }
    // The sun travels an arc from the left horizon (t=0) to the right horizon (t=1).
    sunXY(t = this.sunT) { return {x: .5 - .40 * Math.cos(Math.PI * t), y: .96 - .84 * Math.sin(Math.PI * t)}; }
    sunFrom(x, y) { return clamp(1 - Math.atan2(Math.max((.96 - y) / .84, 0), (x - .5) / .40) / Math.PI, 0, 1); }
    setHour(h) { if (!Number.isFinite(+h)) return; this.hour = ((+h % 24) + 24) % 24; this._syncSun(); this._notify(); }
    isNight() { return this.hour < SUNRISE || this.hour >= SUNSET; }
    // Where the handle sits on the arc: the sun by day, the moon by night.
    arcT() { return this.isNight() ? ((this.hour - SUNSET + 24) % 24) / (24 - SUNSET + SUNRISE) : (this.hour - SUNRISE) / (SUNSET - SUNRISE); }
    // Dragging along the arc moves the sun by day and the moon by night.
    setArc(t, night = this.isNight()) { t = clamp(+t || 0, 0, .9999); this.setHour(night ? SUNSET + t * (24 - SUNSET + SUNRISE) : SUNRISE + t * (SUNSET - SUNRISE)); }
    setWind(v) { if (!Number.isFinite(+v)) return; this.wind = clamp(+v, -1, 1); this.onEvent('wind', {wind: this.wind}); this._notify(); }
    _sky() {
      const t = this.sunT, e = Math.sin(Math.PI * t), dusk = t > .5;
      // [sun elevation, zenith colour, horizon colour]; dawn is pinker, dusk more orange.
      const stops = [
        [0, [.06, .09, .18], [.15, .19, .30]],
        [.02, [.06, .09, .18], [.15, .19, .30]],
        [.1, dusk ? [.30, .34, .52] : [.36, .42, .58], dusk ? [.94, .58, .38] : [.94, .70, .64]],
        [.38, [.34, .50, .65], [.84, .80, .72]],
        [1, [.31, .48, .60], [.64, .73, .76]]];
      let i = 0; while (i < stops.length - 2 && e > stops[i + 1][0]) i++;
      const a = stops[i], b = stops[i + 1], k = ss(a[0], b[0], e);
      return {top: lerp(a[1], b[1], k), bottom: lerp(a[2], b[2], k), day: ss(.01, .14, e),
        glow: (1 - ss(.08, .32, e)) * ss(0, .05, e),
        sunColor: lerp(dusk ? [1, .60, .34] : [1, .68, .58], [1, .93, .78], ss(.1, .6, e)), strength: (.75 - .25 * e) * ss(.01, .08, e)};
    }
    _syncSun() {
      this.sunT = clamp((this.hour - SUNRISE) / (SUNSET - SUNRISE), 0, 1);
      const p = this.sunXY(), s = this.sky = this._sky();
      this.lights = [{x: p.x * W, y: p.y * H, radius: 900, strength: s.strength, age: 0, color: hex(s.sunColor)}]; this.dirty = true;
    }

    /* ---------- Brush and gestures ---------- */
    setBrush(settings = {}) {
      if (['cloud', 'erase', 'comb'].includes(settings.tool)) this.brush.tool = settings.tool;
      if (MOTION[settings.kind]) this.brush.kind = settings.kind;
      if (validColor(settings.color)) this.brush.color = settings.color;
      if (Number.isFinite(+settings.size)) this.brush.size = clamp(+settings.size, 3, 90);
      if (Number.isFinite(+settings.energy)) this.brush.energy = clamp(+settings.energy, 0, 1);
      if (Number.isFinite(+settings.opacity)) this.brush.opacity = clamp(+settings.opacity, .04, 1);
    }
    adjustStrength(value) { this.setBrush({energy: clamp(value, 0, 1)}); }
    setPaused(value) { this.paused = Boolean(value); this.dirty = true; }
    _notify(message) {
      if (message) this.message = message;
      this.onChange({canUndo: !!this.history.length, canRedo: !!this.future.length, cloudCount: this.clouds.length, paused: this.paused, wind: this.wind, renderer: this.gl ? 'webgl' : 'canvas', message: this.message});
    }
    // Discoveries are reported once per session; the page keeps the lasting record.
    _emit(name) { if (this.emitted.has(name)) return; this.emitted.add(name); this.onEvent(name); }
    _checkpoint() { this.history.push(this.getState()); if (this.history.length > 40) this.history.shift(); this.future = []; }
    _point(x, y) { return {x: clamp(Number(x) || 0, 0, 1) * W, y: clamp(Number(y) || 0, 0, 1) * H, t: performance.now()}; }
    _hit(cloud, p, radius = 0) { return cloud.opacity > .025 && cloud.points.some(q => Math.hypot(q.x + cloud.tx - p.x, q.y + cloud.ty - p.y) < cloud.size * 1.1 + radius); }
    beginStroke(x, y) {
      if (this.active) this.endStroke();
      const p = this._point(x, y), tool = this.brush.tool;
      this._checkpoint(); this.gestureCount++;
      this.active = {...this.brush, start: p, last: p, touched: new Set(), cloud: null};
      if (tool === 'cloud') {
        // The type picked on the ruler, painted wherever you like.
        const kind = this.brush.kind;
        const c = {id: `cloud-${seed()}`, seed: seed(), kind, color: this.brush.color, size: this.brush.size, opacity: .08 + .88 * Math.pow(this.brush.energy, 1.4), energy: this.brush.energy, points: [p], tx: 0, ty: 0, vx: 0, vy: 0, growth: 0};
        this.clouds.push(c); this.active.cloud = c; this._notify(`A ${kind} cloud is forming.`);
      } else if (tool === 'erase') this._eraseAt(p);
      this._rebuild(); this._notify();
    }
    continueStroke(x, y) {
      const a = this.active; if (!a) return; const p = this._point(x, y), dx = p.x - a.last.x, dy = p.y - a.last.y, d = Math.hypot(dx, dy); if (d < 2) return;
      if (a.tool === 'cloud') {
        // Speed sets the stroke: slow strokes pool thick, dense paint; fast ones go
        // thin and pale, with the dabs spread apart like a dry brush.
        const v = d / Math.max(1, p.t - a.last.t); a.speed = a.speed == null ? v : a.speed * .6 + v * .4;
        const f = clamp((a.speed - .25) / 2, 0, 1), w = 1.15 - .6 * f, al = 1 - .55 * f;
        const gap = Math.max(2, a.size * .38 * (1 + 1.4 * f)); if (d < gap) return; const steps = Math.ceil(d / gap);
        const pts = a.cloud.points, prev = pts[pts.length - 1], w0 = prev.w ?? w, a0 = prev.a ?? al;
        for (let i = 1; i <= steps; i++) {
          const k = i / steps;
          pts.push({x: a.last.x + dx * k - a.cloud.tx, y: a.last.y + dy * k - a.cloud.ty, t: p.t, w: w0 + (w - w0) * k, a: a0 + (al - a0) * k});
        }
        this._markDirty(a.cloud);
      } else if (a.tool === 'erase') {
        const gap = Math.max(2, a.size * .3); if (d < gap) return; const steps = Math.ceil(d / gap);
        for (let i = 1; i <= steps; i++) this._eraseAt({x: a.last.x + dx * i / steps, y: a.last.y + dy * i / steps});
      } else if (a.tool === 'comb') {
        const gap = Math.max(2, a.size * .3); if (d < gap) return; const steps = Math.ceil(d / gap), dir = Math.atan2(dy, dx);
        for (let i = 1; i <= steps; i++) this._combAt({x: a.last.x + dx * i / steps, y: a.last.y + dy * i / steps}, dir);
      }
      a.last = p; this._rebuild();
    }
    // The comb turns the grain of whatever it passes over toward the direction you drag:
    // cirrus strands, stratus sheets, the rows of altocumulus and the lean of each puff.
    // Clouds stay where they are; only their dabs turn and draw out a little. A grain
    // has no front or back, so dragging left or right combs the same way.
    _combAt(p, dir) {
      const R = this.brush.size, axial = d => ((d + Math.PI / 2) % Math.PI + Math.PI) % Math.PI - Math.PI / 2;
      for (const c of this.clouds) {
        const x = p.x - c.tx, y = p.y - c.ty; let hit = false;
        for (const q of c.points) {
          const dist = Math.hypot(q.x - x, q.y - y); if (dist >= R + c.size * .5) continue;
          const f = .35 * (1 - dist / (R + c.size * .5)), a0 = q.angle || 0, s0 = q.stretch || 1;
          q.angle = axial(a0 + axial(dir - a0) * f);
          q.stretch = s0 + (2.2 - s0) * f * .5;
          hit = true;
        }
        if (hit) this._markDirty(c);
      }
    }
    // The eraser lifts paint like a damp sponge: it leaves a soft hole in each cloud
    // it crosses, kept in the cloud's own coordinates so the hole drifts with it.
    // Puffs it covers completely are removed, and so is a cloud left with none.
    _eraseAt(p) {
      const R = this.brush.size; let gone = false;
      for (const c of this.clouds) {
        const x = p.x - c.tx, y = p.y - c.ty;
        if (!c.points.some(q => Math.hypot(q.x - x, q.y - y) < R + c.size * 2)) continue;
        const holes = c.holes || (c.holes = []), last = holes[holes.length - 1];
        if (!last || Math.hypot(last.x - x, last.y - y) > R * .25) holes.push({x: x + (Math.random() - .5) * R * .35, y: y + (Math.random() - .5) * R * .35, r: R * (.85 + Math.random() * .3), v: holes.length % 4, rot: Math.random() * TAU});
        c.points = c.points.filter(q => Math.hypot(q.x - x, q.y - y) + c.size * (q.w ?? 1) * 1.1 > R);
        if (!c.points.length) gone = true;
        this._markDirty(c);
      }
      if (gone) this.clouds = this.clouds.filter(c => c.points.length);
    }
    // A few ragged lift marks: a soft core with blotchy, uneven edges, like paper
    // dabbed with a damp sponge. Each hole picks one and turns it.
    _holeTexture(v) {
      this.holeTex = this.holeTex || [];
      if (this.holeTex[v]) return this.holeTex[v];
      const S = 96, c = S / 2, t = makeCanvas(S, S), ctx = t.getContext('2d'), rng = random(911 + v * 37);
      const blot = (x, y, r, a) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(.5, `rgba(0,0,0,${a * .7})`); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); };
      blot(c, c, c * .72, 1);
      for (let i = 0; i < 26; i++) { const a = rng() * TAU, d = c * (.25 + rng() * .45); blot(c + Math.cos(a) * d, c + Math.sin(a) * d, c * (.14 + rng() * .24), .35 + rng() * .5); }
      return this.holeTex[v] = t;
    }
    endStroke() {
      const a = this.active; if (!a) return; this.active = null;
      this.dirty = true; this._notify();
    }
    /* ---------- Painting clouds ---------- */
    _soft(ctx, x, y, radius, color, alpha, stretch = 1, angle = 0) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(stretch, 1);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      g.addColorStop(0, rgba(color, alpha)); g.addColorStop(.4, rgba(color, alpha * .8)); g.addColorStop(.76, rgba(color, alpha * .28)); g.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = g; ctx.fillRect(-radius, -radius, radius * 2, radius * 2); ctx.restore();
    }
    // A puff's watercolor texture (one wash plus 85 small turbulent volumes) is costly
    // to paint, so puffs share a pool: 24 variants per shade and size step (sizes in
    // 15% steps). New dabs nearly always find a texture ready, so painting stays
    // smooth; animation only moves, scales and stretches the cached texture.
    _puffTexture(base, shade, sd, color) {
      const v = Math.floor(sd) % 24, rq = Math.max(6, Math.round(6 * Math.pow(1.15, Math.round(Math.log(Math.max(base, 6) / 6) / Math.log(1.15)))));
      const sq = Math.round(clamp(shade, 0, 1.8) * 20) / 20, key = `${v}|${sq}|${color}|${rq}`;
      let tex = this.puffs.get(key);
      if (tex) { this.puffs.delete(key); this.puffs.set(key, tex); return tex; }
      const scale = .75, size = Math.ceil(rq * 2 * scale) + 2;
      tex = makeCanvas(size, size); tex.radius = rq;
      const ctx = tex.getContext('2d'); ctx.translate(size / 2, size / 2); ctx.scale(scale, scale);
      this._paintPuff(ctx, rq, sq, random(v * 7919 + 17), color);
      this.puffs.set(key, tex);
      // Keep memory bounded: drop the least recently used textures.
      if (this.puffs.size > 700) { let n = 0; for (const k of this.puffs.keys()) { this.puffs.delete(k); if (++n >= 150) break; } }
      return tex;
    }
    _puff(ctx, x, y, r, shade, sd, stretch = 1, angle = 0, color = '#8faebb', base = r) {
      const tex = this._puffTexture(base, shade, sd, color), k = r / tex.radius / .75;
      // Stretch along the grain but keep the light from above: rotate, scale, rotate back.
      ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(stretch * k, k / Math.sqrt(stretch)); ctx.rotate(-angle);
      ctx.drawImage(tex, -tex.width / 2, -tex.height / 2); ctx.restore();
    }
    _paintPuff(ctx, r, shade, rng, color) {
      const tint = rgb(color), storm = clamp(shade, 0, 1.8);
      const tone = (base, mix) => base.map((v, i) => Math.round(v * (1 - mix) + tint[i] * mix));
      const light = tone([250 - storm * 38, 242 - storm * 37, 222 - storm * 30], .08);
      const mid = tone([210 - storm * 42, 214 - storm * 42, 208 - storm * 36], .14);
      const dark = tone([116 - storm * 25, 135 - storm * 26, 150 - storm * 23], .14);
      const g = ctx.createRadialGradient(-r * .3, -r * .4, r * .04, 0, 0, r);
      g.addColorStop(0, `rgb(${light})`); g.addColorStop(.36, `rgb(${light})`);
      g.addColorStop(.65, `rgba(${mid},.85)`); g.addColorStop(.90, `rgba(${mid},.35)`); g.addColorStop(1, `rgba(${dark},0)`);
      ctx.fillStyle = g; ctx.fillRect(-r, -r, r * 2, r * 2);
      // Small overlapping turbulent volumes break the silhouette and give it depth.
      for (let i = 0; i < 85; i++) {
        const a = rng() * TAU, d = Math.sqrt(rng()) * r * .92, px = Math.cos(a) * d, py = Math.sin(a) * d;
        const rr = r * (.04 + rng() * .13), lit = clamp(.6 - py / r * .5 - px / r * .18, 0, 1);
        const col = dark.map((v, j) => Math.round(v * (1 - lit) + light[j] * lit));
        const puff = ctx.createRadialGradient(px - rr * .25, py - rr * .3, 0, px, py, rr);
        puff.addColorStop(0, `rgba(${col},.70)`); puff.addColorStop(.6, `rgba(${col},.54)`); puff.addColorStop(1, `rgba(${col},0)`);
        ctx.fillStyle = puff; ctx.fillRect(px - rr, py - rr, rr * 2, rr * 2);
      }
    }
    // Paint one cloud in its own coordinates (before it has drifted by tx, ty).
    _drawCloud(ctx, c) {
      const rng = random(c.seed), parts = [], t = this.time, kind = c.kind || 'cumulus';
      let index = 0;
      // A stroke starts from a fine tip, swells to full body and narrows again where it lifts.
      const n = c.points.length, T = Math.min(4, n / 2.5);
      for (const p of c.points) {
        const i = index, ph = (index++) * 1.7 + (c.seed % 100) * .063;
        const tip = n < 4 ? 1 : .3 + .7 * clamp(Math.min(i + .5, n - i - .5) / T, 0, 1);
        const pa = (p.a ?? 1) * (.55 + .45 * tip);
        // kk scales the dab; textures stay keyed to the unscaled size so taper and
        // speed never force new ones to be painted.
        const kk = (p.w ?? 1) * tip, r = c.size * (.65 + rng() * .38) * kk, x = p.x, y = p.y, stretch = p.stretch || 1, angle = p.angle || 0;
        if (kind === 'cirrus') {
          // Wind shear keeps drawing the ice streaks out; stronger wind, longer streaks.
          const shear = stretch * (1.1 + .5 * Math.abs(this.wind) + .4 * Math.sin(t * .22 + ph * .5));
          ctx.save(); ctx.translate(x, y); ctx.rotate(angle - .18 * Math.sign(this.wind || 1) + Math.sin(t * .5 + ph) * .06); ctx.scale(shear, 1);
          for (let j = 0; j < 12; j++) {
            const offset = (rng() - .5) * r * .42, wave = Math.sin(t * .9 + j * 1.3 + ph) * r * .12;
            ctx.strokeStyle = `rgba(244,240,221,${(.08 + rng() * .18) * pa})`; ctx.lineWidth = (1 + rng() * 3) * Math.min(1, .25 + r / 50);
            ctx.beginPath(); ctx.moveTo(-r * 1.5, offset + r * .22 + wave); ctx.bezierCurveTo(-r * .4, offset - r * .3 - wave, r * .6, offset + r * .2 + wave, r * 1.6, offset - r * .4 - wave * 1.5); ctx.stroke();
          }
          ctx.restore(); continue;
        }
        if (kind === 'stratus') {
          // A stable sheet: it only spreads and thins, very slowly.
          parts.push({a: pa, k: kk, x, y, r: r * .58, shade: .28, stretch: stretch * 2.6 * (1 + .08 * Math.sin(t * .1 + ph)), angle, sd: rng() * 1e6}); continue;
        }
        if (kind === 'altocumulus') {
          // A wave travels through the rows of cloudlets, like ripples on sand.
          for (let j = 0; j < 6; j++) {
            const ox = (j % 3 - 1) * r * .7, oy = (Math.floor(j / 3) - .5) * r * .62, ca = Math.cos(angle), sa = Math.sin(angle);
            const px = x + ox * ca - oy * sa, py = y + ox * sa + oy * ca;   // the rows turn with the grain
            const base = r * (.25 + rng() * .1);
            parts.push({a: pa, k: kk, x: px, y: py + Math.sin(px * .012 - t * 1.1) * r * .16, sy: py, r: base * (1 + .14 * Math.sin(t * .8 + j + ph)), base, shade: .12, stretch, angle, sd: rng() * 1e6});
          }
          continue;
        }
        const g = c.growth || 0, towerSeed = rng() * 1e6, first = parts.length;
        parts.push({a: pa, k: kk, x, y: y + r * .18, r: r * 1.04, shade: .5 + g * .3, stretch, angle, sd: rng() * 1e6});
        // Convection: the base stays flat while the upper lobes swell and rise in turn.
        const a = Math.sin(t * .55 + ph), b = Math.sin(t * .4 + ph * 1.9 + 2);
        parts.push({a: pa, k: kk, x: x - r * .28, y: y - r * (.25 + .07 * a + .2 * g), sy: y - r * .25, r: r * .75 * (1 + .1 * a + .14 * g), base: r * .75, shade: .02, stretch, angle, sd: rng() * 1e6});
        parts.push({a: pa, k: kk, x: x + r * .39, y: y - r * (.13 + .04 * b + .12 * g), sy: y - r * .13, r: r * .61 * (1 + .13 * b + .12 * g), base: r * .61, shade: .08, stretch, angle, sd: rng() * 1e6});
        // Heated by the sun, a tower rises out of the top of the cloud.
        if (g > .05) parts.push({a: pa, k: kk, x: x + r * .04, y: y - r * (.45 + .6 * g), sy: y - r * .6, r: r * .66 * g * (1 + .07 * a), base: r * .66, shade: 0, stretch, angle, sd: towerSeed});
        // A combed cumulus leans its lobes with the grain (the light stays overhead).
        if (angle) {
          const ca = Math.cos(angle), sa = Math.sin(angle);
          for (let i = first; i < parts.length; i++) {
            const q = parts[i], ox = q.x - x, oy = q.y - y, os = (q.sy ?? q.y) - y;
            q.x = x + ox * ca - oy * sa; q.y = y + ox * sa + oy * ca; if (q.sy != null) q.sy = y + ox * sa + os * ca;
          }
        }
      }
      // Draw lower shadow volumes before the lit lobes.
      parts.sort((a, b) => (b.sy ?? b.y) - (a.sy ?? a.y));
      for (const part of parts) { ctx.globalAlpha = part.a; this._puff(ctx, part.x, part.y, part.r, part.shade, part.sd, part.stretch, part.angle, c.color, (part.base ?? part.r) / part.k); }
      ctx.globalAlpha = 1;
      // Lift out whatever the eraser has taken.
      if (c.holes?.length) {
        ctx.save(); ctx.globalCompositeOperation = 'destination-out';
        for (const h of c.holes) { ctx.save(); ctx.translate(h.x, h.y); ctx.rotate(h.rot || 0); ctx.drawImage(this._holeTexture(h.v || 0), -h.r, -h.r, h.r * 2, h.r * 2); ctx.restore(); }
        ctx.restore();
      }
    }
    _markDirty(c) { const s = this.sprites.get(c); if (s) s.dirty = true; }
    // Each cloud keeps its own painted sprite. Drifting only moves the sprite;
    // it is repainted when its shape changes or on its type's animation beat.
    _sprite(c) {
      const kind = c.kind || 'cumulus';
      let s = this.sprites.get(c);
      // An animation beat may wait a frame when this one has already repainted a lot,
      // so many busy clouds never all repaint at once. Edited clouds never wait.
      const fresh = this.time >= s?.time && this.time - s.time < (REFRESH[kind] || .15) * clamp(c.points.length / 80, 1, 4);
      if (s && !s.dirty && (fresh || this.spent > 1500)) return s;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, ms = 1;
      for (const p of c.points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); ms = Math.max(ms, p.stretch || 1); }
      const m = c.size * (kind === 'cirrus' ? 3.5 : kind === 'stratus' ? 2.5 : 2.3) * ms + 24;
      x0 = Math.floor(x0 - m); y0 = Math.floor(y0 - m);
      const w = clamp(Math.ceil(x1 + m - x0), 1, 4096), h = clamp(Math.ceil(y1 + m - y0), 1, 4096);
      if (!s) s = {canvas: makeCanvas(w, h)};
      else if (s.canvas.width !== w || s.canvas.height !== h) { s.canvas.width = w; s.canvas.height = h; }
      const ctx = s.canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h); ctx.setTransform(1, 0, 0, 1, -x0, -y0);
      this._drawCloud(ctx, c); ctx.setTransform(1, 0, 0, 1, 0, 0);
      Object.assign(s, {x: x0, y: y0, time: this.time, dirty: false}); this.sprites.set(c, s);
      this.spent = (this.spent || 0) + c.points.length * (kind === 'altocumulus' ? 6 : 3);
      return s;
    }
    // Composite every cloud sprite into the ink layer the shader reads.
    _rebuild() {
      const ctx = this.inkCtx, e = Math.sin(Math.PI * this.sunT);
      ctx.clearRect(0, 0, W, H);
      for (const c of this.clouds) {
        const s = this._sprite(c);
        // Cumulus fades once the sun's heat is gone.
        const cool = (c.kind || 'cumulus') === 'cumulus' ? .5 + .5 * clamp(e / .3, 0, 1) : 1;
        ctx.globalAlpha = clamp(c.opacity * cool, 0, 1);
        ctx.drawImage(s.canvas, s.x + c.tx, s.y + c.ty);
      }
      ctx.globalAlpha = 1; this.texturesDirty = true; this.dirty = true;
    }
    _center(c) {
      let sx = 0, sy = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of c.points) { sx += p.x; sy += p.y; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
      const n = c.points.length;
      return {x: sx / n + c.tx, y: sy / n + c.ty, left: x0 + c.tx, right: x1 + c.tx, top: y0 + c.ty - c.size * .6, bottom: y1 + c.ty + c.size * .45};
    }

    /* ---------- Simulation ---------- */
    _step(dt) {
      // The day passes on its own: one crossing of the arc, then a night before dawn.
      this.hour = (this.hour + dt * (this.isNight() ? NIGHT_RATE : DAY_RATE)) % 24; this._syncSun();
      const e = Math.sin(Math.PI * this.sunT), sun = this.lights[0], sky = this.sky;
      let halo = 0;
      for (const c of this.clouds) {
        const kind = c.kind || 'cumulus', m = MOTION[kind] || MOTION.cumulus;
        if (c.growth == null) c.growth = 0;
        // Cumulus is built by the sun's heat: it towers toward noon and sinks back by evening.
        const heat = kind === 'cumulus' ? clamp((e - .3) / .55, 0, 1) : 0;
        c.growth += (heat - c.growth) * Math.min(1, dt * .06);
        if (c.growth > .7) this._emit('tower');
        // The prevailing wind carries every layer, faster the higher it is.
        const phase = (c.seed % 1000) / 1000 * TAU, bob = t => m.bob * Math.sin(t * .25 + phase * 1.7);
        c.tx += (c.vx + m.speed * 2.5 * this.wind * (1 + (c.seed % 7) * .04)) * dt;
        c.ty += c.vy * dt + bob(this.time) - bob(this.time - dt);
        c.vx *= Math.exp(-dt * 1.3); c.vy *= Math.exp(-dt * 1.3);
        let left = Infinity, right = -Infinity, moved = false;
        for (const p of c.points) {
          left = Math.min(left, p.x); right = Math.max(right, p.x);
          if (Math.abs(p.vx || 0) + Math.abs(p.vy || 0) > .08) {
            p.x = clamp(p.x + (p.vx || 0) * dt, -c.tx - 100, W - c.tx + 100); p.y = clamp(p.y + (p.vy || 0) * dt, -c.ty - 100, H - c.ty + 100);
            p.vx *= Math.exp(-dt * 1.65); p.vy *= Math.exp(-dt * 1.65); moved = true;
          }
        }
        if (moved) this._markDirty(c);
        // Clouds carried off one side of the sky come back in on the other.
        const span = c.size * 3;
        if (left + c.tx > W + span) c.tx = -right - span;
        else if (right + c.tx < -span) c.tx = W + span - left;
        // Halo: cirrus ice crystals drifting across the sun.
        if (kind === 'cirrus' && sky.day > .4 && c.points.some(p => Math.hypot(p.x + c.tx - sun.x, p.y + c.ty - sun.y) < c.size * 1.6 + 40)) halo = .9;
      }
      this.halo += (halo - this.halo) * Math.min(1, dt * .9);
      if (this.halo > .4) this._emit('halo');
      if (sky.glow > .5 && this.clouds.length) this._emit('afterglow');
      if (sky.day < .12) this._emit('night');
      this._rebuild();
    }
    // Wind for the page's sound.
    soundLevels() { return {wind: Math.abs(this.wind), night: 1 - this.sky.day, paused: this.paused}; }

    /* ---------- Overlay: night, land, light ---------- */
    _weatherOverlay(ctx, w, h) {
      ctx.save(); ctx.scale(w / W, h / H);
      if (this.sky.day < .6) this._drawNight(ctx);
      this._drawHills(ctx, true);
      this._drawHills(ctx, false);
      // Broad overlapping light washes have no hard ray boundaries.
      const light = this.lights[0];
      if (light) {
        ctx.save(); ctx.globalCompositeOperation = 'screen';
        this._soft(ctx, light.x, light.y, 310, light.color, .24 * light.strength);
        this._soft(ctx, light.x, light.y, 115, light.color, .22 * light.strength);
        for (let i = 0; i < 3; i++) { const angle = .82 + i * .48; this._soft(ctx, light.x + Math.cos(angle) * 240, light.y + Math.sin(angle) * 240, 105, light.color, .055 * light.strength, 4.5, angle); }
        ctx.restore();
      }
      if (this.halo > .02) this._drawHalo(ctx);
      ctx.restore();
    }
    // Stars and the moon, hidden wherever a cloud passes in front of them.
    _drawNight(ctx) {
      const sl = this.starCtx, a = 1 - ss(.05, .5, this.sky.day), rng = random(this.sceneSeed + 5);
      sl.clearRect(0, 0, W, H);
      for (let i = 0; i < 170; i++) {
        const x = rng() * W, y = rng() * H * (GROUND - .03), mag = rng(), tw = .65 + .35 * Math.sin(this.time * (1 + mag * 2) + i);
        sl.fillStyle = `rgba(255,250,235,${a * tw * (.3 + .7 * mag)})`; sl.beginPath(); sl.arc(x, y, .5 + mag * mag * 1.4, 0, TAU); sl.fill();
      }
      // The moon rides the same arc by night; in twilight it waits below the hills.
      const mp = this.sunXY(this.isNight() ? this.arcT() : this.hour < 12 ? 1 : 0), mx = mp.x * W, my = mp.y * H;
      // A crescent: the lit disc with its shadowed part cut away, then a soft glow behind.
      sl.save(); sl.beginPath(); sl.arc(mx, my, 22, 0, TAU); sl.clip(); sl.clearRect(mx - 24, my - 24, 48, 48);
      sl.fillStyle = `rgba(250,246,230,${a})`; sl.fillRect(mx - 24, my - 24, 48, 48);
      sl.globalCompositeOperation = 'destination-out'; sl.fillStyle = '#000'; sl.beginPath(); sl.arc(mx + 10, my - 5, 20, 0, TAU); sl.fill(); sl.restore();
      sl.globalCompositeOperation = 'destination-over'; this._soft(sl, mx, my, 120, '#f2ecd8', .16 * a);
      sl.globalCompositeOperation = 'destination-out'; sl.drawImage(this.ink, 0, 0); sl.globalCompositeOperation = 'source-over';
      ctx.drawImage(this.starLayer, 0, 0);
    }
    // Two watercolor washes of land: pale far hills and the darker near ground.
    _drawHills(ctx, far) {
      const s = this.sky;
      const tone = hex(far ? lerp(s.bottom, [.30, .38, .44], .3) : lerp(s.bottom, [.18, .24, .27], .5));
      const yAt = far ? x => this._farHillY(x) : x => this.groundY(x);
      for (let pass = 0; pass < 3; pass++) {
        ctx.beginPath(); ctx.moveTo(0, H);
        for (let x = 0; x <= W + 20; x += 20) ctx.lineTo(x, yAt(x) + pass * 2.5 - 1.5);
        ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = rgba(tone, pass === 2 ? 1 : .4); ctx.fill();
      }
    }
    // The 22° halo: a pale ring with a faint red inner edge.
    _drawHalo(ctx) {
      const sun = this.lights[0], h = this.halo;
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      const ring = (r, width, color) => { ctx.lineWidth = width; ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(sun.x, sun.y, r, 0, TAU); ctx.stroke(); };
      ring(128, 16, `rgba(255,255,255,${.1 * h})`); ring(117, 4, `rgba(255,190,160,${.24 * h})`); ring(136, 3, `rgba(200,220,255,${.16 * h})`);
      ctx.restore();
    }

    /* ---------- History and state ---------- */
    clear() { this.endStroke(); this._checkpoint(); this.clouds = []; this.gestureCount = 0; this.sceneSeed = seed(); this._rebuild(); this._notify('The sky is clear. Draw a cloud at any height.'); }
    undo() { this.endStroke(); if (!this.history.length) return; this.future.push(this.getState()); this._restore(this.history.pop()); this._notify('Last gesture undone.'); }
    redo() { this.endStroke(); if (!this.future.length) return; this.history.push(this.getState()); this._restore(this.future.pop()); this._notify('Gesture restored.'); }
    getState() { return copy({version: 5, width: W, height: H, background: this.background, sceneSeed: this.sceneSeed, time: this.time, hour: this.hour, sunT: this.sunT, wind: this.wind, clouds: this.clouds, lights: this.lights, gestureCount: this.gestureCount}); }
    // Undo and redo restore the clouds; the sun and the wind keep their own course.
    _restore(state) {
      this.sceneSeed = Number.isFinite(state.sceneSeed) ? state.sceneSeed : seed(); this.time = state.time || 0; this.clouds = copy(state.clouds);
      // Clouds saved while it could still rain come back dry.
      this.clouds.forEach(c => { if (!MOTION[c.kind]) c.kind = 'cumulus'; delete c.rain; delete c.rainColor; delete c.water; });
      this.gestureCount = state.gestureCount || 0; this.active = null; this._rebuild();
    }
    restoreState(state) {
      if (!state || state.version !== 5 || !Array.isArray(state.clouds)) throw Error('Invalid weather scene.');
      for (const c of state.clouds) { if (!validColor(c.color) || !Array.isArray(c.points) || !c.points.length || !c.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)) || !['tx', 'ty', 'vx', 'vy', 'size', 'opacity', 'seed'].every(k => Number.isFinite(c[k]))) throw Error('Invalid cloud.'); }
      this._checkpoint(); this._restore(state);
      if (Number.isFinite(state.hour)) this.hour = ((state.hour % 24) + 24) % 24;
      else if (Number.isFinite(state.sunT)) this.hour = SUNRISE + clamp(state.sunT, 0, 1) * (SUNSET - SUNRISE);
      this._syncSun();
      if (Number.isFinite(state.wind)) this.wind = clamp(state.wind, -1, 1);
      this._notify('Your weather is ready to continue.');
    }
    loadDemo() {
      this.endStroke(); this.clouds = []; this.sceneSeed = seed(); this.time = 0; this.gestureCount = 0;
      const add = (kind, x, y, size, count) => this.clouds.push({id: `cloud-${seed()}`, seed: seed(), kind, color: '#8faebb', size, opacity: .95, energy: .55,
        points: Array.from({length: count}, (_, i) => ({x: (x + i * .03) * W, y: (y + Math.sin(i * .9) * .012) * H, t: i * 35})), tx: 0, ty: 0, vx: 0, vy: 0, growth: 0});
      add('cirrus', .55, .27, 70, 6); add('altocumulus', .16, .5, 60, 6); add('cumulus', .1, .67, 90, 6); add('cumulus', .62, .665, 70, 4);
      this.history = []; this.future = []; this._rebuild(); this._notify();
    }

    /* ---------- Rendering ---------- */
    _frame(now) {
      if (this.destroyed) return; this._raf = requestAnimationFrame(this._frame); this.spent = 0;
      if (document.hidden) { this.lastFrame = now; return; }
      if (now - this.lastFrame < 40) return;
      const dt = Math.min(100, now - this.lastFrame) / 1000; this.lastFrame = now;
      if (!this.paused) { this.time += dt; this._step(dt); }
      if (this.dirty || !this.paused) { this._render(this.ctx, W, H); this.dirty = false; }
    }
    _upload() {
      const gl = this.gl; gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.ink);
      this.texturesDirty = false;
    }
    _render(ctx, w, h, exporting = false) {
      if (!this.gl) { this._renderFallback(ctx, w, h); this._weatherOverlay(ctx, w, h); return; }
      const gl = this.gl;
      const visibleWidth = this.canvas.getBoundingClientRect().width || 900;
      const previewWidth = Math.max(540, Math.min(1400, Math.round(visibleWidth * Math.min(devicePixelRatio || 1, 1.2))));
      const rw = exporting ? w : previewWidth, rh = exporting ? h : Math.round(previewWidth * H / W);
      if (this.gpuCanvas.width !== rw || this.gpuCanvas.height !== rh) { this.gpuCanvas.width = rw; this.gpuCanvas.height = rh; }
      gl.viewport(0, 0, rw, rh); gl.useProgram(this.program); if (this.texturesDirty) this._upload();
      const u = this.uniforms, sky = this.sky, sun = this.lights[0];
      gl.uniform2f(u.resolution, rw, rh); gl.uniform1f(u.time, this.time);
      gl.uniform2f(u.seed, (this.sceneSeed % 131) * .113, (Math.floor(this.sceneSeed / 131) % 127) * .127);
      gl.uniform4f(u.sun, sun.x / W, 1 - sun.y / H, sun.strength, 1);
      gl.uniform1f(u.aspect, W / H); gl.uniform1f(u.day, sky.day); gl.uniform1f(u.glow, sky.glow);
      gl.uniform3fv(u.skyTop, sky.top); gl.uniform3fv(u.skyBottom, sky.bottom); gl.uniform3fv(u.sunColor, sky.sunColor);
      gl.drawArrays(gl.TRIANGLES, 0, 6); ctx.clearRect(0, 0, w, h); ctx.drawImage(this.gpuCanvas, 0, 0, w, h); this._weatherOverlay(ctx, w, h);
    }
    // Keeps drawing and export available if WebGL is unavailable.
    _renderFallback(ctx, w, h) {
      ctx.save(); ctx.scale(w / W, h / H);
      const wash = ctx.createLinearGradient(0, 0, 0, H); wash.addColorStop(0, hex(this.sky.top)); wash.addColorStop(1, hex(this.sky.bottom));
      ctx.fillStyle = wash; ctx.fillRect(0, 0, W, H); ctx.drawImage(this.ink, 0, 0); ctx.restore();
    }
    // meta (optional) turns the picture into a field-guide plate: labels for each
    // cloud, an altitude scale, and a caption with the time and wind.
    exportPNG(meta = null) {
      this.endStroke(); const out = makeCanvas(W * 2, H * 2), ctx = out.getContext('2d');
      this._render(ctx, W * 2, H * 2, true); if (meta) this._annotate(ctx, meta); this.dirty = true;
      return new Promise((resolve, reject) => out.toBlob(blob => blob ? resolve(blob) : reject(Error('Could not export this picture.')), 'image/png'));
    }
    _annotate(ctx, meta) {
      const font = (size, italic) => `${italic ? 'italic ' : ''}${size}px "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif`;
      const ink = '#fffdf6', km = y => this.altitudeAt(y / H);
      ctx.save(); ctx.scale(2, 2); ctx.textBaseline = 'alphabetic';
      ctx.shadowColor = 'rgba(18,32,46,.55)'; ctx.shadowBlur = 6;
      // Altitude scale along the left edge.
      const scaleX = 52, yOf = k => H * (GROUND - Math.pow(k / TOP_KM, 1 / CURVE) * (GROUND - CEILING));
      ctx.strokeStyle = ink; ctx.fillStyle = ink; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(scaleX, yOf(12)); ctx.lineTo(scaleX, yOf(0)); ctx.stroke();
      ctx.font = font(11); ctx.textAlign = 'right';
      for (const k of [12, 6, 2, 0]) { ctx.beginPath(); ctx.moveTo(scaleX - 6, yOf(k)); ctx.lineTo(scaleX, yOf(k)); ctx.stroke(); ctx.fillText(k ? `${k}` : '0 km', scaleX - 9, yOf(k) + 4); }
      // One label per visible cloud, nudged so labels never overlap.
      const placed = [];
      const about = {cirrus: 'ice-crystal streaks', altocumulus: 'mid-level cloudlets', cumulus: 'heaped convection cloud', stratus: 'low grey layer'};
      const clouds = this.clouds.map(c => ({c, k: this._center(c)})).filter(({k}) => k.x > 0 && k.x < W).sort((a, b) => a.k.top - b.k.top);
      ctx.textAlign = 'left';
      for (const {c, k} of clouds) {
        const kind = c.kind || 'cumulus', tall = kind === 'cumulus' && c.growth > .6;
        const name = tall ? 'Cumulus congestus' : kind[0].toUpperCase() + kind.slice(1);
        const note = tall ? 'towering in the midday heat' : about[kind];
        const line2 = `${km(k.y).toFixed(1)} km · ${note}`;
        ctx.font = font(12); const w = Math.max(ctx.measureText(line2).width, (ctx.font = font(21, true), ctx.measureText(name).width)) + 8;
        let lx = clamp(k.x - 20, 80, W - w - 20), ly = Math.max(70, k.top - 44);
        const hits = y => placed.some(r => lx < r.x + r.w && lx + w > r.x && y - 24 < r.y + 18 && y + 18 > r.y - 24);
        for (let tries = 0; hits(ly) && tries < 12; tries++) ly -= 46;
        if (ly < 70) { ly = k.bottom + 40; while (hits(ly) && ly < H) ly += 46; }
        placed.push({x: lx, y: ly, w});
        const ax = clamp(k.x, k.left, k.right), ay = ly < k.y ? k.top + c.size * .45 : k.bottom - c.size * .3;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(lx + 4, ly < k.y ? ly + 22 : ly - 26); ctx.stroke();
        ctx.beginPath(); ctx.arc(ax, ay, 2.2, 0, TAU); ctx.fill();
        ctx.font = font(21, true); ctx.fillText(name, lx, ly); ctx.font = font(12); ctx.fillText(line2, lx, ly + 17);
      }
      // Caption strip.
      ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(246,244,239,.94)'; ctx.fillRect(0, H - 58, W, 58);
      ctx.fillStyle = '#2b3c49'; ctx.font = font(21, true); ctx.fillText('atmos. — field notes', 30, H - 23);
      ctx.font = font(13); ctx.fillText(`${meta.clock} · ${meta.wind}`, 270, H - 24);
      ctx.restore();
    }
    destroy() { this.destroyed = true; cancelAnimationFrame(this._raf); window.removeEventListener('resize', this._resize); if (this.gl) { this.gl.deleteTexture(this.texture); this.gl.deleteProgram(this.program); this.gl.deleteBuffer(this.buffer); } }
  }
  window.WeatherEngine = WeatherEngine;
})();
