import { Notice, Plugin, TFolder, normalizePath } from "obsidian";
import { DEFAULT_SETTINGS, SPEN_EXTENSION, VIEW_TYPE_SPEN } from "./constants";
import { SpenSettingTab } from "./settings";
import { createNewDocument, serializeDocument } from "./storage";
import type { PageTemplate, ScrollMode, SpenSettings } from "./types";
import { SpenNoteView } from "./view";

export default class SpenNotesPlugin extends Plugin {
  settings: SpenSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(
      VIEW_TYPE_SPEN,
      (leaf) =>
        new SpenNoteView(leaf, {
          getSettings: () => this.settings,
          saveSettings: () => this.saveSettings(),
        })
    );

    this.registerExtensions([SPEN_EXTENSION], VIEW_TYPE_SPEN);

    // One-tap ribbon icon (great on Galaxy Tab S10 Lite!)
    this.addRibbonIcon("pen-tool", "New S Pen note", () => {
      void this.createNewNote();
    });

    // File explorer context menu: "New S Pen note" inside any folder
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        const folder = file instanceof TFolder ? file.path : file.parent?.path || "";
        menu.addItem((item) =>
          item
            .setTitle("New S Pen note")
            .setIcon("pen-tool")
            .onClick(() => {
              void this.createNewNote({ folder });
            })
        );
      })
    );

    // Command palette entries
    this.addCommand({
      id: "create-spen-note",
      name: "Create new S Pen note",
      callback: () => void this.createNewNote(),
    });

    this.addCommand({
      id: "create-spen-note-ruled",
      name: "Create new ruled S Pen note",
      callback: () => void this.createNewNote({ template: "ruled-medium" }),
    });

    this.addCommand({
      id: "create-spen-note-infinite",
      name: "Create new infinite canvas S Pen note",
      callback: () => void this.createNewNote({ scrollMode: "infinite" }),
    });

    this.addCommand({
      id: "create-spen-note-dark",
      name: "Create new dark paper S Pen note",
      callback: () =>
        void this.createNewNote({ bgColor: "#1E1F22", template: "dotted" }),
    });

    this.addCommand({
      id: "export-spen-pdf",
      name: "Export current S Pen note as PDF",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(SpenNoteView);
        if (!view) return false;
        if (!checking) void view.exportAllPagesPdf();
        return true;
      },
    });

    this.addCommand({
      id: "export-spen-png",
      name: "Export current S Pen page as PNG",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(SpenNoteView);
        if (!view) return false;
        if (!checking) void view.exportCurrentPagePng();
        return true;
      },
    });

    this.addSettingTab(new SpenSettingTab(this.app, this));
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<SpenSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(saved || {}),
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async createNewNote(opts?: {
    folder?: string;
    template?: PageTemplate;
    bgColor?: string;
    scrollMode?: ScrollMode;
  }): Promise<void> {
    const targetFolder = normalizePath(
      opts?.folder !== undefined ? opts.folder : this.settings.defaultFolder || "S Pen Notes"
    );

    if (targetFolder && targetFolder !== "/" && targetFolder !== ".") {
      const exists = this.app.vault.getAbstractFileByPath(targetFolder);
      if (!exists) {
        try {
          await this.app.vault.createFolder(targetFolder);
        } catch {
          // folder may already exist
        }
      }
    }

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const baseName = `Note ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
      now.getHours()
    )}.${pad(now.getMinutes())}`;

    const prefix = targetFolder && targetFolder !== "/" && targetFolder !== "." ? `${targetFolder}/` : "";
    let filePath = `${prefix}${baseName}.${SPEN_EXTENSION}`;
    let counter = 1;
    while (this.app.vault.getAbstractFileByPath(filePath)) {
      filePath = `${prefix}${baseName} (${counter++}).${SPEN_EXTENSION}`;
    }

    const title = filePath.split("/").pop()!.replace(/\.spen$/i, "");
    const doc = createNewDocument(title, {
      defaultPagePreset: this.settings.defaultPagePreset,
      defaultScrollMode: opts?.scrollMode ?? this.settings.defaultScrollMode,
      defaultTemplate: opts?.template ?? this.settings.defaultTemplate,
      defaultBgColor: opts?.bgColor ?? this.settings.defaultBgColor,
    });

    try {
      const file = await this.app.vault.create(filePath, serializeDocument(doc));
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(file);
    } catch (err) {
      new Notice(`Failed to create S Pen note: ${(err as Error).message}`);
    }
  }
}
