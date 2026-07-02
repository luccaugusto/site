import { generateMap, chooseEntitySpawns } from "./mapgen.js";
import { stepEntities } from "./entities.js";
import { pick } from "./rng.js";
import { bfsDistances, shortestStep, dirTo } from "./graph.js";
import * as C from "./content.js";

export function createGame(config, rng, captureCount = 0) {
  const map = generateMap(config, rng);
  return {
    config,
    rng,
    rooms: map.rooms,
    spawnId: map.spawnId,
    exitId: map.exitId,
    playerRoom: map.spawnId,
    visited: new Set([map.spawnId]),
    entities: chooseEntitySpawns(map, config, rng),
    status: "playing",
    loseReason: null,
    cluesUsed: 0,
    // How many times the wanderer has caught the player and stashed them in a
    // fresh map. Carried across relocations so capture nº (CAPTURE_LIMIT + 1) is
    // fatal instead of forgiving (see resolveCapture).
    captureCount,
  };
}

function cloneState(state) {
  return {
    ...state,
    visited: new Set(state.visited),
    entities: state.entities.map((e) => ({ ...e })),
  };
}

// Marks `next` as lost and pushes the terminal event. Shared by trap death,
// one-with-the-backrooms death, and a fatal capture (resolveCapture).
function lose(next, events, reason, { text, image = null }) {
  next.status = "lost";
  next.loseReason = reason;
  events.push({ type: "lose", reason, text, image });
}

// The wanderer reached the player. The first CAPTURE_LIMIT captures aren't fatal:
// we end this map ("captured") and main.js drops the player into a fresh one far
// from the wanderer. Once those second chances run out, the next capture is a real
// loss (redirect to the lose screen). Mutates `next` and pushes the terminal event.
function resolveCapture(next, entityType, events) {
  if (next.captureCount >= next.config.CAPTURE_LIMIT) {
    lose(next, events, "caught", { text: C.tauntFor(entityType) });
  } else {
    next.loseReason = "caught";
    next.captureCount += 1;
    next.status = "captured";
    events.push({
      type: "captured",
      text: C.CAPTURE_TEXT,
      image: null,
      captureCount: next.captureCount,
    });
  }
}

// Each returns true if the action was legal (mutating `next`/`events`),
// false if the caller should no-op with the original state.
function applyMove(next, dir, events) {
  const dest = next.rooms[next.playerRoom].doors[dir];
  if (dest === undefined) return false; // illegal → no-op
  next.playerRoom = dest;
  next.visited.add(dest);
  events.push({ type: "move", toRoom: dest });
  const room = next.rooms[dest];
  if (room.trap) {
    lose(next, events, "trap", pick(next.rng, C.TRAP_DEATHS));
  }
  return true;
}

function applyInteract(next, propId, events) {
  const prop = next.rooms[next.playerRoom].props.find((p) => p.id === propId);
  if (!prop) return false; // unknown prop → no-op
  if (prop.kind === "lampada") {
    prop.state.on = !prop.state.on; // silent toggle; still costs a turn
  } else if (prop.clue) {
    if (next.cluesUsed >= C.CLUE_DREAD.length) {
      // one clue too many → the one-with-the-backrooms death
      lose(next, events, "one_with_the_backrooms", C.ONE_WITH_THE_BACKROOMS_DEATH);
      return true;
    }
    next.cluesUsed += 1;
    const dread = C.dreadFor(next.cluesUsed - 1);
    events.push({
      type: "clue",
      text: `Examinando ${C.propName(prop.kind)} você encontra um rabisco dizendo: ${prop.clue.text}. E tem algo estranho: ${dread.text}`,
      image: C.propSprite(prop.kind, prop.state),
    });
  } else {
    events.push({
      type: "flavor",
      text: `Você examina ${C.propName(prop.kind)}. Nada.`,
    });
  }
  return true;
}

function applyTalk(next, events) {
  const person = next.rooms[next.playerRoom].person;
  if (!person) return false; // nobody here → no-op
  const def = C.personById(person.kind);
  events.push({ type: "talk", text: def.text, image: def.image, name: def.name });
  return true;
}

function applyExit(next, events) {
  if (next.playerRoom !== next.exitId) return false;
  next.status = "won";
  events.push({ type: "win", text: C.WIN_TEXT });
  return true;
}

export function tick(state, action) {
  if (state.status !== "playing") return { state, events: [] };
  const events = [];
  const next = cloneState(state);

  // 1. Resolve the player's action.
  let legal;
  if (action.type === "move") legal = applyMove(next, action.dir, events);
  else if (action.type === "interact")
    legal = applyInteract(next, action.propId, events);
  else if (action.type === "talk") legal = applyTalk(next, events);
  else if (action.type === "exit") legal = applyExit(next, events);
  else legal = false;

  if (!legal) return { state, events: [] };
  if (next.status !== "playing") return { state: next, events };

  // 2. Did the player walk into an entity?
  for (const e of next.entities) {
    if (e.roomId === next.playerRoom) {
      resolveCapture(next, e.type, events);
      return { state: next, events };
    }
  }

  // 3. Advance entities by their speed.
  const res = stepEntities(next, next.rng);
  next.entities = res.entities;
  if (res.caughtBy) {
    resolveCapture(next, res.caughtBy.type, events);
    return { state: next, events };
  }

  // 4. Sensory cue from the nearest entity.
  const cue = computeCue(next);
  if (cue) events.push(cue);

  return { state: next, events };
}

function computeCue(state) {
  // The room graph is undirected, so distance is symmetric — one BFS from the
  // player gives every entity's distance, instead of one BFS per entity.
  const dist = bfsDistances(state.rooms, state.playerRoom);
  let nearest = null,
    nearestDist = Infinity;
  for (const e of state.entities) {
    const d = dist.get(e.roomId) ?? Infinity;
    if (d < nearestDist) {
      nearestDist = d;
      nearest = e;
    }
  }
  if (nearest === null) return null;
  const t = state.config.CUE_THRESHOLDS;
  let intensity;
  if (nearestDist <= t.close) intensity = "close";
  else if (nearestDist <= t.near) intensity = "near";
  else if (nearestDist <= t.far) intensity = "far";
  else return null;
  // Direction toward the nearest entity: first step of the shortest path to it.
  // The cue templates fill {dir} from this (see content.cueFor / CUES).
  const step = shortestStep(state.rooms, state.playerRoom, nearest.roomId);
  const dir = dirTo(state.rooms[state.playerRoom], step);
  return { type: "cue", text: C.cueFor(intensity, dir), intensity };
}
