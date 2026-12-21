import { Notice, Plugin, TFile, TAbstractFile, debounce } from "obsidian";
import { ZhSearchIndex } from "./indexer.ts";
import { SearchModal } from "./modal.ts";
import { ZhSearchSettingTab } from "./settings.ts";
import { configureTokenizing } from "./segmenter.ts";

interface ZhSearchSettings {
  maxResults: number;
  excludeFolders: string[];
  customDict: string[];      // 自定义词典：每行一个词条，保护专有名词不被切碎
  customStopwords: string[]; // 自定义停用词：每行一个，不进索引
}

const DEFAULT_SETTINGS: ZhSearchSettings = {
  maxResults: 20,
  excludeFolders: [],
  customDict: [],
  customStopwords: [],
};

/** 持久化索引文件（vault 根相对路径，随插件目录存在/删除） */
const INDEX_FILE = ".obsidian/plugins/zh-search/search-index.json";

export default class ZhSearchPlugin extends Plugin {
  settings: ZhSearchSettings = DEFAULT_SETTINGS;
  index = new ZhSearchIndex();
  private debouncedPersist?: () => void;

  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: "search-notes",
      name: "全文搜索",
      callback: () => {
        new SearchModal(this.app, this).open();
      },
    });

    this.addSettingTab(new ZhSearchSettingTab(this.app, this));

    // 启动：优先加载持久化索引（秒开），失败退回全量重建
    this.debouncedPersist = debounce(() => void this.persistIndex(), 5000, true);
    this.app.workspace.onLayoutReady(() => {
      void this.startupIndex();
    });

    // 文件事件增量维护（debounce 单独存成员，避免 on() 重载类型问题）
    const debouncedIndex = debounce((file: TFile) => this.indexFile(file), 800, true);
    this.registerEvent(
      this.app.vault.on("modify", (file: TAbstractFile) => {
        if (file instanceof TFile) void debouncedIndex(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("create", (file: TAbstractFile) => {
        if (file instanceof TFile && file.extension === "md") void this.indexFile(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file: TAbstractFile, oldPath: string) => {
        this.index.remove(oldPath);
        if (file instanceof TFile && file.extension === "md") void this.indexFile(file);
        this.debouncedPersist?.();
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file: TAbstractFile) => {
        this.index.remove(file.path);
        this.debouncedPersist?.();
      })
    );
  }

  onunload() {
    // 尽力持久化（Obsidian 不等待异步，防抖期间的变化由下次启动差异修复兜底）
    void this.persistIndex();
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.applyTokenConfig();
  }

  /** 把词典/停用词注入分词器（启动与设置变更时调用；变更后需重建索引才对存量生效） */
  applyTokenConfig(): void {
    configureTokenizing({
      dict: this.settings.customDict,
      stopwords: this.settings.customStopwords,
    });
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  /** 启动流程：持久化加载成功→差异修复+后台回填；失败→全量重建 */
  private async startupIndex(): Promise<void> {
    const loaded = await this.loadPersistedIndex();
    if (!loaded) {
      await this.rebuildIndex(false);
    }
    this.debouncedPersist?.();
  }

  /** 读取持久化索引并做差异修复（新增补索引、删除移除）；返回是否可用 */
  private async loadPersistedIndex(): Promise<boolean> {
    try {
      const json = await this.app.vault.adapter.read(INDEX_FILE);
      if (!this.index.loadFromJSON(json)) return false;

      const files = this.app.vault.getMarkdownFiles().filter((f) => this.shouldIndex(f));
      const inVault = new Set(files.map((f) => f.path));
      const indexed = new Set(this.index.indexedPaths());

      // 索引里有但 vault 没有（离线删除/同步变化）→ 移除
      for (const p of indexed) {
        if (!inVault.has(p)) this.index.remove(p);
      }
      // vault 有但索引没有 → 补索引
      for (const f of files) {
        if (!indexed.has(f.path)) void this.indexFile(f);
      }

      console.info(`汉搜：从持久化索引恢复 ${this.index.docCount} 篇，跳过全量重建`);
      // 后台回填原文缓存（片段预览用），期间搜索功能不受影响
      void this.hydrateRawCache(files.filter((f) => indexed.has(f.path)));
      return true;
    } catch {
      return false; // 无文件或解析失败 → 全量重建
    }
  }

  /** 后台回填原文缓存：持久化加载后 rawCache 为空，按需补齐供 snippet 展示 */
  private async hydrateRawCache(files: TFile[]): Promise<void> {
    const BATCH = 100;
    for (let i = 0; i < files.length; i += BATCH) {
      for (const f of files.slice(i, i + BATCH)) {
        try {
          this.index.setRaw(f.path, await this.app.vault.cachedRead(f));
        } catch {
          /* 读不了的跳过，片段显示为空 */
        }
      }
      await new Promise((r) => globalThis.setTimeout(r, 0)); // 让出主线程
    }
  }

  /** 索引写盘（防抖调用；构建中跳过防半成品） */
  private async persistIndex(): Promise<void> {
    try {
      if (this.index.building) return;
      const json = this.index.toJSON();
      if (!json) return;
      await this.app.vault.adapter.write(INDEX_FILE, json);
    } catch (e) {
      console.warn("汉搜：索引持久化失败", e);
    }
  }

  private shouldIndex(file: TFile): boolean {
    if (file.extension !== "md") return false;
    return !this.settings.excludeFolders.some((folder) =>
      file.path.startsWith(folder + "/")
    );
  }

  private async indexFile(file: TFile): Promise<void> {
    if (!this.shouldIndex(file)) return;
    try {
      const content = await this.app.vault.cachedRead(file);
      const title = file.basename;
      this.index.update(file.path, title, content);
      this.debouncedPersist?.();
    } catch (e) {
      console.warn("汉搜：索引失败", file.path, e);
    }
  }

  async rebuildIndex(notify: boolean): Promise<void> {
    const files = this.app.vault.getMarkdownFiles().filter((f) => this.shouldIndex(f));
    const total = files.length;
    let notice: Notice | null = null;
    if (notify) notice = new Notice(`汉搜：正在建立索引（0/${total}）…`, 0);

    const contents: { path: string; title: string; content: string }[] = [];
    for (const f of files) {
      try {
        contents.push({
          path: f.path,
          title: f.basename,
          content: await this.app.vault.cachedRead(f),
        });
      } catch {
        /* 跳过读不了的文件 */
      }
    }

    await this.index.buildAll(contents, (done, t) => {
      if (notice && t > 300) {
        notice.setMessage(`汉搜：正在建立索引（${done}/${t}）…`);
      }
    });

    if (notice) notice.hide();
    const msg = `汉搜：索引完成，共 ${this.index.docCount} 篇`;
    if (notify) new Notice(msg);
    else console.info(msg);
    this.debouncedPersist?.();
  }
}
