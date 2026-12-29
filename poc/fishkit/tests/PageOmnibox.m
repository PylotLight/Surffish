// Headless PageHost omnibox probe: drives the real address field through
// inline full-URL completion, arrow-key preview, dismissal and editing so the
// bar always shows the URL of the highlighted suggestion as editable text.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include "mac/ui_types.h"

uint32_t fish_attach(uint64_t host);
void fish_detach(uint64_t host);
void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t count,
                 uint32_t i0, uint32_t i1, uint32_t i2, uint32_t i3,
                 uint32_t i4, uint32_t i5, uint32_t i6, uint32_t i7,
                 uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                 const uint64_t *excs, uint64_t exc_count,
                 uint32_t split, uint32_t companion);
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);

@interface NSObject (FishOmniboxProbe)
- (BOOL)control:(NSControl *)control textView:(NSTextView *)textView doCommandBySelector:(SEL)commandSelector;
- (void)controlTextDidChange:(NSNotification *)note;
@end

static NSWindow *probeWindow;

void *blood_mac_nswindow(uint64_t host) {
    (void)host;
    return (__bridge void *)probeWindow;
}

uint64_t blood_ui_set_glass(uint64_t host, const GlassKnobs *knobs, uint64_t count) {
    (void)host;
    (void)knobs;
    (void)count;
    return 0;
}

uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b) {
    (void)host; (void)kind; (void)mods; (void)a; (void)b;
    return 0;
}

static void layout(uint32_t a, uint32_t b, uint32_t selected) {
    uint32_t count = a == 0 ? (b == 0 ? 0 : 1) : (b == 0 ? 1 : 2);
    fish_layout(1, 58, 8, count, a, b, 0, 0, 0, 0, 0, 0, selected, 0, 0, 1, 0, 0, 0, 0);
}

#define CHECK(expr, code)                     \
    do {                                     \
        if (!(expr)) {                       \
            printf("failed %d at %s\n", (code), #expr); \
            return code;                     \
        }                                    \
    } while (0)

static BOOL rowShowsText(NSButton *row, NSString *text) {
    for (NSView *view in row.subviews) {
        if ([view isKindOfClass:NSTextField.class] &&
            [((NSTextField *)view).stringValue isEqualToString:text]) {
            return YES;
        }
    }
    return NO;
}

static NSString *rowText(NSButton *row) {
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    for (NSView *view in row.subviews) {
        if ([view isKindOfClass:NSTextField.class]) {
            [parts addObject:((NSTextField *)view).stringValue ?: @""];
        }
    }
    return [parts componentsJoinedByString:@" | "];
}

static void enterText(NSTextView *editor, NSString *text) {
    editor.string = @"";
    editor.selectedRange = NSMakeRange(0, 0);
    [editor insertText:text replacementRange:NSMakeRange(0, 0)];
}

static BOOL saveViewPNG(NSView *view, NSString *path) {
    if (!view || view.bounds.size.width < 2 || view.bounds.size.height < 2) return NO;
    NSBitmapImageRep *rep = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
    if (!rep) return NO;
    [view cacheDisplayInRect:view.bounds toBitmapImageRep:rep];
    NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return [png writeToFile:path atomically:YES];
}

int main(int argc, char **argv) {
    @autoreleasepool {
        NSString *support = [NSTemporaryDirectory()
            stringByAppendingPathComponent:[NSString stringWithFormat:@"surffish-omnibox-%d", getpid()]];
        NSFileManager *fm = NSFileManager.defaultManager;
        [fm removeItemAtPath:support error:nil];
        [fm createDirectoryAtPath:support withIntermediateDirectories:YES attributes:nil error:nil];
        NSString *library = @"{\"bookmarks\":[{\"url\":\"https://github.com/PylotLight/Surffish\",\"title\":\"PylotLight/Surffish\"}]}";
        NSString *history = @"{\"entries\":[{\"url\":\"https://github.com/PylotLight/Surffish/issues\",\"title\":\"Issues · PylotLight/Surffish\"},{\"url\":\"https://example.com/surffish-guide\",\"title\":\"Surffish guide\"}]}";
        [library writeToFile:[support stringByAppendingPathComponent:@"library.json"]
                  atomically:YES encoding:NSUTF8StringEncoding error:nil];
        [history writeToFile:[support stringByAppendingPathComponent:@"history.json"]
                  atomically:YES encoding:NSUTF8StringEncoding error:nil];
        setenv("FISHKIT_SUPPORT_DIR", support.UTF8String, 1);
        NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
        [defaults removeObjectForKey:@"fishkit.history.ephemeral"];
        [defaults removeObjectForKey:@"fishkit.history.persistent"];

        NSApplication *app = [NSApplication sharedApplication];
        app.activationPolicy = NSApplicationActivationPolicyProhibited;
        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(-10000, -10000, 800, 480)
                                                  styleMask:NSWindowStyleMaskBorderless
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        probeWindow.alphaValue = 0.0;
        probeWindow.ignoresMouseEvents = YES;
        [probeWindow orderBack:nil];
        CHECK(fish_attach(1) == 1, 1);
        layout(11, 0, 11);
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 2);
        id owner = page.navigationDelegate;
        CHECK(owner != nil, 3);
        [probeWindow.contentView layoutSubtreeIfNeeded];
        NSTextField *address = [owner valueForKey:@"address"];
        CHECK(address != nil, 4);
        [probeWindow makeFirstResponder:address];
        NSTextView *editor = (NSTextView *)address.currentEditor;
        CHECK(editor != nil, 5);

        // Typing "git" inline-completes the top bookmark's full URL (scheme
        // stripped so the typed prefix stays) with the completed part selected.
        enterText(editor, @"git");
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish"], 6);
        CHECK(editor.selectedRange.location == 3 && editor.selectedRange.length == 27, 7);
        NSArray<NSDictionary<NSString *, id> *> *suggestions = [owner valueForKey:@"suggestions"];
        CHECK(suggestions.count >= 2, 8);
        CHECK([suggestions[0][@"url"] isEqualToString:@"https://github.com/PylotLight/Surffish"], 9);
        NSArray<NSButton *> *rows = [owner valueForKey:@"suggestRowButtons"];
        CHECK(rows.count == suggestions.count, 10);
        CHECK(rowShowsText(rows[0], @"https://github.com/PylotLight/Surffish"), 11);
        CHECK(rowShowsText(rows[0], @"PylotLight/Surffish"), 12);
        printf("omnibox inline: bar=%s sel=%lu,%lu row=[%s]\n",
               address.stringValue.UTF8String,
               (unsigned long)editor.selectedRange.location,
               (unsigned long)editor.selectedRange.length,
               rowText(rows[0]).UTF8String);
        NSPopover *popover = [owner valueForKey:@"suggestPopover"];
        printf("omnibox popover shown=%d\n", popover.isShown ? 1 : 0);
        if (argc >= 2) {
            NSView *content = popover.contentViewController.view;
            BOOL saved = saveViewPNG(content, [NSString stringWithUTF8String:argv[1]]);
            printf("omnibox render saved=%d\n", saved ? 1 : 0);
        }
        if (argc >= 3) {
            NSView *box = [owner valueForKey:@"addressBox"];
            NSView *root = box.superview;
            BOOL saved = saveViewPNG(root, [NSString stringWithUTF8String:argv[2]]);
            printf("omnibox bar render saved=%d\n", saved ? 1 : 0);
        }

        // Typing over the selected completion keeps the typed prefix and
        // re-completes from the new prefix.
        [editor insertText:@"h" replacementRange:editor.selectedRange];
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish"], 13);
        CHECK(editor.selectedRange.location == 4 && editor.selectedRange.length == 26, 14);

        // Escape reverts the completion to the typed text and closes the popover.
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(cancelOperation:)], 15);
        CHECK([address.stringValue isEqualToString:@"gith"], 16);
        CHECK(editor.selectedRange.location == 4 && editor.selectedRange.length == 0, 17);
        CHECK([owner valueForKey:@"suggestions"] == nil, 18);

        // Backspace while an inline completion is active deletes the typed
        // prefix, not the selected completion.
        enterText(editor, @"git");
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish"], 19);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(deleteBackward:)], 20);
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish"], 21);
        CHECK(editor.selectedRange.location == 2 && editor.selectedRange.length == 28, 22);

        // Arrow keys move the highlight and show each suggestion's URL in the
        // bar; the second suggestion is the issues URL, then the search row.
        enterText(editor, @"git");
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveDown:)], 23);
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish/issues"], 24);
        CHECK(editor.selectedRange.location == 3 && editor.selectedRange.length == 34, 25);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveDown:)], 26);
        CHECK([address.stringValue isEqualToString:@"git"], 27);
        CHECK(editor.selectedRange.location == 3 && editor.selectedRange.length == 0, 28);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveUp:)], 29);
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish/issues"], 30);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveUp:)], 31);
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish"], 32);
        CHECK(editor.selectedRange.location == 3 && editor.selectedRange.length == 27, 33);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(cancelOperation:)], 34);
        CHECK([address.stringValue isEqualToString:@"git"], 35);

        // A non-prefix match (title contains "surffish") keeps the typed text
        // editable in the bar while the highlighted row shows the full URL.
        enterText(editor, @"surffish");
        CHECK([address.stringValue isEqualToString:@"surffish"], 36);
        CHECK(editor.selectedRange.location == 8 && editor.selectedRange.length == 0, 37);
        suggestions = [owner valueForKey:@"suggestions"];
        CHECK(suggestions.count >= 2, 38);
        CHECK([suggestions[0][@"url"] isEqualToString:@"https://example.com/surffish-guide"], 39);
        rows = [owner valueForKey:@"suggestRowButtons"];
        CHECK(rowShowsText(rows[0], @"https://example.com/surffish-guide"), 40);
        printf("omnibox non-prefix: bar=%s row=[%s]\n",
               address.stringValue.UTF8String, rowText(rows[0]).UTF8String);

        // Arrowing to a non-prefix suggestion shows its full URL in the bar
        // with the whole URL selected; Escape restores the typed query.
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveDown:)], 41);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish"], 42);
        CHECK(editor.selectedRange.location == 0 &&
              editor.selectedRange.length == address.stringValue.length, 43);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(cancelOperation:)], 44);
        CHECK([address.stringValue isEqualToString:@"surffish"], 45);
        CHECK(editor.selectedRange.location == 8 && editor.selectedRange.length == 0, 46);

        // Tab accepts the highlighted suggestion's full URL into the bar and
        // closes the popover.
        enterText(editor, @"git");
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(insertTab:)], 47);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish"], 48);
        CHECK(editor.selectedRange.location == address.stringValue.length &&
              editor.selectedRange.length == 0, 49);
        CHECK([owner valueForKey:@"suggestions"] == nil, 50);

        // Enter without an explicit arrow selection falls through to the
        // field's navigate action (the bar's URL), not a suggestion switch.
        enterText(editor, @"git");
        CHECK(![owner control:address textView:editor doCommandBySelector:@selector(insertNewline:)], 51);

        fish_detach(1);
        [fm removeItemAtPath:support error:nil];
        printf("Passed PageHost omnibox inline URL completion, arrow preview, dismissal and editing probe\n");
        return 0;
    }
}
