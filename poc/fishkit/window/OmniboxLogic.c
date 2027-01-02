#include "OmniboxLogic.h"

#include <ctype.h>
#include <string.h>

static unsigned char fish_lower_byte(unsigned char b) {
    return (b >= 'A' && b <= 'Z') ? (unsigned char)(b + 32) : b;
}

static int fish_contains_ci(const char *hay, const char *needle) {
    if (!hay || !needle || !needle[0]) return 0;
    size_t nlen = strlen(needle);
    size_t hlen = strlen(hay);
    if (nlen > hlen) return 0;
    for (size_t i = 0; i + nlen <= hlen; i++) {
        size_t j = 0;
        while (j < nlen && fish_lower_byte((unsigned char)hay[i + j]) ==
               fish_lower_byte((unsigned char)needle[j])) {
            j++;
        }
        if (j == nlen) return 1;
    }
    return 0;
}

static int fish_starts_with_ci(const char *hay, const char *prefix) {
    if (!hay || !prefix) return 0;
    while (*prefix) {
        if (!*hay) return 0;
        if (fish_lower_byte((unsigned char)*hay) != fish_lower_byte((unsigned char)*prefix)) return 0;
        hay++;
        prefix++;
    }
    return 1;
}

int fish_omnibox_matches(const char *query, const char *title, const char *url, const char *host) {
    if (!query) return 0;
    while (*query == ' ' || *query == '\t') query++;
    if (!query[0]) return 0;
    if (title && fish_contains_ci(title, query)) return 1;
    if (url && fish_contains_ci(url, query)) return 1;
    if (host && fish_contains_ci(host, query)) return 1;
    return 0;
}

static const char *fish_strip_scheme(const char *url) {
    if (!url) return "";
    if (fish_starts_with_ci(url, "https://")) return url + 8;
    if (fish_starts_with_ci(url, "http://")) return url + 7;
    return url;
}

size_t fish_omnibox_inline_candidate(const char *url, const char *typed, char *out, size_t cap) {
    if (!url || !typed || !typed[0] || !out || cap == 0) return 0;
    int typed_has_scheme = fish_contains_ci(typed, "://") ||
        fish_starts_with_ci(typed, "about:") ||
        fish_starts_with_ci(typed, "webkit-extension:");
    const char *candidate = typed_has_scheme ? url : fish_strip_scheme(url);
    if (!fish_starts_with_ci(candidate, typed)) {
        if (!typed_has_scheme && fish_starts_with_ci(url, typed)) candidate = url;
        else return 0;
    }
    size_t clen = strlen(candidate);
    size_t tlen = strlen(typed);
    if (clen <= tlen) return 0;
    if (clen + 1 > cap) return 0;
    memcpy(out, candidate, clen + 1);
    return clen;
}

int fish_omnibox_is_word_break(unsigned char ch) {
    switch (ch) {
        case ' ':
        case '\t':
        case '\n':
        case '\r':
        case '/':
        case '.':
        case '?':
        case '#':
        case ':':
        case '&':
        case '=':
        case '-':
        case '_':
        case '+':
        case '@':
        case '%':
        case ',':
        case ';':
        case '\\':
            return 1;
        default:
            return 0;
    }
}

size_t fish_omnibox_word_start(const char *text, size_t caret) {
    if (!text) return 0;
    size_t len = strlen(text);
    if (caret > len) caret = len;
    size_t i = caret;
    while (i > 0 && fish_omnibox_is_word_break((unsigned char)text[i - 1])) i--;
    while (i > 0 && !fish_omnibox_is_word_break((unsigned char)text[i - 1])) i--;
    return i;
}

int fish_omnibox_backspace_completion(const char *text, size_t sel_loc, size_t sel_len,
                                      const char *typed, int completion_active,
                                      char *out_text, size_t cap, size_t *out_caret) {
    if (!completion_active || !text || !typed || !out_text || cap == 0) return 0;
    size_t tlen = strlen(text);
    size_t typed_len = strlen(typed);
    if (typed_len + 1 > cap) return 0;
    int suffix_selected = sel_len > 0 && sel_loc + sel_len == tlen && sel_loc <= tlen;
    int whole_selected = sel_len > 0 && sel_loc == 0 && sel_len == tlen;
    if (!suffix_selected && !whole_selected) return 0;
    memcpy(out_text, typed, typed_len + 1);
    if (out_caret) *out_caret = typed_len;
    return 1;
}

int fish_omnibox_allow_inline_completion(int deletion_edit) {
    return deletion_edit ? 0 : 1;
}

int fish_omnibox_is_deletion_edit(const char *before, const char *after) {
    if (!before || !after) return 0;
    size_t blen = strlen(before);
    size_t alen = strlen(after);
    if (alen >= blen) return 0;
    size_t i = 0;
    size_t j = 0;
    while (i < blen && j < alen) {
        if (before[i] == after[j]) j++;
        i++;
    }
    return j == alen;
}
