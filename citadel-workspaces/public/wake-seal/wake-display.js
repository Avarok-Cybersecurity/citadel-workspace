/**
 * What a push's notification says, from the verified notice (wake-anchors.js) and the recipient's
 * own display rules, kept on this browser and never sent to a server. One pure core, read by the
 * service worker (public/push-sw.js) and by the notification designer's preview, so the preview
 * cannot disagree with what is shown. A classic script defining `globalThis.CitadelWakeDisplay`.
 *
 * A push carries no message text (sender text D, docs/plans/wake-notifications-decisions.md): a
 * notification shows at most who sent it, what kind it is and which account it is for.
 *
 * `render(notice, rules)`: `notice` is the verified notice's fields (wake-seal.js `openNotice`) or
 * null; `rules` the account's rules or null for none kept. Anything unverified, a mailbox catch-up,
 * a sender muted here, or rules that are not well formed show the generic notification.
 * `indexedDbStore(indexedDB)`: `get(server, account)`, `put(server, account, rules)`.
 */
(function defineWakeDisplay(scope) {
  'use strict';

  var TITLE = 'Citadel Workspaces';
  var GENERIC_BODY = 'Something new is waiting';
  /** One notification for every catch-up, which a newer one updates (owner, 2026-12-14). */
  var MAILBOX_TAG = 'citadel-wake';
  var KINDS = ['Basic', 'Persistent', 'Call'];
  var KIND_TEXT = { Basic: 'Sent you a notification', Persistent: 'Needs your attention', Call: 'Is calling you' };
  /** Kinds that stay on screen until dismissed, and mark the app's icon. */
  var LASTING = { Basic: false, Persistent: true, Call: true };
  var MODES = ['default', 'mute', 'allow'];
  /** As the server's MAX_WAKE_PREF_SENDERS: no rule set names more senders. */
  var MAX_SENDERS = 256;
  var MAX_SENDER_ID = 255;
  var DB = 'citadel-wake-display';
  var STORE = 'rules';

  function show(sender, type, header) {
    return { sender: sender, type: type, header: header };
  }

  /** The owner's choice (sender text D): the sender and the kind, and no account line. */
  var DEFAULT_RULES = Object.freeze({
    version: 1,
    kinds: {
      Basic: { details: true, show: show(true, true, false) },
      Persistent: { details: true, show: show(true, true, false) },
      Call: { details: true, show: show(true, true, false) },
    },
    senders: {},
  });

  function isShow(value) {
    return value !== null && typeof value === 'object'
      && typeof value.sender === 'boolean' && typeof value.type === 'boolean' && typeof value.header === 'boolean';
  }

  function isKindRule(value) {
    return value !== null && typeof value === 'object' && typeof value.details === 'boolean' && isShow(value.show);
  }

  function isSenderRule(value) {
    return value !== null && typeof value === 'object' && MODES.indexOf(value.mode) !== -1
      && (value.show === null || isShow(value.show));
  }

  /** Whether `rules` is a rule set this core reads; anything else shows the generic notification. */
  function isRules(rules) {
    if (rules === null || typeof rules !== 'object' || rules.version !== 1) return false;
    if (rules.kinds === null || typeof rules.kinds !== 'object') return false;
    for (var i = 0; i < KINDS.length; i++) if (!isKindRule(rules.kinds[KINDS[i]])) return false;
    if (rules.senders === null || typeof rules.senders !== 'object') return false;
    var senders = Object.keys(rules.senders);
    if (senders.length > MAX_SENDERS) return false;
    for (var j = 0; j < senders.length; j++) {
      if (senders[j].length === 0 || senders[j].length > MAX_SENDER_ID || !isSenderRule(rules.senders[senders[j]])) return false;
    }
    return true;
  }

  function generic(tag) {
    return { title: TITLE, body: GENERIC_BODY, tag: tag, renotify: true, requireInteraction: false, badge: false };
  }

  function senderRule(rules, sender) {
    return Object.prototype.hasOwnProperty.call(rules.senders, sender) ? rules.senders[sender] : null;
  }

  function wakeText(notice, shown) {
    var parts = [];
    if (shown.type) parts.push(KIND_TEXT[notice.kind]);
    if (shown.header) parts.push(notice.account + ' · ' + notice.server);
    return { title: shown.sender ? notice.senderName : TITLE, body: parts.length > 0 ? parts.join(' — ') : GENERIC_BODY };
  }

  function render(notice, rules) {
    if (notice === null || typeof notice !== 'object' || KINDS.indexOf(notice.kind) === -1) return generic(MAILBOX_TAG);
    var tag = 'citadel-wake:' + notice.sender;
    var kept = rules === null ? DEFAULT_RULES : rules;
    if (!isRules(kept)) return generic(tag);
    var bySender = senderRule(kept, notice.sender);
    if (bySender !== null && bySender.mode === 'mute') return generic(tag);
    var byKind = kept.kinds[notice.kind];
    var lasting = LASTING[notice.kind];
    var shown = (bySender !== null && bySender.show) || byKind.show;
    var details = byKind.details || (bySender !== null && bySender.mode === 'allow');
    var text = details ? wakeText(notice, shown) : { title: TITLE, body: GENERIC_BODY };
    return { title: text.title, body: text.body, tag: tag, renotify: true, requireInteraction: lasting, badge: lasting };
  }

  function request(r) {
    return new Promise(function (resolve, reject) {
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }

  function rulesKey(server, account) {
    return server + '\n' + account;
  }

  function indexedDbStore(indexedDB) {
    var db = null;
    function open() {
      if (db === null) {
        var r = indexedDB.open(DB, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
        db = request(r).catch(function (error) { db = null; throw error; });
      }
      return db;
    }
    function inStore(mode, use) {
      return open().then(function (d) { return request(use(d.transaction(STORE, mode).objectStore(STORE))); });
    }
    return {
      get: function (server, account) {
        return inStore('readonly', function (s) { return s.get(rulesKey(server, account)); }).then(function (found) { return found === undefined ? null : found; });
      },
      put: function (server, account, rules) {
        if (!isRules(rules)) return Promise.reject(new Error('not a rule set'));
        return inStore('readwrite', function (s) { return s.put(rules, rulesKey(server, account)); });
      },
    };
  }

  scope.CitadelWakeDisplay = Object.freeze({
    render: render,
    isRules: isRules,
    indexedDbStore: indexedDbStore,
    DEFAULT_RULES: DEFAULT_RULES,
    KINDS: KINDS,
    KIND_TEXT: KIND_TEXT,
    TITLE: TITLE,
    GENERIC_BODY: GENERIC_BODY,
    MAX_SENDERS: MAX_SENDERS,
  });
})(globalThis);
