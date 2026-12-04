// Runs in the game iframe against a snapshot of the current game state.
export function createMapRoutePlanner(t = key => key) {
  const maxStates = 300;
  const maxMaps = 60;
  const maxCommands = 30000;
  const directions = [[0, 1], [-1, 0], [1, 0], [0, -1]];
  const directionCodes = [2, 4, 6, 8];
  const diagonals = [[1, 0], [2, 0], [1, 3], [2, 3]];
  const vehicleKinds = ["boat", "ship", "airship"];
  const point = (map, x, y) => Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && y >= 0 && x < map.width && y < map.height;
  const localKey = (map, event, letter) => `self:${map}:${event}:${letter}`;

  function pageMatches(page, value, map, event) {
    const c = page.conditions || {};
    return (!c.switch1Valid || value(`switch:${c.switch1Id}`)) &&
      (!c.switch2Valid || value(`switch:${c.switch2Id}`)) &&
      (!c.variableValid || value(`var:${c.variableId}`) >= c.variableValue) &&
      (!c.selfSwitchValid || value(localKey(map, event, c.selfSwitchCh))) &&
      (!c.itemValid || value(`item:${c.itemId}`)) &&
      (!c.actorValid || value(`actor:${c.actorId}`));
  }

  function activePage(event, read, map) {
    return event.pages.findLastIndex(page => page && pageMatches(page, read, map, event.id));
  }

  function addTileEvent(tiles, map, event, page) {
    if (page?.priorityType !== 0 || page.through || !point(map, event.x, event.y)) return;
    const tileId = page.image?.tileId;
    if (!Number.isSafeInteger(tileId) || tileId < 1) return;
    const cell = event.y * map.width + event.x;
    if (!tiles.has(cell)) tiles.set(cell, []);
    tiles.get(cell).push(tileId);
  }

  function tileEvents(map, id, read) {
    const tiles = new Map();
    for (const event of Array.isArray(map.events) ? map.events : []) {
      if (!event || !Array.isArray(event.pages)) continue;
      addTileEvent(tiles, map, event, event.pages[activePage(event, read, id)]);
    }
    return tiles;
  }

  function pageRequirements(page, value, map, event, mayAssume) {
    const c = page.conditions || {};
    const required = new Map();
    const set = (key, next) => {
      if (mayAssume(key) && value(key) !== next) required.set(key, { key, before: value(key), after: next });
    };
    if (c.switch1Valid) set(`switch:${c.switch1Id}`, true);
    if (c.switch2Valid) set(`switch:${c.switch2Id}`, true);
    if (c.variableValid && Number.isSafeInteger(c.variableValue) && !(value(`var:${c.variableId}`) >= c.variableValue)) {
      set(`var:${c.variableId}`, c.variableValue);
    }
    if (c.selfSwitchValid && /^[A-D]$/.test(c.selfSwitchCh)) set(localKey(map, event, c.selfSwitchCh), true);
    if (c.itemValid && value(`maxItem:${c.itemId}`) > 0 && !value(`item:${c.itemId}`)) set(`item:${c.itemId}`, 1);
    if (c.actorValid && value(`knownActor:${c.actorId}`)) set(`actor:${c.actorId}`, true);
    return [...required.values()];
  }

  function neighbor(map, x, y, direction) {
    const [dx, dy] = directions[direction];
    x += dx;
    y += dy;
    if (map.scrollType === 2 || map.scrollType === 3) x = (x + map.width) % map.width;
    if (map.scrollType === 1 || map.scrollType === 3) y = (y + map.height) % map.height;
    return [x, y];
  }

  function walkable(map, flags, x, y, blocked) {
    if (!flags || !point(map, x, y)) return null;
    const total = map.width * map.height;
    if (total > 65536 || flags.length !== total) return null;
    const distance = new Int32Array(total).fill(-1);
    const parent = new Int32Array(total).fill(-1);
    const byDirection = new Uint8Array(total);
    const queue = new Uint32Array(total);
    let end = 1;
    queue[0] = y * map.width + x;
    distance[queue[0]] = 0;
    for (let index = 0; index < end; index++) {
      const cell = queue[index];
      const atX = cell % map.width;
      const atY = Math.floor(cell / map.width);
      for (let direction = 0; direction < directions.length; direction++) {
        if (!(flags[cell] & (1 << direction))) continue;
        const [nextX, nextY] = neighbor(map, atX, atY, direction);
        if (!point(map, nextX, nextY)) continue;
        const next = nextY * map.width + nextX;
        if (distance[next] >= 0 || blocked.has(next)) continue;
        distance[next] = distance[cell] + 1;
        parent[next] = cell;
        byDirection[next] = direction;
        queue[end++] = next;
      }
    }
    return { distance, parent, byDirection };
  }

  function walkTo(map, flags, start, goal, blocked) {
    if (!point(map, goal[0], goal[1])) return null;
    const reached = walkable(map, flags, start[0], start[1], blocked);
    const destination = goal[1] * map.width + goal[0];
    if (!reached || reached.distance[destination] < 0) return null;
    const path = [];
    for (let index = destination; reached.parent[index] >= 0; index = reached.parent[index]) {
      path.push([2, 4, 6, 8][reached.byDirection[index]]);
    }
    return path.reverse();
  }

  function transportApproach(map, passage, state, vehicle, terrain, blocked, occupied, others, tracked) {
    const total = map.width * map.height;
    if (!passage || !terrain?.walk || !terrain[vehicle.kind] || !point(map, vehicle.x, vehicle.y)) return null;
    const flying = vehicle.kind === "airship";
    const located = vehicle.y * map.width + vehicle.x;
    const ridden = state.riding === vehicle.kind;
    const offset = 2 * total;
    const distances = new Int32Array(3 * total).fill(-1);
    const parent = new Int32Array(3 * total).fill(-1);
    const actions = new Uint8Array(3 * total);
    const queue = new Uint32Array(3 * total);
    const start = state.y * map.width + state.x + (ridden ? total : 0);
    const occupiedByBoat = new Set(others.filter(item => item.kind !== "airship").map(item => item.y * map.width + item.x));
    const airship = others.find(item => item.kind === "airship");
    const ship = others.find(item => item.kind === "ship");
    let end = 1;
    queue[0] = start;
    distances[start] = 0;
    function advance(previous, target, action) {
      if (distances[target] >= 0) return;
      distances[target] = distances[previous] + 1;
      parent[target] = previous;
      actions[target] = action;
      queue[end++] = target;
    }
    for (let index = 0; index < end; index++) {
      if (++tracked.vehicleCells > 300000) { tracked.limited = true; break; }
      const node = queue[index];
      const phase = Math.floor(node / total);
      const cell = node % total;
      const x = cell % map.width;
      const y = Math.floor(cell / map.width);
      if (flying && phase === 0 && cell === located) advance(node, total + cell, 4);
      if (flying && phase === 1 && terrain.airship[cell] && !occupied.has(cell)) advance(node, offset + cell, 9);
      for (let direction = 0; direction < 4; direction++) {
        const [nextX, nextY] = neighbor(map, x, y, direction);
        if (!point(map, nextX, nextY)) continue;
        const next = nextY * map.width + nextX;
        const clear = !blocked.has(next) && !occupiedByBoat.has(next);
        if (phase !== 1) {
          if (!flying && phase === 0 && next === located && !(airship?.x === x && airship?.y === y) &&
              !(vehicle.kind === "boat" && ship?.x === nextX && ship?.y === nextY)) advance(node, total + next, 5 + direction);
          if ((passage[cell] & (1 << direction)) && clear && (flying || phase === 2 || next !== located)) {
            advance(node, phase * total + next, direction);
          }
        } else {
          if (flying || (terrain[vehicle.kind][next] && clear)) advance(node, total + next, direction);
          if (!flying && clear && (terrain.walk[next] & (1 << (3 - direction)))) advance(node, offset + next, 10 + direction);
        }
      }
    }
    const distance = distances.subarray(offset);
    if (!distance.some(cost => cost >= 0)) return null;
    return { kind: vehicle.kind, offset, distance, parent, actions,
      prefix: state.prefix, prefixDistance: state.prefixDistance || 0 };
  }

  function transportInstructions(map, reached, destination) {
    const legs = [];
    const moveDirections = [];
    let parking;
    const coordinates = node => [node % map.width, Math.floor((node % (map.width * map.height)) / map.width)];
    function flush(mode) {
      if (moveDirections.length) legs.push({ action: mode, directions: moveDirections.splice(0).reverse() });
    }
    const total = map.width * map.height;
    for (let node = destination + reached.offset; reached.parent[node] >= 0; node = reached.parent[node]) {
      const previous = reached.parent[node];
      const action = reached.actions[node];
      if (action < 4) {
        moveDirections.push(action);
      } else if (action >= 9) {
        flush("walk");
        parking = coordinates(previous);
        legs.push({ action: "leave", at: parking, to: coordinates(node), face: action === 9 ? null : action - 10 });
      } else {
        flush("ride");
        legs.push({ action: "board", at: coordinates(previous), to: coordinates(node), face: action === 4 ? null : action - 5 });
      }
    }
    const startedRiding = !legs.some(leg => leg.action === "board");
    flush(startedRiding ? "ride" : "walk");
    for (const leg of legs) {
      if (!leg.directions) continue;
      const segments = [];
      for (const direction of leg.directions) {
        if (segments.at(-1)?.direction === direction) segments.at(-1).count++;
        else segments.push({ direction, count: 1 });
      }
      leg.distance = leg.directions.length;
      leg.segments = segments.slice(0, 24);
      leg.truncated = segments.length > 24;
      delete leg.directions;
    }
    const prefix = reached.prefix;
    const phases = [...(prefix?.vehicles || []), { kind: reached.kind, parking }];
    for (const leg of legs) if (leg.action !== "walk") leg.kind = reached.kind;
    return { kind: phases[0].kind, parking: phases[0].parking, vehicles: phases, legs: [...(prefix?.legs || []), ...legs.reverse()] };
  }

  function transferBetweenVehicles(map, passage, earlier, choices, terrain, blocked, occupied, tracked) {
    const results = [];
    const seen = new Set();
    for (const first of earlier) {
      if (tracked.vehicleCells >= 300000) break;
      const previousKinds = first.prefix?.vehicles.map(item => item.kind) ?? [];
      const used = new Set([first.kind, ...previousKinds]);
      for (const vehicle of choices.filter(item => !used.has(item.kind))) {
        const shore = vehicle.kind === "airship" ? [[vehicle.x, vehicle.y]] :
          directions.map((_, index) => neighbor(map, vehicle.x, vehicle.y, index));
        for (const [x, y] of shore) {
          if (!point(map, x, y) || tracked.vehicleCells >= 300000) continue;
          const cell = y * map.width + x;
          const cost = first.distance[cell];
          if (cost < 0) continue;
          const prefix = transportInstructions(map, first, cell);
          const prefixDistance = first.prefixDistance + cost;
          const location = new Map(prefix.vehicles.map(item => [item.kind, item.parking]));
          const others = choices.filter(item => item !== vehicle).map(item => {
            const parked = location.get(item.kind);
            return parked ? { ...item, x: parked[0], y: parked[1] } : item;
          });
          const signature = JSON.stringify([vehicle.kind, x, y, [...location]]);
          if (seen.has(signature)) continue;
          if (seen.size >= 12) { tracked.limited = true; return results; }
          seen.add(signature);
          const result = transportApproach(map, passage, { x, y, prefix, prefixDistance }, vehicle, terrain,
            blocked, occupied, others, tracked);
          if (result) results.push(result);
        }
      }
    }
    return results;
  }

  function toEntrance(map, reached, event, page, counters, interactions) {
    if (!reached) return { checked: false };
    const { x, y } = event;
    const positions = page.priorityType === 1 ? directions.flatMap((_, direction) => {
      const [atX, atY] = neighbor(map, x, y, direction);
      const adjacent = { x: atX, y: atY, face: 3 - direction };
      const index = atY * map.width + atX;
      if (page.trigger !== 0 || !point(map, atX, atY) || !counters?.[index] || interactions.has(index)) return [adjacent];
      const [acrossX, acrossY] = neighbor(map, atX, atY, direction);
      return [adjacent, { x: acrossX, y: acrossY, face: 3 - direction, counter: true }];
    }) : [{ x, y, face: null }];
    const candidates = positions.filter(target => point(map, target.x, target.y)).map(target => {
      const index = target.y * map.width + target.x;
      return { ...target, index, distance: reached.distance[index] };
    }).filter(target => target.distance >= 0).sort((a, b) => a.distance - b.distance || a.index - b.index);
    const target = candidates[0];
    if (!target) return null;
    if (reached.actions) return { checked: true, stand: [target.x, target.y], face: target.face,
      distance: target.distance + reached.prefixDistance,
      transport: transportInstructions(map, reached, target.index), ...(target.counter ? { counter: true } : {}) };
    const reverse = [];
    let segmentCount = 0;
    for (let index = target.index; reached.parent[index] >= 0; index = reached.parent[index]) {
      const direction = reached.byDirection[index];
      const segment = reverse.at(-1);
      if (segment?.direction === direction) segment.count++;
      else {
        reverse.push({ direction, count: 1 });
        segmentCount++;
        if (reverse.length > 24) reverse.shift();
      }
    }
    return { checked: true, stand: [target.x, target.y], face: target.face, distance: target.distance,
      segments: reverse.reverse(), truncated: segmentCount > 24, ...(target.counter ? { counter: true } : {}) };
  }

  function branch(parameters, value, map, event, facing) {
    const [kind, id, operand, right, operator] = parameters || [];
    if (kind === 0) return Boolean(value(`switch:${id}`)) === (operand === 0);
    if (kind === 2) return Boolean(value(localKey(map, event, id))) === (operand === 0);
    if (kind === 4) {
      if (operand === 0) return Boolean(value(`actor:${id}`));
      if (!value(`knownActor:${id}`)) return false;
      if (operand === 1) {
        const name = value(`actorName:${id}`);
        return typeof name === "string" ? name === right : null;
      }
      if (operand === 4 || operand === 5) {
        const gear = operand === 4 ? "weapon" : "armor";
        return value(`equipKnown:${id}`) ? value(`equipped-${gear}:${id}:${right}`) > 0 : null;
      }
      const facts = value(`actorFacts:${id}`);
      if (!facts) return null;
      if (operand === 2) return Number.isSafeInteger(facts.classId) ? facts.classId === right : null;
      if (operand === 3) {
        if (value(`learned-skill:${id}:${right}`)) return true;
        if (value(`actorSkillsDirty:${id}`)) return null;
        if (facts.grantedSkills) return facts.grantedSkills.includes(right);
        return facts.skills ? facts.skills.includes(right) : null;
      }
      if (operand === 6) return facts.states ? facts.states.includes(right) : null;
      return null;
    }
    if (kind === 6 && id < 0) return facing === null ? null : directionCodes[facing] === operand;
    if (kind === 7 && Number.isFinite(id)) {
      const gold = value("gold");
      if (operand === 0) return gold >= id;
      if (operand === 1) return gold <= id;
      if (operand === 2) return gold < id;
      return null;
    }
    if (kind === 8) return Boolean(value(`item:${id}`));
    if ([9, 10].includes(kind)) {
      const gear = kind === 9 ? "weapon" : "armor";
      if (value(`${gear}:${id}`) > 0) return true;
      if (!operand) return false;
      const equips = equippedCopies(gear, id, value);
      return equips ? equips.some(entry => entry.count > 0) : null;
    }
    if (kind !== 1 || ![0, 1].includes(operand)) return null;
    const left = value(`var:${id}`);
    const other = operand === 0 ? right : value(`var:${right}`);
    if (operator === 0) return left === other;
    if (operator === 1) return left >= other;
    if (operator === 2) return left <= other;
    if (operator === 3) return left > other;
    if (operator === 4) return left < other;
    if (operator === 5) return left !== other;
    return null;
  }

  function changeVariables(p, read, write) {
    const [first, last, operation, kind, operand] = p;
    const value = kind === 0 ? operand : kind === 1 ? read(`var:${operand}`) : NaN;
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last - first >= 100 ||
        !Number.isFinite(value) || ![0, 1, 2, 3, 4, 5].includes(operation)) return false;
    for (let id = first; id <= last; id++) {
      const key = `var:${id}`;
      const current = read(key);
      if (operation && typeof current !== "number") return false;
      const next = [value, current + value, current - value, current * value, current / value, current % value][operation];
      if (!Number.isFinite(next)) return false;
      write(key, Math.floor(next));
    }
    return true;
  }

  function changeAmount(key, maximum, parameters, read, write) {
    const [operation, kind, operand] = parameters;
    const amount = kind === 0 ? operand : kind === 1 ? read(`var:${operand}`) : NaN;
    const current = read(key);
    if (![0, 1].includes(operation) || !Number.isFinite(amount) || !Number.isFinite(maximum) || maximum < 0 ||
        !Number.isFinite(current)) return false;
    write(key, Math.max(0, Math.min(maximum, current + (operation === 0 ? amount : -amount))));
    return true;
  }

  function equippedCopies(kind, id, read) {
    const party = read("partyOrder");
    if (!Array.isArray(party) || !party.every(actor => read(`equipKnown:${actor}`))) return null;
    return party.map(actor => {
      const key = `equipped-${kind}:${actor}:${id}`;
      return { key, actor, count: Number(read(key)) || 0 };
    });
  }

  function changeEquipment(kind, parameters, read, write) {
    const [id, operation, mode, operand, includeEquipped] = parameters;
    if (!Number.isSafeInteger(id) || id < 1) return false;
    const key = `${kind}:${id}`;
    const maximum = read(`max-${kind}:${id}`);
    const available = read(key);
    const value = mode === 0 ? operand : mode === 1 ? read(`var:${operand}`) : NaN;
    if (!Number.isFinite(value) || !Number.isFinite(available) || !Number.isFinite(maximum) || ![0, 1].includes(operation)) return false;
    const amount = operation === 0 ? value : -value;
    const next = available + amount;
    if (next < 0 && includeEquipped) {
      const equips = equippedCopies(kind, id, read);
      if (!equips) return false;
      let remaining = -next;
      for (const { key, actor, count } of equips) {
        const removed = Math.min(remaining, count);
        if (removed > 0) {
          write(key, count - removed);
          write(`actorSkillsDirty:${actor}`, true);
        }
        remaining -= removed;
        if (remaining <= 0) break;
      }
    }
    write(key, Math.max(0, Math.min(maximum, next)));
    return true;
  }

  function changeSkill(parameters, read, write) {
    const [mode, target, operation, skill] = parameters;
    if (![0, 1].includes(mode) || ![0, 1].includes(operation) || !Number.isSafeInteger(skill) ||
        skill < 1 || !read(`knownSkill:${skill}`)) return false;
    const actor = mode === 0 ? target : read(`var:${target}`);
    if (!Number.isSafeInteger(actor) || actor < 0) return false;
    const ids = actor === 0 ? read("partyOrder") : read(`knownActor:${actor}`) ? [actor] : [];
    if (!Array.isArray(ids) || !ids.every(id => read(`actorFacts:${id}`)?.grantedSkills)) return false;
    for (const id of ids) write(`learned-skill:${id}:${skill}`, operation === 0);
    return true;
  }

  const stationaryRouteCommands = new Set([15, 29, 30, 31, 32, 33, 34, 39, 40]);
  const facingRouteCommands = new Set([16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 35, 36]);
  function playerMoveRoute(parameters) {
    const [character, route] = parameters;
    if (character !== -1 || !route?.wait || route.repeat || !Array.isArray(route.list) || route.list.length > 32) return null;
    const moves = [];
    for (const command of route.list) {
      const code = command?.code;
      if (code === 0) break;
      if (stationaryRouteCommands.has(code)) continue;
      if (code === 14) {
        const offsets = command.parameters;
        if (!Array.isArray(offsets) || offsets.length < 2 ||
            !offsets.slice(0, 2).every(value => Number.isSafeInteger(value) && Math.abs(value) <= 256)) return null;
        moves.push({ code, offsets: offsets.slice(0, 2) });
      } else if ((Number.isInteger(code) && code >= 1 && code <= 8) ||
          [12, 13].includes(code) || facingRouteCommands.has(code)) moves.push({ code });
      else return null;
    }
    return moves;
  }

  function facingAfter({ facing, fixed }, { code, offsets }) {
    if (code === 35 || code === 36) return { facing, fixed: code === 35 };
    if (fixed) return { facing, fixed };
    if (code >= 1 && code <= 4) facing = code - 1;
    else if (code >= 5 && code <= 8) {
      const [horizontal, vertical] = diagonals[code - 5];
      if (facing === 3 - horizontal) facing = horizontal;
      if (facing === 3 - vertical) facing = vertical;
    } else if (code === 14) {
      const [dx, dy] = offsets;
      if (Math.abs(dx) > Math.abs(dy)) facing = dx < 0 ? 1 : 2;
      else if (dy) facing = dy < 0 ? 3 : 0;
    } else if (code >= 16 && code <= 19) facing = code - 16;
    else if (code === 20 && facing !== null) facing = [1, 3, 0, 2][facing];
    else if (code === 21 && facing !== null) facing = [2, 0, 3, 1][facing];
    else if (code === 22 && facing !== null) facing = 3 - facing;
    else if (code >= 23 && code <= 26) facing = null;
    return { facing, fixed };
  }

  function approachFacing(state, entrance, reached, map) {
    if (!state.fixed && entrance.checked) {
      if (entrance.face !== null) return entrance.face;
      if (entrance.transport) return null;
      if (entrance.distance > 0) {
        const [x, y] = entrance.stand;
        return reached.byDirection[y * map.width + x];
      }
    }
    return state.facing ?? null;
  }

  const harmless = new Set([0, 101, 105, 108, 112, 118, 211, 212, 213, 221, 222, 230,
    231, 232, 233, 234, 235, 241, 242, 243, 244, 245, 246, 249, 250, 251, 401, 405, 408, 412]);
  function scan(frame, predicate, tracked) {
    for (let index = frame.index; index < frame.list.length; index++) {
      if (++tracked.commands > maxCommands) break;
      const command = frame.list[index];
      if (command && predicate(command)) return index;
    }
    return frame.list.length;
  }

  function runPage(list, from, event, seed, base, tracked, common, orientation) {
    const paths = [{ frames: [{ list, index: 0, map: from, event }], changes: new Map(seed), choices: [],
      destination: null, vehicleChanges: new Map(), movements: [], orientation }];
    const transfers = [];
    while (paths.length) {
      const state = paths.pop();
      let complete = true;
      const read = key => state.changes.has(key) ? state.changes.get(key) : base(key);
      const write = (key, value) => {
        if (base(key) === value) state.changes.delete(key);
        else state.changes.set(key, value);
      };
      while (state.frames.length) {
        const frame = state.frames.at(-1);
        if (frame.index >= frame.list.length) {
          state.frames.pop();
          continue;
        }
        if (++tracked.commands > maxCommands) { tracked.limited = true; return transfers; }
        const item = frame.list[frame.index++];
        const p = Array.isArray(item?.parameters) ? item.parameters : [];
        if (item?.code === 201) {
          const destination = p[0] === 0 ? p.slice(1, 4) : p[0] === 1 ? p.slice(1, 4).map(id => read(`var:${id}`)) : [];
          if (state.destination || destination.length !== 3 || !destination.every(Number.isSafeInteger) ||
              destination[0] < 1 || destination[1] < 0 || destination[2] < 0) {
            tracked.limited = true;
            complete = false;
            break;
          }
          const facing = directionCodes.indexOf(p[4]);
          state.destination = [...destination, facing >= 0 ? facing : null];
          if (facing >= 0 && !state.orientation.fixed) state.orientation = { ...state.orientation, facing };
        } else if (item?.code === 202) {
          const kind = vehicleKinds[p[0]];
          const position = p[1] === 0 ? p.slice(2, 5) : p[1] === 1 ? p.slice(2, 5).map(id => read(`var:${id}`)) : [];
          if (!kind || position.length !== 3 || !position.every(value => Number.isSafeInteger(value) && value >= 0)) {
            tracked.limited = true;
            complete = false;
            break;
          }
          const [id, x, y] = position;
          state.vehicleChanges.set(kind, { kind, id, x, y });
        } else if (item?.code === 205) {
          const moves = playerMoveRoute(p);
          if (!moves || state.movements.length >= 12) {
            tracked.limited = true;
            complete = false;
            break;
          }
          if (moves.length) {
            state.movements.push({ moves, skippable: p[1].skippable === true, afterTransfer: Boolean(state.destination),
              changes: new Map(state.changes), vehicles: new Map(state.vehicleChanges) });
            state.orientation = moves.reduce(facingAfter, state.orientation);
          }
        } else if (item?.code === 111) {
          const result = branch(p, read, frame.map, frame.event, state.orientation.facing);
          if (result === null) { tracked.limited = true; complete = false; break; }
          if (!result) {
            frame.index = scan(frame, command => command.indent === item.indent && [411, 412].includes(command.code), tracked) + 1;
          }
        } else if (item?.code === 411) {
          frame.index = scan(frame, command => command.indent === item.indent && command.code === 412, tracked) + 1;
        } else if (item?.code === 113) {
          let depth = 0;
          const end = scan(frame, command => {
            if (command.code === 112) depth++;
            if (command.code !== 413) return false;
            if (depth === 0) return true;
            depth--;
            return false;
          }, tracked);
          if (end >= frame.list.length) { tracked.limited = true; complete = false; break; }
          frame.index = end + 1;
        } else if (item?.code === 413) {
          let index = frame.index - 2;
          for (; index >= 0; index--) {
            if (++tracked.commands > maxCommands) break;
            if (frame.list[index]?.code === 112 && frame.list[index].indent === item.indent) break;
          }
          if (index < 0 || tracked.commands > maxCommands) { tracked.limited = true; complete = false; break; }
          frame.index = index + 1;
        } else if (item?.code === 102) {
          complete = false;
          for (let next = frame.index; next < frame.list.length; next++) {
            if (++tracked.commands > maxCommands) break;
            const choice = frame.list[next];
            if (choice?.indent !== item.indent) continue;
            if (choice.code === 404) break;
            if (choice.code === 402 || choice.code === 403) {
              if (paths.length >= 24) { tracked.limited = true; break; }
              const label = choice.code === 403 ? t("取消") : String(choice.parameters?.[1] || "").slice(0, 100);
              paths.push({ frames: [...state.frames.slice(0, -1).map(item => ({ ...item })), { ...frame, index: next + 1 }],
                changes: new Map(state.changes), choices: [...state.choices, label],
                destination: state.destination, vehicleChanges: new Map(state.vehicleChanges), movements: [...state.movements],
                orientation: state.orientation });
            }
          }
          break;
        } else if (item?.code === 402 || item?.code === 403) {
          frame.index = scan(frame, command => command.indent === item.indent && command.code === 404, tracked) + 1;
        } else if (item?.code === 119) {
          const index = scan({ ...frame, index: 0 }, command => command.code === 118 && command.parameters?.[0] === p[0], tracked);
          if (index < frame.list.length) {
            // Branch state after jumping across an indentation cannot be established from this path.
            if (frame.list[index].indent !== item.indent) { tracked.limited = true; complete = false; break; }
            frame.index = index + 1;
          }
        } else if (item?.code === 117) {
          const child = common(p[0]);
          if (!child || state.frames.length >= 8 || state.frames.some(active => active.common === p[0])) {
            tracked.limited = true; complete = false; break;
          }
          const map = state.destination?.[0] ?? frame.map;
          state.frames.push({ list: child, index: 0, common: p[0], map, event: map === frame.map ? frame.event : 0 });
        } else if (item?.code === 121 && Number.isInteger(p[0]) && Number.isInteger(p[1]) &&
          p[0] > 0 && p[1] >= p[0] && p[1] - p[0] < 100 && [0, 1].includes(p[2])) {
          for (let id = p[0]; id <= p[1]; id++) write(`switch:${id}`, p[2] === 0);
        } else if (item?.code === 122 && changeVariables(p, read, write)) {
          continue;
        } else if (item?.code === 123 && /^[A-D]$/.test(p[0]) && [0, 1].includes(p[1])) {
          if (frame.event) write(localKey(frame.map, frame.event, p[0]), p[1] === 0);
        } else if (item?.code === 125 && changeAmount("gold", read("maxGold"), p, read, write)) {
          continue;
        } else if (item?.code === 126 && Number.isSafeInteger(p[0]) && p[0] > 0 &&
            changeAmount(`item:${p[0]}`, read(`maxItem:${p[0]}`), p.slice(1), read, write)) {
          continue;
        } else if ([127, 128].includes(item?.code) && changeEquipment(item.code === 127 ? "weapon" : "armor", p, read, write)) {
          continue;
        } else if (item?.code === 318 && changeSkill(p, read, write)) {
          continue;
        } else if (item?.code === 320 && Number.isSafeInteger(p[0]) && typeof p[1] === "string" && p[1].length <= 160) {
          if (read(`knownActor:${p[0]}`)) write(`actorName:${p[0]}`, p[1]);
        } else if (item?.code === 129 && Number.isSafeInteger(p[0]) && [0, 1].includes(p[1])) {
          if (read(`knownActor:${p[0]}`)) {
            const [id, operation, initialize] = p;
            write(`actor:${id}`, operation === 0);
            const party = read("partyOrder");
            if (Array.isArray(party)) {
              if (operation === 0 && !party.includes(id)) write("partyOrder", [...party, id]);
              else if (operation === 1 && party.includes(id)) write("partyOrder", party.filter(actor => actor !== id));
            }
            if (operation === 0 && initialize) {
              write(`equipKnown:${id}`, false);
              write(`actorFacts:${id}`, null);
              write(`actorName:${id}`, null);
            }
          }
        } else if (item?.code === 115) {
          state.frames.pop();
        } else if (!harmless.has(item?.code) && item?.code !== 404) {
          tracked.limited = true;
          complete = false;
          break;
        }
      }
      if (complete && state.destination) transfers.push(state);
    }
    return transfers;
  }

  async function find({ start, goal, readMap, passability, value, name, vehicles = [],
    common = () => null, mayAssume = () => true, counters = () => null, vehicleTerrain = () => null }) {
    const tracked = { commands: 0, vehicleCells: 0, limited: false };
    const maps = new Map();
    const passages = new Map();
    const counterMaps = new Map();
    const queue = [{ ...start, vehicles, steps: [], changes: new Map(), assumptions: 0 }];
    const seen = new Set();
    const examinedLists = new WeakMap();
    function hasTransfer(list, onPath = new Set(), depth = 0) {
      if (!Array.isArray(list)) return false;
      if (examinedLists.has(list)) return examinedLists.get(list);
      if (onPath.has(list)) return false;
      if (depth >= 8) { tracked.limited = true; return false; }
      onPath.add(list);
      let result = false;
      for (const item of list) {
        if (++tracked.commands > maxCommands) { tracked.limited = true; break; }
        if (item?.code === 201 || (item?.code === 117 && hasTransfer(common(item.parameters?.[0]), onPath, depth + 1))) {
          result = true;
          break;
        }
      }
      onPath.delete(list);
      if (depth === 0) examinedLists.set(list, result);
      return result;
    }
    const deadline = performance.now() + 30000;
    function load(id) {
      let timer;
      return Promise.race([Promise.resolve().then(() => readMap(id)), new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(t("地图读取超时"))), Math.max(0, deadline - performance.now()));
      })]).finally(() => clearTimeout(timer));
    }
    async function ensureMap(id) {
      if (!maps.has(id)) {
        if (maps.size >= maxMaps) { tracked.limited = true; return null; }
        try { maps.set(id, await load(id)); }
        catch { maps.set(id, null); tracked.limited = true; }
      }
      return maps.get(id);
    }
    function movementResult(map, id, cursor, movement, vehicles) {
      let { position, facing, fixed } = cursor;
      if (!point(map, ...position)) return null;
      const read = key => movement.changes.has(key) ? movement.changes.get(key) : value(key);
      const blocked = new Set();
      const tiles = tileEvents(map, id, read);
      for (const event of Array.isArray(map.events) ? map.events : []) {
        if (!event?.pages || !point(map, event.x, event.y)) continue;
        const page = event.pages[activePage(event, read, id)];
        if (page?.priorityType === 1 && !page.through) blocked.add(event.y * map.width + event.x);
      }
      for (const kind of vehicleKinds.slice(0, 2)) {
        const vehicle = movement.vehicles.get(kind) ?? vehicles.find(item => item.kind === kind);
        if (vehicle?.id === id && point(map, vehicle.x, vehicle.y)) blocked.add(vehicle.y * map.width + vehicle.x);
      }
      const flags = passability(map, id, tiles, true);
      if (!flags) { tracked.limited = true; return null; }
      const advance = (from, direction) => {
        if (!from || !(flags[from[1] * map.width + from[0]] & (1 << direction))) return null;
        const next = neighbor(map, ...from, direction);
        return point(map, ...next) && !blocked.has(next[1] * map.width + next[0]) ? next : null;
      };
      for (const move of movement.moves) {
        const { code, offsets } = move;
        const previousFacing = facing;
        ({ facing, fixed } = facingAfter({ facing, fixed }, move));
        let next;
        if (code <= 4) {
          next = advance(position, code - 1);
        } else if (code <= 8) {
          const [horizontal, vertical] = diagonals[code - 5];
          next = advance(advance(position, vertical), horizontal) ?? advance(advance(position, horizontal), vertical);
        } else if (code === 12 || code === 13) {
          if (previousFacing === null) { tracked.limited = true; return null; }
          next = advance(position, code === 12 ? previousFacing : 3 - previousFacing);
        } else if (code === 14) {
          const [dx, dy] = offsets;
          let x = position[0] + dx;
          let y = position[1] + dy;
          if (map.scrollType === 2 || map.scrollType === 3) x = ((x % map.width) + map.width) % map.width;
          if (map.scrollType === 1 || map.scrollType === 3) y = ((y % map.height) + map.height) % map.height;
          if (!point(map, x, y)) { tracked.limited = true; return null; }
          next = [x, y];
        } else continue;
        if (next) position = next;
        else if (!movement.skippable) return null;
      }
      return { position, facing, fixed };
    }
    let alternatives;
    for (let processed = 0; queue.length && seen.size < maxStates && tracked.commands < maxCommands &&
      performance.now() < deadline; processed++) {
      if (processed >= maxStates * 3) { tracked.limited = true; break; }
      queue.sort((a, b) => a.assumptions - b.assumptions || a.steps.length - b.steps.length);
      const state = queue.shift();
      const key = JSON.stringify([state.id, state.x, state.y, state.riding, state.facing, state.fixed, state.vehicles,
        [...state.changes.entries()].sort(([a], [b]) => a.localeCompare(b))]);
      if (seen.has(key)) continue;
      seen.add(key);
      const map = await ensureMap(state.id);
      if (!map || !point(map, state.x, state.y)) continue;
      if (state.id === goal) {
        if (!state.assumptions) return { steps: state.steps, examined: maps.size, limited: tracked.limited };
        alternatives = state.steps;
        break;
      }
      const read = key => state.changes.has(key) ? state.changes.get(key) : value(key);
      const active = [];
      const blocked = new Set();
      const interactions = new Set();
      const occupied = new Set();
      const tiles = new Map();
      for (const event of Array.isArray(map.events) ? map.events : []) {
        if (!event || !Number.isSafeInteger(event.id) || !point(map, event.x, event.y) || !Array.isArray(event.pages)) continue;
        occupied.add(event.y * map.width + event.x);
        const pageIndex = activePage(event, read, state.id);
        const page = event.pages[pageIndex];
        if (page) {
          addTileEvent(tiles, map, event, page);
          if (page.priorityType === 1) {
            const cell = event.y * map.width + event.x;
            if (!page.through) blocked.add(cell);
            if ([0, 1, 2].includes(page.trigger) && page.list?.length > 1) interactions.add(cell);
          }
          if (hasTransfer(page.list)) {
            if (![0, 1, 2].includes(page.trigger)) tracked.limited = true;
            else active.push({ event, page, pageIndex, requirements: [], seed: state.changes });
          }
        }
        if (state.assumptions >= 6) continue;
        for (let index = pageIndex + 1; index < event.pages.length; index++) {
          const alternative = event.pages[index];
          if (!alternative || ![0, 1, 2].includes(alternative.trigger) || !hasTransfer(alternative.list)) continue;
          const requirements = pageRequirements(alternative, read, state.id, event.id, mayAssume);
          if (!requirements.length || requirements.length + state.assumptions > 6) continue;
          const seed = new Map(state.changes);
          for (const requirement of requirements) seed.set(requirement.key, requirement.after);
          const hypothetical = key => seed.has(key) ? seed.get(key) : value(key);
          const highest = event.pages.findLastIndex(candidate => candidate && pageMatches(candidate, hypothetical, state.id, event.id));
          if (highest === index) active.push({ event, page: alternative, pageIndex: index, requirements, seed });
        }
      }
      const simulated = state.steps.length > 0;
      const passKey = JSON.stringify([state.id, simulated, [...tiles]]);
      let passage = passages.get(passKey);
      if (passage === undefined) {
        passage = passability(map, state.id, tiles, simulated);
        if (passages.size < maxMaps) passages.set(passKey, passage);
      }
      if (!counterMaps.has(state.id)) counterMaps.set(state.id, counters(map, state.id));
      const localVehicles = state.vehicles.filter(vehicle => vehicle.id === state.id && point(map, vehicle.x, vehicle.y));
      const onFoot = new Set(blocked);
      for (const vehicle of localVehicles) if (vehicle.kind !== "airship") onFoot.add(vehicle.y * map.width + vehicle.x);
      const reached = state.riding ? null : walkable(map, passage, state.x, state.y, onFoot);
      if (!passage && active.length) tracked.limited = true;
      let transport;
      let transfers;
      let thirdVehicle;
      for (const { event, page, pageIndex, requirements, seed } of active) {
        // A condition may also change other events' collision. Avoid claiming an exact walk to hypothetical entrances.
        const countersHere = counterMaps.get(state.id);
        let entrance = requirements.length || !passage ? { checked: false } :
          reached && toEntrance(map, reached, event, page, countersHere, interactions);
        if (!entrance && localVehicles.length && tracked.vehicleCells < 300000) {
          if (!transport) {
            const terrain = vehicleTerrain(map, state.id, tiles, simulated);
            transport = localVehicles.filter(vehicle => !state.riding || state.riding === vehicle.kind).map(vehicle =>
              transportApproach(map, passage, state, vehicle, terrain, blocked, occupied,
                localVehicles.filter(other => other !== vehicle), tracked)).filter(Boolean);
            transfers = () => transferBetweenVehicles(map, passage, transport, localVehicles, terrain, blocked, occupied, tracked);
            thirdVehicle = second => transferBetweenVehicles(map, passage, second, localVehicles, terrain, blocked, occupied, tracked);
          }
          const closest = candidates => candidates.map(reached => toEntrance(map, reached, event, page, countersHere, interactions))
            .filter(Boolean).sort((a, b) => a.distance - b.distance)[0];
          entrance = closest(transport);
          if (!entrance && localVehicles.length > 1) {
            if (typeof transfers === "function") transfers = transfers();
            entrance = closest(transfers);
            if (!entrance && localVehicles.length > 2 && transfers.length) {
              if (typeof thirdVehicle === "function") thirdVehicle = thirdVehicle(transfers);
              entrance = closest(thirdVehicle);
            }
          }
        }
        if (!entrance || (state.fixed && entrance.checked && entrance.face !== null && entrance.face !== state.facing)) continue;
        const orientation = { facing: approachFacing(state, entrance, reached, map), fixed: Boolean(state.fixed) };
        for (const route of runPage(page.list, state.id, event.id, seed, value, tracked, common, orientation)) {
          const [id, landingX, landingY, transferFacing] = route.destination;
          if (!name(id)) { tracked.limited = true; continue; }
          if (queue.length >= maxStates * 3) { tracked.limited = true; break; }
          const changed = [...new Set([...seed.keys(), ...route.changes.keys()])].flatMap(key => {
            if (key === "partyOrder" || ["equipKnown:", "actorFacts:", "actorSkillsDirty:"].some(prefix => key.startsWith(prefix))) return [];
            const before = seed.has(key) ? seed.get(key) : value(key);
            const after = route.changes.has(key) ? route.changes.get(key) : value(key);
            return before !== after ? [{ key, before, after }] : [];
          });
          const used = entrance.transport;
          const stoppedAt = new Map(used?.vehicles.map(vehicle => [vehicle.kind, vehicle.parking]));
          const parked = state.vehicles.map(vehicle => {
            const coordinates = stoppedAt.get(vehicle.kind);
            return coordinates ? { ...vehicle, x: coordinates[0], y: coordinates[1] } : vehicle;
          });
          let departure = { position: entrance.stand, ...orientation };
          const landing = [landingX, landingY];
          let arrived;
          let valid = true;
          for (const movement of route.movements) {
            const after = movement.afterTransfer;
            const terrain = after ? await ensureMap(id) : map;
            if (after && !arrived) {
              arrived = { position: landing, facing: departure.fixed ? departure.facing : transferFacing ?? departure.facing, fixed: departure.fixed };
            }
            const current = after ? arrived : departure;
            const next = terrain && current.position && movementResult(terrain, after ? id : state.id, current, movement, parked);
            if (!next) { valid = false; break; }
            if (after) arrived = next;
            else departure = next;
          }
          if (!valid) continue;
          arrived ??= { position: landing, facing: departure.fixed ? departure.facing : transferFacing ?? departure.facing, fixed: departure.fixed };
          const arrival = arrived.position;
          const [x, y] = arrival;
          const vehicleChanges = [...route.vehicleChanges.values()].flatMap(after => {
            const before = parked.find(vehicle => vehicle.kind === after.kind);
            if (before?.id === after.id && before.x === after.x && before.y === after.y) return [];
            return [{ kind: after.kind, before: before && { ...before, name: name(before.id) },
              after: { ...after, name: name(after.id) } }];
          });
          const step = { from: state.id, fromName: name(state.id), eventId: event.id, eventName: String(event.name || "").slice(0, 120),
            x: event.x, y: event.y, page: pageIndex + 1, trigger: page.trigger, choices: route.choices,
            to: id, toName: name(id), arrival, ...(arrival === landing ? {} : { landing }), entrance, changes: changed.slice(0, 30),
            additionalChanges: Math.max(0, changed.length - 30), requirements, vehicleChanges };
          const vehiclesAfter = vehicleKinds.flatMap(kind => {
            const vehicle = route.vehicleChanges.get(kind) ?? parked.find(item => item.kind === kind);
            return vehicle?.id ? [vehicle] : [];
          });
          queue.push({ id, x, y, facing: arrived.facing, fixed: arrived.fixed, vehicles: vehiclesAfter,
            changes: route.changes, steps: [...state.steps, step],
            assumptions: state.assumptions + requirements.length });
        }
      }
    }
    return { steps: null, ...(alternatives ? { alternatives } : {}), examined: maps.size, limited: tracked.limited || seen.size >= maxStates ||
      tracked.commands >= maxCommands || performance.now() >= deadline };
  }
  return { find, tileEvents, activePage, pageRequirements, walkTo };
}
