/**
 * 中文分词：基于 Intl.Segmenter（Chromium/Node 内置，零依赖）。
 * 中英混合文本统一处理：中文按词切分，英文/数字按词切分，过滤标点与空白。
 * v0.5：支持自定义词典（token 流贪心合并，保护专有名词）与自定义停用词。
 */

const zhSegmenter = new Intl.Segmenter("zh-Hans", { granularity: "word" });

/** 常见中文虚词/停用词：索引价值低且干扰相关度 */
const BUILTIN_STOPWORDS = new Set([
  "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一",
  "一个", "上", "也", "很", "到", "说", "要", "去", "你", "会", "着",
  "没有", "看", "好", "自己", "这", "那", "他", "她", "它", "们", "么",
  "什么", "与", "及", "或", "而", "被", "把", "让", "从", "对", "为",
]);

/** 用户配置（configureTokenizing 注入；未配置时即默认行为） */
let customStopwordSet = new Set<string>();
let customDictSet = new Set<string>();
let customDictMaxLen = 0;

/** 词典/停用词上限：防异常配置拖垮性能 */
export const DICT_LIMITS = { maxEntries: 200, maxWordLen: 20 };

/**
 * 注入用户自定义词典与停用词（设置变更或启动时调用）。
 * 词条规范化：去空白、去重、截断到上限。传空数组即恢复默认行为。
 */
export function configureTokenizing(opts: { dict?: string[]; stopwords?: string[] }): void {
  const dict = (opts.dict ?? [])
    .map((w) => w.replace(/\s+/g, ""))
    .filter((w) => w.length > 0 && w.length <= DICT_LIMITS.maxWordLen)
    .slice(0, DICT_LIMITS.maxEntries);
  customDictSet = new Set(dict);
  customDictMaxLen = dict.reduce((m, w) => Math.max(m, w.length), 0);

  const sw = (opts.stopwords ?? [])
    .map((w) => w.replace(/\s+/g, ""))
    .filter(Boolean)
    .slice(0, DICT_LIMITS.maxEntries);
  customStopwordSet = new Set(sw);
}

/** 判断一个 token 是否值得进索引（过滤标点、空白、单字符非CJK噪音） */
function isUseful(seg: string): boolean {
  if (!seg) return false;
  // 纯标点/空白
  if (/^[\s\p{P}\p{S}]+$/u.test(seg)) return false;
  // 单个英文字母/数字噪音太大（除非是 CJK 单字，CJK 单字有意义）
  if (seg.length === 1 && !/\p{Script=Han}/u.test(seg)) return false;
  return true;
}

/** 词典合并：把 token 流中可拼接成自定义词条的连续 token 合并（贪心最长匹配） */
function mergeByDict(tokens: string[]): string[] {
  if (customDictSet.size === 0) return tokens;
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    let matchedLen = 0; // 命中词条的 token 数（贪心取最长）
    let buf = "";
    for (let j = i; j < tokens.length; j++) {
      buf += tokens[j];
      if (buf.length > customDictMaxLen) break;
      if (customDictSet.has(buf)) matchedLen = j - i + 1;
    }
    if (matchedLen > 0) {
      out.push(tokens.slice(i, i + matchedLen).join(""));
      i += matchedLen;
    } else {
      out.push(tokens[i]);
      i++;
    }
  }
  return out;
}

/** 把任意中英混合文本切成 token 数组 */
export function tokenize(text: string): string[] {
  const raw: string[] = [];
  for (const { segment, isWordLike } of zhSegmenter.segment(text)) {
    if (!isWordLike) continue;
    if (!isUseful(segment)) continue;
    raw.push(segment);
  }
  // 先词典合并（保护含停用字的词条），后停用词过滤
  const merged = mergeByDict(raw);
  const tokens: string[] = [];
  for (const seg of merged) {
    if (BUILTIN_STOPWORDS.has(seg) || customStopwordSet.has(seg)) continue;
    tokens.push(seg);
    // 英文词附加小写形式，使查询大小写不敏感
    if (/[A-Za-z]/.test(seg) && seg !== seg.toLowerCase()) {
      tokens.push(seg.toLowerCase());
    }
  }
  return tokens;
}

/** 把文本切成空格连接的字符串（MiniSearch 默认按空白分词） */
export function tokenizeJoined(text: string): string {
  return tokenize(text).join(" ");
}
