import { App, PluginSettingTab, Setting, debounce } from "obsidian";
import type ZhSearchPlugin from "./main.ts";

export class ZhSearchSettingTab extends PluginSettingTab {
  plugin: ZhSearchPlugin;
  // 词典/停用词输入防抖重建（token 流变化需全量重建才对存量文档生效）
  private debouncedRebuild = debounce(() => void this.plugin.rebuildIndex(true), 1500, true);

  constructor(app: App, plugin: ZhSearchPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("结果数量上限")
      .setDesc("每次搜索最多返回的结果条数")
      .addText((t) =>
        t.setValue(String(this.plugin.settings.maxResults)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (!Number.isNaN(n) && n > 0 && n <= 100) {
            this.plugin.settings.maxResults = n;
            await this.plugin.saveSettings();
          }
        })
      );

    new Setting(containerEl)
      .setName("排除目录")
      .setDesc("逗号分隔，这些目录下的笔记不进索引（如：归档, 附件）")
      .addText((t) =>
        t.setValue(this.plugin.settings.excludeFolders.join(",")).onChange(async (v) => {
          this.plugin.settings.excludeFolders = v
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("自定义词典")
      .setDesc("每行一个词条，保护专有名词不被切碎（如：心斋、PKMer）。修改后自动重建索引。")
      .addTextArea((t) => {
        t.setValue(this.plugin.settings.customDict.join("\n"))
          .onChange(async (v) => {
            this.plugin.settings.customDict = v.split("\n").map((s) => s.trim()).filter(Boolean);
            this.plugin.applyTokenConfig();
            await this.plugin.saveSettings();
            this.debouncedRebuild();
          });
        t.inputEl.rows = 5;
        t.inputEl.cols = 40;
      });

    new Setting(containerEl)
      .setName("自定义停用词")
      .setDesc("每行一个，这些词不进索引、不参与搜索（在默认虚词表之外追加）。修改后自动重建索引。")
      .addTextArea((t) => {
        t.setValue(this.plugin.settings.customStopwords.join("\n"))
          .onChange(async (v) => {
            this.plugin.settings.customStopwords = v.split("\n").map((s) => s.trim()).filter(Boolean);
            this.plugin.applyTokenConfig();
            await this.plugin.saveSettings();
            this.debouncedRebuild();
          });
        t.inputEl.rows = 5;
        t.inputEl.cols = 40;
      });

    new Setting(containerEl)
      .setName("重建索引")
      .setDesc(`当前索引 ${this.plugin.index.docCount} 篇。修改排除目录后需重建。`)
      .addButton((b) =>
        b.setButtonText("重建").onClick(async () => {
          await this.plugin.rebuildIndex(true);
        })
      );
  }
}
