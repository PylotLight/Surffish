import AppKit
import WebKit

// Rasterize only explicitly declared icons inside WebKit. No native HTTP
// client, cookie export, cross-origin icon service or persisted browsing data.
@MainActor
enum SiteIcon {
    private static let script = """
    const link = document.querySelector('link[rel~="icon" i]');
    if (!link) return null;
    const url = new URL(link.href, document.baseURI);
    const inline = url.protocol === 'data:' && url.href.startsWith('data:image/') && url.href.length <= 32768;
    const local = (url.protocol === 'https:' || url.protocol === 'http:') &&
        url.origin === location.origin && !url.username && !url.password;
    if (!inline && !local) return null;
    let objectURL;
    try {
        if (local) {
            const response = await fetch(url, {
                mode: 'same-origin', credentials: 'omit', redirect: 'error',
                referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(2000)
            });
            const length = Number(response.headers.get('Content-Length'));
            if (!response.ok || !(length > 0 && length <= 262144) ||
                response.headers.has('Content-Encoding')) return null;
            const blob = await response.blob();
            if (blob.size > 262144 || !blob.type.startsWith('image/')) return null;
            objectURL = URL.createObjectURL(blob);
        }
        const image = new Image();
        image.src = objectURL || url.href;
        const ready = await Promise.race([
            image.decode().then(() => true, () => false),
            new Promise(resolve => setTimeout(() => resolve(false), 2000))
        ]);
        if (!ready) return null;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.drawImage(image, 0, 0, 32, 32);
        return canvas.toDataURL('image/png');
    } finally {
        if (objectURL) URL.revokeObjectURL(objectURL);
    }
    """

    static func read(_ page: WKWebView, completion: @escaping @MainActor (NSImage?) -> Void) {
        page.callAsyncJavaScript(script, arguments: [:], in: nil, in: .defaultClient) { result in
            let prefix = "data:image/png;base64,"
            guard case .success(let value) = result,
                  let text = value as? String, text.hasPrefix(prefix), text.utf8.count < 16384,
                  let data = Data(base64Encoded: String(text.dropFirst(prefix.count))),
                  let image = NSImage(data: data) else {
                completion(nil)
                return
            }
            image.size = NSSize(width: 15, height: 15)
            completion(image)
        }
    }
}
