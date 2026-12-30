// Draws img/doodle-tile.svg: one square that repeats without a seam. Run: node make-tile.js
// Our own drawings only. The page colours it through a CSS mask, so one file serves light and dark.
const fs = require('fs'), path = require('path');
const SIZE = 570, LINE = 1.5;
const p = (d) => `<path d="${d}"/>`, c = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`, dot = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#000" stroke="none"/>`;
// name: [viewBox w, h, drawing, extra drawing on top]
const D = {
  // ---- the family's logos
  wasi: [40, 28, p('M3 5c0-2 1.4-3.5 3.5-3.5C14 1.5 19 8 19 15c0 6-3 11-8 11C6 26 3 19 3 5zM37 5c0-2-1.4-3.5-3.5-3.5C26 1.5 21 8 21 15c0 6 3 11 8 11 5 0 8-7 8-21z')],
  auratel: [760, 740, p('M62 474 267 73C313-18 449-18 494 73L742 559C782 646 732 736 642 736 592 736 552 706 535 671L430 459 319 482 225 671C207 706 167 736 115 736 52 736 2 684 2 623 2 566 32 526 62 501 122 451 192 442 280 422L380 232 457 377C502 356 516 316 516 281 516 266 514 258 510 248L435 101C412 57 348 57 325 101L160 426C122 436 90 454 62 474zM380 352 402 396 355 406zM240 500 170 636C157 658 137 670 115 670 88 670 67 649 67 622 67 591 87 566 122 541 157 518 197 510 240 500zM564 357 685 594C702 631 677 670 642 670 620 670 600 658 590 636L489 435C522 418 549 391 564 357z')],
  nusi: [466, 440, p('M174 434C144 441 104 436 79 401 39 351 2 251 2 166 2 61 44 2 96 2 154 2 199 61 239 116 284 181 334 256 379 270 419 271 432 171 427 106 424 61 414 26 400 2 444 51 462 131 462 206 462 331 414 432 370 432 324 432 284 336 249 276 204 201 154 129 91 129 44 129 18 170 12 232M150 159C156 211 112 251 112 321 112 371 144 396 176 421q3 8-2 13M400 2C344 6 274 61 273 111 273 151 379 191 379 270M394 266C364 301 329 331 330 381 331 401 344 421 359 430M156 249C129 301 132 381 195 421 229 361 222 301 156 249zM172 314Q199 371 197 426M261 342C224 349 209 386 214 414 249 406 266 381 261 342zM182 434Q206 426 211 402T244 365')],
  difai: [16, 16, p('M1 1h7a7 7 0 0 1 0 14H1zM3 3v10h5A5 5 0 0 0 8 3zM5 5h5v2H5zM5 9h2v2H5zM9 8h2v4H9z')],
  sirah: [630, 436, p('M498 2h60l71 94-71 92h-60l54-71H194C144 117 111 158 111 201 111 223 118 241 130 255L170 189Q178 177 196 177H394C469 177 522 238 522 305 522 378 464 434 394 434H2L59 347H113L87 388H394C441 388 476 353 476 305 476 258 441 223 394 223H203L168 280Q179 284 194 284H400a22.5 22.5 0 0 1 0 45H194C119 329 64 273 64 201 64 128 119 72 194 72H552z')],
  tnpsc: [420, 420, p('M9 415C55 385 65 305 105 250c35-45 80-40 140-67 25-13 35-6 32 12-7 30-52 45-77 55-30 13-35 35-50 57 45-22 95-12 145-22 50-15 80-60 92-110 6-18 30-18 28 5-5 75-50 175-160 180-100 0-140 15-170 35-30 20-55 22-76 20zM213 269c62-14 112-74 132-146-15 4-28 2-42-1l57-67q8-8 14 2l23 76q0 14-14 12l-14-22c-19 72-74 152-156 146z') + c(374, 26, 20)],
  // ---- Wasi: chats, campaigns, automation
  chat: [48, 44, p('M8 4h32a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H20L9 41v-9H8a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5zM13 18l4 4 8-9M23 21l1.5 1.5 8-9')],
  talk: [60, 48, p('M7 3h28a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H16l-7 7v-7H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zM45 15h8a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4h-1v8l-8-8H26a4 4 0 0 1-4-4v-1') + dot(13, 14, 1.8) + dot(21, 14, 1.8) + dot(29, 14, 1.8)],
  flow: [64, 52, p('M4 18h16v14H4zM44 4h16v14H44zM44 34h16v14H44zM20 25h12M32 25V11h12M32 25v16h12M41 8l3 3-3 3M41 38l3 3-3 3M13 21l-3 5h4l-3 5')],
  bot: [48, 48, p('M24 6v7M9 13h30a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V17a4 4 0 0 1 4-4zM17 31q7 5 14 0M1 22v8M47 22v8') + c(24, 4, 2.2) + dot(17, 23, 2) + dot(31, 23, 2)],
  horn: [52, 44, p('M6 17v11l28 10V6zM6 18H3v9h3M12 30l3 11h7l-3-8M41 15l6-4M42 22h7M41 29l6 4')],
  plane: [48, 44, p('M3 20 45 3 33 40 21 27zM21 27 45 3M21 27v12l6-6')],
  phone: [32, 52, p('M7 2h18a4 4 0 0 1 4 4v40a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4zM13 45h6M8 12h11v7H8zM13 24h11v7H13zM8 36h8')],
  clock: [44, 44, c(22, 22, 18) + p('M22 11v11l8 5')],
  gear: [48, 48, c(24, 24, 6.5) + p('M21 4h6l1 6 5 2 5-3.5 4 4L38.500 17l2 5 6 1v5l-6 1-2 5 3.500 5-4 4-5-3.500-5 2-1 6h-6l-1-6-5-2-5 3.500-4-4L9.500 34l-2-5-6-1v-5l6-1 2-5L6 12.500l4-4L15 12l5-2z')],
  bag: [44, 48, p('M7 14h30l3 30H4zM14 19v-7a8 8 0 0 1 16 0v7')],
  people: [52, 44, c(19, 13, 8) + p('M4 40a15 15 0 0 1 30 0zM34 6a8 8 0 0 1 0 14M39 27a15 15 0 0 1 9 13')],
  camera: [44, 44, '<rect x="4" y="4" width="36" height="36" rx="11"/>' + c(22, 22, 8) + dot(32, 12, 1.8)],
  qr: [44, 44, p('M4 4h13v13H4zM27 4h13v13H27zM4 27h13v13H4zM9 9h3v3H9zM32 9h3v3h-3zM9 32h3v3H9zM27 27h5v5h-5zM36 27h4M36 36h4v4M27 38v2h4')],
  calendar: [46, 46, p('M4 9h38v33H4zM4 18h38M13 4v9M33 4v9M15 30l6 6 11-12')],
  bolt: [32, 48, p('M19 3 5 27h10l-3 18 15-26H17z')],
  tag: [48, 48, p('M4 6v17l21 21 19-19L23 4H6a2 2 0 0 0-2 2z') + c(14, 14, 3)],
  rupee: [44, 44, c(22, 22, 18) + p('M15 13h14M15 19h14M15 13h4c9 0 9 12 0 12h-4l11 9')],
  chart: [50, 44, p('M4 3v37h43M12 40V27h7v13M24 40V18h7v22M36 40V9h7v31')],
  shop: [54, 48, p('M7 22v22h40V22M4 14 9 4h36l5 10a6 6 0 0 1-11.500 0 6 6 0 0 1-11.500 0 6 6 0 0 1-11.500 0A6 6 0 0 1 4 14zM30 44V29h10v15M13 29h10v8H13z')],
  // ---- Auratel: calls
  call: [60, 44, p('M6 6l8-3 5 10-5 4q3 8 11 12l4-5 10 5-2 8q-3 4-9 2Q8 32 4 14q-1-5 2-8zM38 12v6M44 7v16M50 10v10M56 13v4')],
  headset: [50, 48, p('M7 30V22a18 18 0 0 1 36 0v8M4 26h8v13H4zM38 26h8v13h-8zM42 39q0 6-10 6h-4') + c(25, 45, 2.500)],
  mic: [34, 50, p('M17 3a7 7 0 0 1 7 7v13a7 7 0 0 1-14 0V10a7 7 0 0 1 7-7zM4 22a13 13 0 0 0 26 0M17 35v11M9 46h16')],
  // ---- NUSI: nutrition
  bowl: [52, 44, p('M4 22h44a22 18 0 0 1-44 0zM18 41h16M26 20c-6-3-8-9-5-16 6 3 8 9 5 16zM30 18c1-6 5-9 11-9 0 6-5 9-11 9z')],
  apple: [44, 50, p('M22 15c-5-5-18-4-18 11 0 11 8 20 13 20 3 0 3-1.500 5-1.500s2 1.500 5 1.500c5 0 13-9 13-20 0-15-13-16-18-11zM22 15V8M23 9c1-5 5-6 9-6 0 5-4 7-9 6')],
  carrot: [50, 50, p('M4 46 17 18q8-7 15 0t0 15zM16 24l5 5M12 33l5 4M31 18q1-10 8-14 2 7-3 13M32 19q7-6 14-3-3 7-12 7')],
  dumbbell: [60, 34, p('M16 17h28M8 6h8v22H8zM44 6h8v22h-8zM3 11h5v12H3zM52 11h5v12h-5z')],
  // ---- DifAi: law
  scales: [52, 48, p('M26 5v36M16 44h20M8 12h36M8 12 2 28h12zM44 12l-6 16h12zM2 28a6 5 0 0 0 12 0M38 28a6 5 0 0 0 12 0')],
  gavel: [54, 50, p('M20 5 36 21 27 30 11 14zM17 2l22 22M8 11l22 22M33 26l16 16a3 3 0 0 1-5 5L28 31M4 46h22M8 40h14v6H8z')],
  paper: [40, 48, p('M5 3h20l10 10v32H5zM25 3v10h10M12 22h16M12 29h16M12 36h9')],
  court: [54, 48, p('M4 17 27 4l23 13zM7 43h40M10 38h34M13 17v21M22 17v21M32 17v21M41 17v21')],
  // ---- Sirah Digital: software and AI
  laptop: [58, 42, p('M10 4h38v26H10zM3 36h52l-4-6H7zM24 13l-5 4 5 4M34 13l5 4-5 4M31 11l-4 12')],
  chip: [46, 46, p('M11 11h24v24H11zM18 18h10v10H18zM17 11V4M23 11V4M29 11V4M17 42v-7M23 42v-7M29 42v-7M11 17H4M11 23H4M11 29H4M42 17h-7M42 23h-7M42 29h-7')],
  rocket: [48, 50, p('M24 3q13 11 11 28H13Q11 14 24 3zM13 22 5 32v7l9-6M35 22l8 10v7l-9-6M19 36q0 7 5 11 5-4 5-11') + c(24, 18, 4)],
  bulb: [38, 50, p('M13 35c0-6-9-9-9-18a15 15 0 0 1 30 0c0 9-9 12-9 18zM13 40h12M15 45h8M14 19l5 5 5-5')],
  // ---- TNPSC Mentors: exams
  cap: [58, 42, p('M3 15 29 4l26 11-26 11zM14 20v12q15 9 30 0V20M55 15v14')],
  book: [54, 44, p('M27 9Q17 2 4 5v32q13-3 23 4 10-7 23-4V5Q37 2 27 9zM27 9v32M10 14q6-1 11 2M10 22q6-1 11 2M44 14q-6-1-11 2')],
  pencil: [50, 50, p('M6 44l3-12L35 6l9 9L18 41zM30 11l9 9M9 32l9 9')],
  trophy: [50, 48, p('M14 4h22v14a11 11 0 0 1-22 0zM14 8H5q0 12 10 13M36 8h9q0 12-10 13M25 29v9M16 44h18l-3-6H19z')],
  // ---- small shapes for the gaps
  star: [24, 24, p('M12 2q1.500 8.500 10 10-8.500 1.500-10 10-1.500-8.500-10-10 8.500-1.500 10-10z')], leaf: [20, 26, p('M2 5C2 3 3.400 1.500 5.500 1.500 13 1.500 18 8 18 15c0 6-3 9-8 9C5 24 2 17 2 5z')],
  tick: [30, 16, p('M2 8l5 6L18 2M12 11l3 3L28 2')], heart: [26, 24, p('M13 21C4 15 2 11 2 7.500a5.500 5.500 0 0 1 11-1.500 5.500 5.500 0 0 1 11 1.500C24 11 22 15 13 21z')],
  ring: [12, 12, c(6, 6, 4.500)], plus: [14, 14, p('M7 2v10M2 7h10')], zig: [30, 10, p('M2 8l6-6 7 6 7-6 6 6')], code: [28, 20, p('M9 3 2 10l7 7M19 3l7 7-7 7')], at: [8, 8, dot(4, 4, 1.700)],
};
const LOGOS = [['auratel', 78], ['sirah', 98], ['nusi', 76], ['tnpsc', 84], ['difai', 62], ['wasi', 66], ['auratel', 62], ['wasi', 52], ['sirah', 78], ['nusi', 60], ['tnpsc', 66], ['difai', 50]];
const THINGS = 'flow bot horn talk phone laptop call bowl scales cap shop chat plane headset apple gavel book gear bag people camera qr calendar chart rocket trophy court carrot chip mic clock tag rupee paper bulb pencil dumbbell bolt'.split(' ').map((n) => [n, 54]);
const MORE = 'chat flow horn bot plane phone people clock'.split(' ').map((n) => [n, 42]);
const SMALL_W = { star: 20, leaf: 15, tick: 24, heart: 19, ring: 10, plus: 11, zig: 24, code: 21, at: 6 };

let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const placed = [];
const radius = (w, h) => Math.hypot(w, h) / 2 * .8;
const delta = (d) => d - SIZE * Math.round(d / SIZE);
// 1. the big drawings: each starts at the emptiest spot, then they push each other apart until even
const big = [...LOGOS, ...THINGS, ...MORE].map(([name, w0]) => {
  const [bw, bh] = D[name], w = bh > bw * 1.2 ? w0 * .72 : w0, h = w * bh / bw;
  return { name, w, h, r: radius(w, h), tilt: (rnd() - .5) * (LOGOS.some(([n]) => n === name) ? 24 : 44) };
});
for (const it of big) {
  let best = null;
  for (let t = 0; t < 1500; t++) {
    const x = rnd() * SIZE, y = rnd() * SIZE; let free = 1e9;
    for (const q of placed) { const d = Math.hypot(delta(x - q.x), delta(y - q.y)); free = Math.min(free, d - q.r - it.r, q.name === it.name ? (d - 200) : 1e9); }
    if (!best || free > best.free) best = { x, y, free };
  }
  Object.assign(it, { x: best.x, y: best.y }); placed.push(it);
}
for (let step = 0; step < 3000; step++) for (const m of placed) {
  let fx = 0, fy = 0;
  for (const q of placed) { if (q === m) continue; const dx = delta(m.x - q.x), dy = delta(m.y - q.y), d = Math.hypot(dx, dy) || 1, over = m.r + q.r + 5 - d; if (over > 0) { fx += dx / d * over; fy += dy / d * over; } }
  m.x = (m.x + fx * .12 + SIZE) % SIZE; m.y = (m.y + fy * .12 + SIZE) % SIZE;
}
let worst = 1e9; placed.forEach((m, i) => placed.slice(i + 1).forEach((q) => { worst = Math.min(worst, Math.hypot(delta(m.x - q.x), delta(m.y - q.y)) - m.r - q.r); }));
// 2. small shapes into every gap left, largest first
let small = 0;
for (const name of ['tick', 'zig', 'code', 'heart', 'star', 'leaf', 'plus', 'ring', 'at']) for (let n = 0; n < 60; n++) {
  const [bw, bh] = D[name], w = SMALL_W[name], h = w * bh / bw, r = Math.hypot(w, h) / 2 * .85; let best = null;
  for (let t = 0; t < 500; t++) {
    const x = rnd() * SIZE, y = rnd() * SIZE; let near = 1e9, same = 1e9;
    for (const q of placed) { const d = Math.hypot(delta(x - q.x), delta(y - q.y)); near = Math.min(near, d - q.r - r); if (q.name === name) same = Math.min(same, d); }
    if (near >= (name === 'at' ? 3 : 1.5) && same > (name === 'at' ? 34 : 95) && (!best || near < best.near)) best = { x, y, near };
  }
  if (!best) break;
  placed.push({ name, x: best.x, y: best.y, r, w, h, tilt: (rnd() - .5) * 60 }); small++;
}
const missed = `tightest gap ${worst.toFixed(1)}`;

function draw({ name, x, y, w, h, tilt }) {
  const [bw, bh, ...parts] = D[name], k = bw / w, line = LINE * k, out = parts.join('');
  const spots = [0, -SIZE, SIZE].flatMap((dx) => [0, -SIZE, SIZE].map((dy) => [x + dx, y + dy])).filter(([a, b]) => { const R = Math.hypot(w, h) / 2 + 4; return a > -R && a < SIZE + R && b > -R && b < SIZE + R; });
  const id = 'd' + placed.indexOf(arguments[0]), inner = `<g stroke-width="${line.toFixed(3)}" transform="scale(${(1 / k).toFixed(4)}) translate(${-bw / 2} ${-bh / 2})">${out}</g>`;
  return spots.map(([a, b], i) => (i ? `<use href="#${id}" x="0" y="0" transform="translate(${a.toFixed(1)} ${b.toFixed(1)})"/>` : `<g transform="translate(${a.toFixed(1)} ${b.toFixed(1)})"><g id="${id}"><g transform="rotate(${tilt.toFixed(1)})">${inner}</g></g></g>`)).join('');
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${placed.map(draw).join('')}</svg>`;
if (process.argv[2] !== '--logos') fs.writeFileSync(path.join(__dirname, '../../../../img/doodle-tile.svg'), svg);
if (process.argv[2] === '--logos') console.log(JSON.stringify(Object.fromEntries(['auratel', 'nusi', 'sirah', 'tnpsc', 'difai', 'wasi'].map((n) => [n, D[n]]))));
else console.log({ placed: placed.length, small, missed, kb: Math.round(svg.length / 1024) });
