/** 앞뒤와 겹친 공백을 정리하고, 눈에 같은 글자는 같은 값으로 만든다. 너무 길면 빈 글자 */
export const clean = (v: unknown, max: number): string => {
  const s = typeof v === "string" ? v.normalize("NFC").replace(/[\s\p{C}]+/gu, " ").trim() : "";
  return [...s].length <= max ? s : "";
};
