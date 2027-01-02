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
uint64_t fish_pending_input(uint64_t host, uint8_t *dst, uint64_t cap);
uint64_t fish_pending_history_delete(uint64_t host, uint8_t *dst, uint64_t cap);

@interface NSObject (FishOmniboxProbe)
- (BOOL)control:(NSControl *)control textView:(NSTextView *)textView doCommandBySelector:(SEL)commandSelector;
- (void)controlTextDidChange:(NSNotification *)note;
- (NSString *)displayURLStringForPage:(WKWebView *)page;
- (NSString *)suggestionURL;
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
    // Report the Blood command as accepted so navigate: parks its input in
    // fish_pending_input instead of issuing a real WKWebView load.
    return 1;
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

static NSEvent *returnKeyEvent(NSWindow *window) {
    return [NSEvent keyEventWithType:NSEventTypeKeyDown
                            location:NSZeroPoint
                       modifierFlags:0
                           timestamp:0
                        windowNumber:window.windowNumber
                             context:nil
                          characters:@"\r"
         charactersIgnoringModifiers:@"\r"
                         isARepeat:NO
                           keyCode:36];
}

static NSString *drainPendingInput(void) {
    uint8_t buf[4096] = {0};
    uint64_t n = fish_pending_input(1, buf, sizeof(buf));
    if (!n) return @"";
    return [[NSString alloc] initWithBytes:buf length:(NSUInteger)n encoding:NSUTF8StringEncoding] ?: @"";
}

static NSString *drainPendingHistoryDelete(void) {
    uint8_t buf[4096] = {0};
    uint64_t n = fish_pending_history_delete(1, buf, sizeof(buf));
    if (!n) return @"";
    return [[NSString alloc] initWithBytes:buf length:(NSUInteger)n encoding:NSUTF8StringEncoding] ?: @"";
}

// Finds the trailing "x" delete control inside a suggestion row.
static NSButton *findDeleteButton(NSArray<NSButton *> *rows, NSString **urlOut) {
    for (NSButton *row in rows) {
        for (NSView *v in row.subviews) {
            if ([v respondsToSelector:@selector(suggestionURL)]) {
                if (urlOut) *urlOut = [v valueForKey:@"suggestionURL"];
                return (NSButton *)v;
            }
        }
    }
    return nil;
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

        // First Backspace drops only the inline-completion selection.
        enterText(editor, @"git");
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish"], 19);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(deleteBackward:)], 20);
        CHECK([address.stringValue isEqualToString:@"git"], 21);
        CHECK(editor.selectedRange.location == 3 && editor.selectedRange.length == 0, 22);

        // A second Backspace deletes one character and does not re-complete.
        CHECK(![owner control:address textView:editor doCommandBySelector:@selector(deleteBackward:)], 73);
        [editor deleteBackward:nil];
        CHECK([address.stringValue isEqualToString:@"gi"], 74);
        CHECK(editor.selectedRange.length == 0, 83);

        // Arrow keys fill the real suggestion URL with the caret at the end.
        enterText(editor, @"git");
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveDown:)], 23);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish"], 24);
        CHECK(editor.selectedRange.location == address.stringValue.length &&
              editor.selectedRange.length == 0, 25);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveDown:)], 26);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish/issues"], 27);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveUp:)], 29);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish"], 30);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(cancelOperation:)], 34);
        CHECK([address.stringValue isEqualToString:@"git"], 35);
        CHECK([owner valueForKey:@"suggestions"] != nil, 28);

        // Electron substring matching: "hub" still finds github.com.
        enterText(editor, @"hub");
        suggestions = [owner valueForKey:@"suggestions"];
        CHECK(suggestions.count >= 1, 75);
        CHECK([suggestions[0][@"url"] isEqualToString:@"https://github.com/PylotLight/Surffish"], 76);

        // A non-prefix match keeps the typed text editable while the row
        // shows the full URL. Bookmarks rank above history.
        enterText(editor, @"surffish");
        CHECK([address.stringValue isEqualToString:@"surffish"], 36);
        CHECK(editor.selectedRange.location == 8 && editor.selectedRange.length == 0, 37);
        suggestions = [owner valueForKey:@"suggestions"];
        CHECK(suggestions.count >= 2, 38);
        CHECK([suggestions[0][@"url"] isEqualToString:@"https://github.com/PylotLight/Surffish"], 39);
        rows = [owner valueForKey:@"suggestRowButtons"];
        CHECK(rowShowsText(rows[0], @"https://github.com/PylotLight/Surffish"), 40);
        printf("omnibox non-prefix: bar=%s row=[%s]\n",
               address.stringValue.UTF8String, rowText(rows[0]).UTF8String);

        // Arrowing fills the real URL, caret at the end; Escape restores the query.
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveDown:)], 41);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish"], 42);
        CHECK(editor.selectedRange.location == address.stringValue.length &&
              editor.selectedRange.length == 0, 43);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(cancelOperation:)], 44);
        CHECK([address.stringValue isEqualToString:@"surffish"], 45);
        CHECK(editor.selectedRange.location == 8 && editor.selectedRange.length == 0, 46);

        // Tab walks suggestions the same way Down does and fills the URL.
        enterText(editor, @"git");
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(insertTab:)], 47);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish"], 48);
        CHECK(editor.selectedRange.location == address.stringValue.length &&
              editor.selectedRange.length == 0, 49);
        CHECK([owner valueForKey:@"suggestions"] != nil, 50);

        // Option+Delete from a URL that matches a seeded bookmark must leave
        // the shortened text in the field. Suggestions may update, but the
        // deletion must not inline-complete the bookmark back in.
        (void)[owner control:address textView:editor doCommandBySelector:@selector(cancelOperation:)];
        enterText(editor, @"https://github.com/foo");
        (void)[owner control:address textView:editor doCommandBySelector:@selector(cancelOperation:)];
        editor.selectedRange = NSMakeRange(editor.string.length, 0);
        CHECK([address.stringValue isEqualToString:@"https://github.com/foo"], 78);
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(deleteWordBackward:)], 79);
        CHECK([address.stringValue isEqualToString:@"https://github.com/"], 80);
        CHECK(editor.selectedRange.length == 0, 84);
        suggestions = [owner valueForKey:@"suggestions"];
        CHECK(suggestions.count >= 1, 85);
        CHECK([suggestions[0][@"url"] isEqualToString:@"https://github.com/PylotLight/Surffish"], 86);
        // The next inserted character resumes inline completion.
        [editor insertText:@"P" replacementRange:editor.selectedRange];
        CHECK([address.stringValue hasPrefix:@"https://github.com/P"], 87);

        // Cmd+Z / undo: must never crash, even with an active completion.
        enterText(editor, @"git");
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(undo:)], 81);
        CHECK(address.stringValue.length > 0, 82);

        // Enter without an explicit arrow selection falls through to the
        // field's navigate action (the bar's URL), not a suggestion switch.
        enterText(editor, @"git");
        CHECK(![owner control:address textView:editor doCommandBySelector:@selector(insertNewline:)], 51);

        // --- Regression: a real Return submits the visible inline completion,
        // not the three typed prefix characters. -----------------------------
        [probeWindow makeFirstResponder:address];
        editor = (NSTextView *)address.currentEditor;
        enterText(editor, @"git");
        CHECK([address.stringValue isEqualToString:@"github.com/PylotLight/Surffish"], 52);
        (void)drainPendingInput();
        [editor keyDown:returnKeyEvent(probeWindow)];
        CHECK([owner valueForKey:@"suggestions"] == nil, 53);
        NSString *submitted = drainPendingInput();
        CHECK([submitted isEqualToString:@"github.com/PylotLight/Surffish"], 54);

        // --- Regression: clicking the page after arrow-selecting a suggestion
        // dismisses without navigating and restores the loaded page's URL. ----
        [probeWindow makeFirstResponder:address];
        editor = (NSTextView *)address.currentEditor;
        enterText(editor, @"git");
        CHECK([owner control:address textView:editor doCommandBySelector:@selector(moveDown:)], 55);
        CHECK([address.stringValue isEqualToString:@"https://github.com/PylotLight/Surffish"], 56);
        (void)drainPendingInput();
        [probeWindow makeFirstResponder:page];
        [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
        CHECK([drainPendingInput() length] == 0, 57);
        NSString *displayURL = [owner displayURLStringForPage:page];
        CHECK([address.stringValue isEqualToString:displayURL], 58);

        // The same holds for a plain inline preview (no arrow selection).
        [probeWindow makeFirstResponder:address];
        editor = (NSTextView *)address.currentEditor;
        enterText(editor, @"git");
        (void)drainPendingInput();
        [probeWindow makeFirstResponder:page];
        [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
        CHECK([drainPendingInput() length] == 0, 59);
        CHECK([address.stringValue isEqualToString:[owner displayURLStringForPage:page]], 60);

        // --- Regression: the row "x" deletes a history suggestion. ----------
        WKWebsiteDataStore *store = [owner valueForKey:@"store"];
        NSString *histKey = store.persistent ? @"fishkit.history.persistent"
                                             : @"fishkit.history.ephemeral";
        NSString *doomedURL = @"https://remove-me.example/omnibox-x";
        NSMutableArray *seedHist =
            [[NSUserDefaults.standardUserDefaults arrayForKey:histKey] mutableCopy] ?: [NSMutableArray array];
        [seedHist addObject:doomedURL];
        [NSUserDefaults.standardUserDefaults setObject:seedHist forKey:histKey];

        [probeWindow makeFirstResponder:address];
        editor = (NSTextView *)address.currentEditor;
        enterText(editor, @"remove-me");
        NSArray<NSButton *> *delRows = [owner valueForKey:@"suggestRowButtons"];
        NSString *xURL = nil;
        NSButton *xButton = findDeleteButton(delRows, &xURL);
        CHECK(xButton != nil, 61);
        CHECK([xURL isEqualToString:doomedURL], 62);
        NSView *content = xButton.window.contentView;
        [content layoutSubtreeIfNeeded];
        NSPoint center = [xButton convertPoint:NSMakePoint(NSMidX(xButton.bounds), NSMidY(xButton.bounds))
                                       toView:content.superview];
        CHECK([content hitTest:center] == xButton, 72);
        (void)drainPendingHistoryDelete();
        [xButton performClick:nil];
        [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
        CHECK([address.stringValue isEqualToString:@"remove-me"], 66);
        CHECK([drainPendingInput() length] == 0, 67);
        BOOL stillSuggested = NO;
        for (NSDictionary *item in [owner valueForKey:@"suggestions"]) {
            if ([item[@"url"] isEqualToString:doomedURL]) stillSuggested = YES;
        }
        CHECK(!stillSuggested, 64);
        NSArray *histAfter = [NSUserDefaults.standardUserDefaults arrayForKey:histKey];
        CHECK(![histAfter containsObject:doomedURL], 65);
        // Two clicks can arrive before Blood drains the first command.
        enterText(editor, @"https://example.com");
        NSButton *second = findDeleteButton([owner valueForKey:@"suggestRowButtons"], &xURL);
        CHECK([xURL isEqualToString:@"https://example.com/surffish-guide"], 68);
        [second performClick:nil];
        CHECK([address.stringValue isEqualToString:@"https://example.com"], 71);
        CHECK([drainPendingHistoryDelete() isEqualToString:doomedURL], 63);
        CHECK([drainPendingHistoryDelete() isEqualToString:xURL], 69);
        CHECK([drainPendingHistoryDelete() length] == 0, 70);

        fish_detach(1);
        [fm removeItemAtPath:support error:nil];
        printf("Passed PageHost omnibox inline completion, Enter commit, click-away dismissal and row delete probe\n");
        return 0;
    }
}
