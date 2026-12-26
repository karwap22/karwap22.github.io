// Pressing a letter or number shown in the nav clicks its link.
document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.target.matches("input, textarea, select, [contenteditable='true']")) return;
  if (!document.getElementById("game-modal").hidden) return;

  const keycap = [...document.querySelectorAll("nav kbd")].find((kbd) => kbd.textContent === event.key.toLowerCase());
  if (keycap) keycap.closest("a").click();
});

// Marks the link of the section or project that is open. Without one in the address, that is the first.
function markCurrentLink() {
  const links = [...document.querySelectorAll("main nav a")];
  const current = links.find((link) => link.hash === location.hash) || links[0];
  for (const link of links) {
    if (link === current) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange", markCurrentLink);
markCurrentLink();

const modal = document.getElementById("game-modal");
const board = document.getElementById("game-board");
const hud = document.getElementById("game-status");
const ctx = board.getContext("2d");
const keys = new Set();
const maxBombs = 3;
const bombRefillSeconds = 10;
const decks = [[0, 100, 46], [12, 40, 36], [59, 88, 36], [36, 65, 26], [8, 31, 17], [69, 94, 17]];
let game, frame, lastTime, colors;
let audioContext;

function enableAudio() {
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  if (!AudioEngine) return;
  audioContext ||= new AudioEngine();
  if (audioContext.state === "suspended") audioContext.resume();
}

function playSound(kind) {
  if (!audioContext) return;
  const sounds = {
    fire: { wave: "square", from: 420, to: 160, duration: 0.07, volume: 0.035 },
    enemy: { wave: "sine", from: 210, to: 95, duration: 0.12, volume: 0.05 },
    bomb: { wave: "sawtooth", from: 130, to: 38, duration: 0.35, volume: 0.08 },
    player: { wave: "triangle", from: 300, to: 55, duration: 0.45, volume: 0.09 }
  };
  const sound = sounds[kind];
  if (!sound) return;
  const now = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = sound.wave;
  oscillator.frequency.setValueAtTime(sound.from, now);
  oscillator.frequency.exponentialRampToValueAtTime(sound.to, now + sound.duration);
  gain.gain.setValueAtTime(sound.volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + sound.duration);
  oscillator.connect(gain).connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + sound.duration);
}

// The canvas can't use CSS variables, so read the current mode's colors from the page.
function readColors() {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(["line", "chip", "heading", "text", "muted"].map(name => [name, style.getPropertyValue(`--${name}`)]));
}

function restartGame() {
  cancelAnimationFrame(frame);
  keys.clear();
  colors = readColors();
  game = {
    player: { x: 50, y: 46, vy: 0, grounded: true, face: 1 },
    alive: true, bombs: maxBombs, nextBombAt: 0, kills: 0, time: 0, nextSpawn: 1, spawned: 0,
    cooldown: 0, enemies: [], shots: [], charges: [], blasts: []
  };
  spawnEnemy();
  lastTime = performance.now();
  board.focus();
  frame = requestAnimationFrame(tick);
}

function spawnEnemy() {
  const left = game.spawned++ % 2 === 1;
  game.enemies.push({ x: left ? 2 : 98, y: game.player.y - 1 });
}

function shoot() {
  if (game.cooldown > 0) return;
  const p = game.player;
  game.shots.push({ x: p.x + p.face * 2, y: p.y - 1, dx: p.face * 85 });
  game.cooldown = 0.19;
  playSound("fire");
}

function throwBomb() {
  if (!game.bombs) return;
  if (game.bombs === maxBombs) game.nextBombAt = game.time + bombRefillSeconds;
  game.bombs--;
  const p = game.player;
  game.charges.push({ x: p.x, y: p.y - 2, dx: p.face * 16, vy: -19, fuse: 0.65 });
}

function step(dt) {
  const p = game.player;
  game.time += dt;
  if (game.bombs < maxBombs && game.time >= game.nextBombAt) {
    game.bombs++;
    game.nextBombAt += bombRefillSeconds;
  }
  game.cooldown -= dt;
  const right = keys.has("d") || keys.has("arrowright");
  const left = keys.has("a") || keys.has("arrowleft");
  const move = Number(right) - Number(left);
  if (move) p.face = move;
  p.x = Math.max(2, Math.min(98, p.x + move * 30 * dt));
  const previous = p.y;
  p.vy += 75 * dt;
  p.y += p.vy * dt;
  p.grounded = false;
  for (const [from, to, y] of decks) {
    if (p.x >= from && p.x <= to && previous <= y && p.y >= y && p.vy >= 0) {
      p.y = y;
      p.vy = 0;
      p.grounded = true;
    }
  }
  if (keys.has(" ")) shoot();
  if (game.time >= game.nextSpawn) {
    spawnEnemy();
    game.nextSpawn = game.time + Math.max(0.65, 2.8 - game.time / 55);
  }
  for (const e of game.enemies) {
    e.x += Math.sign(p.x - e.x) * Math.min(Math.abs(p.x - e.x), 8 * dt);
    e.y += Math.sign(p.y - 1 - e.y) * Math.min(Math.abs(p.y - 1 - e.y), 3.5 * dt);
  }
  game.shots = game.shots.filter(s => {
    s.x += s.dx * dt;
    const hit = game.enemies.findIndex(e => Math.abs(e.x - s.x) < 2 && Math.abs(e.y - s.y) < 1.7);
    if (hit < 0) return s.x > 0 && s.x < 100;
    game.enemies.splice(hit, 1);
    game.kills++;
    playSound("enemy");
    return false;
  });
  game.blasts = game.blasts.filter(b => (b.life -= dt) > 0);
  game.charges = game.charges.filter(b => {
    b.x = Math.max(1, Math.min(99, b.x + b.dx * dt));
    b.vy += 48 * dt;
    b.y = Math.min(45, b.y + b.vy * dt);
    b.fuse -= dt;
    if (b.fuse > 0) return true;
    const before = game.enemies.length;
    game.enemies = game.enemies.filter(e => Math.hypot(e.x - b.x, e.y - b.y) > 12);
    const destroyed = before - game.enemies.length;
    game.kills += destroyed;
    game.blasts.push({ x: b.x, y: b.y, life: 0.28 });
    playSound("bomb");
    if (destroyed) playSound("enemy");
    return false;
  });
  if (game.enemies.some(e => Math.hypot(e.x - p.x, e.y - p.y + 1) < 2.3)) {
    game.alive = false;
    playSound("player");
  }
}

function dot(x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function bar(x, y, width, height, corners, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, corners);
  ctx.fill();
}

// In both characters, look is where they face: -1 is left, 1 is right.
function drawPlayer(x, feet, size, look) {
  bar(x + (look > 0 ? 0.9 : -2.3) * size, feet - 1.35 * size, 1.4 * size, 0.55 * size, 0.2 * size, colors.heading);
  bar(x - 1.3 * size, feet - 2.9 * size, 2.6 * size, 2.9 * size, [1.3 * size, 1.3 * size, 0.6 * size, 0.6 * size], colors.heading);
  for (const eye of [-0.5, 0.5]) dot(x + (eye + look * 0.3) * size, feet - 1.75 * size, 0.32 * size, colors.chip);
}

function drawGhost(x, y, size, look) {
  ctx.fillStyle = colors.chip;
  ctx.strokeStyle = colors.text;
  ctx.lineWidth = 0.28 * size;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.arc(x, y - 0.85 * size, 1.4 * size, Math.PI, 0);
  // The wavy bottom edge, from right to left.
  for (let i = 0; i <= 6; i++) ctx.lineTo(x + (1.4 - i * 2.8 / 6) * size, y + (i % 2 ? 0.35 : 0.85) * size);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  for (const eye of [-0.5, 0.5]) dot(x + (eye + look * 0.25) * size, y - 0.85 * size, 0.28 * size, colors.text);
}

function draw() {
  // The status can change the height of the top bar, so update it before measuring the board.
  const refill = game.alive && game.bombs < maxBombs
    ? ` (+1 in ${Math.ceil(game.nextBombAt - game.time)}s)` : "";
  hud.textContent = `Bombs ${game.bombs}/${maxBombs}${refill} · Score ${game.kills}`;

  const width = board.clientWidth, height = board.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  if (board.width !== Math.round(width * ratio) || board.height !== Math.round(height * ratio)) {
    board.width = Math.round(width * ratio);
    board.height = Math.round(height * ratio);
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  // Turn grid positions into pixels. Everything is drawn in multiples of size, so shapes keep their proportions.
  const px = x => width * x / 100, py = y => height * y / 50;
  const size = Math.min(px(1.1), py(1));

  dot(px(83), py(7.5), 3.6 * size, colors.line); // the moon
  for (const [from, to, y] of decks) {
    if (from === 0) {
      bar(0, py(y), width, height, 0, colors.line);
      bar(0, py(y), width, 0.5 * size, 0, colors.muted);
      continue;
    }
    for (const leg of [from + 2.5, to - 2.5]) bar(px(leg) - 0.3 * size, py(y), 0.6 * size, 2.6 * size, 0.3 * size, colors.line);
    bar(px(from), py(y), px(to - from), 1.3 * size, 0.65 * size, colors.muted);
  }
  const p = game.player;
  for (const e of game.enemies) drawGhost(px(e.x), py(e.y), size, Math.sign(p.x - e.x));
  for (const s of game.shots) bar(px(s.x) - 0.8 * size, py(s.y) - 0.25 * size, 1.6 * size, 0.5 * size, 0.25 * size, colors.heading);
  for (const b of game.charges) {
    dot(px(b.x), py(b.y), 0.75 * size, colors.heading);
    dot(px(b.x) + 0.5 * size, py(b.y) - 0.75 * size, 0.25 * size, colors.muted);
  }
  for (const b of game.blasts) {
    const radius = 12 * (1 - b.life / 0.3);
    for (let i = 0; i < 16; i++) dot(px(b.x + radius * Math.cos(i * Math.PI / 8)), py(b.y + radius * Math.sin(i * Math.PI / 8)), (i % 2 ? 0.35 : 0.6) * size, colors.heading);
  }
  drawPlayer(px(p.x), py(p.y), size, p.face);
  if (!game.alive) {
    ctx.fillStyle = colors.heading;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${4 * size}px DynaPuff, sans-serif`;
    ctx.fillText("Game over", width / 2, py(8));
    ctx.font = `600 ${1.9 * size}px Nunito, sans-serif`;
    ctx.fillText("Press r to try again", width / 2, py(12));
  }
}

function tick(now) {
  step(Math.min(1 / 30, Math.max(0, (now - lastTime) / 1000)));
  lastTime = now;
  draw();
  if (game.alive) frame = requestAnimationFrame(tick);
}

function openGame() {
  enableAudio();
  modal.hidden = false;
  document.body.classList.add("game-active");
  restartGame();
}

function closeGame() {
  cancelAnimationFrame(frame);
  keys.clear();
  modal.hidden = true;
  document.body.classList.remove("game-active");
  document.getElementById("open-game").focus();
}

document.addEventListener("keydown", event => {
  if (modal.hidden || event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "p") return closeGame();
  if (key === "r" && !event.repeat) return restartGame();
  if (!game.alive || !["arrowleft", "arrowright", "arrowup", "a", "d", "w", " ", "b"].includes(key)) return;
  if (key === " " && event.target.tagName === "BUTTON") return;
  event.preventDefault();
  keys.add(key);
  if (event.repeat) return;
  if (key === "b") throwBomb();
  if (key === " ") shoot();
  if ((key === "w" || key === "arrowup") && game.player.grounded) {
    game.player.vy = -44;
    game.player.grounded = false;
  }
});
document.addEventListener("keyup", event => keys.delete(event.key.toLowerCase()));
window.addEventListener("blur", () => keys.clear());
