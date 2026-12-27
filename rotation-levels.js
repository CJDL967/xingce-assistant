import { between, shuffle } from "./reasoning.js";
import { rotateClockwise, rotationQuestion } from "./mind-model.js";

function rotations(shape) {
  const variants = [shape];
  while (variants.length < 4) variants.push(rotateClockwise(variants.at(-1)));
  return variants;
}

// Three filled cells per tile make candidates comparable by shape and position.
const shapeFamilies = new Map();
for (let mask = 0; mask < 512; mask++) {
  const shape = Array.from({ length: 9 }, (_, index) => (mask >> index) & 1);
  if (shape.reduce((count, cell) => count + cell, 0) !== 3) continue;
  const variants = rotations(shape);
  const keys = [...new Set(variants.map(variant => variant.join("")))].sort();
  if (keys.length === 4 && !shapeFamilies.has(keys[0])) shapeFamilies.set(keys[0], variants);
}
const tileFamilies = [...shapeFamilies.values()];

function decompositionQuestion(random) {
  const [odd, ...families] = shuffle(tileFamilies, random).slice(0, 5);
  const quadrants = families.map(variants => variants[between(0, 3, random)]);
  const shape = Array.from({ length: 36 }, (_, index) => {
    const row = Math.floor(index / 6);
    const col = index % 6;
    return quadrants[2 * Math.floor(row / 3) + Math.floor(col / 3)][(row % 3) * 3 + col % 3];
  });
  const answer = odd[between(0, 3, random)];
  const parts = shuffle(families, random).slice(0, 3).map(variants => variants[between(0, 3, random)]);
  return { decomposition: true, shape, options: shuffle([...parts, answer], random), answer };
}

function matchingQuestion(random, pairs) {
  const cards = shuffle(tileFamilies, random).slice(0, pairs).flatMap((variants, pair) =>
    shuffle(variants, random).slice(0, 2).map(shape => ({ shape, pair })));
  return { matching: true, cards: shuffle(cards, random) };
}

export const rotationMixedSeconds = 120;
export const mixRotationModes = (random = Math.random) =>
  shuffle(["level2", "level3", "level3", "level4", "level5", "level5", "level6", "level8"], random);

const rotate = (shape, angle) => rotations(shape)[((angle / 90) % 4 + 4) % 4];
const reflect = shape => shape.map((_, index) => shape[Math.floor(index / 3) * 3 + 2 - index % 3]);
const equal = (a, b) => a.join("") === b.join("");

export function compareRotation(source, target, mirror = false) {
  const variants = rotations(mirror ? reflect(source) : source);
  const candidates = variants.map((shape, index) => ({
    source, target, result: shape, angle: index * 90, mirror,
    differences: shape.flatMap((cell, i) => cell === target[i] ? [] : [i]),
  }));
  return candidates.reduce((best, next) => next.differences.length < best.differences.length ? next : best);
}

export function quadrantTiles(shape) {
  return [0, 3, 18, 21].map(start =>
    [0, 6, 12].flatMap(offset => shape.slice(start + offset, start + offset + 3)));
}

export function decompositionReplay(question, picked) {
  const quadrants = quadrantTiles(question.shape);
  const nearest = tile => quadrants.map((target, index) => ({ ...compareRotation(tile, target), quadrant: index }))
    .reduce((best, next) => next.differences.length < best.differences.length ? next : best);
  const answer = nearest(question.answer);
  return picked === question.answer ? [answer] : [nearest(picked), answer];
}

function mirrorQuestion(random) {
  const asymmetric = tileFamilies.filter(variants => !variants.some(shape => equal(shape, reflect(variants[0]))));
  const variants = asymmetric[between(0, asymmetric.length - 1, random)];
  const shape = variants[between(0, 3, random)];
  const answer = between(0, 2, random);
  const angle = between(1, 3, random) * 90;
  const other = tileFamilies.filter(family => !family.some(tile => equal(tile, shape) || equal(tile, reflect(shape))));
  const target = answer === 2 ? other[between(0, other.length - 1, random)][0] :
    rotate(answer === 1 ? reflect(shape) : shape, angle);
  return { mirror: true, shape, target, options: ["能旋转重合", "需镜像翻转", "两者都不行"], answer };
}

function sequenceQuestion(random) {
  const steps = [90, 180, -90, -180];
  const turns = Array.from({ length: between(2, 3, random) }, () => steps[between(0, steps.length - 1, random)]);
  const angle = turns.reduce((sum, turn) => sum + turn, 0);
  const shape = rotationQuestion(random).shape;
  const variants = rotations(shape);
  const answer = variants[((angle / 90) % 4 + 4) % 4];
  return { turns, angle, shape, answer, options: shuffle(variants, random) };
}

const puzzleLayouts = [
  ["AA..", ".ABB", "CCBB", "C..B"],
  ["AABB", ".AB.", "CCBB", "CC.."],
  ["AA..", "ABBB", ".BCC", ".BC."],
  ["AABB", "A..B", "CCBB", "C..."],
];

function normalizePiece(points) {
  const top = Math.min(...points.map(([row]) => row));
  const left = Math.min(...points.map(([, col]) => col));
  return points.map(([row, col]) => [row - top, col - left]);
}

export function turnPiece(points) {
  return normalizePiece(points.map(([row, col]) => [col, -row]));
}

function puzzleQuestion(random) {
  const layout = puzzleLayouts[between(0, puzzleLayouts.length - 1, random)].join("").split("");
  const board = rotate(layout, between(0, 3, random) * 90);
  const pieces = ["A", "B", "C"].map(id => {
    const cells = board.flatMap((cell, index) => cell === id ? [index] : []);
    const points = cells.map(index => [Math.floor(index / 4), index % 4]);
    const origin = Math.min(...points.map(([row]) => row)) * 4 + Math.min(...points.map(([, col]) => col));
    const solution = normalizePiece(points);
    let shape = solution;
    for (let turn = between(1, 3, random); turn > 0; turn--) shape = turnPiece(shape);
    return { id, shape, solution, origin };
  });
  return { puzzle: true, area: board.map(cell => cell !== "."), pieces, board };
}

export function piecePlacement(points, anchor, area, occupied) {
  const row = Math.floor(anchor / 4), col = anchor % 4;
  const cells = points.map(([y, x]) => (row + y) * 4 + col + x);
  return points.every(([y, x], index) =>
    row + y < 4 && col + x < 4 && area[cells[index]] && !occupied.has(cells[index])) ? cells : null;
}

const cubeNets = [
  [[0,1], [1,0], [1,1], [1,2], [1,3], [2,1]],
  [[0,0], [1,0], [1,1], [2,1], [2,2], [3,2]],
  [[0,0], [0,1], [0,2], [1,1], [2,1], [3,1]],
];
const invert = vector => vector.map(component => -component);

export function foldCubeNet(tiles) {
  const origin = tiles[0];
  const directions = [{ x: 1, y: 0, turn: (u, v, n) => [invert(n), v, u] },
    { x: -1, y: 0, turn: (u, v, n) => [n, v, invert(u)] },
    { x: 0, y: 1, turn: (u, v, n) => [u, invert(n), v] },
    { x: 0, y: -1, turn: (u, v, n) => [u, n, invert(v)] }];
  const queue = [{ tile: origin, axes: [[1,0,0], [0,1,0], [0,0,1]] }];
  const normals = new Map([[origin.label, [0,0,1]]]);
  for (const { tile, axes } of queue) {
    for (const direction of directions) {
      const next = tiles.find(item => item.row === tile.row + direction.y && item.col === tile.col + direction.x);
      if (!next || normals.has(next.label)) continue;
      const translated = direction.turn(...axes);
      normals.set(next.label, translated[2]);
      queue.push({ tile: next, axes: translated });
    }
  }
  return normals;
}

function cubeQuestion(random) {
  let net = cubeNets[between(0, cubeNets.length - 1, random)];
  for (let turn = between(0, 3, random); turn > 0; turn--) net = turnPiece(net);
  const labels = shuffle(["A", "B", "C", "D", "E", "F"], random);
  const tiles = net.map(([row, col], index) => ({ row, col, label: labels[index] }));
  const normals = foldCubeNet(tiles);
  const opposite = face => labels.find(other => equal(normals.get(face), invert(normals.get(other))));
  const face = labels[0];
  const across = opposite(face);
  if (random() < .5) {
    const options = shuffle([across, ...labels.filter(label => label !== face && label !== across).slice(0, 3)], random);
    return { cube: true, tiles, options, answer: options.indexOf(across), prompt: `折成立方体后，哪一面与 ${face} 面相对？`,
      note: `${face} 面与 ${across} 面相对。`, face };
  }
  const other = labels.find(label => label !== face && label !== across);
  const correct = `${face} 与 ${other}`;
  const oppositePairs = labels.filter((label, index) => index < labels.indexOf(opposite(label)))
    .map(label => `${label} 与 ${opposite(label)}`);
  const options = shuffle([correct, ...oppositePairs], random);
  return { cube: true, tiles, options, answer: options.indexOf(correct), prompt: "折成立方体后，哪一组面相邻？",
    note: `${correct}相邻。其他三组都是相对面。` };
}

export function rotationLevelQuestion(mode, random = Math.random, compact = false) {
  const level = Number(mode.slice(5));
  if (level === 3) return decompositionQuestion(random);
  if (level === 4) return matchingQuestion(random, compact ? 3 : 8);
  if (level === 5) return mirrorQuestion(random);
  if (level === 6) return sequenceQuestion(random);
  if (level === 7) return puzzleQuestion(random);
  if (level === 8) return cubeQuestion(random);

  const base = rotationQuestion(random, 0);
  if (level === 2) return base;
  const same = random() < .5;
  const other = same ? base.answer : base.shape.map((value, index) => index === 0 ? 1 - value : value);
  return { shape: base.shape, other, answer: same };
}
