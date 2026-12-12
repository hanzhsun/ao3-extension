// ==UserScript==
// @name          notes-batch
// @version       0.1.1
// @description   Notes menu: Seen Notes / Maker Backfill / Missing Bookmark. Missing panel dismiss sticks; deleted flags persist across pages.
// @match         *://archiveofourown.org/*
// @match         *://www.archiveofourown.org/*
// @grant         none
// @run-at        document-idle
// ==/UserScript==

(function () {
    "use strict";

    var MAKER_WAIT_MS = 8000;
    var POLL_MS = 100;
    var DEFAULT_DELAY_MS = 4000;
    var RATE_LIMIT_DELAY_MS = 15000;
    var DEFAULT_BATCH_SIZE = 50;
    var DELETED_TAG = "Deleted";

    var JOBS = {
        backfill: {
            label: "maker-backfill",
            stateKey: "ao3ext_maker_backfill_v1",
            doneKey: "ao3ext_maker_backfill_done_v1",
            batchPrefKey: "ao3ext_maker_backfill_batch_size",
            bannerId: "notes-batch-banner",
            allowCreate: false,
            trackMissing: true,
        },
        seen: {
            label: "seen-notes",
            stateKey: "ao3ext_seen_notes_v1",
            doneKey: "ao3ext_seen_notes_done_v1",
            batchPrefKey: "ao3ext_seen_notes_batch_size",
            bannerId: "notes-batch-banner",
            allowCreate: true,
            trackMissing: false,
        },
    };

    var MISSING_KEY = "ao3ext_maker_backfill_missing_v1";

    function emptyState(extra) {
        return Object.assign(
            {
                status: "idle",
                job: null,
                queue: [],
                index: 0,
                delayMs: DEFAULT_DELAY_MS,
                created: 0,
                updated: 0,
                skipped: 0,
                stamped: 0,
                missing: 0,
                failed: 0,
                missingWorkIds: [],
                changedWorkIds: [],
                batchSize: DEFAULT_BATCH_SIZE,
                lastWorkId: null,
                lastStatus: null,
                message: "",
                showMissingReminder: false,
            },
            extra || {}
        );
    }

    function jobByName(name) {
        return JOBS[name] || null;
    }

    function getDoneMap(job) {
        try {
            var data = JSON.parse(localStorage.getItem(job.doneKey) || "{}");
            return data && typeof data === "object" ? data : {};
        } catch (e) {
            return {};
        }
    }

    function markWorkDone(job, workId) {
        if (!workId) return;
        var map = getDoneMap(job);
        map[String(workId)] = Date.now();
        localStorage.setItem(job.doneKey, JSON.stringify(map));
    }

    function countDone(job) {
        return Object.keys(getDoneMap(job)).length;
    }

    function getState(job) {
        try {
            var raw = localStorage.getItem(job.stateKey);
            if (!raw) return emptyState({ job: job === JOBS.seen ? "seen" : "backfill" });
            return Object.assign(emptyState(), JSON.parse(raw));
        } catch (e) {
            return emptyState();
        }
    }

    function setState(job, state) {
        localStorage.setItem(job.stateKey, JSON.stringify(state));
        renderBanner(job, state);
    }

    function findRunningJob() {
        var name;
        for (name in JOBS) {
            if (JOBS.hasOwnProperty(name) && getState(JOBS[name]).status === "running") {
                return JOBS[name];
            }
        }
        return null;
    }

    function parseCommaIdList(raw) {
        var ids = [];
        var seen = {};
        String(raw || "")
            .split(",")
            .forEach(function (part) {
                var id = String(part || "").trim();
                if (/^\d+$/.test(id) && !seen[id]) {
                    seen[id] = true;
                    ids.push(id);
                }
            });
        return ids;
    }

    function collectFicTrackerWorkIds() {
        var keys = ["FT_finished", "FT_favorites", "FT_toread", "FT_disliked"];
        try {
            var ft = JSON.parse(localStorage.getItem("FT_settings") || "{}") || {};
            if (Array.isArray(ft.statuses)) {
                ft.statuses.forEach(function (status) {
                    if (status && status.storageKey) keys.push(status.storageKey);
                });
            }
        } catch (e) {}
        var ids = [];
        var seen = {};
        keys
            .filter(function (key, i) {
                return keys.indexOf(key) === i;
            })
            .forEach(function (key) {
                parseCommaIdList(localStorage.getItem(key) || "").forEach(function (id) {
                    if (!seen[id]) {
                        seen[id] = true;
                        ids.push(id);
                    }
                });
            });
        return ids;
    }

    function ftIdSet() {
        var set = {};
        collectFicTrackerWorkIds().forEach(function (id) {
            set[String(id)] = true;
        });
        return set;
    }

    function collectBackfillWorkIds() {
        var ft = ftIdSet();
        var ids = collectFicTrackerWorkIds();
        var seen = {};
        ids.forEach(function (id) {
            seen[id] = true;
        });
        parseCommaIdList(localStorage.getItem("kudoshistory_bookmarked") || "").forEach(function (id) {
            if (!ft[id] && !seen[id]) {
                seen[id] = true;
                ids.push(id);
            }
        });
        return ids;
    }

    function collectSeenWithoutFtIds() {
        var ft = ftIdSet();
        return parseCommaIdList(localStorage.getItem("kudoshistory_seen") || "").filter(function (id) {
            return !ft[id];
        });
    }

    function collectJobIds(job) {
        return job === JOBS.seen ? collectSeenWithoutFtIds() : collectBackfillWorkIds();
    }

    function pendingWorkIds(job) {
        var done = getDoneMap(job);
        return collectJobIds(job).filter(function (id) {
            return !done[String(id)];
        });
    }

    function workUrl(workId) {
        return "https://archiveofourown.org/works/" + workId;
    }

    function getWorkIdFromPath(pathname) {
        var match = (pathname || "").match(/\/works\/(\d+)/);
        return match ? match[1] : null;
    }

    function isWorkPagePath(pathname) {
        return /\/works\/\d+/.test(pathname || "");
    }

    function addToKhBookmarked(workId) {
        workId = String(workId);
        if (!/^\d+$/.test(workId)) return;
        var key = "kudoshistory_bookmarked";
        var list = localStorage.getItem(key) || ",";
        if (list.indexOf("," + workId + ",") > -1) {
            list = "," + workId + list.replace("," + workId + ",", ",");
        } else {
            list = "," + workId + list;
        }
        try {
            localStorage.setItem(key, list.slice(0, 200000));
        } catch (e) {
            localStorage.setItem(key, list.slice(0, Math.floor(list.length * 0.9)));
        }
    }

    function getNotesEl(root) {
        return (root || document).querySelector("#bookmark_notes, textarea#bookmark_notes");
    }

    function getBookmarkForm(root) {
        return (root || document).querySelector(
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

    function getBookmarkIdFromForm(form) {
        var action = form && form.getAttribute("action");
        var match = action && action.match(/\/bookmarks\/(\d+)/);
        return match ? match[1] : null;
    }

    function notesHaveWorkId(notes, workId) {
        var text = String(notes || "");
        if (new RegExp("(?:^|\\n)\\s*" + workId + "\\s*(?:\\n|$)", "i").test(text)) return true;
        if (new RegExp("(?:^|\\n)\\s*ID:\\s*" + workId + "\\b", "i").test(text)) return true;
        if (new RegExp("AO3 Work ID:\\s*" + workId + "\\b", "i").test(text)) return true;
        if (new RegExp("/works/" + workId + "\\b").test(text)) return true;
        return false;
    }

    function appendWorkIdNote(notes, workId) {
        if (notesHaveWorkId(notes, workId)) return String(notes || "");
        var current = String(notes || "").replace(/\s+$/, "");
        return current ? current + "\n\n" + workId : String(workId);
    }

    function tagsHaveDeleted(tags) {
        return (tags || []).some(function (tag) {
            return String(tag || "").trim().toLowerCase() === "deleted";
        });
    }

    function ensureDeletedTag(tags) {
        var list = (tags || []).slice();
        if (!tagsHaveDeleted(list)) list.push(DELETED_TAG);
        return list;
    }

    function splitList(value) {
        return String(value || "")
            .split(",")
            .map(function (part) {
                return part.trim();
            })
            .filter(Boolean);
    }

    function getAuthenticityToken(doc) {
        var meta = (doc || document).querySelector('meta[name="csrf-token"]');
        return meta ? meta.getAttribute("content") : null;
    }

    function getUsername() {
        var fromKh = localStorage.getItem("kudoshistory_username");
        if (fromKh) return fromKh;
        var link = document.querySelector('#header a[href*="/users/"]');
        var match = link && link.getAttribute("href").match(/\/users\/([^/?#]+)/);
        return match ? decodeURIComponent(match[1]) : null;
    }

    function pageText(doc) {
        doc = doc || document;
        var chunks = [];
        var nodes = doc.querySelectorAll(
            "#main h2.heading, #main h2, #main .flash, #main .error, #main .notice, #main .message, title"
        );
        for (var i = 0; i < nodes.length; i++) chunks.push(nodes[i].textContent || "");
        return chunks.join(" ").toLowerCase();
    }

    function isUnavailableWorkPage(doc) {
        doc = doc || document;
        var text = pageText(doc);
        var title = ((doc.querySelector("title") && doc.querySelector("title").textContent) || "").toLowerCase();
        if (/error\s*404|404\s*not\s*found|\bnot found\b|has been deleted|deleted, sorry|page you were looking for doesn't exist|couldn't find that work|could not find that work|we couldn't find/i.test(text)) {
            return true;
        }
        if (/^\s*404\b|error\s*404|not found/i.test(title)) return true;
        if (/\bmystery\b|mystery work|this work is a mystery/.test(text)) return true;
        if (/restricted|sorry!? this work could not be found/.test(text) && !doc.querySelector("#workskin")) {
            return true;
        }
        // Deleted / 404 pages usually have neither work body nor bookmark form.
        if (!doc.querySelector("#workskin") && !doc.querySelector("#bookmark_form_placement, form[action*='bookmarks']")) {
            if (/404|sorry|deleted|mystery|restricted|not found|couldn't find|could not find/.test(text + " " + title)) {
                return true;
            }
            // Bare AO3 chrome with no work content — treat as unavailable.
            if (!doc.querySelector("#main .work, #workskin, .work.meta.group")) return true;
        }
        return false;
    }

    function checkWorkDeleted(workId) {
        return fetch("/works/" + workId, {
            credentials: "include",
            redirect: "follow",
            headers: { Accept: "text/html", "Cache-Control": "no-cache" },
        })
            .then(function (response) {
                if (response.status === 404) return true;
                return response.text().then(function (html) {
                    var doc = new DOMParser().parseFromString(html, "text/html");
                    return isUnavailableWorkPage(doc);
                });
            })
            .catch(function () {
                return false;
            });
    }

    function reclassifyMissingDeleted(onProgress, onlyIdSet) {
        var list = getMissingList();
        var pending = list.filter(function (item) {
            if (!item || !item.workId || item.deleted) return false;
            if (onlyIdSet && !onlyIdSet[String(item.workId)]) return false;
            return true;
        });
        if (!pending.length) return Promise.resolve(setMissingList(list));

        var index = 0;

        function next() {
            if (index >= pending.length) {
                return Promise.resolve(setMissingList(list));
            }
            var item = pending[index++];
            if (onProgress) onProgress(index, pending.length, item.workId);
            return checkWorkDeleted(item.workId).then(function (deleted) {
                if (deleted) {
                    item.deleted = true;
                    item.at = Date.now();
                }
                return next();
            });
        }

        return next();
    }

    function parseBookmarkIdFromHtml(html, workId) {
        var doc = new DOMParser().parseFromString(html, "text/html");
        var blurbs = doc.querySelectorAll("li.bookmark.blurb, li.blurb.bookmark");
        for (var i = 0; i < blurbs.length; i++) {
            var blurb = blurbs[i];
            var hasWork = blurb.querySelector('a[href*="/works/' + workId + '"]');
            var unavailable =
                /deleted|mystery|restricted/i.test(blurb.textContent || "") ||
                (blurb.querySelector(".message") &&
                    /deleted|mystery|restricted/i.test(blurb.querySelector(".message").textContent || ""));
            if (hasWork || unavailable) {
                var idMatch = (blurb.id || "").match(/bookmark_(\d+)/);
                if (idMatch) return idMatch[1];
                var edit = blurb.querySelector('a[href*="/bookmarks/"]');
                var hrefMatch = edit && edit.getAttribute("href").match(/\/bookmarks\/(\d+)/);
                if (hrefMatch) return hrefMatch[1];
            }
        }
        if (blurbs.length === 1) {
            var only = blurbs[0].id && blurbs[0].id.match(/bookmark_(\d+)/);
            if (only) return only[1];
        }
        return null;
    }

    function findBookmarkIdForWork(workId) {
        var username = getUsername();
        var queries = [
            "/bookmarks?utf8=%E2%9C%93&commit=Sort+and+Filter&bookmark_search%5Bbookmarkable_query%5D=" +
                encodeURIComponent("id:" + workId),
        ];
        if (username) {
            queries.push(
                "/users/" +
                    encodeURIComponent(username) +
                    "/bookmarks?utf8=%E2%9C%93&commit=Sort+and+Filter&bookmark_search%5Bbookmarkable_query%5D=" +
                    encodeURIComponent("id:" + workId)
            );
            queries.push(
                "/bookmarks?utf8=%E2%9C%93&commit=Sort+and+Filter&user_id=" +
                    encodeURIComponent(username) +
                    "&bookmark_search%5Bbookmarkable_query%5D=" +
                    encodeURIComponent("id:" + workId)
            );
        }

        function tryNext(index) {
            if (index >= queries.length) return Promise.resolve(null);
            return fetch(queries[index], { credentials: "include", headers: { Accept: "text/html" } }).then(
                function (response) {
                    if (response.status === 429) {
                        var err = new Error("AO3 rate limited (429)");
                        err.code = 429;
                        throw err;
                    }
                    if (!response.ok) return tryNext(index + 1);
                    return response.text().then(function (html) {
                        return parseBookmarkIdFromHtml(html, workId) || tryNext(index + 1);
                    });
                }
            );
        }
        return tryNext(0);
    }

    function readBookmarkFields(form, bookmarkIdFallback) {
        if (!form) return null;
        var pseudInput = form.querySelector(
            "#bookmark_pseud_id, select#bookmark_pseud_id, [name='bookmark[pseud_id]']"
        );
        var notesEl = form.querySelector("#bookmark_notes, [name='bookmark[bookmarker_notes]']");
        var tagsEl = form.querySelector("#bookmark_tag_string, [name='bookmark[tag_string]']");
        var collectionsEl = form.querySelector(
            "#bookmark_collection_names, [name='bookmark[collection_names]']"
        );
        var privateEl = form.querySelector("#bookmark_private, [name='bookmark[private]']");
        var recEl = form.querySelector("#bookmark_rec, #bookmark_recommendation, [name='bookmark[rec]']");
        return {
            bookmarkId: getBookmarkIdFromForm(form) || bookmarkIdFallback || null,
            pseudId: pseudInput ? pseudInput.value : null,
            notes: readNotes(notesEl),
            bookmarkTags: splitList(tagsEl && tagsEl.value),
            collections: splitList(collectionsEl && collectionsEl.value),
            isPrivate: !!(privateEl && (privateEl.checked || privateEl.value === "1")),
            isRec: !!(recEl && (recEl.checked || recEl.value === "1")),
        };
    }

    function fetchBookmarkData(bookmarkId) {
        var urls = ["/bookmarks/" + bookmarkId + "/edit", "/bookmarks/" + bookmarkId];
        function tryNext(index) {
            if (index >= urls.length) return Promise.resolve(null);
            return fetch(urls[index], { credentials: "include", headers: { Accept: "text/html" } }).then(
                function (response) {
                    if (response.status === 429) {
                        var err = new Error("AO3 rate limited (429)");
                        err.code = 429;
                        throw err;
                    }
                    if (!response.ok) return tryNext(index + 1);
                    return response.text().then(function (html) {
                        var doc = new DOMParser().parseFromString(html, "text/html");
                        var form =
                            doc.querySelector("form[action*='/bookmarks/']") ||
                            doc.querySelector("#bookmark_form_placement form") ||
                            doc.querySelector("form.bookmark");
                        var data = readBookmarkFields(form, bookmarkId);
                        return data && data.bookmarkId && data.pseudId ? data : tryNext(index + 1);
                    });
                }
            );
        }
        return tryNext(0);
    }

    function readFormBookmarkData(form) {
        return readBookmarkFields(form, null);
    }

    function postBookmark(url, bookmarkData, type) {
        var token = getAuthenticityToken();
        if (!token || !bookmarkData.pseudId) {
            return Promise.reject(new Error("Missing token or pseud id"));
        }
        if (type === "update" && !bookmarkData.bookmarkId) {
            return Promise.reject(new Error("Missing bookmark id"));
        }

        var formData = new FormData();
        formData.append("authenticity_token", token);
        formData.append("bookmark[pseud_id]", bookmarkData.pseudId);
        formData.append("bookmark[bookmarker_notes]", bookmarkData.notes || "");
        formData.append("bookmark[tag_string]", (bookmarkData.bookmarkTags || []).join(","));
        formData.append("bookmark[collection_names]", (bookmarkData.collections || []).join(","));
        formData.append("bookmark[private]", bookmarkData.isPrivate ? "1" : "0");
        formData.append("bookmark[rec]", bookmarkData.isRec ? "1" : "0");
        formData.append("commit", type === "create" ? "Create" : "Update");
        if (type === "update") formData.append("_method", "put");

        return fetch(url, {
            method: "POST",
            body: formData,
            credentials: "include",
            redirect: "follow",
            headers: { Accept: "text/html", "Cache-Control": "no-cache", Pragma: "no-cache" },
        }).then(function (response) {
            if (response.status === 429) {
                var err = new Error("AO3 rate limited (429)");
                err.code = 429;
                throw err;
            }
            if (!response.ok) throw new Error(type + " failed with status " + response.status);
            if (type === "create") {
                var match = response.url && response.url.match(/\/bookmarks\/(\d+)(?:[/?#]|$)/);
                if (!(response.redirected && match)) throw new Error("Create failed without bookmark redirect");
                return match[1];
            }
            return response;
        });
    }

    function updateBookmark(bookmarkData) {
        return postBookmark("/bookmarks/" + bookmarkData.bookmarkId, bookmarkData, "update");
    }

    function createBookmark(workId, bookmarkData) {
        return postBookmark("/works/" + workId + "/bookmarks", bookmarkData, "create");
    }

    function waitFor(conditionFn, timeoutMs) {
        timeoutMs = timeoutMs || MAKER_WAIT_MS;
        return new Promise(function (resolve) {
            var started = Date.now();
            function check() {
                var value = conditionFn();
                if (value) return resolve(value);
                if (Date.now() - started >= timeoutMs) return resolve(null);
                setTimeout(check, POLL_MS);
            }
            check();
        });
    }

    function waitForMakerNotes(initialNotes) {
        return waitFor(function () {
            var current = readNotes(getNotesEl());
            return current !== initialNotes && looksLikeMakerNotes(current) ? current : null;
        }, MAKER_WAIT_MS);
    }

    function normalizeMissingItem(item) {
        if (!item || item.workId == null) return null;
        var workId = String(item.workId);
        return {
            workId: workId,
            url: item.url || workUrl(workId),
            at: item.at || Date.now(),
            deleted: item.deleted === true || item.deleted === "true" || item.deleted === 1,
        };
    }

    function getMissingList() {
        try {
            var list = JSON.parse(localStorage.getItem(MISSING_KEY) || "[]");
            if (!Array.isArray(list)) return [];
            return list.map(normalizeMissingItem).filter(Boolean);
        } catch (e) {
            return [];
        }
    }

    function setMissingList(list) {
        var normalized = (list || []).map(normalizeMissingItem).filter(Boolean);
        localStorage.setItem(MISSING_KEY, JSON.stringify(normalized));
        return normalized;
    }

    function dismissMissingReminderFlag() {
        var s = getState(JOBS.backfill);
        if (!s.showMissingReminder) return;
        s.showMissingReminder = false;
        setState(JOBS.backfill, s);
    }

    function recordMissingBookmark(workId, opts) {
        opts = opts || {};
        workId = String(workId);
        var list = getMissingList();
        var found = false;
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].workId) === workId) {
                list[i].url = workUrl(workId);
                list[i].at = Date.now();
                // Never clear a previously confirmed deleted flag on re-record.
                if (opts.deleted) list[i].deleted = true;
                found = true;
                break;
            }
        }
        if (!found) {
            list.push({
                workId: workId,
                url: workUrl(workId),
                at: Date.now(),
                deleted: !!opts.deleted,
            });
        }
        setMissingList(list);
        return list;
    }

    function ficTrackerStorageKeys() {
        var keys = ["FT_finished", "FT_favorites", "FT_toread", "FT_disliked"];
        try {
            var ft = JSON.parse(localStorage.getItem("FT_settings") || "{}") || {};
            if (Array.isArray(ft.statuses)) {
                ft.statuses.forEach(function (status) {
                    if (status && status.storageKey) keys.push(status.storageKey);
                });
            }
        } catch (e) {}
        return keys.filter(function (key, i) {
            return keys.indexOf(key) === i;
        });
    }

    function removeWorkFromFicTracker(workId) {
        workId = String(workId);
        var removedFrom = [];
        ficTrackerStorageKeys().forEach(function (key) {
            var raw = localStorage.getItem(key) || "";
            var ids = raw.split(",");
            var next = [];
            var changed = false;
            for (var i = 0; i < ids.length; i++) {
                var id = String(ids[i] || "").trim();
                if (!id) continue;
                if (id === workId) {
                    changed = true;
                    continue;
                }
                next.push(id);
            }
            if (changed) {
                localStorage.setItem(key, next.join(","));
                removedFrom.push(key);
            }
        });
        return removedFrom;
    }

    function removeWorksFromFicTracker(workIds) {
        var report = [];
        (workIds || []).forEach(function (workId) {
            var keys = removeWorkFromFicTracker(workId);
            if (keys.length) report.push({ workId: String(workId), keys: keys });
        });
        return report;
    }

    // Deleted / Mystery: stamp work id + Deleted tag. No empty create.
    function stampUnavailable(workId, knownBookmarkId) {
        var resolveId = knownBookmarkId ? Promise.resolve(knownBookmarkId) : findBookmarkIdForWork(workId);
        return resolveId
            .then(function (bookmarkId) {
                if (!bookmarkId) {
                    return { status: "no-bookmark", workId: workId, unavailable: true };
                }
                return fetchBookmarkData(bookmarkId).then(function (data) {
                    if (!data) return { status: "no-bookmark-form", workId: workId, bookmarkId: bookmarkId };
                    var notesChanged = !notesHaveWorkId(data.notes, workId);
                    var tagsChanged = !tagsHaveDeleted(data.bookmarkTags);
                    if (!notesChanged && !tagsChanged) {
                        return { status: "skipped-already-stamped", workId: workId, bookmarkId: bookmarkId };
                    }
                    if (notesChanged) data.notes = appendWorkIdNote(data.notes, workId);
                    data.bookmarkTags = ensureDeletedTag(data.bookmarkTags);
                    return updateBookmark(data).then(function () {
                        return { status: "stamped", workId: workId, bookmarkId: bookmarkId };
                    });
                });
            })
            .catch(function (error) {
                return {
                    status: error && error.code === 429 ? "rate-limited" : "stamp-error",
                    workId: workId,
                    error: error,
                };
            });
    }

    function stampNotesOnly(form, workId, bookmarkId) {
        var data = readFormBookmarkData(form);
        if (notesHaveWorkId(data.notes, workId)) {
            return Promise.resolve({ status: "skipped-already-stamped", workId: workId, bookmarkId: bookmarkId });
        }
        data.notes = appendWorkIdNote(data.notes, workId);
        return updateBookmark(data).then(function () {
            return { status: "stamped", workId: workId, bookmarkId: bookmarkId };
        });
    }

    function createPrivateWithNotes(workId, data, notes) {
        data.notes = notes;
        data.isPrivate = true;
        data.bookmarkTags = [];
        data.isRec = false;
        return createBookmark(workId, data).then(function (newId) {
            addToKhBookmarked(workId);
            return { status: "created", workId: workId, bookmarkId: newId };
        });
    }

    function processCurrentWorkPage(job, workId) {
        var log = "[" + job.label + "] ";

        function finalizeUnavailableNoBookmark(result) {
            if (result.status !== "no-bookmark") return result;
            var isFt = !!ftIdSet()[String(workId)];
            result.recordMissing = !!job.trackMissing && isFt;
            result.recordDeletedMissing = !!job.trackMissing && isFt;
            result.unavailable = true;
            if (!result.recordMissing) result.status = "skipped-unavailable";
            return result;
        }

        if (isUnavailableWorkPage(document)) {
            return stampUnavailable(workId).then(finalizeUnavailableNoBookmark);
        }

        return waitFor(function () {
            return getBookmarkForm() && getNotesEl() ? true : null;
        }, 10000)
            .then(function (ready) {
                if (!ready) {
                    if (isUnavailableWorkPage(document) || !document.querySelector("#workskin")) {
                        return stampUnavailable(workId).then(finalizeUnavailableNoBookmark);
                    }
                    return { status: "no-form", workId: workId };
                }

                var form = getBookmarkForm();
                var notesEl = getNotesEl();
                var bookmarkId = getBookmarkIdFromForm(form);
                var baseline = readNotes(notesEl);

                if (!bookmarkId && !job.allowCreate) {
                    var isFt = !!ftIdSet()[String(workId)];
                    var unavailable = isUnavailableWorkPage(document) || !document.querySelector("#workskin");
                    console.info(log + "Work " + workId + " has no AO3 bookmark.");
                    return {
                        status: "no-bookmark",
                        workId: workId,
                        recordMissing: isFt,
                        recordDeletedMissing: isFt && unavailable,
                        unavailable: unavailable,
                    };
                }

                if (looksLikeMakerNotes(baseline)) {
                    if (bookmarkId) {
                        if (job.allowCreate) addToKhBookmarked(workId);
                        return { status: "skipped-already-maker", workId: workId, bookmarkId: bookmarkId };
                    }
                    return createPrivateWithNotes(workId, readFormBookmarkData(form), baseline);
                }

                return waitForMakerNotes(baseline).then(function (makerNotes) {
                    var data = readFormBookmarkData(form);
                    if (!makerNotes) {
                        if (bookmarkId) return stampNotesOnly(form, workId, bookmarkId);
                        console.info(log + "Work " + workId + ": no Maker notes; skip empty create.");
                        return { status: "skipped-unavailable", workId: workId };
                    }
                    if (bookmarkId) {
                        data.notes = makerNotes;
                        return updateBookmark(data).then(function () {
                            if (job.allowCreate) addToKhBookmarked(workId);
                            return { status: "updated", workId: workId, bookmarkId: data.bookmarkId };
                        });
                    }
                    return createPrivateWithNotes(workId, data, makerNotes);
                });
            })
            .catch(function (error) {
                console.error(log + "Process failed for work " + workId + ":", error);
                return {
                    status: error && error.code === 429 ? "rate-limited" : "error",
                    workId: workId,
                    error: error,
                };
            });
    }

    function isResultDone(status) {
        return (
            status === "created" ||
            status === "updated" ||
            status === "stamped" ||
            status === "skipped-already-maker" ||
            status === "skipped-already-stamped" ||
            status === "skipped-unavailable" ||
            status === "unchanged" ||
            status === "no-bookmark" ||
            status === "no-bookmark-form"
        );
    }

    function startJob(jobName) {
        var job = jobByName(jobName);
        var running = findRunningJob();
        if (running && running !== job) {
            alert(running.label + " is running. Stop it first.");
            return;
        }

        var allIds = collectJobIds(job);
        if (!allIds.length) {
            alert(job.label + ": no matching work ids.");
            return;
        }

        var pending = pendingWorkIds(job);
        var doneCount = countDone(job);
        if (!pending.length) {
            alert(job.label + ": all " + allIds.length + " works already processed (done " + doneCount + ").");
            return;
        }

        var pref = parseInt(localStorage.getItem(job.batchPrefKey) || String(DEFAULT_BATCH_SIZE), 10);
        if (!(pref > 0)) pref = DEFAULT_BATCH_SIZE;

        var promptText =
            job === JOBS.seen
                ? "seen without FT: " + allIds.length + " total, done " + doneCount + ", remaining " + pending.length
                : "backfill: FT + bookmarked-without-FT = " +
                  allIds.length +
                  ", done " +
                  doneCount +
                  ", remaining " +
                  pending.length;

        var batchInput = window.prompt(
            promptText +
                "\n\nBatch size? (default " +
                DEFAULT_BATCH_SIZE +
                "; ~" +
                DEFAULT_DELAY_MS / 1000 +
                "s each; keep this tab open)\nCancel to exit.",
            String(Math.min(pref, pending.length))
        );
        if (batchInput === null) return;

        var batchSize = parseInt(String(batchInput).trim(), 10);
        if (!(batchSize > 0)) {
            alert("Invalid batch size.");
            return;
        }
        localStorage.setItem(job.batchPrefKey, String(batchSize));

        var queue = pending.slice(0, batchSize);
        var ok = confirm(
            "Process " +
                queue.length +
                " / " +
                pending.length +
                " remaining (~" +
                Math.ceil((queue.length * DEFAULT_DELAY_MS) / 60000) +
                " min).\nKeep this tab open. Continue?"
        );
        if (!ok) return;

        var state = emptyState({
            status: "running",
            job: jobName,
            queue: queue,
            index: 0,
            batchSize: batchSize,
            missingWorkIds: [],
            changedWorkIds: [],
            message: "Starting batch of " + queue.length + "…",
        });
        setState(job, state);
        location.assign("/works/" + queue[0]);
    }

    function stopJob(job) {
        var state = getState(job);
        state.status = "idle";
        state.message =
            "Stopped. done=" + countDone(job) + ", remaining=" + pendingWorkIds(job).length + ".";
        setState(job, state);
    }

    function advance(job, state, result) {
        var status = result && result.status ? result.status : result;
        var workId = (result && result.workId) || state.lastWorkId;

        if (result && result.recordMissing && result.workId) {
            recordMissingBookmark(result.workId, { deleted: !!result.recordDeletedMissing });
            if (!state.missingWorkIds) state.missingWorkIds = [];
            if (state.missingWorkIds.indexOf(String(result.workId)) === -1) {
                state.missingWorkIds.push(String(result.workId));
            }
            state.missing += 1;
        } else if (status === "created") {
            state.created += 1;
            recordChangedWork(state, workId);
        } else if (status === "updated") {
            state.updated += 1;
            recordChangedWork(state, workId);
        } else if (status === "stamped") {
            state.stamped += 1;
            recordChangedWork(state, workId);
        } else if (
            status === "skipped-already-maker" ||
            status === "skipped-already-stamped" ||
            status === "skipped-unavailable" ||
            status === "unchanged" ||
            status === "no-bookmark-form" ||
            status === "no-form"
        ) {
            state.skipped += 1;
        } else if (status === "no-bookmark") state.missing += 1;
        else state.failed += 1;

        if (isResultDone(status) && workId) markWorkDone(job, workId);

        state.lastStatus = status;
        state.index += 1;

        if (state.index >= state.queue.length) {
            var remaining = pendingWorkIds(job).length;
            state.status = "idle";
            state.message =
                "Batch done. created=" +
                state.created +
                " updated=" +
                state.updated +
                " stamped=" +
                state.stamped +
                " missing=" +
                (state.missing || 0) +
                " skipped=" +
                state.skipped +
                " failed=" +
                state.failed +
                " · changed " +
                (state.changedWorkIds ? state.changedWorkIds.length : 0) +
                " · done " +
                countDone(job) +
                " · remaining " +
                remaining;
            state.showMissingReminder = !!(
                job.trackMissing &&
                state.missingWorkIds &&
                state.missingWorkIds.length
            );
            setState(job, state);
            if (state.changedWorkIds && state.changedWorkIds.length) {
                renderChangedWorks(job, state.changedWorkIds);
            }
            if (state.showMissingReminder) renderMissingReminder(state.missingWorkIds, true);
            return;
        }

        var delay = status === "rate-limited" ? RATE_LIMIT_DELAY_MS : state.delayMs;
        state.message = "Next " + (state.index + 1) + "/" + state.queue.length + " in " + delay / 1000 + "s…";
        setState(job, state);
        setTimeout(function () {
            var current = getState(job);
            if (current.status !== "running") return;
            location.assign("/works/" + current.queue[current.index]);
        }, delay);
    }

    function runOnWorkPage(job) {
        var state = getState(job);
        if (state.status !== "running") return;

        var workId = getWorkIdFromPath(location.pathname);
        if (!workId) return;

        var expected = state.queue[state.index];
        if (expected && workId !== expected) {
            var found = state.queue.indexOf(workId);
            if (found === -1) {
                state.message = "Current work is not in the queue. Use Stop.";
                setState(job, state);
                return;
            }
            state.index = found;
        }

        state.lastWorkId = workId;
        state.message = "Processing " + (state.index + 1) + "/" + state.queue.length + " (work " + workId + ")…";
        setState(job, state);

        processCurrentWorkPage(job, workId).then(function (result) {
            var latest = getState(job);
            if (latest.status !== "running") return;
            if (result.status === "rate-limited") {
                latest.message = "Rate limited. Waiting longer…";
                setState(job, latest);
            }
            advance(job, latest, result);
        });
    }

    function recordChangedWork(state, workId) {
        if (!workId) return;
        if (!state.changedWorkIds) state.changedWorkIds = [];
        workId = String(workId);
        if (state.changedWorkIds.indexOf(workId) === -1) state.changedWorkIds.push(workId);
    }

    function bannerShell(id, light) {
        var el = document.getElementById(id);
        if (!el) {
            el = document.createElement("div");
            el.id = id;
            document.documentElement.appendChild(el);
        }
        // Same position/size always; only colors change for light (Userscripts-menu-like) panels.
        el.style.cssText = light
            ? "position:fixed;z-index:99999;right:12px;bottom:12px;max-width:420px;max-height:60vh;overflow:auto;padding:10px 12px;background:#fff;color:#2a2a2a;font:13px/1.4 sans-serif;border:1px solid #ccc;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.18)"
            : "position:fixed;z-index:99999;right:12px;bottom:12px;max-width:420px;max-height:60vh;overflow:auto;padding:10px 12px;background:#111;color:#fff;font:13px/1.4 sans-serif;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.35)";
        return el;
    }

    function renderWorkLinkPanel(panelId, titleText, ids, onClear) {
        var panel = bannerShell(panelId);
        panel.innerHTML = "";

        var title = document.createElement("div");
        title.style.fontWeight = "600";
        title.textContent = titleText;
        panel.appendChild(title);

        var list = document.createElement("div");
        list.style.marginTop = "8px";
        ids.forEach(function (id) {
            var row = document.createElement("div");
            row.style.marginTop = "4px";
            var link = document.createElement("a");
            link.href = workUrl(id);
            link.target = "_blank";
            link.rel = "noopener";
            link.style.color = "#8ec7ff";
            link.textContent = workUrl(id);
            row.appendChild(link);
            list.appendChild(row);
        });
        panel.appendChild(list);

        var actions = document.createElement("div");
        actions.style.marginTop = "10px";

        function addBtn(label, onClick) {
            var btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = label;
            btn.style.cssText = "margin-right:8px;cursor:pointer;";
            btn.addEventListener("click", onClick);
            actions.appendChild(btn);
        }

        addBtn("Copy links", function () {
            var text = ids.map(workUrl).join("\n");
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text);
            } else {
                window.prompt("Copy these links:", text);
            }
        });
        if (onClear) {
            addBtn("Clear list", function () {
                onClear();
                panel.remove();
            });
        }
        addBtn("Dismiss", function () {
            panel.remove();
        });
        panel.appendChild(actions);
        return panel;
    }

    function renderChangedWorks(job, workIds) {
        var ids = (workIds || []).map(String);
        if (!ids.length) return;
        renderWorkLinkPanel(
            "notes-batch-changed-panel",
            job.label + ": changed bookmarks (" + ids.length + ")",
            ids,
            null
        );
    }

    function clearMissingIds(ids) {
        var idSet = {};
        (ids || []).forEach(function (id) {
            idSet[String(id)] = true;
        });
        var s = getState(JOBS.backfill);
        s.missingWorkIds = (s.missingWorkIds || []).filter(function (id) {
            return !idSet[String(id)];
        });
        s.showMissingReminder = s.missingWorkIds.length > 0;
        setState(JOBS.backfill, s);
        setMissingList(
            getMissingList().filter(function (item) {
                return !idSet[String(item.workId)];
            })
        );
    }

    function paintMissingReminderPanel(items) {
        if (!items.length) {
            alert("notes-batch: no Missing Bookmark records.");
            return;
        }

        var deletedItems = items.filter(function (item) {
            return !!item.deleted;
        });
        var otherItems = items.filter(function (item) {
            return !item.deleted;
        });
        var allIds = items.map(function (item) {
            return String(item.workId);
        });

        var panel = bannerShell("notes-batch-missing-panel", true);
        panel.innerHTML = "";

        var title = document.createElement("div");
        title.style.fontWeight = "600";
        title.textContent = "Missing Bookmark (" + items.length + ")";
        panel.appendChild(title);

        function appendSection(label, sectionItems, withActions) {
            if (!sectionItems.length) return;
            var heading = document.createElement("div");
            heading.style.marginTop = "10px";
            heading.style.fontWeight = "600";
            heading.textContent = label + " (" + sectionItems.length + ")";
            panel.appendChild(heading);
            sectionItems.forEach(function (item) {
                var id = String(item.workId);
                var row = document.createElement("div");
                row.style.cssText =
                    "display:flex;align-items:center;gap:6px;margin-top:4px;min-width:0;";

                var link = document.createElement("a");
                link.href = workUrl(id);
                link.target = "_blank";
                link.rel = "noopener";
                link.style.cssText =
                    "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#900;";
                link.textContent = workUrl(id);
                link.title = workUrl(id);
                row.appendChild(link);

                if (withActions) {
                    var keep = document.createElement("button");
                    keep.type = "button";
                    keep.textContent = "✔️";
                    keep.title = "keep";
                    keep.style.cursor = "pointer";
                    keep.addEventListener("click", function () {
                        clearMissingIds([id]);
                        var next = getMissingList();
                        if (!next.length) panel.remove();
                        else paintMissingReminderPanel(next);
                    });
                    row.appendChild(keep);

                    var remove = document.createElement("button");
                    remove.type = "button";
                    remove.textContent = "❌";
                    remove.title = "remove FT";
                    remove.style.cursor = "pointer";
                    remove.addEventListener("click", function () {
                        removeWorksFromFicTracker([id]);
                        clearMissingIds([id]);
                        var next = getMissingList();
                        if (!next.length) panel.remove();
                        else paintMissingReminderPanel(next);
                    });
                    row.appendChild(remove);
                }

                panel.appendChild(row);
            });
        }

        if (deletedItems.length) {
            var hint = document.createElement("div");
            hint.style.cssText = "margin-top:6px;opacity:0.85;";
            hint.textContent = "✔️ keep / ❌ remove FT";
            panel.appendChild(hint);
            appendSection("Deleted + no bookmark", deletedItems, true);
        }
        appendSection("Still available, no bookmark", otherItems, false);

        var actions = document.createElement("div");
        actions.style.marginTop = "10px";

        function addBtn(label, onClick) {
            var btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = label;
            btn.style.cssText = "margin-right:8px;cursor:pointer;";
            btn.addEventListener("click", onClick);
            actions.appendChild(btn);
        }

        addBtn("Copy links", function () {
            var text = allIds.map(workUrl).join("\n");
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text);
            } else {
                window.prompt("Copy these links:", text);
            }
        });
        addBtn("Recheck deleted", function () {
            renderMissingReminder(null, true);
        });
        addBtn("Clear list", function () {
            setMissingList([]);
            var s = getState(JOBS.backfill);
            s.missingWorkIds = [];
            s.showMissingReminder = false;
            setState(JOBS.backfill, s);
            panel.remove();
        });
        addBtn("Dismiss", function () {
            dismissMissingReminderFlag();
            panel.remove();
        });
        panel.appendChild(actions);
    }

    function renderMissingReminder(workIds, forceRecheck) {
        var stored = getMissingList();
        var idFilter = null;
        if (workIds && workIds.length) {
            idFilter = {};
            workIds.forEach(function (id) {
                idFilter[String(id)] = true;
            });
        }

        var items = stored.filter(function (item) {
            return !idFilter || idFilter[String(item.workId)];
        });
        if (!items.length && stored.length) items = stored.slice();
        if (!items.length) {
            alert("notes-batch: no Missing Bookmark records.");
            return;
        }

        if (!forceRecheck) {
            paintMissingReminderPanel(items);
            return;
        }

        var panel = bannerShell("notes-batch-missing-panel", true);
        panel.innerHTML = "";
        var title = document.createElement("div");
        title.style.fontWeight = "600";
        title.textContent = "Missing Bookmark";
        panel.appendChild(title);
        var status = document.createElement("div");
        status.style.marginTop = "6px";
        status.textContent = "Rechecking works for deleted/404…";
        panel.appendChild(status);

        reclassifyMissingDeleted(
            function (done, total, workId) {
                status.textContent =
                    "Rechecking deleted/404: " + done + "/" + total + " (work " + workId + ")…";
            },
            idFilter
        ).then(function () {
            var refreshed = getMissingList().filter(function (item) {
                return !idFilter || idFilter[String(item.workId)];
            });
            if (!refreshed.length) refreshed = getMissingList();
            paintMissingReminderPanel(refreshed);
        });
    }

    function renderBanner(job, state) {
        state = state || getState(job);
        var existing = document.getElementById(job.bannerId);
        var show = state.status === "running" || (state.message && /Done|Stopped/.test(state.message));
        if (!show) {
            if (existing) existing.remove();
            return;
        }

        var banner = existing || bannerShell(job.bannerId);
        banner.id = job.bannerId;
        banner.innerHTML = "";

        var title = document.createElement("div");
        title.style.fontWeight = "600";
        title.textContent = job.label;
        banner.appendChild(title);

        var msg = document.createElement("div");
        msg.style.marginTop = "4px";
        msg.textContent = state.message || "";
        banner.appendChild(msg);

        if (state.status !== "running" && state.changedWorkIds && state.changedWorkIds.length) {
            var changedBtn = document.createElement("button");
            changedBtn.type = "button";
            changedBtn.textContent = "Show changed (" + state.changedWorkIds.length + ")";
            changedBtn.style.cssText = "margin-top:8px;margin-right:8px;cursor:pointer;";
            changedBtn.addEventListener("click", function () {
                renderChangedWorks(job, state.changedWorkIds);
            });
            banner.appendChild(changedBtn);
        }

        if (state.status !== "running" && state.missingWorkIds && state.missingWorkIds.length) {
            var missingBtn = document.createElement("button");
            missingBtn.type = "button";
            missingBtn.textContent = "Show missing (" + state.missingWorkIds.length + ")";
            missingBtn.style.cssText = "margin-top:8px;margin-right:8px;cursor:pointer;";
            missingBtn.addEventListener("click", function () {
                renderMissingReminder(state.missingWorkIds);
            });
            banner.appendChild(missingBtn);
        }

        var btn = document.createElement("button");
        btn.type = "button";
        btn.style.cssText = "margin-top:8px;cursor:pointer;";
        if (state.status === "running") {
            btn.textContent = "Stop";
            btn.addEventListener("click", function () {
                stopJob(job);
            });
        } else {
            btn.textContent = "Dismiss";
            btn.addEventListener("click", function () {
                var s = getState(job);
                s.message = "";
                if (job === JOBS.backfill) s.showMissingReminder = false;
                setState(job, s);
            });
        }
        banner.appendChild(btn);
    }

    var NOTES_MENU_ORDER = [
        "ao3ext-notes-seen-notes",
        "ao3ext-notes-maker-backfill",
        "ao3ext-notes-ft-missing",
    ];

    function getOrCreateNotesMenu() {
        var container = document.getElementById("ao3ext-notes-menu");
        if (!container) {
            var headerMenu = document.querySelector("#header ul.primary.navigation.actions");
            if (!headerMenu) return null;
            container = document.createElement("li");
            container.className = "dropdown";
            container.id = "ao3ext-notes-menu";
            container.setAttribute("aria-haspopup", "true");
            container.innerHTML =
                '<a class="dropdown-toggle" href="/" data-toggle="dropdown" data-target="#">Notes</a>' +
                '<ul class="menu dropdown-menu"></ul>';
            var searchItem = headerMenu.querySelector("li.search");
            var scriptConfig = document.getElementById("scriptconfig");
            if (scriptConfig && scriptConfig.parentNode === headerMenu) {
                headerMenu.insertBefore(container, scriptConfig.nextSibling);
            } else if (searchItem) {
                headerMenu.insertBefore(container, searchItem);
            } else {
                headerMenu.appendChild(container);
            }
        }
        return container.querySelector(".dropdown-menu");
    }

    function addNotesMenuItem(id, label, onClick) {
        var menu = getOrCreateNotesMenu();
        if (!menu || menu.querySelector("#" + id)) return;

        var item = document.createElement("li");
        var link = document.createElement("a");
        link.href = "javascript:void(0);";
        link.id = id;
        link.textContent = label;
        link.addEventListener("click", function (event) {
            event.preventDefault();
            onClick();
        });
        item.appendChild(link);

        var order = NOTES_MENU_ORDER.indexOf(id);
        var inserted = false;
        for (var i = 0; i < menu.children.length; i++) {
            var childLink = menu.children[i].querySelector("a[id]");
            var childOrder = childLink ? NOTES_MENU_ORDER.indexOf(childLink.id) : -1;
            if (order !== -1 && (childOrder === -1 || order < childOrder)) {
                menu.insertBefore(item, menu.children[i]);
                inserted = true;
                break;
            }
        }
        if (!inserted) menu.appendChild(item);
    }

    function addHeaderControls() {
        addNotesMenuItem("ao3ext-notes-seen-notes", "Seen Notes", function () {
            startJob("seen");
        });
        addNotesMenuItem("ao3ext-notes-maker-backfill", "Maker Backfill", function () {
            startJob("backfill");
        });
        addNotesMenuItem("ao3ext-notes-ft-missing", "Missing Bookmark", function () {
            renderMissingReminder();
        });
    }

    addHeaderControls();

    var running = findRunningJob();
    if (running) {
        renderBanner(running);
        if (isWorkPagePath(location.pathname)) runOnWorkPage(running);
    } else {
        var backfillIdle = getState(JOBS.backfill);
        // Do not auto-open Missing panel on every navigation; open from Notes menu
        // or the Done banner "Show missing" button. Recheck results stay in storage.
        var seenIdle = getState(JOBS.seen);
        if (seenIdle.message && /Done|Stopped/.test(seenIdle.message)) renderBanner(JOBS.seen, seenIdle);
        if (backfillIdle.message && /Done|Stopped/.test(backfillIdle.message)) {
            renderBanner(JOBS.backfill, backfillIdle);
        }
    }
})();
