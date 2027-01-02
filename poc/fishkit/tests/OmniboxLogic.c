#include "../window/OmniboxLogic.h"

#include <stdio.h>
#include <string.h>

static int g_fails = 0;

static void expect_true(int cond, const char *msg) {
    if (!cond) {
        fprintf(stderr, "FAIL: %s\n", msg);
        g_fails++;
    }
}

int main(void) {
    expect_true(fish_omnibox_matches("git", "GitHub", "https://github.com/", "github.com"),
                "prefix host match");
    expect_true(fish_omnibox_matches("hub", "GitHub", "https://github.com/PylotLight/Surffish", "github.com"),
                "Electron substring match on host/url");
    expect_true(fish_omnibox_matches("surffish", "Surffish guide", "https://example.com/surffish-guide", "example.com"),
                "title/url substring");
    expect_true(!fish_omnibox_matches("zzz", "GitHub", "https://github.com/", "github.com"),
                "non match");
    expect_true(!fish_omnibox_matches("  ", "GitHub", "https://github.com/", "github.com"),
                "blank query");

    char out[256];
    size_t n = fish_omnibox_inline_candidate("https://github.com/PylotLight/Surffish", "git", out, sizeof out);
    expect_true(n > 0 && strcmp(out, "github.com/PylotLight/Surffish") == 0,
                "inline candidate strips scheme");
    n = fish_omnibox_inline_candidate("https://github.com/PylotLight/Surffish", "https://git", out, sizeof out);
    expect_true(n > 0 && strcmp(out, "https://github.com/PylotLight/Surffish") == 0,
                "inline candidate keeps typed scheme");
    n = fish_omnibox_inline_candidate("https://example.com/surffish-guide", "surffish", out, sizeof out);
    expect_true(n == 0, "non-prefix title match is not inline-completed");

    expect_true(fish_omnibox_word_start("https://github.com/PylotLight/Surffish", 38) == 30,
                "option-delete stops at slash");
    expect_true(fish_omnibox_word_start("github.com/foo", 10) == 7,
                "option-delete stops at dot");
    expect_true(fish_omnibox_word_start("github.com/foo?bar", 18) == 15,
                "option-delete stops at question mark");
    expect_true(fish_omnibox_word_start("foo-bar", 7) == 4,
                "option-delete stops at hyphen");

    char restored[64];
    size_t caret = 0;
    int handled = fish_omnibox_backspace_completion(
        "github.com/PylotLight/Surffish", 3, 27, "git", 1, restored, sizeof restored, &caret);
    expect_true(handled && strcmp(restored, "git") == 0 && caret == 3,
                "first backspace drops only the inline completion");
    handled = fish_omnibox_backspace_completion("git", 3, 0, "git", 0, restored, sizeof restored, &caret);
    expect_true(!handled, "plain caret deletes one character via the field");

    expect_true(!fish_omnibox_allow_inline_completion(1),
                "deletion does not inline-complete");
    expect_true(fish_omnibox_allow_inline_completion(0),
                "insertion may inline-complete");
    expect_true(fish_omnibox_is_deletion_edit("https://github.com/foo", "https://github.com/"),
                "option-delete from a matching github URL is a deletion");
    expect_true(!fish_omnibox_is_deletion_edit("https://github.com/", "https://github.com/x"),
                "typing a character is not a deletion");
    expect_true(fish_omnibox_matches("https://github.com/", "PylotLight/Surffish",
                                    "https://github.com/PylotLight/Surffish", "github.com"),
                "the shortened github URL still matches the seeded bookmark");
    n = fish_omnibox_inline_candidate("https://github.com/PylotLight/Surffish",
                                      "https://github.com/", out, sizeof out);
    expect_true(n > 0, "that shortened URL would complete if completion were allowed");
    expect_true(!fish_omnibox_allow_inline_completion(
                    fish_omnibox_is_deletion_edit("https://github.com/foo", "https://github.com/")),
                "after deleting foo the field must stay https://github.com/");

    if (g_fails) {
        fprintf(stderr, "%d omnibox logic checks failed\n", g_fails);
        return 1;
    }
    printf("Passed omnibox matching, inline completion, word-delete, and backspace logic\n");
    return 0;
}
