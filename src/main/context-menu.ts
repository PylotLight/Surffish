import {
  clipboard,
  dialog,
  Menu,
  type BaseWindow,
  type ContextMenuParams,
  type WebContents,
} from "electron";
import {
  buildBrowserContextMenuTemplate,
  normalizeContextMenuParams,
  safeFilename,
  type ReadAloudMenuState,
  type ReadAloudMenuTarget,
} from "./context-menu-template";
import type { SearchEngineId } from "../shared/types";
import {
  clickExtensionMenuItem,
  extensionMenuItems,
} from "./extension-api-host";

interface ContextMenuEvent {
  preventDefault(): void;
}

export interface BrowserContextMenuOptions {
  window: BaseWindow;
  pageActions: boolean;
  offsetX?: number;
  offsetY?: number;
  searchEngine: SearchEngineId;
  openInNewTab: (url: string) => void;
  openInBackgroundTab: (url: string) => void;
  /** Offer "Open Link in Glance" on links (site tabs only). */
  openInGlance?: (url: string) => void;
  /** The page is a PDF in the built-in viewer: offer Save PDF As… and print through the viewer. */
  pdfDocument?: boolean;
  printPage?: () => void;
  /** Offer Edit PDF (the page is a PDF the editor can open). */
  editPdf?: () => void;
  /** The tab is the PDF editor: replace the page actions with Save / Back to Viewer. */
  pdfEditor?: { save: () => void; backToViewer: () => void };
  /** Offer Take Screenshot… (the page is the active tab). */
  takeScreenshot?: () => void;
  /** The page looks like an article (or is in Reader view): offer Reader View. */
  readerView?: () => void;
  /** Offer "Watch This Page for Changes…" (never for private tabs). */
  watchPage?: (mode: "page" | "pick") => void;
  /** Offer the Read Aloud submenu (on in Settings, a web page); `readAloudState` adds Pause/Resume and Stop. */
  readAloud?: (target: ReadAloudMenuTarget, selection?: string) => void;
  readAloudState?: ReadAloudMenuState;
  /** Offer "Add Page/Link to Reading List" (never for private tabs). */
  addToReadingList?: (target: "page" | { url: string; title?: string }) => void;
  translationTarget?: string;
  translatePage?: (target: string) => void;
  translateText?: (text: string, target: string) => void;
}

function runMenuTask(task: Promise<void>): void {
  void task.catch((error: unknown) =>
    console.warn("Could not complete browser menu action:", error),
  );
}

async function savePage(
  contents: WebContents,
  window: BaseWindow,
  pageTitle: string,
): Promise<void> {
  const defaultName = safeFilename(pageTitle, "page").replace(
    /\.(?:html?|mhtml)$/i,
    "",
  );
  const result = await dialog.showSaveDialog(window, {
    title: "Save page",
    defaultPath: `${defaultName}.html`,
    filters: [
      { name: "Web page", extensions: ["html"] },
      { name: "Web archive", extensions: ["mhtml"] },
    ],
  });
  if (result.canceled || !result.filePath) return;
  const saveType = result.filePath.toLowerCase().endsWith(".mhtml")
    ? "MHTML"
    : "HTMLComplete";
  await contents.savePage(result.filePath, saveType);
}

/** A URL "Save Link As…" may download: a web address or a local file. */
function safeSaveUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "file:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

async function saveUrl(
  contents: WebContents,
  window: BaseWindow,
  url: string,
  suggestedFilename: string,
): Promise<void> {
  const safeUrl = safeSaveUrl(url);
  if (!safeUrl) return;
  let fallback = "download";
  try {
    fallback = decodeURIComponent(
      new URL(safeUrl).pathname.split("/").pop() || fallback,
    );
  } catch {
    // Keep a generic filename when the URL path is not valid percent-encoding.
  }
  const result = await dialog.showSaveDialog(window, {
    title: "Save file",
    defaultPath: safeFilename(
      suggestedFilename,
      safeFilename(fallback, "download"),
    ),
  });
  if (result.canceled || !result.filePath) return;

  const browserSession = contents.session;
  const onWillDownload = (
    _event: Electron.Event,
    item: Electron.DownloadItem,
    sourceContents: WebContents,
  ): void => {
    if (sourceContents !== contents || safeSaveUrl(item.getURL()) !== safeUrl)
      return;
    item.setSavePath(result.filePath!);
    clearTimeout(timeout);
    browserSession.removeListener("will-download", onWillDownload);
  };
  const timeout = setTimeout(
    () => browserSession.removeListener("will-download", onWillDownload),
    30_000,
  );
  timeout.unref();
  browserSession.on("will-download", onWillDownload);
  try {
    contents.downloadURL(safeUrl);
  } catch (error) {
    clearTimeout(timeout);
    browserSession.removeListener("will-download", onWillDownload);
    throw error;
  }
}

function pageFilename(pageURL: string): string {
  try {
    return new URL(pageURL).hostname || "page";
  } catch {
    return "page";
  }
}

/**
 * Displays the browser's native right-click menu. Returning false leaves the
 * platform default untouched when there is no useful action for this context.
 */
export function showBrowserContextMenu(
  event: ContextMenuEvent,
  contents: WebContents,
  rawParams: ContextMenuParams,
  options: BrowserContextMenuOptions,
): boolean {
  if (options.window.isDestroyed() || contents.isDestroyed()) return false;
  const params = normalizeContextMenuParams(rawParams) as ContextMenuParams;

  // chrome.contextMenus entries registered by extensions, filtered to the right-clicked context.
  const extensionItems = extensionMenuItems()
    .filter((item) =>
      item.contexts.some((context) => {
        switch (context) {
          case "all":
            return true;
          case "selection":
            return Boolean(params.selectionText?.trim());
          case "link":
            return Boolean(params.linkURL);
          case "image":
            return Boolean(params.srcURL) && params.mediaType === "image";
          case "video":
          case "audio":
            return params.mediaType === context;
          case "editable":
            return Boolean(params.isEditable);
          case "page":
            return !params.isEditable;
          default:
            return false;
        }
      }),
    )
    .map((item) => ({
      label: item.title || item.id,
      enabled: item.enabled !== false,
      click: () =>
        clickExtensionMenuItem(item, {
          menuItemId: item.id,
          ...(params.selectionText
            ? { selectionText: params.selectionText }
            : {}),
          ...(params.linkURL ? { linkUrl: params.linkURL } : {}),
          ...(params.pageURL ? { pageUrl: params.pageURL } : {}),
          editable: Boolean(params.isEditable),
        }),
    }));

  const items = buildBrowserContextMenuTemplate(
    params,
    {
      pageActions: options.pageActions,
      searchEngine: options.searchEngine,
      pdfDocument: options.pdfDocument,
      hasPrintPage: Boolean(options.printPage),
      hasEditPdf: Boolean(options.editPdf),
      pdfEditor: Boolean(options.pdfEditor),
      hasScreenshot: Boolean(options.takeScreenshot),
      hasReaderView: Boolean(options.readerView),
      canWatchPage: Boolean(options.watchPage),
      canReadAloud: Boolean(options.readAloud),
      readAloudState: options.readAloudState ?? "idle",
      canAddToReadingList: Boolean(options.addToReadingList),
      canOpenInGlance: Boolean(options.openInGlance),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      translationTarget: options.translationTarget,
      extensionItems,
    },
    {
      undo: () => contents.undo(),
      redo: () => contents.redo(),
      cut: () => contents.cut(),
      copy: () => contents.copy(),
      paste: () => contents.paste(),
      pasteAndMatchStyle: () => contents.pasteAndMatchStyle(),
      selectAll: () => contents.selectAll(),
      replaceMisspelling: (word) => contents.replaceMisspelling(word),
      addToDictionary: (word) => {
        contents.session.addWordToSpellCheckerDictionary(word);
      },
      writeClipboard: (text) => clipboard.writeText(text),
      copyImageAt: (x, y) => contents.copyImageAt(x, y),
      openInNewTab: options.openInNewTab,
      openInBackgroundTab: options.openInBackgroundTab,
      openInGlance: options.openInGlance,
      saveUrl: (url, suggestedFilename) =>
        runMenuTask(saveUrl(contents, options.window, url, suggestedFilename)),
      savePage: () =>
        runMenuTask(
          savePage(contents, options.window, pageFilename(params.pageURL)),
        ),
      goBack: () => contents.navigationHistory.goBack(),
      goForward: () => contents.navigationHistory.goForward(),
      reload: () => contents.reload(),
      print: () => (options.printPage ? options.printPage() : contents.print()),
      inspect: (x, y) => contents.inspectElement(x, y),
      editPdf: options.editPdf,
      savePdfEditor: options.pdfEditor?.save,
      backToViewer: options.pdfEditor?.backToViewer,
      takeScreenshot: options.takeScreenshot,
      readerView: options.readerView,
      watchPage: options.watchPage,
      readAloud: options.readAloud,
      addToReadingList: options.addToReadingList,
      translatePage: options.translatePage,
      translateText: options.translateText,
    },
  );
  if (items.length === 0) return false;

  const menu = Menu.buildFromTemplate(items);
  event.preventDefault();
  menu.popup({
    window: options.window,
    x: Math.max(0, Math.round(params.x + (options.offsetX ?? 0))),
    y: Math.max(0, Math.round(params.y + (options.offsetY ?? 0))),
  });
  return true;
}
