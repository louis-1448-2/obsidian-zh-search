/**
 * 汉搜核心逻辑自测（Node 端，不依赖 Obsidian）：
 * 验证分词、跨词命中、相关度排序、片段生成。
 * 运行：npm test
 */
import { tokenize, tokenizeJoined, configureTokenizing } from "../src/segmenter.ts";
import { ZhSearchIndex } from "../src/indexer.ts";

let failed = 0;
function assert(cond, name) {
  if (cond) console.log("  ✓ " + name);
  else {
    console.error("  ✗ " + name);
    failed++;
  }
}

console.log("[1] 分词");
const tokens = tokenize("笔记管理是知识工作者的核心能力");
assert(tokens.includes("笔记"), "分出「笔记」");
assert(tokens.includes("管理"), "分出「管理」");
assert(!tokens.some((t) => t === "的"), "过滤虚词「的」");
const mixed = tokenize("用Obsidian做笔记NoteTaking");
assert(mixed.includes("Obsidian") || mixed.includes("obsidian"), "英文词保留");
assert(mixed.includes("笔记"), "中英混合下中文成词");

console.log("[2] 跨词命中（原生搜索做不到的场景）");
const idx = new ZhSearchIndex();
await idx.buildAll([
  { path: "a/我的笔记.md", title: "我的笔记", content: "长期积累的笔记与整理方法" },
  { path: "b/项目管理.md", title: "项目管理", content: "项目排期与风险管理实践" },
  { path: "c/无关.md", title: "无关", content: "今天天气不错" },
]);
// 原生子串搜索「笔记管理」找不到「笔记…管理」分开的内容；汉搜分词后应命中
const hits = idx.search("笔记管理");
assert(hits.length >= 1, "查询「笔记管理」命中分词内容");
assert(hits[0].path === "a/我的笔记.md", "相关度排序：最相关排第一");

console.log("[3] 片段与边界");
assert(typeof hits[0].snippet === "string" && hits[0].snippet.length > 0, "生成命中片段");
const empty = idx.search("");
assert(empty.length === 0, "空查询安全返回");

console.log("[4] 增量更新");
idx.update("c/无关.md", "无关", "这里新增了关于检索引擎的讨论");
const hits2 = idx.search("检索引擎");
assert(hits2.length === 1 && hits2[0].path === "c/无关.md", "modify 后立即可搜");
idx.remove("c/无关.md");
const hits3 = idx.search("检索引擎");
assert(hits3.length === 0, "删除后不再命中");

console.log("[5] 拼音搜索（v0.2）");
const idxP = new ZhSearchIndex();
await idxP.buildAll([
  { path: "a/我的笔记.md", title: "我的笔记", content: "笔记内容" },
  { path: "b/项目管理.md", title: "项目管理", content: "项目内容" },
]);
const bj = idxP.search("bj");
assert(bj.length >= 1 && bj.some(h => h.path === "a/我的笔记.md"), "首字母 bj 命中「我的笔记」");
const biji = idxP.search("biji");
assert(biji.length >= 1 && biji.some(h => h.path === "a/我的笔记.md"), "全拼连写 biji 命中");
const xmgl = idxP.search("xmgl");
assert(xmgl.length >= 1 && xmgl.some(h => h.path === "b/项目管理.md"), "首字母 xmgl 命中「项目管理」");
const hanzi = idxP.search("笔记");
assert(hanzi.length >= 1, "中文查询不受影响");

console.log("[6] 模糊音容错（v0.3）");
const idxF = new ZhSearchIndex();
await idxF.buildAll([
  { path: "f/知识管理.md", title: "知识管理", content: "内容" },
  { path: "f/牛奶.md", title: "牛奶", content: "内容" },
]);
const zishi = idxF.search("zishi");
assert(zishi.length >= 1 && zishi.some(h => h.path === "f/知识管理.md"), "平舌 zishi 命中「知识管理」（zh→z）");
const niunai = idxF.search("liunai");
assert(niunai.length >= 1 && niunai.some(h => h.path === "f/牛奶.md"), "l/n 混拼 liunai 命中「牛奶」（n→l）");
const exact = idxF.search("zhishi");
assert(exact.length >= 1 && exact.some(h => h.path === "f/知识管理.md"), "标准拼音 zhishi 仍命中");

console.log("[7] 索引持久化（v0.4）");
const idxA = new ZhSearchIndex();
await idxA.buildAll([
  { path: "a/笔记.md", title: "笔记", content: "长期积累的笔记内容" },
  { path: "b/项目.md", title: "项目", content: "项目排期与风险" },
]);
const dump = idxA.toJSON();
assert(typeof dump === "string" && dump.length > 100, "toJSON 产出非空 JSON");
// round-trip：新实例恢复后查询一致
const idxB = new ZhSearchIndex();
assert(idxB.loadFromJSON(dump) === true, "loadFromJSON 恢复成功");
const rt = idxB.search("笔记管理");
assert(rt.length >= 1 && rt.some(h => h.path === "a/笔记.md"), "恢复后查询命中一致");
assert(idxB.docCount === 2, "恢复后文档数一致（" + idxB.docCount + "）");
assert(JSON.stringify(idxB.indexedPaths().sort()) === JSON.stringify(["a/笔记.md", "b/项目.md"]), "paths 快照正确");
// 坏数据防御
const idxC = new ZhSearchIndex();
assert(idxC.loadFromJSON("{broken json") === false, "坏 JSON 安全返回 false");
assert(idxC.loadFromJSON(JSON.stringify({ v: 999, mini: {}, paths: [] })) === false, "版本不符返回 false");
// 恢复后增量维护仍可用
idxB.setRaw("b/项目.md", "项目排期与风险");
idxB.update("c/新篇.md", "新篇", "新增的检索引擎讨论");
const added = idxB.search("检索引擎");
assert(added.length === 1 && added[0].path === "c/新篇.md", "恢复后增量更新可用");
idxB.remove("a/笔记.md");
const gone = idxB.search("笔记");
assert(gone.every(h => h.path !== "a/笔记.md"), "恢复后删除可用");
// 片段回填后 snippet 生效
idxB.setRaw("c/新篇.md", "新增的检索引擎讨论");
const sn = idxB.search("检索引擎")[0];
assert(sn && sn.snippet.length > 0, "setRaw 回填后片段生效");

console.log("[8] 自定义词典与停用词（v0.5）");
// 基线：未配置词典时，生僻专名被切碎（Intl.Segmenter 实证：心斋 -> 心|斋）
configureTokenizing({});
const base = tokenize("心斋是修行功夫");
assert(!base.includes("心斋"), "默认行为：「心斋」被切碎（基线）");
// 配置词典后合并成整词
configureTokenizing({ dict: ["心斋"] });
const merged = tokenize("心斋是修行功夫");
assert(merged.includes("心斋"), "词典合并：「心斋」成整词");
assert(!merged.includes("心") && !merged.includes("斋"), "合并后不再输出碎 token");
// 端到端：索引与查询同走合并逻辑，词典词可搜
const idxD = new ZhSearchIndex();
await idxD.buildAll([
  { path: "d/修行.md", title: "修行笔记", content: "每天练习心斋法门" },
  { path: "d/无关.md", title: "无关", content: "普通内容" },
]);
const hitD = idxD.search("心斋");
assert(hitD.length >= 1 && hitD[0].path === "d/修行.md", "词典词可搜（索引与查询一致）");
// 自定义停用词
configureTokenizing({ stopwords: ["功夫"] });
const sw = tokenize("修行功夫与心法");
assert(!sw.includes("功夫"), "自定义停用词被过滤");
assert(sw.includes("心法"), "其余词不受影响");
// 词典合并先于停用词过滤：含停用字的词条整词保留
configureTokenizing({ dict: ["的不是"], stopwords: [] });
const pri = tokenize("这的不是问题");
assert(pri.includes("的不是"), "合并先于停用词：含「的」的词条整词保留");
// 恢复默认后行为还原
configureTokenizing({});
const rest = tokenize("心斋是修行功夫");
assert(!rest.includes("心斋"), "恢复默认后行为还原");

console.log(failed === 0 ? "\n全部通过 ✓" : `\n${failed} 项失败 ✗`);
process.exit(failed === 0 ? 0 : 1);
