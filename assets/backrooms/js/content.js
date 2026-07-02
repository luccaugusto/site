export const DIR_PT = {
  ahead: "frente",
  back: "tras",
  left: "esquerda",
  right: "direita",
};

// Spawn table for room props: one pick(rng, …) draws a prop's kind and initial
// state together. Lamps get two entries so on and off spawns are equally likely
// at a 2/8 lamp frequency, without a second RNG draw.
export const PROP_SPAWNS = [
  { kind: "quadro_1" },
  { kind: "quadro_2" },
  { kind: "quadro_3" },
  { kind: "quadro_4" },
  { kind: "lampada", state: { on: true } },
  { kind: "lampada", state: { on: false } },
  { kind: "cadeira" },
  { kind: "lixeira" },
];

// Player-facing names (article included) for props you can examine. Keeps the
// internal kind slug — "quadro_1" and friends — out of the clue/flavor copy.
// Lamps never show text (they toggle silently), so they're omitted.
export const PROP_NAMES = {
  quadro_1: "o quadro",
  quadro_2: "o quadro",
  quadro_3: "o quadro",
  quadro_4: "o quadro",
  cadeira: "a cadeira",
  lixeira: "a lixeira",
};
export function propName(kind) {
  return PROP_NAMES[kind] || "o objeto";
}
// Per-prop placement + transform. Single source of truth for where each kind
// sits in the first-person scene and whether it gets the side-wall perspective.
// Quadros hang high on the angled side walls; lamps sit face-on at mid-height;
// floor clutter sits lower and flat. left/top are % into .br-scene.
export const PROP_DEFAULT = { left: "50%", top: "50%", transform: "none" };
export const PROP_STYLES = {
  // Paintings hung on the side walls — angled to match the doorway perspective.
  quadro_1: {
    left: "18%",
    top: "30%",
    transform: "perspective(400px) rotateY(50deg)",
  },
  quadro_2: {
    left: "70%",
    top: "28%",
    transform: "perspective(400px) rotateY(-50deg)",
  },
  quadro_3: {
    left: "16%",
    top: "34%",
    transform: "perspective(400px) rotateY(50deg)",
  },
  quadro_4: {
    left: "78%",
    top: "32%",
    transform: "perspective(400px) rotateY(-50deg)",
  },
  // Lamps — face-on, no perspective, mid-height.
  lampada: { left: "50%", top: "50%", transform: "none" },
  // Floor clutter — lower in the frame, flat.
  cadeira: { left: "30%", top: "60%", transform: "none" },
  lixeira: { left: "72%", top: "62%", transform: "none" },
};

// Horizontal fan-out for same-kind duplicates in one room, so they don't stack.
const LANE_STEP = 16; // % between same-kind lanes
const JITTER_MAX = 5; // ± % organic jitter, derived from the prop id
const LEFT_MIN = 4,
  LEFT_MAX = 92;

// FNV-1a hash → a stable pseudo-random number from the prop's id.
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Resolve a prop's final placement. A lone prop sits exactly on its base style.
// When a room holds several of the same kind, each is fanned out horizontally:
// an even lane offset by dupIndex (0, +Δ, −Δ, +2Δ, …) guarantees no collision,
// plus a small id-derived jitter so the layout reads as organic. Deterministic
// on purpose — rooms re-render every move, so Math.random() would make props
// jump around the screen.
export function resolvePropPlacement(kind, id, dupIndex, dupCount) {
  const base = PROP_STYLES[kind] || PROP_DEFAULT;
  if (dupCount <= 1) return { ...base };
  const magnitude = Math.ceil(dupIndex / 2);
  const sign = dupIndex % 2 === 1 ? 1 : -1;
  const lane = sign * magnitude * LANE_STEP;
  const jitter = (((hashStr(id) % 1001) / 1000) * 2 - 1) * JITTER_MAX;
  const left = Math.min(
    LEFT_MAX,
    Math.max(LEFT_MIN, parseFloat(base.left) + lane + jitter),
  );
  return {
    left: `${Math.round(left * 10) / 10}%`,
    top: base.top,
    transform: base.transform,
  };
}

// Every prop kind is backed by a sprite image, swapped in for the kind by
// render.js. Plain kinds map straight to a URL; stateful kinds (lamps) map to
// an { on, off } variant pair resolved by propSprite.
export const PROP_SPRITES = {
  quadro_1: "/assets/backrooms/images/quadro-monociclo.jpg",
  quadro_2: "/assets/backrooms/images/quadro-creeper.jpg",
  quadro_3: "/assets/backrooms/images/quadro-caveira.jpg",
  quadro_4: "/assets/backrooms/images/quadro-karate.jpg",
  lampada: {
    on: "/assets/backrooms/images/lamp-on.png",
    off: "/assets/backrooms/images/lamp-off.png",
  },
  cadeira: "/assets/backrooms/images/chair.png",
  lixeira: "/assets/backrooms/images/bin.png",
};
// Resolves a prop's sprite URL given its (immutable) kind and (mutable) state.
// Total function: unknown kinds (and a missing state) resolve to null, never throw.
export function propSprite(kind, state) {
  const s = PROP_SPRITES[kind];
  if (typeof s === "string") return s;
  return s ? s[state?.on ? "on" : "off"] : null;
}

// Every sprite URL a prop can resolve to, for cache warming. Keeps the
// string-vs-variant-map shape of PROP_SPRITES values private to this module.
export function propSpriteUrls() {
  return Object.values(PROP_SPRITES).flatMap((v) =>
    typeof v === "string" ? [v] : Object.values(v),
  );
}

// Resolve placements for every prop in a room. A prop's kind is now immutable
// identity (see the `state` object for mutable facts like a lamp's on/off), so
// grouping/counting by raw kind is safe — no lane collisions on toggle.
export function placeRoomProps(props) {
  const counts = {};
  for (const p of props) {
    counts[p.kind] = (counts[p.kind] || 0) + 1;
  }
  const seen = {};
  return props.map((p) => {
    const dupIndex = seen[p.kind] || 0;
    seen[p.kind] = dupIndex + 1;
    return {
      id: p.id,
      kind: p.kind,
      state: p.state,
      ...resolvePropPlacement(p.kind, p.id, dupIndex, counts[p.kind]),
    };
  });
}
// People entities: harmless celebrities who linger in one room. One is picked
// per map (see mapgen). Clicking one reads its `text` in a dialog with `image`.
export const PEOPLE = [
  {
    id: "davi-brito",
    name: "Davi Brito",
    image: "/assets/backrooms/images/davi-brito.png",
    text: 'Você encontrou Davi Brito, o grande ex BBB, depois de várias tentativas frustradas em carreiras diferentes ele encontrou sua vocação, corretor de salas nas backrooms. "Os preços estão imperdíveis, Calabreso" ele diz para você',
  },
  {
    id: "nicolas-cage",
    name: "Nicolas Cage",
    image: "/assets/backrooms/images/nicolas-cage.png",
    text: "Você encontrou Nicolas Cage em total dedicação a seu papel no novo filme. O silêncio das backrooms proporciona o ambiente ideal para ensaiar suas falas cringe sem julgamentos.",
  },
  {
    id: "ronaldinho-gaucho",
    name: "Ronaldinho Gaúcho",
    image: "/assets/backrooms/images/ronaldinho-gaucho.png",
    text: "Você trombou o Bruxo em um de seus rolês mais aleatórios. Uma lenda!",
  },
];
export function personById(id) {
  return PEOPLE.find((p) => p.id === id);
}

export const HINT_TRUTHFUL = [
  "{dir}",
  "vai pra {dir}, eles estão tentando te enganar",
  "confia: {dir}",
];
export const HINT_DECEPTIVE = [
  "Atenção visitantes e funcionários, saída a {dir}.",
  "Equipe de exploração, o caminho pra casa é pra {dir}!",
  "A gerência adverte: evite se perder, siga para {dir}.",
];
export function fillTemplate(template, dir) {
  return template.replaceAll("{dir}", DIR_PT[dir]);
}
export const fillHint = fillTemplate;

// Prop clues — the honest counterpart to wall hints. A prop clue NEVER lies: it
// always points toward the real exit. The direction is resolved at map-generation
// (see mapgen.makeClue) and the text is pre-filled, so nothing is recomputed during play.
export const CLUE_EXIT = [
  "{dir}",
  "siga para {dir}",
  "o caminho certo é para {dir}",
];
export const fillClue = fillTemplate;

// Touching more objects increases the dread, touch too many and become one with the backrooms
export const CLUE_DREAD = [
  "uma leve vibração é notável nesse objeto, fascinante, mas não parece saudável",
  "a mesma vibração, mas agora mais forte, parece que o objeto se conecta com você",
  "agora a vibração é vívida, intensa, você perde o limite entre sua pele e esse objeto. Seus instintos te dizem pra não tocar mais em nada",
];
export function dreadFor(cluesUsed) {
  const idx = Math.min(cluesUsed, CLUE_DREAD.length - 1);
  return { text: CLUE_DREAD[idx] };
}

export const INITIAL_DIALOG =
  "Nem todos os cantos da internet são seguros, você se aventurou demais e caiu nas backrooms da web. Será que vai encontrar a saída e conseguir se salvar? Ou vai se perder e ficar condenado a vagar pelos cantos mais obscuros da internet? Boa sorte";

export const CUES = {
  close:
    "Você escuta um barulho alto, com certeza não está sozinho aqui, tem algo logo a {dir}",
  near: "Passos ecoam a {dir}",
  far: "Um barulho a {dir}, ou será que foi coisa da sua cabeça?",
};
export function cueFor(intensity, dir) {
  return fillTemplate(CUES[intensity], dir);
}

export const TAUNTS = {
  wanderer:
    "Ele te achou, deve ter sido o cheiro. A última coisa que você vê é um corpo desproporcional inominável.",
};
export function tauntFor(type) {
  return TAUNTS[type];
}

// First time the wanderer catches you it doesn't kill you — it stashes you away.
// Shown on a survivable capture, before the player wakes up in a fresh map (see
// resolveCapture in game.js / the "captured" event in main.js).
export const CAPTURE_TEXT =
  "Você mal pôde reagir antes que algo te capturasse. Ainda meio tonto, você acorda preso em uma sala diferente. Que sorte, parece que aquela coisa te guardou pra mais tarde, mas te levou pra bem longe de onde estava. Com algum esforço você consegue se soltar, aproveite, a sorte pode não estar do seu lado da próxima vez";

export const TRAP_DEATHS = [
  {
    text: "O chão treme e cede debaixo dos seus pés. Tudo acontece muito rápido, mas você sabe que está condenado a viver no limbo mais profundo da internet",
    image: null,
  },
];
// Not a trap: the backrooms claim you by sheer time. Triggered after the player
// has wandered for config.TIME_LIMIT_MS (see main.js → time-limit timer).
export const TIME_DEATH = {
  text: "Você jurava que já tinha passado aqui. Essa sala, você está aqui a tanto tempo, já se sente parte disso. O limbo mais profundo da internet agora é sua casa.",
  image: null,
};
export const ONE_WITH_THE_BACKROOMS_DEATH = {
  text: "Você sente para além dos limites do seu corpo, tudo é uma coisa só, sua pele se funde a esse objeto e você sente toda a entidade. Antes que possa perceber, é tarde demais, você é um com as paredes amarelas. Esse limbo agora é você e você agora é esse limbo.",
  image: null,
};

export const WIN_TEXT =
  "Ufa, uma saída, o mundo nunca foi tão belo. Aprecie, você pode não ter a mesma sorte da próxima vez";
