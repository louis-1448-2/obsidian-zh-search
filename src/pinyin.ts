import { pinyin } from "pinyin-pro";
import { tokenize } from "./segmenter.ts";

/**
 * 模糊音规则（双向展开）：平翘舌、n/l、前后鼻音。
 * 用户按自己的口音输入拼音（如把 zhishi 打成 zishi）也能命中。
 */
const FUZZY_PAIRS: [string, string][] = [
  ["zh", "z"], ["ch", "c"], ["sh", "s"],
  ["n", "l"],
  ["ang", "an"], ["eng", "en"], ["ing", "in"],
];

/** 生成查询的模糊音变体（含原查询）。可替换点 ≤6 时枚举，超限退化为仅原查询。 */
export function fuzzyVariants(query: string): string[] {
  if (!/^[a-z]+( [a-z]+)*$/.test(query)) return [query];

  // 收集所有可替换位置：[start, from, to]
  const spots: { start: number; from: string; to: string }[] = [];
  for (const [a, b] of FUZZY_PAIRS) {
    for (const [from, to] of [[a, b], [b, a]] as [string, string][]) {
      let i = query.indexOf(from);
      while (i !== -1) {
        spots.push({ start: i, from, to });
        i = query.indexOf(from, i + from.length);
      }
    }
  }
  if (spots.length === 0) return [query];
  if (spots.length > 6) return [query];

  const variants = new Set<string>();
  const total = 1 << spots.length;
  for (let mask = 0; mask < total && variants.size < 64; mask++) {
    // 按 start 降序替换避免偏移错位；每 mask 一种组合
    const sorted = [...spots].sort((x, y) => y.start - x.start);
    let s = query;
    sorted.forEach((sp, idx) => {
      if ((mask >> idx) & 1) s = s.slice(0, sp.start) + sp.to + s.slice(sp.start + sp.from.length);
    });
    variants.add(s);
  }
  return [...variants];
}

/**
 * 标题拼音索引（Pro 卖点：拼音直达）。
 * 只索引标题——"记得发音找不到笔记"的核心场景是按文件名查找，正文用汉字搜即可（全量拼音会让索引膨胀数倍）。
 *
 * 生成三种可查形式（空格连接为 MiniSearch token）：
 *  - 逐字全拼：bi ji（可搜 "bi ji" / 前缀 "bi"）
 *  - 全拼连写：biji（可搜 "biji"）
 *  - 首字母连写：bj（可搜 "bj"）
 */
export function titlePinyin(title: string): string {
  const tokens = tokenize(title).filter((t) => /\p{Script=Han}/u.test(t));
  if (tokens.length === 0) return "";

  const parts: string[] = [];
  for (const tok of tokens) {
    const perChar = pinyin(tok, { toneType: "none", type: "array", nonZh: "consecutive" });
    const joined = perChar.join("");
    if (!joined || !/[a-z]/i.test(joined)) continue;
    parts.push(...perChar.map((p: string) => p.toLowerCase()));
    parts.push(joined.toLowerCase());
    const initials = perChar.map((p: string) => p[0]).join("").toLowerCase();
    if (initials.length > 1) parts.push(initials);
  }
  // 整标题粒度：全拼连写与首字母连写（覆盖跨词查询，如 xmgl→项目管理）
  const full = pinyin(title, { toneType: "none", type: "array", nonZh: "consecutive" })
    .filter((s: string) => /^[a-z]{1,6}$/i.test(s));
  if (full.length > 1) {
    parts.push(full.join("").toLowerCase());
    const fullInitials = full.map((p: string) => p[0]).join("").toLowerCase();
    if (fullInitials.length > 1) parts.push(fullInitials);
  }
  return parts.join(" ");
}
