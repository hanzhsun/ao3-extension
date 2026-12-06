// ==UserScript==
// @name          bookmark-patch
// @version       0.1
// @description   One-time Seen History / FicTracker setup; on open, sync Maker notes onto existing AO3 bookmarks (no auto-create). Yields while notes-batch is running.
// @match         *://archiveofourown.org/*
// @match         *://www.archiveofourown.org/*
// @grant         none
// @run-at        document-start
// ==/UserScript==

(function () {
    "use strict";

    var SETUP_FLAG = "ao3ext_bookmark_patch_v1";
    var MAKER_WAIT_MS = 8000;
    var MAKER_POLL_MS = 100;

    function applyOneTimeSetup() {
        if (typeof localStorage === "undefined") return;
        if (localStorage.getItem(SETUP_FLAG)) return;

        try {
            var kh = JSON.parse(localStorage.getItem("kudoshistory_settings") || "{}") || {};
            kh.autoseen = "yes";
            localStorage.setItem("kudoshistory_settings", JSON.stringify(kh));

            var ftRaw = localStorage.getItem("FT_settings");
            if (ftRaw) {
                var ft = JSON.parse(ftRaw);
                if (ft && typeof ft === "object") {
                    ft.prefillBookmarkNote = false;
                    localStorage.setItem("FT_settings", JSON.stringify(ft));
                }
            }

            localStorage.setItem(SETUP_FLAG, "1");
            console.info("[bookmark-patch] Setup: autoseen=yes; prefillBookmarkNote=false (if FT_settings existed).");
        } catch (error) {
            console.error("[bookmark-patch] Setup failed:", error);
        }
    }

    function isWorkPagePath(pathname) {
        return /\/works\/\d+/.test(pathname || "");
    }

    function getNotesEl() {
        return document.querySelector("#bookmark_notes, textarea#bookmark_notes");
    }

    function getBookmarkForm() {
        return document.querySelector(
            "#bookmark_form_placement form, form#bookmark-form, form[id*='bookmark'][action*='bookmarks']"
        );
    }

    function looksLikeMakerNotes(notes) {
        return /<details[\s>]/i.test(notes) && /<summary[\s>]/i.test(notes);
    }

    // Maker writes via innerHTML/textContent, not textarea.value.
    function readNotes(el) {
        if (!el) return "";
        var fromText = el.textContent || "";
        var fromValue = typeof el.value === "string" ? el.value : "";
        if (looksLikeMakerNotes(fromText)) return fromText;
        if (looksLikeMakerNotes(fromValue)) return fromValue;
        return fromText.length ? fromText : fromValue;
    }

    function getBookmarkId(form) {
        var action = form && form.getAttribute("action");
        var match = action && action.match(/\/bookmarks\/(\d+)/);
        return match ? match[1] : null;
    }

    function splitTags(value) {
        return String(value || "")
            .split(",")
            .map(function (part) {
                return part.trim();
            })
            .filter(Boolean);
    }

    function readFormBookmarkData(form) {
        var notesEl = getNotesEl();
        var pseudInput = form.querySelector("#bookmark_pseud_id, select#bookmark_pseud_id");
        var tagsEl = form.querySelector("#bookmark_tag_string");
        var collectionsEl = form.querySelector("#bookmark_collection_names");
        var privateEl = form.querySelector("#bookmark_private");
        var recEl = form.querySelector("#bookmark_rec, #bookmark_recommendation");
        return {
            bookmarkId: getBookmarkId(form),
            pseudId: pseudInput ? pseudInput.value : null,
            notes: readNotes(notesEl),
            bookmarkTags: splitTags(tagsEl && tagsEl.value),
            collections: splitTags(collectionsEl && collectionsEl.value),
            isPrivate: !!(privateEl && privateEl.checked),
            isRec: !!(recEl && recEl.checked),
        };
    }

    function updateBookmark(bookmarkData) {
        var tokenMeta = document.querySelector('meta[name="csrf-token"]');
        var token = tokenMeta && tokenMeta.getAttribute("content");
        if (!token || !bookmarkData.bookmarkId || !bookmarkData.pseudId) {
            return Promise.reject(new Error("Missing token, bookmark id, or pseud id"));
        }

        var formData = new FormData();
        formData.append("authenticity_token", token);
        formData.append("bookmark[pseud_id]", bookmarkData.pseudId);
        formData.append("bookmark[bookmarker_notes]", bookmarkData.notes);
        formData.append("bookmark[tag_string]", bookmarkData.bookmarkTags.join(","));
        formData.append("bookmark[collection_names]", bookmarkData.collections.join(","));
        formData.append("bookmark[private]", bookmarkData.isPrivate ? "1" : "0");
        formData.append("bookmark[rec]", bookmarkData.isRec ? "1" : "0");
        formData.append("commit", "Update");
        formData.append("_method", "put");

        return fetch("/bookmarks/" + bookmarkData.bookmarkId, {
            method: "POST",
            body: formData,
            credentials: "include",
            redirect: "follow",
            headers: { Accept: "text/html", "Cache-Control": "no-cache", Pragma: "no-cache" },
        }).then(function (response) {
            if (!response.ok) throw new Error("Update failed with status " + response.status);
            return response;
        });
    }

    function waitForMakerNotes(notesEl, initialNotes, initialValue) {
        return new Promise(function (resolve) {
            var started = Date.now();
            function check() {
                if (!notesEl || !notesEl.isConnected) notesEl = getNotesEl();
                var current = readNotes(notesEl);
                var valueNow = notesEl && typeof notesEl.value === "string" ? notesEl.value : "";

                if (current !== initialNotes && looksLikeMakerNotes(current)) return resolve(current);
                if (
                    looksLikeMakerNotes(current) &&
                    valueNow !== current &&
                    (initialValue === valueNow || !looksLikeMakerNotes(valueNow))
                ) {
                    return resolve(current);
                }
                if (looksLikeMakerNotes(initialNotes) && looksLikeMakerNotes(current) && initialValue !== current) {
                    return resolve(current);
                }
                if (Date.now() - started >= MAKER_WAIT_MS) {
                    if (looksLikeMakerNotes(current) && current !== initialValue) return resolve(current);
                    return resolve(null);
                }
                setTimeout(check, MAKER_POLL_MS);
            }
            check();
        });
    }

    function syncExistingBookmark() {
        var form = getBookmarkForm();
        var notesEl = getNotesEl();
        if (!form || !notesEl || !getBookmarkId(form)) return;

        var baseline = readNotes(notesEl);
        var initialValue = typeof notesEl.value === "string" ? notesEl.value : "";
        console.info("[bookmark-patch] Watching for Bookmark Maker notes…");

        waitForMakerNotes(notesEl, baseline, initialValue)
            .then(function (makerNotes) {
                if (!makerNotes || !looksLikeMakerNotes(makerNotes)) {
                    console.info("[bookmark-patch] Maker notes not detected; skip.");
                    return;
                }
                if (makerNotes === initialValue && looksLikeMakerNotes(initialValue)) {
                    console.info("[bookmark-patch] Notes already in sync; skip.");
                    return;
                }
                if (typeof notesEl.value === "string") notesEl.value = makerNotes;

                var data = readFormBookmarkData(form);
                data.notes = makerNotes;
                return updateBookmark(data).then(function () {
                    console.info("[bookmark-patch] Updated bookmark " + data.bookmarkId + " with Maker notes.");
                });
            })
            .catch(function (error) {
                console.error("[bookmark-patch] Sync failed:", error);
            });
    }

    function isBatchRunning(storageKey) {
        try {
            var state = JSON.parse(localStorage.getItem(storageKey) || "null");
            return !!(state && state.status === "running");
        } catch (e) {
            return false;
        }
    }

    function startEarlyFormWatch() {
        if (!isWorkPagePath(location.pathname)) return;
        if (
            isBatchRunning("ao3ext_maker_backfill_v1") ||
            isBatchRunning("ao3ext_seen_notes_v1")
        ) {
            console.info("[bookmark-patch] notes-batch running; yielding.");
            return;
        }

        var started = false;
        function tryStart() {
            if (started) return;
            var form = getBookmarkForm();
            var notesEl = getNotesEl();
            if (!form || !notesEl) return;
            started = true;
            if (!getBookmarkId(form)) {
                console.info("[bookmark-patch] No existing bookmark; skip auto-update.");
                return;
            }
            syncExistingBookmark();
        }

        tryStart();
        if (started) return;
        var observer = new MutationObserver(function () {
            tryStart();
            if (started) observer.disconnect();
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    applyOneTimeSetup();
    startEarlyFormWatch();
})();
