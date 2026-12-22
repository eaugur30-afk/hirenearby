/* hn-brain.js  (the Helper's built-in brain, version 1.0.0)
   Rule-based, free, no API key, works offline. It decides what the Helper says and what the page should DO.
   It never touches the page itself: it returns {text, chips, candidates, actions} and the page carries them out.
   Needs hn-core.js loaded first. Covered by tests/test_brain.js and hn/selftest.html. */
(function (root, factory) {
  var HNcore = (typeof module === 'object' && module.exports) ? require('./hn-core.js') : root.HN;
  var api = factory(HNcore);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HN = Object.assign(root.HN || {}, api);
})(typeof self !== 'undefined' ? self : this, function (HN) {
  'use strict';

  /* opts:
       cfg          settings (hn-config.js)
       finder       HN.createFinder(...) result (can be null: then "find my house" explains how to tap the map)
       getSelected  () => null | {n, pid, address, outlined, grass, drive, path, lot}
       getStep      () => 0..4 on the lawn page, or -1 on pages that have no steps
  */
  function createBrain(opts) {
    var cfg = HN.cfg(opts.cfg), finder = opts.finder || null;
    var getSelected = opts.getSelected || function () { return null; };
    var getStep = opts.getStep || function () { return -1; };
    var S = { awaiting: null, cands: [], street: '', after: null, afterKinds: null, afterNote: '', misses: 0, unknowns: 0, turns: 0 };

    function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9$]+/g, ' ').replace(/\s+/g, ' ').trim(); }
    function has(t, re) { return re.test(t); }
    function phoneLine() { return cfg.phone ? 'You can call or text ' + cfg.phone + '.' : ''; }
    function chips(list) { return list; }
    var MENU = ['Find my house', 'How much will it cost?', "What's in the plans?", 'When and where do you work?', 'Talk to a person'];

    function out(intent, text, extra) {
      var r = { intent: intent, text: text, chips: [], candidates: [], actions: [] };
      if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k]; });
      return r;
    }

    /* ---------- texts ---------- */
    function plansText() {
      return 'Two plans:\n• Basic: we mow your whole lawn and blow off the driveway and walks.\n• Premium: everything in Basic, plus weed whipping the edges and fences.\n' +
        'You choose how many visits (any number, per week or per month) and whether you pay weekly or monthly.';
    }
    function howText() {
      return 'It takes about a minute:\n1. Zoom the map and tap your house (or tell me your address).\n2. You see your lawn and driveway measured, and the time per visit.\n3. Pick Basic or Premium.\n4. Pick how many visits.\n5. Enter your name and phone. The boss confirms the price before your first visit.';
    }
    function whereWhenText() {
      return 'We work ' + cfg.hours + ' in ' + cfg.area + '.' + (cfg.phone ? ' Questions about a day or time? Call or text ' + cfg.phone + '.' : '');
    }
    function contactReply() {
      var r = out('person', cfg.phone ? ('A real person is happy to help. Call or text ' + cfg.phone + '. We work ' + cfg.hours + '.')
        : 'A real person will help you. Finish the sign-up and the boss will contact you, or use the request form on the main page.');
      r.actions.push({ type: 'contact' }); r.chips = ['Find my house', 'How much will it cost?'];
      return r;
    }
    function priceText(h) {
      var st = HN.statsOf(h), basic = HN.perVisit(st, 'basic', cfg), prem = HN.perVisit(st, 'premium', cfg), t1 = HN.totals(basic, 1, 'week', cfg), t1p = HN.totals(prem, 1, 'week', cfg);
      return 'For ' + h.address + ': about ' + HN.fmtNum(st.grass) + ' sq ft of lawn and ' + HN.fmtNum(st.hard) + ' sq ft of driveway and walks. A visit takes about ' + HN.fmtTime(HN.visitMinutes(st, cfg)) + '.\n' +
        '• Basic: about ' + HN.fmtMoney(basic) + ' a visit (about ' + HN.fmtMoney(t1.month) + ' a month with 1 visit a week).\n' +
        '• Premium: about ' + HN.fmtMoney(prem) + ' a visit (about ' + HN.fmtMoney(t1p.month) + ' a month with 1 visit a week).\n' +
        (cfg.overheadPerVisit > 0 ? 'These are estimates and include gas and equipment.' : 'These are estimates.') + ' The boss confirms the final price before your first visit.';
    }
    function describeHouse(c) { return c.address + (c.nb ? ' (' + c.nb + ')' : ''); }

    /* ---------- finding a house ---------- */
    function askAddress(msg, after) {
      S.awaiting = 'address'; if (after) S.after = after;
      var r = out('find', msg || 'Sure. What is your address? Type the house number and street, like 4500 Normandy. You can also tap your house on the map.');
      r.chips = ['Cancel']; return r;
    }
    function doFind(query, after) {
      if (!finder) return out('find', 'I can only find houses on the map page. Tap Find my house there, or zoom in and tap your house.');
      var q = query;
      if (S.street && /^\s*\d{1,6}\s*$/.test(query)) q = query.trim() + ' ' + S.street;
      var res = finder.find(q, 5);
      if (after) S.after = after;
      if (res.mode === 'exact' || res.mode === 'near') {
        S.cands = res.candidates; S.awaiting = 'pick'; S.misses = 0; S.street = '';
        var r;
        if (res.mode === 'exact' && res.candidates.length === 1) r = out('find', 'Is this your house?\n' + describeHouse(res.candidates[0]));
        else if (res.mode === 'exact') r = out('find', 'I found more than one. Which one is yours?');
        else r = out('find', "I couldn't find that exact number. Did you mean one of these?");
        r.candidates = res.candidates.map(function (c) { return { pid: c.pid, n: c.n, outlined: c.outlined, address: c.address, label: describeHouse(c) }; });
        r.chips = res.candidates.length === 1 ? ['Yes, that is mine', 'No, search again'] : ['None of these'];
        return r;
      }
      if (res.mode === 'street' && res.streets.length) {
        S.awaiting = 'address'; S.street = res.streets[0].label; S.misses = 0;
        var r2 = out('find', res.streets.length === 1 ? ('Which number on ' + res.streets[0].label + '?') : ('Which street is it? ' + res.streets.map(function (s) { return s.label; }).join(', ') + '. Add your house number too.'));
        r2.chips = ['Cancel']; return r2;
      }
      S.misses++; S.awaiting = 'address';
      if (S.misses >= 2) {
        var r3 = out('find', "I still can't find it. The map may not have that address. Zoom in and tap your house on the map" + (cfg.phone ? ', or call or text ' + cfg.phone + ' and we will add it.' : '.'));
        r3.chips = ['Talk to a person', 'Cancel']; S.misses = 0; S.awaiting = null; return r3;
      }
      var r4 = out('find', "I couldn't find that in Briarcliff. Try just the house number and street, like 4500 Normandy, or tap your house on the map.");
      r4.chips = ['Cancel']; return r4;
    }
    function followAfter(c, base) {
      // after the house is confirmed, finish what the visitor first asked
      var a = S.after, kinds = S.afterKinds, note = S.afterNote; S.after = null; S.afterKinds = null; S.afterNote = '';
      if (a === 'price' && c.outlined) {
        base.text += '\n\n' + priceText({ address: c.address, grass: c.grass, drive: c.drive, path: c.path });
      } else if (a === 'flag') {
        if (kinds && kinds.length) {
          base.actions.push({ type: 'flag', kinds: kinds, note: note, pid: c.pid, n: c.n });
          base.text += '\n\nAnd I sent your note to the boss: they will check the ' + kindWords(kinds) + ' on that house and fix the outline. Thank you!';
        } else {
          S.awaiting = 'flag_kind'; S.flagTarget = c;
          base.text += '\n\nWhat looks wrong?'; base.chips = ['The lawn', 'The driveway', 'Walks and paths', 'Not my house', 'Something else'];
        }
      }
      return base;
    }
    function chosen(c) {
      // c: {pid, n, outlined, address}
      S.awaiting = null; S.cands = []; S.street = '';
      var r;
      if (c.outlined) r = out('select', 'Got it. I am showing ' + c.address + ' on the map now.');
      else r = out('select', 'I found ' + c.address + '. We have not measured that yard yet, so I cannot show square feet. I let the boss know so it can be added soon.' + (cfg.phone ? ' You can also call or text ' + cfg.phone + '.' : ''));
      r.actions.push({ type: 'select_home', pid: c.pid, n: c.n, outlined: !!c.outlined, from: 'helper' });
      r.chips = c.outlined ? ['How much will it cost?', 'Something looks wrong'] : ['Talk to a person'];
      // keep the numbers for a follow-up price answer
      var full = c; return followAfter(full, r);
    }

    /* ---------- flagging a mistake ---------- */
    var KIND_WORDS = { lawn: 'lawn', driveway: 'driveway', walks: 'walks and paths', wrong_house: 'house', photo: 'photo', other: 'outline' };
    function kindWords(kinds) { return kinds.map(function (k) { return KIND_WORDS[k] || k; }).join(' and '); }
    function kindsIn(t) {
      var k = [];
      if (has(t, /\b(not my house|wrong house|different house|isnt my house|thats not mine|not mine|wrong address|wrong place)\b/)) k.push('wrong_house');
      if (has(t, /\b(grass|lawn|yard|turf|red)\b/)) k.push('lawn');
      if (has(t, /\b(driveway|drive|pavement|concrete|blacktop|asphalt|blue)\b/)) k.push('driveway');
      if (has(t, /\b(walk|walks|sidewalk|walkway|path|paths|purple|patio)\b/)) k.push('walks');
      if (has(t, /\b(photo|picture|image|old|outdated|new (addition|fence|deck|pool|shed)|fence|pool|shed|deck)\b/)) k.push('photo');
      return k;
    }
    function flagReply(sel, kinds, rawText) {
      var note = HN.scrub(rawText, 300);
      if (!kinds.length) {
        S.awaiting = 'flag_kind'; S.flagTarget = sel; S.afterNote = note;
        var r = out('flag', 'Thanks for telling me. What looks wrong on ' + sel.address + '?');
        r.chips = ['The lawn', 'The driveway', 'Walks and paths', 'Not my house', 'Something else']; return r;
      }
      var r2 = out('flag', 'Thank you. I sent that to the boss. They will look at ' + sel.address + ' on the map and fix the ' + kindWords(kinds) + ' outline if it is off. You do not need to do anything else.');
      r2.actions.push({ type: 'flag', kinds: kinds, note: note, pid: sel.pid, n: sel.n }); r2.chips = ['How much will it cost?', 'Talk to a person'];
      return r2;
    }

    /* ---------- the main entry ---------- */
    var brain = {
      state: S,
      menu: MENU,
      greeting: function () {
        var r = out('greet', "Hi! I'm the " + cfg.brand + ' helper, an automatic helper (not a person). I can find your house on the map, tell you what a visit costs, or explain the plans. What do you need?');
        r.chips = MENU.slice(); return r;
      },
      /* used by the optional AI mode (and any other code): do what a typed message would do, without typing it */
      findAddress: function (query) { return doFind(String(query == null ? '' : query).slice(0, 160)); },
      flagSelected: function (kinds, note) {
        var sel = getSelected(), ks = (kinds || []).filter(function (k) { return KIND_WORDS[k]; });
        if (!sel) { S.afterKinds = ks; S.afterNote = HN.scrub(note || '', 300); return askAddress('Which house is it? Type the house number and street, or tap it on the map.', 'flag'); }
        return flagReply(sel, ks, note || '');
      },
      contact: function () { return contactReply(); },
      reset: function () { S.awaiting = null; S.cands = []; S.street = ''; S.after = null; S.afterKinds = null; S.afterNote = ''; S.misses = 0; },
      /* the page tells the Helper that the visitor picked a house on the map (tap, search or the Helper itself) */
      onSelected: function (h) {
        S.awaiting = null; S.cands = [];
        var r;
        if (h && h.outlined) {
          var st = HN.statsOf(h);
          r = out('selected', 'That is ' + h.address + '. I measured about ' + HN.fmtNum(st.grass) + ' sq ft of lawn and ' + HN.fmtNum(st.hard) + ' sq ft of driveway and walks. Want a price, or does something look wrong?');
          r.chips = ['How much will it cost?', 'Something looks wrong'];
        } else if (h) {
          r = out('selected', 'That is ' + (h.address || 'that house') + '. We have not measured that yard yet. I let the boss know so it can be added.' + (cfg.phone ? ' You can call or text ' + cfg.phone + ' in the meantime.' : ''));
          r.chips = ['Talk to a person'];
        } else r = out('selected', 'Okay.');
        return r;
      },
      /* the visitor tapped one of the candidate buttons */
      choose: function (pidOrIndex) {
        var c = null;
        if (typeof pidOrIndex === 'number' && pidOrIndex < 100 && S.cands[pidOrIndex]) c = S.cands[pidOrIndex];
        else S.cands.forEach(function (x) { if (String(x.pid) === String(pidOrIndex)) c = x; });
        if (!c) return out('find', 'Sorry, I lost track of that. Type your address again.');
        var rec = finder && finder.byPid ? finder.byPid(c.pid) : null; rec = rec || c;
        var hs = opts.getHomeStats ? opts.getHomeStats(c.pid) : null;
        return chosen(Object.assign({}, rec, hs || {}, { outlined: !!rec.outlined }));
      },
      say: function (text) {
        S.turns++;
        var raw = String(text == null ? '' : text).slice(0, 400), t = norm(raw), sel = getSelected(), r;

        // 1. things that cancel whatever we were waiting for
        if (has(t, /^(cancel|never mind|nevermind|nvm|stop|forget it|no thanks|no thank you)$/) || has(t, /^(cancel|never mind|nevermind) /)) {
          S.awaiting = null; S.cands = []; S.street = ''; S.after = null;
          r = out('cancel', 'No problem. What else can I help with?'); r.chips = MENU.slice(); return r;
        }

        // 2. waiting for the visitor to choose among houses we showed
        if (S.awaiting === 'pick') {
          var idx = -1;
          if (has(t, /^(yes|yep|yeah|yup|correct|right|thats (it|mine|me|right|my house)|that one|that is mine|yes that is mine|yes thats mine|ok|okay|sure)( .*)?$/) && S.cands.length === 1) idx = 0;
          else if (has(t, /^(1|first|the first|first one|one)$/)) idx = 0;
          else if (has(t, /^(2|second|the second|second one|two)$/)) idx = 1;
          else if (has(t, /^(3|third|the third|third one|three)$/)) idx = 2;
          else if (has(t, /^(4|fourth|four)$/)) idx = 3;
          if (idx < 0) S.cands.forEach(function (c, i) { if (t.indexOf(norm(c.address)) >= 0) idx = i; });
          if (idx >= 0 && S.cands[idx]) return brain.choose(idx);
          if (has(t, /^(no|nope|nah|none|none of these|no search again|not it|wrong|search again|not mine|no thats not mine|no that is not mine)( .*)?$/)) { S.cands = []; return askAddress('Okay, let us try again. Type your house number and street.'); }
          S.awaiting = null; // they typed something new: treat it below
        }

        // 3. waiting for the address
        if (S.awaiting === 'address') {
          var looksLikeQuestion = has(t, /\b(how much|cost|price|plans?|hours|when|talk to|call|text|help)\b/) && !/\d/.test(t);
          if (!looksLikeQuestion) return doFind(raw);
          S.awaiting = null;
        }

        // 4. waiting for what looks wrong
        if (S.awaiting === 'flag_kind') {
          var tgt = S.flagTarget || sel;
          var map = [[/^(the )?(lawn|grass|yard)( .*)?$/, ['lawn']], [/^(the )?(driveway|drive)( .*)?$/, ['driveway']], [/^(walks?|walkways?|paths?|walks and paths|sidewalks?)( .*)?$/, ['walks']], [/^(not my house|wrong house|its not my house|that is not my house)$/, ['wrong_house']], [/^(something else|other|everything|all of it|the photo|the picture)$/, ['other']]];
          var kinds = null;
          map.forEach(function (m) { if (!kinds && m[0].test(t)) kinds = m[1]; });
          if (!kinds) { var k2 = kindsIn(t); if (k2.length) kinds = k2; }
          if (kinds && tgt) { S.awaiting = null; var note = S.afterNote || HN.scrub(raw, 300); S.afterNote = ''; return flagReply(tgt, kinds, note); }
          if (tgt && !has(t, /\b(how much|price|plans?|hours|when|talk to|call)\b/)) { S.awaiting = null; return flagReply(tgt, ['other'], raw); }
          S.awaiting = null;
        }

        // 5. everything else: find what the visitor means
        if (!t) { r = out('empty', 'Type a question, or tap one of the buttons.'); r.chips = MENU.slice(); return r; }

        var addr = finder ? finder.find(raw, 5) : { mode: 'none' };
        var addrHit = addr.mode === 'exact' && /\d/.test(t);
        var wantsPrice = has(t, /\b(how much|cost|costs|price|prices|pricing|quote|estimate|rate|rates|charge|fee|per visit|dollars?)\b|\$/);
        var flagWords = has(t, /\b(wrong|off|incorrect|not right|isnt right|doesnt look right|bad|mistake|error|too (big|small|much|little)|missing|inaccurate|isnt accurate|messed|way off|miss|fix|isnt correct|not correct|doesnt match|not my house|report|problem|looks? (off|wrong|weird|strange|odd))\b/);
        var flagSubject = has(t, /\b(grass|lawn|yard|driveway|drive|walk|walks|sidewalk|path|outline|outlines|map|measure|measured|measurement|size|square|sq ft|sqft|area|shape|house|photo|picture|red|blue|purple|color|highlight|shaded|boundary|lot|number|numbers|this)\b/);
        var isFlag = (flagWords && flagSubject) || has(t, /\b(not my house|wrong house|something (looks|is|seems) wrong|report a problem|report a mistake|this is wrong|thats wrong|that is wrong|looks wrong|isnt right|is wrong|isnt my (house|home|place)|is not my (house|home|place)|not my (home|place)|thats not my (house|home|place))\b/);
        /* complaints about one part of the picture ("the driveway looks too short", "it cut off my back yard") */
        var partWords = has(t, /\b(grass|lawn|yard|driveway|drive|walk|walks|walkway|walkways|sidewalk|path|paths|outline|outlines|shape|red|blue|purple)\b/);
        var partComplaint = has(t, /\b(too (big|small|much|little|short|long|wide|narrow|tiny|large|huge)|looks? (too |a little |a bit |kind of |pretty |really |very )?(short|long|small|big|bad|funny|incomplete|cut off|off|wrong|weird|strange|odd)|cut off|cuts? off|left out|leaves? out|leaving out|missing|misses|missed|not (all|the whole|the entire|covered|shown|there|outlined|measured|right|correct|accurate)|isnt (all|the whole|covered|shown|there|outlined|measured|right|correct|accurate)|doesnt (show|include|cover|reach|go|match|fit|extend|look|seem|have)|dont (show|include|cover|reach|match)|didnt (include|cover|get|catch|reach|measure)|shouldnt|should not|only (covers?|part|half|some)|half (of|my|the)|spills?|spilling|goes? (over|into|past|onto)|covers? (my )?(neighbou?r|next door|the road|the street))\b/);
        if (!isFlag && partComplaint && partWords && !has(t, /\b(what if|if my|if the|if it|do you|can you|will you|would you|could you)\b/)) isFlag = true;

        if (!isFlag && has(t, /\b(neighbou?rs?|next door|other (house|yard|lawn))\b/) && flagSubject) isFlag = true;
        var strongFlag = has(t, /\b(wrong|incorrect|inaccurate|mistake|error|not right|isnt right|isnt correct|too (big|small)|way off|not my house|messed|looks? (off|wrong))\b/);
        if (isFlag && wantsPrice && !strongFlag) isFlag = false;

        // greetings and thanks
        if (has(t, /^(hi|hello|hey|yo|howdy|good (morning|afternoon|evening)|sup|hiya)( there| helper)?$/)) return brain.greeting();
        if (has(t, /\b(thanks|thank you|thx|ty|appreciate it|cheers)\b/) && t.split(' ').length <= 6) { r = out('thanks', "You're welcome! Anything else?"); r.chips = MENU.slice(); return r; }
        if (has(t, /^(bye|goodbye|see ya|see you|later)\b/)) { r = out('bye', 'Bye! Come back any time.'); return r; }
        if (has(t, /\b(are you|r u) (a |an )?(bot|robot|ai|human|real|person|computer|machine)\b|\bis this (a |an )?(bot|ai|person|human|robot)\b|\bam i (talking|speaking|chatting) (to|with)\b/)) {
          r = out('bot', "I'm an automatic helper, not a person. I can answer questions about the plans and prices and find your house. For a real person" + (cfg.phone ? ', call or text ' + cfg.phone + '.' : ', finish the sign-up and the boss will contact you.')); r.chips = ['Talk to a person', 'Find my house']; return r;
        }

        if (has(t, /^(help|menu|options|\?|what can you do|what can i ask)$/)) return brain.greeting();

        // talk to a person
        if (has(t, /\b(talk to|speak (to|with)|real person|a human|human being|call (you|us|me|back|someone|somebody|a person)|give (you|us) a call|phone number|your number|your phone|text (you|us|him|someone)|contact (you|us|someone|the)|how (can|do) i (contact|reach)|reach (you|us|someone|a person)|customer service)\b/) || has(t, /^(call|phone|text|contact|person|human)$/)) { if (!addrHit && !isFlag) return contactReply(); }
        // a house address in the message
        if (isFlag && !addrHit) {
          var kinds2 = kindsIn(t);
          if (sel) return flagReply(sel, kinds2, raw);
          S.afterKinds = kinds2; S.afterNote = HN.scrub(raw, 300);
          return askAddress('I can help with that. Which house is it? Type the house number and street (like 4500 Normandy), or tap the house on the map.', 'flag');
        }
        if (addrHit) {
          var after = isFlag ? 'flag' : (wantsPrice ? 'price' : null);
          if (after === 'flag') { S.afterKinds = kindsIn(t); S.afterNote = HN.scrub(raw, 300); }
          return doFind(raw, after);
        }
        if (has(t, /\b(find (my )?(house|home|address|place|lot|yard)|(where is|wheres) my (house|home|yard)|my (house|home|address) is|i live (at|on)|located at|show me my (house|home|yard)|look up my|which house|pick my house|select my house|locate)\b/)) {
          return askAddress();
        }

        var asksBilling = !wantsPrice && has(t, /\b(how often|every week|every other|biweekly|weekly|monthly|per week|per month|billing|bill|billed|pay|paying|payment|payments|venmo|cash|zelle|credit card|invoice|how many visits|number of visits)\b/);
        if (asksBilling && !isFlag && !addrHit) {
          r = out('schedule', 'You pick how many visits you want, any number, per week or per month. You can be billed weekly or monthly. The monthly total is the main price, and you see the weekly price too. The boss confirms it before your first visit.' + (has(t, /\b(pay|paying|payment|payments|venmo|cash|zelle|credit card|invoice)\b/) ? ' You pay the boss after the work is done.' : ''));
          r.chips = ['How much will it cost?', 'Choose a plan']; return r;
        }
        if (wantsPrice) {
          if (sel && sel.outlined) { r = out('price', priceText(sel)); r.chips = ['Choose a plan', 'Something looks wrong']; return r; }
          if (sel && !sel.outlined) { r = out('price', 'We have not measured ' + sel.address + ' yet, so I cannot give an exact price. ' + (cfg.phone ? 'Call or text ' + cfg.phone + ' and the boss will quote it.' : 'Finish the sign-up and the boss will quote it.')); r.chips = ['Talk to a person']; return r; }
          return askAddress('I can price your exact lawn. What is your address? Type the house number and street, or tap your house on the map.', 'price');
        }
        if (isFlag) { // fallthrough safety
          if (sel) return flagReply(sel, kindsIn(t), raw);
          return askAddress('Which house is it? Type the house number and street, or tap it on the map.', 'flag');
        }

        if (has(t, /\b(snow|shovel|shoveling|shovelling|plow|plowing|ice|salt|winter)\b/)) {
          r = out('snow', 'Yes, we do snow too. You can join the Snow Plan from the main page (tap See the plans)' + (cfg.phone ? ', or call or text ' + cfg.phone + ' for a snow quote.' : '.')); r.chips = ['Talk to a person']; return r;
        }
        if (has(t, /\b(choose|pick|select|see|show me|take me to|go to|open) (a |the |my )?(plan|plans|packages?)\b/) && !has(t, /\b(what|difference|between|include|included|includes|which|compare)\b/)) {
          if (!sel) return askAddress('First I need your house. Tell me your address, or tap it on the map.');
          r = out('nav', 'Here are the plans.'); r.actions.push({ type: 'show_step', step: 1 }); return r;
        }
        if (has(t, /\b(plans?|basic|premium|package|packages|whip|whipping|weed|weeds|edge|edging|trim|trimming|included|include|includes|services?|what do you do|what do you offer|mow|mowing|blow|blowing)\b/)) {
          r = out('plans', plansText()); r.chips = ['How much will it cost?', 'Find my house']; return r;
        }
        if (has(t, /\b(how (does|do) (this|it|the site|that|the website)( work| go)?|how it works|how (do|can) i (start|begin|get started|use|book|sign|join)|how to (start|begin|use|book|sign)|what do i do|where do i (start|begin)|get started|steps|process|instructions|show me around|navigate|how can i)\b/)) {
          r = out('how', howText()); r.chips = ['Find my house', 'How much will it cost?']; return r;
        }
        // starting over
        if (has(t, /\b(start over|restart|reset|change (my )?house|different house|another house|pick again|new house|change address)\b/)) {
          r = out('nav', 'Okay, starting over. Tap your house on the map, or tell me your address.'); r.actions.push({ type: 'start_over' }); S.awaiting = null; r.chips = ['Find my house']; return r;
        }
        var step = getStep();
        if (has(t, /\b(book|sign ?up|sign me up|checkout|check out|join|register|get started|start (the )?(booking|sign ?up|plan))\b/)) {
          if (step < 0) { r = out('nav', 'Let us start with your house. Tell me your address.'); S.awaiting = 'address'; r.chips = ['Cancel']; return r; }
          if (!sel) { return askAddress('First I need your house. Tell me your address, or tap it on the map.'); }
          r = out('nav', 'Great. Pick a plan next.'); r.actions.push({ type: 'show_step', step: 1 }); return r;
        }
        if (has(t, /\b(details|my name|enter my)\b/)) {
          if (!sel) return askAddress('First I need your house. Tell me your address, or tap it on the map.');
          r = out('nav', 'Okay, taking you to your details.'); r.actions.push({ type: 'show_step', step: 3 }); return r;
        }

        var asksWhen = has(t, /\b(when|what (days|time|hours)|hours|are you open|open (on|during|today|tomorrow|late|early)|opening|available|availability|weekend|weekends|weekday|weekdays|saturday|sunday|evening|evenings|morning)\b/);
        var asksWhere = has(t, /\b(where|which areas?|serve|service area|do you (come|go|work|cover)|my area|neighbou?rhood|zip|briarcliff|kansas city|northland|cover|travel)\b/);
        if (asksWhen || asksWhere) { r = out('where_when', whereWhenText()); r.chips = ['Find my house', 'Talk to a person']; return r; }
        if (has(t, /\b(accurate|accuracy|how (do|did) you (measure|know|get)|measured|measure|measurement|square feet|sq ft|sqft|satellite|aerial|outline|outlines|outlined)\b/)) {
          r = out('accuracy', 'We outline each lawn, driveway and walk by hand on satellite photos, then calculate the square feet. If something looks off on your house, tell me and the boss will fix it.'); r.chips = ['Something looks wrong', 'Find my house']; return r;
        }
        if (has(t, /\b(privacy|private|my data|my info|information|saved|store|stored|record|recorded|logged|tracking|tracked|safe|secure)\b/)) {
          r = out('privacy', "Chats can be saved so we can fix map mistakes. Don't share phone numbers or passwords here. Use the sign-up form for your name and phone."); return r;
        }

        // moving around the page
        if (has(t, /\b(go back|back|previous)\b/)) {
          if (step > 0 && step < 4) { r = out('nav', 'Going back.'); r.actions.push({ type: 'show_step', step: step - 1 }); return r; }
          r = out('nav', "You're at the first step already."); return r;
        }
        if (has(t, /\b(next|continue|go on|move on|keep going)\b/)) {
          if (step >= 0 && step < 3) { r = out('nav', 'Okay.'); r.actions.push({ type: 'show_step', step: step + 1 }); return r; }
          r = out('nav', step < 0 ? 'Open the lawn page to start. Tell me your address and I will show your house.' : 'Fill in your details and tap Book my plan.'); return r;
        }
        if (has(t, /^(yes|yep|yeah|yup|ok|okay|sure|please|go ahead)$/)) { r = out('yes', 'Great. What would you like to do?'); r.chips = MENU.slice(); return r; }
        if (has(t, /^(no|nope|nah)$/)) { r = out('no', 'Okay. Let me know if you need anything.'); r.chips = MENU.slice(); return r; }

        // a lone street number or street name with nothing else: try the finder anyway
        if (finder && (addr.mode === 'street' || addr.mode === 'near')) return doFind(raw);

        // fallback
        S.unknowns++;
        r = out('unknown', "I'm not sure about that one. I can find your house, price your lawn, explain the plans, or connect you with a person" + (cfg.phone ? ' (' + cfg.phone + ').' : '.'));
        r.chips = MENU.slice(); r.actions.push({ type: 'log_unknown', text: HN.scrub(raw, 140), seq: S.unknowns });
        return r;
      }
    };
    return brain;
  }

  return { createBrain: createBrain };
});
