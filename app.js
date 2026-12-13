(() => {
  'use strict';
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const canvas = $('#weather-canvas'), cursor = $('#cursor'), sun = $('#sun');
  const KEY = 'atmos-watercolor-sky-v5', SOUND_KEY = 'atmos-sound';
  // Drawing clouds is the only tool; the slider sets how dense a new cloud is.
  const STRENGTH = {cloud: ['Density', 'Density of new clouds'], erase: ['Density', 'Density of new clouds'], comb: ['Density', 'Density of new clouds']};
  const KINDS = ['cirrus', 'altocumulus', 'cumulus', 'stratus'];
  let brush = {tool: 'cloud', kind: 'cumulus', size: 40, energy: .55, opacity: .85, color: '#8faebb'};
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let pointer = null, engine, ready = false, timer, strengthEditing = false;
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (_) { return fallback; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {} };

  const save = () => { if (!ready) return; clearTimeout(timer); timer = setTimeout(persist, 500); };
  function persist() { if (ready) write(KEY, {scene: engine.getState(), brush, paused}); }

  /* ---------- Sound: wind is filtered noise ---------- */
  const sound = (() => {
    let ac = null, n = null, on = false;
    function build() {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const master = ac.createGain(); master.gain.value = 0; master.connect(ac.destination);
      const loop = (type, freq, q) => {
        const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
        src.buffer = buf; src.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
        src.connect(f).connect(g).connect(master); src.start(0, Math.random() * 1.5); return {f, g};
      };
      n = {master, wind: loop('lowpass', 420, .9)};
    }
    const to = (param, v, tc = .4) => param.setTargetAtTime(v, ac.currentTime, tc);
    return {
      get on() { return on; },
      toggle(value) {
        on = value;
        if (on) { if (!ac) build(); ac.resume(); } else if (ac) to(n.master.gain, 0, .15);
      },
      update(l) {
        if (!ac || !on) return;
        to(n.master.gain, l.paused ? 0 : .9, .3);
        to(n.wind.g.gain, .03 + l.wind * l.wind * .45, .6);
        to(n.wind.f.frequency, 260 + l.wind * 700 + Math.sin(performance.now() / 2300) * 120 * l.wind, .8);
      }
    };
  })();
  let soundWanted = read(SOUND_KEY, false);
  function syncSound() {
    $('#sound').setAttribute('aria-pressed', String(soundWanted));
    $('#sound use').setAttribute('href', soundWanted ? '#i-sound-on' : '#i-sound-off');
    $('#sound').title = soundWanted ? 'Sound on' : 'Sound off';
  }
  $('#sound').addEventListener('click', () => { soundWanted = !soundWanted; write(SOUND_KEY, soundWanted); sound.toggle(soundWanted); syncSound(); });
  // Browsers only allow audio after a gesture; resume a saved preference on the first one.
  const arm = () => { if (soundWanted && !sound.on) sound.toggle(true); };
  addEventListener('pointerdown', arm, true); addEventListener('keydown', arm, true);

  /* ---------- Engine ---------- */
  engine = new WeatherEngine(canvas, {
    onChange: info => { $('#undo').disabled = !info.canUndo; $('#redo').disabled = !info.canRedo; save(); },
    onEvent: (name, data) => {
      if (name === 'wind') { placeVane(); save(); }
    }
  });
  setInterval(() => sound.update(engine.soundLevels()), 200);

  function sync() {
    // The chosen cloud type is lit on the ruler and named beside the cursor.
    const erasing = brush.tool === 'erase';
    $$('.band').forEach(b => b.setAttribute('aria-pressed', String(brush.tool === 'cloud' && b.dataset.kind === brush.kind)));
    $('#erase').setAttribute('aria-pressed', String(erasing));
    $('#comb').setAttribute('aria-pressed', String(brush.tool === 'comb'));
    cursor.dataset.kind = erasing ? 'eraser' : brush.tool === 'comb' ? 'comb' : brush.kind;
    cursor.classList.toggle('erase', erasing); cursor.classList.toggle('comb', brush.tool === 'comb');
    cursor.style.setProperty('--d', brush.size * 2 * canvas.clientHeight / 1000 + 'px');
    engine.setBrush(brush); engine.setPaused(paused);
    $('#size').value = brush.size;
    $('#strength-label').textContent = STRENGTH[brush.tool][0];
    $('#strength').title = STRENGTH[brush.tool][1];
    $('#strength').value = Math.round(brush.energy * 100);
    const label = paused ? 'Play' : 'Pause';
    $('#pause').setAttribute('aria-pressed', String(paused)); $('#pause').setAttribute('aria-label', label);
    $('#pause').title = label + ' · Space'; $('#pause use').setAttribute('href', paused ? '#i-play' : '#i-pause');
    cursor.querySelector('use').setAttribute('href', '#i-' + brush.tool);
    save();
  }

  /* ---------- Sun and clock ---------- */
  const pad = v => String(v).padStart(2, '0');
  function clockText() {
    const minutes = Math.round(engine.hour * 6) * 10 % 1440;
    return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
  }
  const timeline = $('#timeline');
  function placeSun() {
    const p = engine.sunXY(engine.arcT()), clock = clockText(), night = engine.isNight(), minutes = Math.round(engine.hour * 60);
    sun.style.left = p.x * 100 + '%'; sun.style.top = p.y * 100 + '%';
    $('#clock').textContent = clock; sun.classList.toggle('night', night); timeline.classList.toggle('night', night);
    $('.tl-knob').style.left = engine.hour / 24 * 100 + '%';
    for (const el of [sun, timeline]) { el.setAttribute('aria-valuenow', minutes); el.setAttribute('aria-valuetext', clock); }
  }
  // Arrow keys step 10 minutes; with Shift, an hour.
  function stepKeys(e) {
    const dir = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1}[e.key]; if (!dir) return;
    e.preventDefault(); e.stopPropagation(); engine.setHour(engine.hour + dir * (e.shiftKey ? 1 : 1 / 6)); placeSun();
  }
  // On the arc the handle stays the sun (by day) or the moon (by night) for the whole drag.
  let dragNight = false;
  const releaseSun = () => sun.classList.remove('dragging');
  sun.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); sun.setPointerCapture(e.pointerId); sun.classList.add('dragging'); dragNight = engine.isNight(); });
  sun.addEventListener('pointermove', e => { if (sun.hasPointerCapture(e.pointerId)) { engine.setArc(engine.sunFrom(e.clientX / innerWidth, e.clientY / innerHeight), dragNight); placeSun(); } });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(name => sun.addEventListener(name, releaseSun));
  sun.addEventListener('keydown', stepKeys);
  // The time bar covers the whole day: wherever you press is the time you get.
  function timeFrom(e) {
    const r = $('.tl-track').getBoundingClientRect(), f = Math.max(0, Math.min(.9999, (e.clientX - r.left) / r.width));
    engine.setHour(Math.min(143, Math.round(f * 24 * 6)) / 6); placeSun();
  }
  timeline.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); timeline.setPointerCapture(e.pointerId); timeFrom(e); });
  timeline.addEventListener('pointermove', e => { if (timeline.hasPointerCapture(e.pointerId)) timeFrom(e); });
  timeline.addEventListener('keydown', stepKeys);
  // The engine moves time on; keep the handle, clock and bar on it.
  let shownHour = -1;
  setInterval(() => { if (engine.hour !== shownHour) { shownHour = engine.hour; placeSun(); } }, 100);

  /* ---------- Wind sock ---------- */
  function windText(w) {
    const a = Math.abs(w);
    const name = a < .08 ? 'Calm' : a < .25 ? 'Light breeze' : a < .5 ? 'Fresh breeze' : a < .75 ? 'Strong breeze' : 'Gale';
    return a < .08 ? name : `${name} · blowing ${w > 0 ? 'east →' : '← west'}`;
  }
  const track = $('.vane-track');
  function placeVane() {
    const w = engine.wind, pct = 50 + w * 50;
    $('.vane-knob').style.left = pct + '%';
    $('.vane-knob svg').style.transform = w < 0 ? 'scaleX(-1)' : '';
    $('.vane-knob').style.opacity = Math.abs(w) < .08 ? .6 : 1;
    Object.assign($('.vane-fill').style, {left: Math.min(50, pct) + '%', width: Math.abs(w) * 50 + '%'});
    track.setAttribute('aria-valuenow', Math.round(w * 100)); track.setAttribute('aria-valuetext', windText(w));
  }
  // Absolute: wherever you press on the track is the wind you get. Snaps to calm near the centre.
  function windFrom(e) {
    const r = track.getBoundingClientRect(), w = ((e.clientX - r.left) / r.width - .5) * 2;
    engine.setWind(Math.abs(w) < .06 ? 0 : Math.max(-1, Math.min(1, w)));
  }
  track.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); track.setPointerCapture(e.pointerId); track.classList.add('dragging'); windFrom(e); });
  track.addEventListener('pointermove', e => { if (track.hasPointerCapture(e.pointerId)) windFrom(e); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(name => track.addEventListener(name, () => track.classList.remove('dragging')));
  track.addEventListener('dblclick', () => engine.setWind(0));
  track.addEventListener('keydown', e => {
    const step = {ArrowLeft: -.1, ArrowDown: -.1, ArrowRight: .1, ArrowUp: .1}[e.key];
    if (step) { e.preventDefault(); e.stopPropagation(); engine.setWind(Math.round((engine.wind + step) * 10) / 10); }
    if (e.key === 'Home' || e.key === '0') { e.preventDefault(); e.stopPropagation(); engine.setWind(0); }
  });

  // The drawing surface always matches the window.
  function fit() { engine.setAspect(innerWidth / innerHeight); placeSun(); placeVane(); sync(); }

  /* ---------- Painting ---------- */
  const point = e => { const r = canvas.getBoundingClientRect(); return {x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))}; };
  // Clicking a band on the ruler picks the cloud type to paint.
  function pick(kind) { if (KINDS.includes(kind)) { brush.kind = kind; brush.tool = 'cloud'; sync(); } }
  // The eraser toggles; picking a cloud type goes back to painting.
  function toggleErase() { brush.tool = brush.tool === 'erase' ? 'cloud' : 'erase'; sync(); }
  $('#erase').addEventListener('click', toggleErase);
  // The comb toggles the same way.
  function toggleComb() { brush.tool = brush.tool === 'comb' ? 'cloud' : 'comb'; sync(); }
  $('#comb').addEventListener('click', toggleComb);
  $$('.band').forEach(b => b.addEventListener('click', () => pick(b.dataset.kind)));
  function end() {
    if (pointer === null) return;
    engine.endStroke(); const id = pointer; pointer = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    document.body.classList.remove('drawing'); save();
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || pointer !== null) return;
    e.preventDefault(); pointer = e.pointerId; canvas.setPointerCapture(pointer); canvas.focus({preventScroll: true});
    document.body.classList.add('drawing');
    const p = point(e); engine.beginStroke(p.x, p.y);
  });
  canvas.addEventListener('pointermove', e => {
    const r = canvas.getBoundingClientRect(), p = point(e);
    cursor.hidden = e.pointerType === 'touch'; cursor.style.left = (e.clientX - r.left) + 'px'; cursor.style.top = (e.clientY - r.top) + 'px';
    lastPoint = {x: e.clientX - r.left, y: e.clientY - r.top};
    if (e.pointerId === pointer) engine.continueStroke(p.x, p.y);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(name => canvas.addEventListener(name, end));
  canvas.addEventListener('pointerleave', () => { cursor.hidden = true; });
  window.addEventListener('blur', end);

  /* ---------- Tools ---------- */
  // Moving the Size slider shows the brush size for a moment, where you last painted.
  let sizeTimer, lastPoint = null;
  $('#size').addEventListener('input', e => {
    brush.size = +e.target.value; sync();
    const pv = $('#size-preview'), d = brush.size * 2 * canvas.clientHeight / 1000;
    Object.assign(pv.style, {width: d + 'px', height: d + 'px', left: (lastPoint ? lastPoint.x : innerWidth / 2) + 'px', top: (lastPoint ? lastPoint.y : innerHeight / 2) + 'px'});
    pv.hidden = false; pv.classList.remove('fading');
    clearTimeout(sizeTimer); sizeTimer = setTimeout(() => { pv.classList.add('fading'); sizeTimer = setTimeout(() => pv.hidden = true, 400); }, 700);
  });
  $('#strength').addEventListener('input', e => { brush.energy = +e.target.value / 100; engine.adjustStrength(brush.energy, !strengthEditing); strengthEditing = true; sync(); });
  $('#strength').addEventListener('change', () => { strengthEditing = false; });
  $('#pause').addEventListener('click', () => { paused = !paused; sync(); });
  $('#clear').addEventListener('click', () => { end(); engine.clear(); brush.tool = 'cloud'; sync(); });
  $('#undo').addEventListener('click', () => { end(); engine.undo(); });
  $('#redo').addEventListener('click', () => { end(); engine.redo(); });
  document.addEventListener('keydown', e => {
    if (e.target.matches('input') || $('dialog[open]')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); end(); e.shiftKey ? engine.redo() : engine.undo(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); paused = !paused; sync(); }
    else if (/^[1-4]$/.test(e.key)) pick(KINDS[+e.key - 1]);
    else if (e.key.toLowerCase() === 'e') toggleErase();
    else if (e.key.toLowerCase() === 'c') toggleComb();
  });

  /* ---------- Export: a field-guide plate or the plain sky ---------- */
  const plates = {};
  function showPlate(kind) {
    const plate = plates[kind]; if (!plate) return;
    $$('[data-plate]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.plate === kind)));
    $('#picture-preview').src = plate; $('#download').href = plate;
    $('#download').download = kind === 'guide' ? 'atmos-field-guide.png' : 'atmos.png';
  }
  $('#export').addEventListener('click', async () => {
    end(); $('#export').disabled = true;
    try {
      const meta = {clock: clockText(), wind: windText(engine.wind)};
      const [guide, plain] = [await engine.exportPNG(meta), await engine.exportPNG()];
      Object.values(plates).forEach(u => URL.revokeObjectURL(u));
      plates.guide = URL.createObjectURL(guide); plates.plain = URL.createObjectURL(plain);
      $('#export-size').textContent = `PNG · ${canvas.width * 2} × ${canvas.height * 2}`;
      showPlate('guide'); $('#picture-dialog').showModal();
    } catch (_) {
      $('#error').hidden = false; $('#error').textContent = 'Could not export the image. Please try again.';
      setTimeout(() => $('#error').hidden = true, 4000);
    } finally { $('#export').disabled = false; }
  });
  $$('[data-plate]').forEach(b => b.addEventListener('click', () => showPlate(b.dataset.plate)));
  $('#close-preview').addEventListener('click', () => $('#picture-dialog').close());
  $('#picture-dialog').addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    if (e.target === e.currentTarget && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) e.currentTarget.close();
  });

  /* ---------- Demo gallery ---------- */
  const demoDialog = $('#demo-dialog'), demoGallery = $('#demo-gallery'), demoPreview = $('#demo-preview');
  $('#demo').addEventListener('click', () => {
    demoGallery.hidden = false; demoPreview.hidden = true; demoDialog.showModal();
  });
  $$('.demo-card').forEach(card => card.addEventListener('click', () => {
    const title = card.dataset.demoTitle;
    $('#demo-image').src = card.dataset.demoSrc;
    $('#demo-image').alt = `Atmos ${title.toLowerCase()}`;
    $('#demo-image-title').textContent = title;
    demoGallery.hidden = true; demoPreview.hidden = false;
    $('#demo-back').focus();
  }));
  $('#demo-back').addEventListener('click', () => {
    demoPreview.hidden = true; demoGallery.hidden = false;
  });
  $('#close-demo').addEventListener('click', () => demoDialog.close());
  demoDialog.addEventListener('close', () => {
    demoPreview.hidden = true; demoGallery.hidden = false;
    $('#demo-image').removeAttribute('src');
  });
  demoDialog.addEventListener('click', e => {
    const r = e.currentTarget.getBoundingClientRect();
    if (e.target === e.currentTarget && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) e.currentTarget.close();
  });

  /* ---------- Start ---------- */
  // Size the sky to the window, then restore the saved sky or open on a demo.
  engine.setAspect(innerWidth / innerHeight);
  let restored = false, savedSun = false;
  try {
    const state = read(KEY, null);
    if (state?.scene) { engine.restoreState(state.scene); brush = {...brush, ...state.brush}; paused = Boolean(state.paused); restored = true; savedSun = Number.isFinite(state.scene.hour) || Number.isFinite(state.scene.sunT); }
  } catch (_) {}
  if (!restored) engine.loadDemo();
  // A sky without a saved sun opens at the current local time, night included.
  if (!savedSun) {
    const now = new Date(); engine.setHour(now.getHours() + now.getMinutes() / 60);
  }
  if (!STRENGTH[brush.tool]) brush.tool = 'cloud';
  if (!KINDS.includes(brush.kind)) brush.kind = 'cumulus';
  brush.size = Math.min(Math.max(+brush.size || 40, 4), 90);  // older saves may hold a larger brush
  syncSound(); fit(); ready = true; save();
  window.addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { end(); persist(); } });
  window.addEventListener('resize', fit);
})();
