/**
 * Chrome-style sizing for extension action popups. The page reports raw layout numbers (see
 * MEASURE_POPUP_SCRIPT in main/web-store-extensions); the arithmetic lives here so it can be tested
 * against a fake DOM without booting Electron.
 */

export const EXTENSION_POPUP_MIN = { width: 25, height: 25 };
export const EXTENSION_POPUP_MAX = { width: 800, height: 600 };

function number(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Width shrink-wraps the body (temporarily `display: inline-block` when it fills the viewport).
 * Height follows the body's laid-out box, never the html element: html always fills the viewport,
 * so including its height ratchets the popup to its initial size and leaves a tall empty shell
 * around short, `height: max-content` popups such as Yomitan's.
 */
export function extensionPopupSize(value: unknown): {
  width: number;
  height: number;
} {
  const layout =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const viewportWidth = number(layout.viewportWidth, 800);
  const htmlWidth = number(layout.htmlWidth, viewportWidth);
  const htmlHeight = number(layout.htmlHeight, 600);
  const bodyWidth = number(layout.bodyWidth, 0);
  const bodyBottom = number(layout.bodyBottom, 0);
  const shrinkWrapped = number(layout.shrinkWrappedBodyWidth, NaN);
  const marginX = number(layout.marginX, 0);
  const marginBottom = number(layout.marginBottom, 0);

  let width = htmlWidth;
  if (width >= viewportWidth - 1 && bodyWidth > 0) {
    const natural = bodyWidth + marginX;
    width =
      natural < viewportWidth - 1
        ? natural
        : (Number.isFinite(shrinkWrapped) ? shrinkWrapped : bodyWidth) +
          marginX;
  }
  const height = bodyBottom > 0 ? bodyBottom + marginBottom : htmlHeight;
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

export function clampExtensionPopupSize(value: unknown): {
  width: number;
  height: number;
} {
  const size = extensionPopupSize(value);
  const clamp = (n: number, min: number, max: number): number =>
    Math.round(Math.min(max, Math.max(min, n)));
  return {
    width: clamp(
      size.width,
      EXTENSION_POPUP_MIN.width,
      EXTENSION_POPUP_MAX.width,
    ),
    height: clamp(
      size.height,
      EXTENSION_POPUP_MIN.height,
      EXTENSION_POPUP_MAX.height,
    ),
  };
}
