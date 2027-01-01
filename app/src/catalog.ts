import type { Tier } from "./rules";

// 첫 값. 기획서 4절 표와 같다. 이후에는 서버에 저장된 표를 길드장이 고친다.
export const CATALOG: Tier[] = [
  { id: "crateya-intro", dungeon: "crateya", name: "크라테야", tier: "입문", size: 4, kind: "raid", min: 85500, rec: 90000, over: 103500, resist: 3000, order: 1 },
  { id: "crateya-hard", dungeon: "crateya", name: "크라테야", tier: "어려움", size: 4, kind: "raid", min: 112000, rec: 118000, over: 135500, resist: 3900, order: 2 },
  { id: "scars-veryhard", dungeon: "scars", name: "적월의 스카스", tier: "매우 어려움", size: 4, kind: "raid", min: 104500, rec: 110000, over: 126500, resist: 4000, order: 3 },
  { id: "eirel-hard", dungeon: "eirel", name: "에이렐", tier: "어려움", size: 4, kind: "raid", min: 43500, rec: 50000, over: 57500, resist: 0, order: 2 },
  { id: "eirel-veryhard", dungeon: "eirel", name: "에이렐", tier: "매우 어려움", size: 4, kind: "raid", min: 79000, rec: 83000, over: 95500, resist: 3500, order: 3 },
  { id: "kabrak-intro", dungeon: "kabrak", name: "카브락", tier: "입문", size: 8, kind: "raid", min: 65000, rec: 72000, over: 82500, resist: 2500, order: 1 },
  { id: "kabrak-hard", dungeon: "kabrak", name: "카브락", tier: "어려움", size: 8, kind: "raid", min: 90000, rec: 95000, over: 109000, resist: 3700, order: 2 },
  { id: "kabrak-veryhard", dungeon: "kabrak", name: "카브락", tier: "매우 어려움", size: 8, kind: "raid", min: 109000, rec: 115000, over: 126500, resist: 4400, order: 3 },
  { id: "abyss-intro", dungeon: "abyss", name: "시즌3 어비스", tier: "입문", size: 4, kind: "abyss", min: 88000, rec: 93000, over: 106500, resist: 2500, order: 1 },
  { id: "abyss-hard", dungeon: "abyss", name: "시즌3 어비스", tier: "어려움", size: 4, kind: "abyss", min: 105000, rec: 111000, over: 127000, resist: 3200, order: 2 },
];
