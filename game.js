// G0733: Glacier Pantograph
// Single-screen 2D HTML5 Canvas Horror / Scale-Driven Precision Game

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

const W = canvas.width;
const H = canvas.height;

// --- AUDIO SYNTHESIS (Web Audio API procedural horror & mechanical SFX) ---
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.windGain = null;
    this.initialized = false;
  }

  init() {
    if (this.initialized) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.initialized = true;
    this.startAmbientWind();
  }

  startAmbientWind() {
    if (!this.ctx) return;
    const bufferSize = 2 * this.ctx.sampleRate;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let lastOut = 0.0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      output[i] = (lastOut + (0.02 * white)) / 1.02;
      lastOut = output[i];
      output[i] *= 2.5;
    }
    const whiteNoise = this.ctx.createBufferSource();
    whiteNoise.buffer = noiseBuffer;
    whiteNoise.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 260;
    filter.Q.value = 3.5;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.08;

    whiteNoise.connect(filter);
    filter.connect(this.windGain);
    this.windGain.connect(this.ctx.destination);
    whiteNoise.start(0);
  }

  setFogIntensity(fogRatio) {
    if (!this.windGain || !this.ctx) return;
    this.windGain.gain.setTargetAtTime(0.06 + fogRatio * 0.16, this.ctx.currentTime, 0.2);
  }

  playTone(freq, type, duration, vol = 0.12, slideTo = null) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, this.ctx.currentTime + duration);
    }
    gain.gain.setValueAtTime(vol, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + duration);
  }

  playNodeLock() {
    this.playTone(520, 'triangle', 0.18, 0.15, 780);
  }

  playCrackWarning() {
    this.playTone(110, 'sawtooth', 0.35, 0.14, 55);
  }

  playShearCrash() {
    this.playTone(75, 'sawtooth', 0.55, 0.25, 28);
  }

  playLevelWin() {
    this.playTone(330, 'sine', 0.3, 0.15, 440);
    setTimeout(() => this.playTone(440, 'sine', 0.45, 0.15, 660), 160);
  }

  playLose() {
    this.playTone(160, 'sawtooth', 0.8, 0.22, 36);
  }
}

const sfx = new SoundEngine();

// --- GAME STATE & CONSTANTS ---
const STATE = {
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  LEVEL_CLEAR: 'LEVEL_CLEAR',
  GAME_OVER: 'GAME_OVER',
  VICTORY: 'VICTORY'
};

let gameState = STATE.MENU;
let currentLevel = 1;
let loseReason = '';
let screenShake = 0;
let flashAlpha = 0;
let flashColor = '#ffffff';
let globalTime = 0;

// Input tracking
const keys = {};
const mouse = {
  x: 195,
  y: 360,
  down: false,
  insidePad: false
};

// Geometry zones
const PAD_RECT = { x: 65, y: 175, w: 260, h: 370 };      // Left miniature blueprint pad
const CREVASSE_RECT = { x: 350, y: 0, w: 360, h: H };   // Abyssal crevasse gap
const WALL_RECT = { x: 735, y: 75, w: 495, h: 575 };     // Right giant ice wall

// Pantograph mechanical anchor & scale factor
// Maps PAD_RECT -> WALL_RECT via mechanical linkage magnification
const SCALE_X = WALL_RECT.w / PAD_RECT.w; // ~1.904x
const SCALE_Y = WALL_RECT.h / PAD_RECT.h; // ~1.554x
const ANCHOR_PIVOT = { x: 42, y: 585 };   // Fixed glacial anchor on left ridge

// Stylus state (controlled by mouse drag or WASD/Arrows)
const stylus = {
  x: PAD_RECT.x + 130,
  y: PAD_RECT.y + 185,
  speed: 210,
  tracing: false,
  integrity: 100
};

// Snow particles & horror shadows
const snowParticles = Array.from({ length: 95 }, () => ({
  x: Math.random() * W,
  y: Math.random() * H,
  r: 1 + Math.random() * 2.5,
  vx: -30 - Math.random() * 55,
  vy: 25 + Math.random() * 45,
  alpha: 0.2 + Math.random() * 0.5
}));

const abyssEyes = [
  { x: 430, y: 210, blinkOffset: 0.2 },
  { x: 560, y: 490, blinkOffset: 2.7 },
  { x: 485, y: 635, blinkOffset: 4.5 }
];

// Level definitions
const LEVELS = {
  1: {
    name: 'SECTOR 01 // ANCHOR CALIBRATION',
    subtitle: 'Tutorial: Trace the miniature rune onto the giant far wall before fog blinds the beacons.',
    fogDuration: 52,          // seconds until 100% whiteout
    cornicesEnabled: false,
    corniceCount: 0,
    traceTolerance: 24,       // px tolerance on giant wall
    // Normalized coordinates [0..1] inside PAD_RECT (and scaled onto WALL_RECT)
    waypoints: [
      { nx: 0.22, ny: 0.80 },
      { nx: 0.50, ny: 0.20 },
      { nx: 0.78, ny: 0.80 },
      { nx: 0.20, ny: 0.44 },
      { nx: 0.80, ny: 0.44 }
    ]
  },
  2: {
    name: 'SECTOR 02 // SHEARING ABYSS',
    subtitle: 'Finale: Evade cycling snow cornices across the linkage span before total fog whiteout.',
    fogDuration: 58,
    cornicesEnabled: true,
    corniceCount: 3,
    traceTolerance: 22,
    waypoints: [
      { nx: 0.18, ny: 0.22 },
      { nx: 0.82, ny: 0.22 },
      { nx: 0.50, ny: 0.50 },
      { nx: 0.82, ny: 0.78 },
      { nx: 0.18, ny: 0.78 },
      { nx: 0.50, ny: 0.34 }
    ]
  }
};

// Active level runtime object
let levelData = null;

function mapPadToWall(px, py) {
  const nx = (px - PAD_RECT.x) / PAD_RECT.w;
  const ny = (py - PAD_RECT.y) / PAD_RECT.h;
  return {
    x: WALL_RECT.x + nx * WALL_RECT.w,
    y: WALL_RECT.y + ny * WALL_RECT.h
  };
}

function mapNormalizedToPad(nx, ny) {
  return {
    x: PAD_RECT.x + nx * PAD_RECT.w,
    y: PAD_RECT.y + ny * PAD_RECT.h
  };
}

function mapNormalizedToWall(nx, ny) {
  return {
    x: WALL_RECT.x + nx * WALL_RECT.w,
    y: WALL_RECT.y + ny * WALL_RECT.h
  };
}

function initLevel(lvlNum) {
  currentLevel = lvlNum;
  const cfg = LEVELS[lvlNum];

  const padNodes = cfg.waypoints.map((wp, idx) => {
    const p = mapNormalizedToPad(wp.nx, wp.ny);
    return { x: p.x, y: p.y, index: idx };
  });

  const wallNodes = cfg.waypoints.map((wp, idx) => {
    const w = mapNormalizedToWall(wp.nx, wp.ny);
    return { x: w.x, y: w.y, index: idx, completed: false };
  });

  // Start stylus near first waypoint
  stylus.x = padNodes[0].x;
  stylus.y = padNodes[0].y + 28;
  stylus.tracing = false;
  stylus.integrity = 100;

  // Build cycling snow cornices over the crevasse linkage zone
  const cornices = [];
  if (cfg.cornicesEnabled) {
    const lanes = [415, 525, 635];
    for (let i = 0; i < cfg.corniceCount; i++) {
      cornices.push({
        id: i,
        x: lanes[i % lanes.length],
        y: -90,
        w: 58,
        h: 74,
        // States: 'TELEGRAPH' -> 'FALLING' -> 'COOLDOWN'
        phase: 'COOLDOWN',
        timer: 1.4 + i * 2.1,
        telegraphDuration: 1.65,
        fallSpeed: 430 + i * 35,
        cooldownDuration: 2.2 + (i % 2) * 0.9
      });
    }
  }

  levelData = {
    cfg,
    fogTimer: 0,
    fogProgress: 0, // 0 to 1
    currentTargetIdx: 0,
    padNodes,
    wallNodes,
    tracedSegments: [], // { x1, y1, x2, y2 } on wall
    activeStroke: [],
    cornices,
    linkageDamageCooldown: 0,
    pulsePhase: 0
  };
}

// --- COLLISION & GEOMETRY HELPERS ---
function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

// Segment-to-AABB intersection for shearing cornices vs pantograph beams
function segmentIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
  // Check endpoints inside rect
  if (pointInRect(x1, y1, rx, ry, rw, rh) || pointInRect(x2, y2, rx, ry, rw, rh)) {
    return true;
  }
  // Check intersection with all 4 edges of rectangle
  return (
    segmentsIntersect(x1, y1, x2, y2, rx, ry, rx + rw, ry) ||
    segmentsIntersect(x1, y1, x2, y2, rx + rw, ry, rx + rw, ry + rh) ||
    segmentsIntersect(x1, y1, x2, y2, rx + rw, ry + rh, rx, ry + rh) ||
    segmentsIntersect(x1, y1, x2, y2, rx, ry + rh, rx, ry)
  );
}

function pointInRect(px, py, rx, ry, rw, rh) {
  return px >= rx && px <= rx + rw && py >= ry && py <= ry + rh;
}

function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
  const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

// Compute current pantograph linkage joints from stylus -> wall tip
function computePantographJoints(padPos, wallPos) {
  // Anchor A (fixed on left cliff)
  const A = { x: ANCHOR_PIVOT.x, y: ANCHOR_PIVOT.y };
  // Input Stylus P
  const P = { x: padPos.x, y: padPos.y };
  // Output Giant Nib W
  const W_tip = { x: wallPos.x, y: wallPos.y };

  // Upper & lower parallelogram bridge joints spanning the crevasse
  const upperJoint = {
    x: A.x + (W_tip.x - A.x) * 0.44,
    y: Math.min(P.y, W_tip.y) - 68
  };
  const lowerJoint = {
    x: A.x + (W_tip.x - A.x) * 0.56,
    y: Math.max(P.y, W_tip.y) + 74
  };
  const midFulcrum = {
    x: (P.x + W_tip.x) * 0.48,
    y: (P.y + W_tip.y) * 0.50
  };

  return {
    A,
    P,
    W_tip,
    upperJoint,
    lowerJoint,
    midFulcrum,
    beams: [
      [A, P],
      [A, lowerJoint],
      [P, upperJoint],
      [upperJoint, midFulcrum],
      [lowerJoint, midFulcrum],
      [upperJoint, W_tip],
      [lowerJoint, W_tip]
    ]
  };
}

// --- UPDATE LOOP ---
function update(dt) {
  globalTime += dt;

  // Snow particles update
  for (const p of snowParticles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.x < 0) p.x = W;
    if (p.y > H) {
      p.y = 0;
      p.x = Math.random() * W;
    }
  }

  if (screenShake > 0) {
    screenShake = Math.max(0, screenShake - dt * 28);
  }
  if (flashAlpha > 0) {
    flashAlpha = Math.max(0, flashAlpha - dt * 1.8);
  }

  if (gameState !== STATE.PLAYING || !levelData) return;

  levelData.pulsePhase += dt * 4.2;
  if (levelData.linkageDamageCooldown > 0) {
    levelData.linkageDamageCooldown -= dt;
  }

  // 1. Update drifting fog timer
  levelData.fogTimer += dt;
  levelData.fogProgress = Math.min(1, levelData.fogTimer / levelData.cfg.fogDuration);
  sfx.setFogIntensity(levelData.fogProgress);

  if (levelData.fogProgress >= 1) {
    triggerGameOver('WHITEOUT: Drifting fog completely obscured the giant wall indicators.');
    return;
  }

  // 2. Update stylus movement (Keyboard + Mouse)
  let dx = 0;
  let dy = 0;
  if (keys['ArrowLeft'] || keys['KeyA']) dx -= 1;
  if (keys['ArrowRight'] || keys['KeyD']) dx += 1;
  if (keys['ArrowUp'] || keys['KeyW']) dy -= 1;
  if (keys['ArrowDown'] || keys['KeyS']) dy += 1;

  if (dx !== 0 || dy !== 0) {
    const len = Math.hypot(dx, dy);
    stylus.x += (dx / len) * stylus.speed * dt;
    stylus.y += (dy / len) * stylus.speed * dt;
  } else if (mouse.down && mouse.insidePad) {
    // Smooth follow toward mouse inside blueprint pad
    stylus.x += (mouse.x - stylus.x) * Math.min(1, dt * 18);
    stylus.y += (mouse.y - stylus.y) * Math.min(1, dt * 18);
  }

  // Clamp stylus strictly within miniature blueprint pad
  stylus.x = Math.max(PAD_RECT.x + 8, Math.min(PAD_RECT.x + PAD_RECT.w - 8, stylus.x));
  stylus.y = Math.max(PAD_RECT.y + 8, Math.min(PAD_RECT.y + PAD_RECT.h - 8, stylus.y));

  // Determine whether player is actively engaging the chisel
  const isEngaged = mouse.down || keys['Space'] || keys['Enter'] || keys['ShiftLeft'] || keys['ShiftRight'] || (dx !== 0 || dy !== 0);
  stylus.tracing = isEngaged;

  const wallTip = mapPadToWall(stylus.x, stylus.y);
  const joints = computePantographJoints({ x: stylus.x, y: stylus.y }, wallTip);

  // 3. Update shearing snow cornices (Level 2)
  for (const c of levelData.cornices) {
    if (c.phase === 'COOLDOWN') {
      c.timer -= dt;
      if (c.timer <= 0) {
        c.phase = 'TELEGRAPH';
        c.timer = c.telegraphDuration;
        sfx.playCrackWarning();
      }
    } else if (c.phase === 'TELEGRAPH') {
      c.timer -= dt;
      if (c.timer <= 0) {
        c.phase = 'FALLING';
        c.y = -c.h;
      }
    } else if (c.phase === 'FALLING') {
      c.y += c.fallSpeed * dt;

      // Check collision between falling snow cornice and pantograph linkages
      let hitBeam = false;
      for (const [p1, p2] of joints.beams) {
        if (segmentIntersectsRect(p1.x, p1.y, p2.x, p2.y, c.x - c.w / 2, c.y, c.w, c.h)) {
          hitBeam = true;
          break;
        }
      }

      if (hitBeam && levelData.linkageDamageCooldown <= 0) {
        levelData.linkageDamageCooldown = 0.75;
        stylus.integrity = Math.max(0, stylus.integrity - 34);
        screenShake = 14;
        flashColor = '#ff3b3b';
        flashAlpha = 0.38;
        sfx.playShearCrash();

        // Reset current active stroke progress back to last locked node
        levelData.activeStroke = [];
        if (stylus.integrity <= 0) {
          triggerGameOver('STRUCTURAL COLLAPSE: Shearing snow cornices severed the pantograph bridge.');
          return;
        }
      }

      if (c.y > H + 40) {
        c.phase = 'COOLDOWN';
        c.timer = c.cooldownDuration;
      }
    }
  }

  // 4. Blueprint Tracing & Node Locking on Giant Wall
  const targetNode = levelData.wallNodes[levelData.currentTargetIdx];
  if (targetNode) {
    const dToTarget = dist(wallTip.x, wallTip.y, targetNode.x, targetNode.y);

    // Record glowing chisel trail on the giant wall when engaged
    if (stylus.tracing) {
      const stroke = levelData.activeStroke;
      if (stroke.length === 0) {
        stroke.push({ x: wallTip.x, y: wallTip.y });
      } else {
        const last = stroke[stroke.length - 1];
        if (dist(last.x, last.y, wallTip.x, wallTip.y) > 4) {
          stroke.push({ x: wallTip.x, y: wallTip.y });
          if (stroke.length > 140) stroke.shift();
        }
      }
    }

    // Check if wall nib aligns with current active target node
    if (dToTarget <= levelData.cfg.traceTolerance) {
      targetNode.completed = true;
      sfx.playNodeLock();
      flashColor = '#7cf7ff';
      flashAlpha = 0.22;

      if (levelData.currentTargetIdx > 0) {
        const prev = levelData.wallNodes[levelData.currentTargetIdx - 1];
        levelData.tracedSegments.push({
          x1: prev.x,
          y1: prev.y,
          x2: targetNode.x,
          y2: targetNode.y
        });
      }

      levelData.activeStroke = [{ x: targetNode.x, y: targetNode.y }];
      levelData.currentTargetIdx++;

      // Check level completion
      if (levelData.currentTargetIdx >= levelData.wallNodes.length) {
        sfx.playLevelWin();
        if (currentLevel < 2) {
          gameState = STATE.LEVEL_CLEAR;
        } else {
          gameState = STATE.VICTORY;
        }
      }
    }
  }
}

function triggerGameOver(reason) {
  loseReason = reason;
  gameState = STATE.GAME_OVER;
  sfx.playLose();
  sfx.setFogIntensity(0.2);
}

// --- RENDERING ---
function drawBackground() {
  // Deep glacial dusk gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#060c14');
  bgGrad.addColorStop(0.5, '#0b1826');
  bgGrad.addColorStop(1, '#04070b');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Distant jagged alpine peaks
  ctx.fillStyle = '#09131e';
  ctx.beginPath();
  ctx.moveTo(0, 260);
  ctx.lineTo(140, 110);
  ctx.lineTo(290, 220);
  ctx.lineTo(460, 70);
  ctx.lineTo(620, 210);
  ctx.lineTo(780, 95);
  ctx.lineTo(1050, 240);
  ctx.lineTo(1280, 120);
  ctx.lineTo(1280, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  // Abyssal Crevasse Void (Center)
  const abyssGrad = ctx.createLinearGradient(CREVASSE_RECT.x, 0, CREVASSE_RECT.x + CREVASSE_RECT.w, 0);
  abyssGrad.addColorStop(0, '#03060a');
  abyssGrad.addColorStop(0.5, '#010204');
  abyssGrad.addColorStop(1, '#03060a');
  ctx.fillStyle = abyssGrad;
  ctx.fillRect(CREVASSE_RECT.x, 0, CREVASSE_RECT.w, H);

  // Eldritch abyssal eyes watching the pantograph from the depths
  for (const eye of abyssEyes) {
    const blink = Math.sin(globalTime * 1.4 + eye.blinkOffset);
    if (blink > 0.25) {
      const alpha = (blink - 0.25) * 0.55;
      ctx.fillStyle = `rgba(140, 235, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(eye.x - 10, eye.y, 4, 1.8, 0, 0, Math.PI * 2);
      ctx.ellipse(eye.x + 10, eye.y, 4, 1.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Left Ice Ridge (Operator Platform)
  ctx.fillStyle = '#0e1d2c';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(355, 0);
  ctx.lineTo(342, 230);
  ctx.lineTo(360, 470);
  ctx.lineTo(345, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#264663';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Right Giant Ice Wall Cliff Face
  ctx.fillStyle = '#102234';
  ctx.beginPath();
  ctx.moveTo(710, 0);
  ctx.lineTo(W, 0);
  ctx.lineTo(W, H);
  ctx.lineTo(705, H);
  ctx.lineTo(720, 460);
  ctx.lineTo(702, 210);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#2d5375';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawMiniaturePad() {
  // Blueprint drafting table frame
  ctx.fillStyle = '#08131e';
  ctx.fillRect(PAD_RECT.x, PAD_RECT.y, PAD_RECT.w, PAD_RECT.h);

  // Subtle drafting grid
  ctx.strokeStyle = 'rgba(72, 145, 195, 0.16)';
  ctx.lineWidth = 1;
  const step = 26;
  for (let x = PAD_RECT.x; x <= PAD_RECT.x + PAD_RECT.w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, PAD_RECT.y);
    ctx.lineTo(x, PAD_RECT.y + PAD_RECT.h);
    ctx.stroke();
  }
  for (let y = PAD_RECT.y; y <= PAD_RECT.y + PAD_RECT.h; y += step) {
    ctx.beginPath();
    ctx.moveTo(PAD_RECT.x, y);
    ctx.lineTo(PAD_RECT.x + PAD_RECT.w, y);
    ctx.stroke();
  }

  ctx.strokeStyle = '#3c7da8';
  ctx.lineWidth = 2;
  ctx.strokeRect(PAD_RECT.x, PAD_RECT.y, PAD_RECT.w, PAD_RECT.h);

  // Label
  ctx.fillStyle = '#7bb8de';
  ctx.font = 'bold 12px Courier New';
  ctx.fillText('MINIATURE BLUEPRINT (1.0x)', PAD_RECT.x, PAD_RECT.y - 10);

  if (!levelData) return;

  // Draw miniature reference lines
  ctx.strokeStyle = 'rgba(110, 215, 255, 0.45)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  levelData.padNodes.forEach((n, idx) => {
    if (idx === 0) ctx.moveTo(n.x, n.y);
    else ctx.lineTo(n.x, n.y);
  });
  ctx.stroke();
  ctx.setLineDash([]);

  // Draw miniature nodes
  levelData.padNodes.forEach((n, idx) => {
    const done = levelData.wallNodes[idx].completed;
    const isNext = idx === levelData.currentTargetIdx;

    ctx.beginPath();
    ctx.arc(n.x, n.y, isNext ? 7 : 5, 0, Math.PI * 2);
    ctx.fillStyle = done ? '#4ef59b' : isNext ? '#ffcf56' : '#2c5978';
    ctx.fill();
    ctx.strokeStyle = '#cfefff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#cbe8fa';
    ctx.font = '11px Courier New';
    ctx.fillText(`${idx + 1}`, n.x + 8, n.y - 6);
  });

  // Draw Stylus Cursor on Pad
  ctx.beginPath();
  ctx.arc(stylus.x, stylus.y, 8, 0, Math.PI * 2);
  ctx.strokeStyle = '#ff6b6b';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(stylus.x, stylus.y, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

function drawGiantWall() {
  // Giant engraved wall slate
  ctx.fillStyle = '#0c1b29';
  ctx.fillRect(WALL_RECT.x, WALL_RECT.y, WALL_RECT.w, WALL_RECT.h);

  // Glacial striations / cracks texture
  ctx.strokeStyle = 'rgba(95, 165, 215, 0.1)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 9; i++) {
    const y = WALL_RECT.y + 45 + i * 62;
    ctx.beginPath();
    ctx.moveTo(WALL_RECT.x + 12, y);
    ctx.lineTo(WALL_RECT.x + 170, y - 14);
    ctx.lineTo(WALL_RECT.x + 340, y + 10);
    ctx.lineTo(WALL_RECT.x + WALL_RECT.w - 15, y - 6);
    ctx.stroke();
  }

  ctx.strokeStyle = '#386c94';
  ctx.lineWidth = 2;
  ctx.strokeRect(WALL_RECT.x, WALL_RECT.y, WALL_RECT.w, WALL_RECT.h);

  ctx.fillStyle = '#7bb8de';
  ctx.font = 'bold 12px Courier New';
  ctx.fillText(`GIANT WALL PROJECTION (${SCALE_X.toFixed(2)}x SCALE)`, WALL_RECT.x, WALL_RECT.y - 10);

  if (!levelData) return;

  // Target guide lines (fade out as fog thickens!)
  const indicatorVisibility = Math.max(0.03, 1 - levelData.fogProgress * 1.12);

  ctx.save();
  ctx.globalAlpha = indicatorVisibility;

  // Guide path connecting wall nodes
  ctx.strokeStyle = '#53b8e8';
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  levelData.wallNodes.forEach((n, idx) => {
    if (idx === 0) ctx.moveTo(n.x, n.y);
    else ctx.lineTo(n.x, n.y);
  });
  ctx.stroke();
  ctx.setLineDash([]);

  // Wall target indicator beacons
  levelData.wallNodes.forEach((n, idx) => {
    const isNext = idx === levelData.currentTargetIdx;
    const pulse = isNext ? Math.sin(levelData.pulsePhase) * 5 : 0;

    if (!n.completed) {
      // Outer tolerance ring
      ctx.beginPath();
      ctx.arc(n.x, n.y, levelData.cfg.traceTolerance + pulse, 0, Math.PI * 2);
      ctx.strokeStyle = isNext ? '#ffd166' : 'rgba(110, 200, 245, 0.55)';
      ctx.lineWidth = isNext ? 3 : 1.5;
      ctx.stroke();

      // Core beacon
      ctx.beginPath();
      ctx.arc(n.x, n.y, isNext ? 8 : 5, 0, Math.PI * 2);
      ctx.fillStyle = isNext ? '#ffd166' : '#3a7ca5';
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px Courier New';
      ctx.fillText(`NODE ${idx + 1}`, n.x + 14, n.y - 12);
    }
  });
  ctx.restore();

  // Completed permanent etched segments (remain glowing through fog!)
  for (const seg of levelData.tracedSegments) {
    ctx.strokeStyle = '#4ef59b';
    ctx.lineWidth = 5;
    ctx.shadowColor = '#4ef59b';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1);
    ctx.lineTo(seg.x2, seg.y2);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Completed nodes stay brightly visible
  levelData.wallNodes.forEach((n, idx) => {
    if (n.completed) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#4ef59b';
      ctx.fill();
      ctx.fillStyle = '#061510';
      ctx.font = 'bold 12px Courier New';
      ctx.fillText('✓', n.x - 4, n.y + 4);
    }
  });

  // Active chisel trail
  if (levelData.activeStroke.length > 1) {
    ctx.strokeStyle = 'rgba(255, 215, 110, 0.75)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    levelData.activeStroke.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();
  }

  // Drifting Fog Overlay covering the giant far wall
  if (levelData.fogProgress > 0) {
    const fogGrad = ctx.createLinearGradient(WALL_RECT.x - 60, 0, WALL_RECT.x + WALL_RECT.w, 0);
    const alphaCore = Math.min(0.97, levelData.fogProgress * 1.05);
    const alphaEdge = Math.min(0.88, levelData.fogProgress * 0.85);
    fogGrad.addColorStop(0, `rgba(185, 212, 228, ${alphaEdge * 0.45})`);
    fogGrad.addColorStop(0.25, `rgba(195, 220, 235, ${alphaEdge})`);
    fogGrad.addColorStop(1, `rgba(210, 230, 242, ${alphaCore})`);

    ctx.fillStyle = fogGrad;
    ctx.fillRect(WALL_RECT.x - 30, WALL_RECT.y - 10, WALL_RECT.w + 40, WALL_RECT.h + 20);

    // Swirling fog bands
    ctx.fillStyle = `rgba(225, 240, 248, ${levelData.fogProgress * 0.25})`;
    for (let i = 0; i < 6; i++) {
      const bandY = WALL_RECT.y + ((i * 97 + globalTime * (18 + i * 5)) % WALL_RECT.h);
      ctx.fillRect(WALL_RECT.x, bandY, WALL_RECT.w, 28);
    }
  }
}

function drawCornices() {
  if (!levelData || !levelData.cfg.cornicesEnabled) return;

  for (const c of levelData.cornices) {
    if (c.phase === 'TELEGRAPH') {
      // Warning crack & falling snow dust at top of crevasse
      const pulse = 0.5 + 0.5 * Math.sin(globalTime * 22);
      ctx.fillStyle = `rgba(255, 85, 85, ${0.22 + pulse * 0.35})`;
      ctx.fillRect(c.x - c.w / 2, 0, c.w, H);

      // Hanging unstable cornice overhang
      ctx.fillStyle = '#d9effc';
      ctx.beginPath();
      ctx.moveTo(c.x - c.w / 2 - 8, 0);
      ctx.lineTo(c.x + c.w / 2 + 8, 0);
      ctx.lineTo(c.x + c.w / 2 - 4, 34 + pulse * 6);
      ctx.lineTo(c.x, 48 + pulse * 8);
      ctx.lineTo(c.x - c.w / 2 + 4, 34 + pulse * 6);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#ff6b6b';
      ctx.font = 'bold 12px Courier New';
      ctx.fillText('! SHEAR !', c.x - 30, 68);
    } else if (c.phase === 'FALLING') {
      // Massive jagged falling ice & snow block
      ctx.save();
      ctx.fillStyle = '#dff3ff';
      ctx.strokeStyle = '#ff4d4d';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(c.x - c.w / 2, c.y);
      ctx.lineTo(c.x + c.w / 2, c.y + 6);
      ctx.lineTo(c.x + c.w / 2 - 6, c.y + c.h);
      ctx.lineTo(c.x, c.y + c.h + 12);
      ctx.lineTo(c.x - c.w / 2 + 6, c.y + c.h - 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawPantograph() {
  const wallTip = mapPadToWall(stylus.x, stylus.y);
  const joints = computePantographJoints({ x: stylus.x, y: stylus.y }, wallTip);

  const damaged = levelData && levelData.linkageDamageCooldown > 0;

  // Draw mechanical linkage struts spanning the crevasse
  for (const [p1, p2] of joints.beams) {
    // Shadow beam
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y + 6);
    ctx.lineTo(p2.x, p2.y + 6);
    ctx.stroke();

    // Metallic brass/steel truss beam
    ctx.strokeStyle = damaged ? '#ff5252' : '#8cb3cc';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();

    // Inner highlight rail
    ctx.strokeStyle = damaged ? '#ffbaba' : '#d8eefc';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  // Draw mechanical pivot bolts
  const pivotList = [joints.A, joints.P, joints.upperJoint, joints.lowerJoint, joints.midFulcrum];
  for (const pt of pivotList) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#1b3144';
    ctx.fill();
    ctx.strokeStyle = '#9ad1f5';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Draw Giant Engraving Nib on Wall
  ctx.beginPath();
  ctx.arc(wallTip.x, wallTip.y, 11, 0, Math.PI * 2);
  ctx.strokeStyle = '#ffcf56';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(wallTip.x, wallTip.y, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

function drawSnow() {
  ctx.fillStyle = 'rgba(215, 240, 255, 0.55)';
  for (const p of snowParticles) {
    ctx.globalAlpha = p.alpha;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHUD() {
  // Top HUD Bar
  ctx.fillStyle = 'rgba(5, 11, 18, 0.88)';
  ctx.fillRect(0, 0, W, 54);
  ctx.strokeStyle = '#244561';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 54);
  ctx.lineTo(W, 54);
  ctx.stroke();

  ctx.fillStyle = '#9ed4f5';
  ctx.font = 'bold 16px Courier New';
  const title = levelData ? levelData.cfg.name : 'G0733: GLACIER PANTOGRAPH';
  ctx.fillText(title, 22, 24);

  ctx.fillStyle = '#689ab8';
  ctx.font = '12px Courier New';
  ctx.fillText('CONTROLS: Drag Mouse on Pad OR WASD/Arrows | R: Instant Restart', 22, 43);

  if (levelData) {
    // 1. Linkage Integrity Meter
    const intRatio = stylus.integrity / 100;
    ctx.fillStyle = '#9ed4f5';
    ctx.font = 'bold 12px Courier New';
    ctx.fillText(`LINKAGE INTEGRITY: ${Math.ceil(stylus.integrity)}%`, 650, 22);

    ctx.fillStyle = '#142636';
    ctx.fillRect(650, 29, 210, 14);
    ctx.fillStyle = intRatio > 0.5 ? '#4ef59b' : intRatio > 0.25 ? '#ffcf56' : '#ff4d4d';
    ctx.fillRect(650, 29, 210 * intRatio, 14);
    ctx.strokeStyle = '#3d6e94';
    ctx.strokeRect(650, 29, 210, 14);

    // 2. Drifting Fog Whiteout Meter
    const fogPct = Math.round(levelData.fogProgress * 100);
    ctx.fillStyle = fogPct > 75 ? '#ff6b6b' : '#9ed4f5';
    ctx.fillText(`FOG WHITEOUT: ${fogPct}%`, 895, 22);

    ctx.fillStyle = '#142636';
    ctx.fillRect(895, 29, 210, 14);
    ctx.fillStyle = fogPct > 75 ? '#ff5252' : '#85d7ff';
    ctx.fillRect(895, 29, 210 * levelData.fogProgress, 14);
    ctx.strokeStyle = '#3d6e94';
    ctx.strokeRect(895, 29, 210, 14);

    // 3. Nodes Progress
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 14px Courier New';
    ctx.fillText(
      `NODES: ${levelData.currentTargetIdx}/${levelData.wallNodes.length}`,
      1135,
      34
    );
  }
}

function drawOverlayModal(title, lines, promptText, accentColor = '#66d9ff') {
  ctx.fillStyle = 'rgba(3, 7, 12, 0.84)';
  ctx.fillRect(0, 0, W, H);

  const boxW = 720;
  const boxH = 340;
  const bx = (W - boxW) / 2;
  const by = (H - boxH) / 2;

  ctx.fillStyle = '#091522';
  ctx.fillRect(bx, by, boxW, boxH);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(bx, by, boxW, boxH);

  ctx.fillStyle = accentColor;
  ctx.font = 'bold 28px Courier New';
  ctx.textAlign = 'center';
  ctx.fillText(title, W / 2, by + 58);

  ctx.fillStyle = '#cde6f7';
  ctx.font = '15px Courier New';
  lines.forEach((line, i) => {
    ctx.fillText(line, W / 2, by + 112 + i * 28);
  });

  // Blinking action prompt
  const blink = 0.55 + 0.45 * Math.sin(globalTime * 5);
  ctx.fillStyle = `rgba(255, 215, 102, ${blink.toFixed(2)})`;
  ctx.font = 'bold 18px Courier New';
  ctx.fillText(promptText, W / 2, by + boxH - 42);
  ctx.textAlign = 'left';
}

function render() {
  ctx.save();
  if (screenShake > 0) {
    const sx = (Math.random() - 0.5) * screenShake;
    const sy = (Math.random() - 0.5) * screenShake;
    ctx.translate(sx, sy);
  }

  drawBackground();
  drawMiniaturePad();
  drawGiantWall();
  drawPantograph();
  drawCornices();
  drawSnow();
  drawHUD();

  if (flashAlpha > 0) {
    ctx.fillStyle = flashColor;
    ctx.globalAlpha = flashAlpha;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  if (gameState === STATE.MENU) {
    drawOverlayModal(
      'G0733: GLACIER PANTOGRAPH',
      [
        'Scale-Driven Alpine Horror // Crevasse-Bridge Assembly',
        'Guide the miniature stylus on the left pad to trace giant runes on the far wall.',
        'Complete all numbered target nodes before drifting fog blinds the wall.',
        'Level 1: Anchor Calibration  |  Level 2: Shearing Snow Cornices',
        'Controls: Mouse Drag on Pad or WASD / Arrow Keys  |  [R] Instant Restart'
      ],
      '[ CLICK OR PRESS SPACE TO DEPLOY LEVEL 1 ]',
      '#66d9ff'
    );
  } else if (gameState === STATE.LEVEL_CLEAR) {
    drawOverlayModal(
      'SECTOR 01 CALIBRATED',
      [
        'Miniature blueprint successfully magnified onto the eastern ice wall.',
        'WARNING: Seismic tremors detected along the upper crevasse ridge.',
        'Level 2 introduces cycling shearing snow cornices across the linkage span.',
        'Retract the stylus to pull the bridge out of red shear warning zones!'
      ],
      '[ CLICK OR PRESS SPACE FOR LEVEL 2 FINALE ]',
      '#4ef59b'
    );
  } else if (gameState === STATE.GAME_OVER) {
    drawOverlayModal(
      'EXPEDITION LOST',
      [
        loseReason,
        'The crevasse-bridge pantograph has frozen into the abyss.',
        'Tip: Watch the wall node numbers in sequence and dodge red shear zones.'
      ],
      '[ CLICK OR PRESS R / SPACE FOR INSTANT RESTART ]',
      '#ff5252'
    );
  } else if (gameState === STATE.VICTORY) {
    drawOverlayModal(
      'ASCENT COMPLETE // RUNES SEALED',
      [
        'Both giant glacial walls have been inscribed before total whiteout.',
        'The crevasse-bridge pantograph held against the shearing snow cornices.',
        'Sector G0733 stabilized.'
      ],
      '[ CLICK OR PRESS R / SPACE TO PLAY AGAIN ]',
      '#4ef59b'
    );
  }

  ctx.restore();
}

// --- MAIN LOOP ---
let lastTime = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

// --- INPUT LISTENERS ---
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  sfx.init();

  if (e.code === 'KeyR') {
    initLevel(currentLevel);
    gameState = STATE.PLAYING;
  } else if (e.code === 'Space' || e.code === 'Enter') {
    if (gameState === STATE.MENU) {
      initLevel(1);
      gameState = STATE.PLAYING;
    } else if (gameState === STATE.LEVEL_CLEAR) {
      initLevel(2);
      gameState = STATE.PLAYING;
    } else if (gameState === STATE.GAME_OVER) {
      initLevel(currentLevel);
      gameState = STATE.PLAYING;
    } else if (gameState === STATE.VICTORY) {
      initLevel(1);
      gameState = STATE.PLAYING;
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
});

function updateMouseCoords(e) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = W / rect.width;
  const scaleY = H / rect.height;
  mouse.x = (e.clientX - rect.left) * scaleX;
  mouse.y = (e.clientY - rect.top) * scaleY;
  mouse.insidePad = pointInRect(
    mouse.x,
    mouse.y,
    PAD_RECT.x - 25,
    PAD_RECT.y - 25,
    PAD_RECT.w + 50,
    PAD_RECT.h + 50
  );
}

canvas.addEventListener('mousemove', (e) => {
  updateMouseCoords(e);
});

canvas.addEventListener('mousedown', (e) => {
  sfx.init();
  updateMouseCoords(e);
  mouse.down = true;

  if (gameState === STATE.MENU) {
    initLevel(1);
    gameState = STATE.PLAYING;
  } else if (gameState === STATE.LEVEL_CLEAR) {
    initLevel(2);
    gameState = STATE.PLAYING;
  } else if (gameState === STATE.GAME_OVER) {
    initLevel(currentLevel);
    gameState = STATE.PLAYING;
  } else if (gameState === STATE.VICTORY) {
    initLevel(1);
    gameState = STATE.PLAYING;
  }
});

window.addEventListener('mouseup', () => {
  mouse.down = false;
});

// Boot initial preview state
initLevel(1);
requestAnimationFrame(loop);
