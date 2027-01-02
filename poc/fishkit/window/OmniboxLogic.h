#ifndef FISH_OMNIBOX_LOGIC_H
#define FISH_OMNIBOX_LOGIC_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Electron Surffish matched a suggestion when the query was a substring of
// title, URL, or host. Empty queries never match.
int fish_omnibox_matches(const char *query, const char *title, const char *url, const char *host);

// Prefix used for inline completion: the typed text, or the typed text with
// a leading scheme stripped from the candidate when the user did not type one.
// Returns the completed string length on success and writes into out (NUL
// terminated). Returns 0 when the candidate is not a prefix completion.
size_t fish_omnibox_inline_candidate(const char *url, const char *typed, char *out, size_t cap);

// True when `ch` ends an omnibox word, matching Safari / macOS URL fields:
// whitespace and URL separators such as / . ? # : & = - _ + @ %.
int fish_omnibox_is_word_break(unsigned char ch);

// Start index of the word/section that Option+Delete should remove, given a
// caret at `caret` in `text`. The deleted range is [result, caret).
size_t fish_omnibox_word_start(const char *text, size_t caret);

// Backspace with an inline-completion selection removes only the suggested
// suffix and leaves the typed prefix. Returns 1 when the caller should apply
// `out_text` / caret, 0 when the field should delete one character itself.
int fish_omnibox_backspace_completion(const char *text, size_t sel_loc, size_t sel_len,
                                      const char *typed, int completion_active,
                                      char *out_text, size_t cap, size_t *out_caret);

// Chrome/Safari: a deletion never rewrites the field with an inline
// completion. The next inserted character may complete again.
int fish_omnibox_allow_inline_completion(int deletion_edit);

// 1 when `after` is `before` with only characters removed.
int fish_omnibox_is_deletion_edit(const char *before, const char *after);

#ifdef __cplusplus
}
#endif

#endif
