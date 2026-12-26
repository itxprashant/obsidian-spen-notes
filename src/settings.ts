import { App, PluginSettingTab, Setting } from "obsidian";
import { PAGE_PRESETS, PAGE_TEMPLATES, PAPER_COLORS, PEN_META } from "./constants";
import type { PageTemplate, PenType, ScrollMode, SpenSettings } from "./types";

export interface SpenSettingsOwner {
  settings: SpenSettings;
  saveSettings: () => Promise<void>;
}

export class SpenSettingTab extends PluginSettingTab {
  private plugin: SpenSettingsOwner & { app: App };

  constructor(app: App, plugin: SpenSettingsOwner & any) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "S Pen Notes" });

    new Setting(containerEl)
      .setName("Default notes folder")
      .setDesc("Vault folder where new S Pen notes are created.")
      .addText((t) =>
        t
          .setPlaceholder("S Pen Notes")
          .setValue(this.plugin.settings.defaultFolder)
          .onChange(async (v) => {
            this.plugin.settings.defaultFolder = v.trim() || "S Pen Notes";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default page size")
      .addDropdown((d) => {
        for (const [k, v] of Object.entries(PAGE_PRESETS)) {
          d.addOption(k, v.label);
        }
        d.setValue(this.plugin.settings.defaultPagePreset).onChange(async (v) => {
          this.plugin.settings.defaultPagePreset = v as SpenSettings["defaultPagePreset"];
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Default scrolling mode")
      .addDropdown((d) =>
        d
          .addOption("pages", "Individual pages")
          .addOption("infinite", "Infinite vertical canvas")
          .setValue(this.plugin.settings.defaultScrollMode)
          .onChange(async (v) => {
            this.plugin.settings.defaultScrollMode = v as ScrollMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default template")
      .addDropdown((d) => {
        for (const tpl of PAGE_TEMPLATES) {
          d.addOption(tpl.id, tpl.label);
        }
        d.setValue(this.plugin.settings.defaultTemplate).onChange(async (v) => {
          this.plugin.settings.defaultTemplate = v as PageTemplate;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Default paper color")
      .addDropdown((d) => {
        for (const pc of PAPER_COLORS) {
          d.addOption(pc.hex, pc.label);
        }
        d.setValue(this.plugin.settings.defaultBgColor).onChange(async (v) => {
          this.plugin.settings.defaultBgColor = v;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Default pen style")
      .addDropdown((d) => {
        for (const [k, meta] of Object.entries(PEN_META)) {
          d.addOption(k, meta.label);
        }
        d.setValue(this.plugin.settings.defaultPenType).onChange(async (v) => {
          this.plugin.settings.defaultPenType = v as PenType;
          await this.plugin.saveSettings();
        });
      });

    containerEl.createEl("h3", { text: "S Pen & Gestures" });

    new Setting(containerEl)
      .setName("S Pen side button action")
      .setDesc("Action while pressing the S Pen barrel button.")
      .addDropdown((d) =>
        d
          .addOption("eraser", "Temporary eraser")
          .addOption("lasso", "Temporary lasso select")
          .addOption("none", "Disabled")
          .setValue(this.plugin.settings.spenButtonAction)
          .onChange(async (v) => {
            this.plugin.settings.spenButtonAction = v as SpenSettings["spenButtonAction"];
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Finger drawing")
      .setDesc("When off, only S Pen draws and single finger scrolls/pans smoothly.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.fingerDrawingDefault).onChange(async (v) => {
          this.plugin.settings.fingerDrawingDefault = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Hold to snap shapes")
      .setDesc("Pause at the end of a stroke to snap lines, circles, rectangles, and triangles.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.snapToShape).onChange(async (v) => {
          this.plugin.settings.snapToShape = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Adjust colors in dark mode")
      .setDesc("Automatically adapts white paper & dark ink when Obsidian uses dark theme.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.darkModeAdapt).onChange(async (v) => {
          this.plugin.settings.darkModeAdapt = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Show S Pen hover cursor")
      .setDesc("Shows live color & thickness preview under the hovering S Pen tip.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showHoverCursor).onChange(async (v) => {
          this.plugin.settings.showHoverCursor = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Two-finger tap to undo")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.twoFingerUndo).onChange(async (v) => {
          this.plugin.settings.twoFingerUndo = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Three-finger tap to redo")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.threeFingerRedo).onChange(async (v) => {
          this.plugin.settings.threeFingerRedo = v;
          await this.plugin.saveSettings();
        })
      );
  }
}
