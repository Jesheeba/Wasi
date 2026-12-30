// Real-time 3D message bubbles for the homepage (build-docs/features/website-redesign.md).
// Hand-written WebGL2, no library. Every bubble is one instance of a bevelled
// 3D shape with a real message drawn on its face. Two arrangements: a swirling
// cloud (order 0) and the Wasi leaf mark (order 1); `exit` flies the camera
// through the mark. Returns null when the browser cannot do it - the page then
// keeps its still background.
(function () {
  const MESSAGES = [
    ['WhatsApp', 'What are the fees?'], ['Instagram', 'Price please'], ['WhatsApp', 'விலை என்ன?'], ['WhatsApp', 'Is it in stock?'],
    ['WhatsApp', 'क्या आज खुला है?'], ['Instagram', 'Do you deliver?'], ['WhatsApp', 'Can I book for 6 pm?'], ['WhatsApp', 'ధర ఎంత?'],
    ['WhatsApp', 'Send me the location'], ['Instagram', 'Size M available?'], ['WhatsApp', 'Weekend batch இருக்கா?'], ['WhatsApp', 'Where is my order?'],
    ['WhatsApp', 'ಬೆಲೆ ಎಷ್ಟು?'], ['Instagram', 'Love this! Link?'], ['WhatsApp', 'Are you open now?'], ['WhatsApp', 'कीमत क्या है?'],
    ['WhatsApp', 'Thank you so much'], ['Instagram', 'Is there a demo class?'], ['WhatsApp', 'വില എത്ര?'], ['WhatsApp', 'Please call me back'],
    ['WhatsApp', 'Table for four tonight'], ['Instagram', 'Open on Sunday?'], ['WhatsApp', 'দাম কত?'], ['WhatsApp', 'Got it, see you soon'],
  ];
  const COLS = 3; const ROWS = 8; const CW = 512; const CH = 196;
  const HW = 1.3; const HH = 0.5; const BEVEL = 0.11;
  // rgb of the bubble, then 1 for white writing
  const WHITE = [0.97, 0.99, 0.965, 0]; const MINT = [0.80, 0.955, 0.80, 0]; const LEAF = [0.29, 0.79, 0.35, 0]; const FOREST = [0.13, 0.40, 0.19, 1];
  const MARK_L = [0.31, 0.83, 0.38, 0]; const MARK_R = [0.72, 0.94, 0.74, 0];

  const VS = `#version 300 es
  layout(location=0) in vec3 p; layout(location=1) in vec3 n;
  layout(location=2) in vec4 iPos; layout(location=3) in vec4 iRot; layout(location=4) in vec4 iCol;
  uniform mat4 vp; uniform vec3 eye;
  out vec3 vN; out vec3 vW; out vec2 vUv; flat out vec4 vCol; flat out float vCell; out float vFace;
  void main() {
    vec3 c = cos(iRot.xyz), s = sin(iRot.xyz);
    mat3 rx = mat3(1.,0.,0., 0.,c.x,s.x, 0.,-s.x,c.x);
    mat3 ry = mat3(c.y,0.,-s.y, 0.,1.,0., s.y,0.,c.y);
    mat3 rz = mat3(c.z,s.z,0., -s.z,c.z,0., 0.,0.,1.);
    mat3 m = ry * rx * rz;
    vW = m * (p * iPos.w) + iPos.xyz; vN = m * n;
    vUv = p.xy / vec2(${(HW * 2).toFixed(1)}, ${(HH * 2).toFixed(1)}) + .5; vFace = n.z;
    vCol = iCol; vCell = iRot.w;
    gl_Position = vp * vec4(vW, 1.);
  }`;
  const FS = `#version 300 es
  precision highp float;
  in vec3 vN; in vec3 vW; in vec2 vUv; flat in vec4 vCol; flat in float vCell; in float vFace;
  uniform vec3 eye; uniform sampler2D atlas; uniform vec2 fog; uniform float fade;
  out vec4 o;
  void main() {
    vec3 n = normalize(vN); vec3 toEye = eye - vW; float d = length(toEye); vec3 v = toEye / d;
    vec3 l = normalize(vec3(.35, .85, .75));
    float diff = dot(n, l) * .5 + .5; diff *= diff;
    vec3 base = vCol.rgb;
    vec3 col = base * (vec3(.20,.31,.25) + diff * vec3(.98,1.,.95));
    float spec = pow(max(dot(n, normalize(l + v)), 0.), 46.);
    float rim = pow(1. - max(dot(n, v), 0.), 2.6);
    col += spec * .26 + rim * vec3(.20,.52,.27) * .55;
    if (vFace > .97) {
      vec2 cell = vec2(mod(vCell, ${COLS}.), floor(vCell / ${COLS}.));
      vec2 uv = (cell + vec2(clamp(vUv.x,.01,.99), 1. - clamp(vUv.y,.01,.99))) / vec2(${COLS}., ${ROWS}.);
      float ink = texture(atlas, uv).a;
      col = mix(col, mix(vec3(.045,.13,.07), vec3(.97), vCol.a), ink * .94);
    }
    float a = (1. - smoothstep(fog.x, fog.y, d)) * smoothstep(1.2, 4.2, d) * fade;
    o = vec4(col * a, a);
  }`;

  function geometry() {
    const seg = 7; const corners = [[HW, HH, 0, 0.36], [-HW, HH, 1, 0.36], [-HW, -HH, 2, 0.07], [HW, -HH, 3, 0.36]];
    const ring = (inset) => corners.flatMap(([x, y, q, r]) => Array.from({ length: seg + 1 }, (_, i) => {
      const a = (q + i / seg) * Math.PI / 2; const rr = Math.max(r - inset, 0.002); const c = Math.max(r, inset);
      return [x - Math.sign(x) * c + Math.cos(a) * rr, y - Math.sign(y) * c + Math.sin(a) * rr, Math.cos(a), Math.sin(a)];
    }));
    const v = []; const idx = []; const count = corners.length * (seg + 1); const steps = 4; const rings = [];
    for (let k = -steps; k <= steps; k++) {
      const t = (k / steps) * Math.PI / 2; const start = v.length / 6;
      ring(BEVEL * (1 - Math.cos(t))).forEach(([x, y, nx, ny]) => v.push(x, y, BEVEL * Math.sin(t), nx * Math.cos(t), ny * Math.cos(t), Math.sin(t)));
      rings.push(start);
    }
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < count; i++) {
      const j = (i + 1) % count; const a = rings[k] + i; const b = rings[k] + j; const c = rings[k + 1] + i; const d = rings[k + 1] + j;
      idx.push(a, b, d, a, d, c);
    }
    const last = rings[rings.length - 1];
    for (let i = 1; i < count - 1; i++) { idx.push(last, last + i, last + i + 1); idx.push(rings[0], rings[0] + i + 1, rings[0] + i); }
    return { v: new Float32Array(v), idx: new Uint16Array(idx) };
  }

  function drawAtlas() {
    const c = document.createElement('canvas'); c.width = COLS * CW; c.height = ROWS * CH;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.textBaseline = 'middle';
    MESSAGES.forEach(([from, text], i) => {
      const x = (i % COLS) * CW + 46; const y = Math.floor(i / COLS) * CH;
      g.globalAlpha = 0.62; g.font = '600 30px Inter, system-ui, sans-serif'; g.fillText(from, x, y + 62);
      g.globalAlpha = 1; let size = 47;
      do { g.font = `600 ${size}px Inter, system-ui, sans-serif`; size -= 2; } while (g.measureText(text).width > CW - 92 && size > 24);
      g.fillText(text, x, y + 118);
    });
    return c;
  }

  // Brick positions inside the two leaves of the logo, in its own 40 x 28 units.
  function markSpots(max) {
    const g = document.createElement('canvas').getContext('2d');
    const left = new Path2D('M3 5c0-2 1.4-3.5 3.5-3.5C14 1.5 19 8 19 15c0 6-3 11-8 11C6 26 3 19 3 5z');
    const right = new Path2D('M37 5c0-2-1.4-3.5-3.5-3.5C26 1.5 21 8 21 15c0 6 3 11 8 11 5 0 8-7 8-21z');
    for (let w = 1.1; ; w += 0.04) {
      const h = w * 0.46; const spots = [];
      for (let y = 1.7, r = 0; y < 26; y += h, r++) for (let x = 3 + (r % 2) * w / 2; x < 37.4; x += w) {
        const l = g.isPointInPath(left, x, y); if (l || g.isPointInPath(right, x, y)) spots.push([x - 20, 13.8 - y, l ? 0 : 1]);
      }
      if (spots.length <= max) return { spots, w };
    }
  }

  const clamp = (x) => Math.min(1, Math.max(0, x));
  const ease = (x) => { const t = clamp(x); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;

  window.wasiBubbles = function create(canvas, { count = 420, ratio = 2, order = 0, still = false, up = 0.75, size = 1, speed = 1 } = {}) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, failIfMajorPerformanceCaveat: false });
    if (!gl) return null;
    const prog = gl.createProgram();
    [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]].forEach(([type, src]) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); });
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const at = Object.fromEntries(['vp', 'eye', 'fog', 'fade'].map((n) => [n, gl.getUniformLocation(prog, n)]));
    const { v, idx } = geometry();
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    const data = new Float32Array(count * 12); const inst = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, inst); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    [2, 3, 4].forEach((loc, i) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(loc, 1); });
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    function writeAtlas() {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawAtlas());
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const ext = gl.getExtension('EXT_texture_filter_anisotropic'); if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    }
    writeAtlas();
    if (document.fonts) document.fonts.ready.then(() => { writeAtlas(); if (!frame) draw(); });
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // Same picture every visit: a small seeded random.
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const { spots, w: brick } = markSpots(count);
    const order01 = Array.from({ length: count }, (_, i) => i);
    for (let i = count - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order01[i], order01[j]] = [order01[j], order01[i]]; }
    const items = order01.map((slot, i) => {
      const pick = rnd();
      return {
        a: rnd() * Math.PI * 2, r: 6.6 + Math.pow(rnd(), 0.7) * 8.4, z: rnd() * 46, tilt: (rnd() - 0.5) * 0.7, spin: rnd() * 6.28, size: 0.72 + rnd() * 0.5,
        col: pick < 0.42 ? WHITE : pick < 0.7 ? MINT : pick < 0.87 ? LEAF : FOREST, cell: i % MESSAGES.length, spot: spots[slot], late: rnd(),
      };
    });

    const state = { order, exit: 0, px: 0, py: 0 };
    let cx = 0; let cy = 0; let time = 6; let born = still ? 1 : 0; let frame = 0; let before = 0; let onScreen = true; let paused = still;
    let W = 0; let H = 0; let cap = ratio; let slow = 0; let drawn = 0;
    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, cap);
      const w = Math.round(canvas.clientWidth * dpr); const h = Math.round(canvas.clientHeight * dpr);
      if (w && h && (w !== W || h !== H)) { W = w; H = h; canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    }
    const depths = [];
    function draw() {
      resize(); if (!W) return;
      const aspect = W / H; const f = 1 / Math.tan(0.4); const visW = (2 * 16 / f) * aspect;
      const fit = Math.min(0.31, (visW * 0.86) / 36) * size;
      const e = state.exit; const intro = ease(born);
      const eye = [cx * 1.5 * (1 - e), cy * 0.9 * (1 - e), 16 - ease(e) * 17];
      // look at a point slightly behind the origin, keeping the head level
      const yaw = Math.atan2(eye[0], 26); const pitch = Math.atan2(eye[1], 26);
      const cyw = Math.cos(yaw); const syw = Math.sin(yaw); const cp = Math.cos(pitch); const sp = Math.sin(pitch);
      const R = [cyw, 0, -syw, -sp * syw, cp, -sp * cyw, cp * syw, sp, cp * cyw]; // rows: right, up, back
      const T = [0, 3, 6].map((k) => -(R[k] * eye[0] + R[k + 1] * eye[1] + R[k + 2] * eye[2]));
      const n = 0.4; const far = 80; const A = (far + n) / (n - far); const B = (2 * far * n) / (n - far);
      const vp = new Float32Array([f / aspect * R[0], f * R[3], A * R[6], -R[6], f / aspect * R[1], f * R[4], A * R[7], -R[7], f / aspect * R[2], f * R[5], A * R[8], -R[8], f / aspect * T[0], f * T[1], A * T[2] + B, -T[2]]);
      const turn = (1 - ease(state.order)) * 0.9 + Math.sin(time * 0.5) * 0.09; const ct = Math.cos(turn); const st = Math.sin(turn);
      const wide = Math.max(0.62, Math.min(1.35, aspect * 0.8));
      depths.length = 0;
      items.forEach((b, i) => {
        const q = ease(state.order * 1.7 - b.late * 0.7);
        const z = ((b.z + time * 1.15) % 46) - 32; const a = b.a + time * 0.055 + z * 0.02;
        const grow = 0.35 + 0.65 * ease(intro * 1.6 - b.late * 0.6);
        let x = Math.cos(a) * b.r * wide * grow; let y = Math.sin(a) * b.r * 0.78 * grow; let zz = z - (1 - grow) * 14;
        let rx = b.tilt * 0.6 + Math.sin(time * 0.6 + b.spin) * 0.12; let ry = -x * 0.045 + Math.cos(time * 0.5 + b.spin) * 0.2; let rz = b.tilt * 0.45;
        let s = b.size; let col = b.col;
        if (q > 0) {
          if (b.spot) {
            const [sx, sy, side] = b.spot; const spread = 1 + ease(e) * 0.9;
            const mx = sx * fit * spread; const my = sy * fit * spread + up; const mz = 0.9 - Math.abs(sx) * 0.075 + Math.sin(time * 1.1 + sx * 0.35 + sy * 0.3) * 0.12;
            const swirl = Math.sin(q * Math.PI);
            x = mix(x, mx * ct + mz * st, q) + swirl * Math.cos(b.spin) * 2.2; y = mix(y, my, q) + swirl * Math.sin(b.spin) * 1.6; zz = mix(zz, mz * ct - mx * st, q);
            rx = mix(rx, 0, q) + swirl * 1.2 * (b.late - 0.5); ry = mix(ry, turn, q); rz = mix(rz, 0, q);
            s = mix(s, (brick * fit * 0.93) / (HW * 2), q);
            const to = side ? MARK_R : MARK_L; col = [mix(col[0], to[0], q), mix(col[1], to[1], q), mix(col[2], to[2], q), q > 0.5 ? 0 : col[3]];
          } else s *= 1 - q;
        }
        const k = i * 12; b.k = k;
        b.out = [x, y, zz, s * ease(intro * 2 - b.late), rx, ry, rz, b.cell, col[0], col[1], col[2], col[3]];
        depths.push(b); b.d = (x - eye[0]) ** 2 + (y - eye[1]) ** 2 + (zz - eye[2]) ** 2;
      });
      depths.sort((p, q) => q.d - p.d).forEach((b, i) => data.set(b.out, i * 12));
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(at.vp, false, vp); gl.uniform3fv(at.eye, eye); gl.uniform2f(at.fog, 20, 44); gl.uniform1f(at.fade, 1 - ease((e - 0.72) / 0.28));
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      gl.drawElementsInstanced(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0, count);
    }
    function tick(now) {
      const real = Math.min(0.3, (now - before) / 1000 || 0.016); const dt = Math.min(0.05, real); before = now;
      if (!paused) time += dt * speed;
      // Weak devices: first draw fewer pixels, then stop the idle drift. Scrolling still moves everything.
      drawn += 1; slow += real > 0.042 ? 1 : -1; if (slow < 0) slow = 0;
      if (drawn > 20 && slow > 24) { slow = 0; if (cap > 1) cap = 1; else paused = true; }
      born = Math.min(1, born + real / 2.2); // on time even at a low frame rate
      cx += (state.px - cx) * 0.06; cy += (state.py - cy) * 0.06;
      draw();
      frame = onScreen && !gone && (!paused || born < 1) ? requestAnimationFrame(tick) : 0;
    }
    let gone = false;
    const wake = () => { if (!frame && onScreen && !gone && !still) { before = performance.now(); frame = requestAnimationFrame(tick); } };
    canvas.addEventListener('webglcontextlost', () => { gone = true; canvas.hidden = true; });
    new IntersectionObserver(([en]) => { onScreen = en.isIntersecting; if (onScreen) wake(); }).observe(canvas);
    window.addEventListener('resize', () => { if (!frame) draw(); });
    draw(); wake();
    return {
      set(next) { Object.assign(state, next); if (!frame && !gone) draw(); },
      pause(on) { paused = on || still; wake(); },
      get running() { return !!frame && !paused; },
      jump(t) { born = 1; time = t; draw(); }, // tests and screenshots
    };
  };
})();
