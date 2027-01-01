// 서버가 화면에 보내는 것. 내 캐릭터는 나에게만 간다.
import type { Char, Role, Tier } from "./rules";

export type State = {
  type: "state";
  me: { member: number; name: string; admin: boolean; /** 관리자에게만: 기다리는 가입 신청 */ waiting: number; rest: boolean; status: "online" | "grace" | "game_off" | "offline"; current: number | null; chars: Char[]; picks: string[] };
  online: { member: number; name: string; job: string; cp: number; off: boolean }[];
  tiers: Tier[];
  lists: {
    tier: string; joined: { member: number; name: string; job: string }[]; recruit: { member: number; by: string; floor: number } | null;
    possible: boolean; mine: boolean; fit: number; fits: [Role, number][]; call: { name: string; job: string }[];
  }[];
};
