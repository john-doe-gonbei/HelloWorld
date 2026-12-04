(function () {
  var home = document.getElementById('home');
  var next = document.getElementById('next');
  var field = document.getElementById('field');
  var composing = false;
  var pending = false;
  var DELAY_MS = 1000; // 正解してから遷移するまでの猶予

  // ---- 打鍵音（Web Audioでノイズを叩いて「カタッ」という機械音を合成） ----
  var audioCtx = null;
  function getAudio() {
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
    return audioCtx;
  }
  function playClack(freq, dur, gainValue) {
    try {
      var ctx = getAudio();
      // 自動再生が許可される前に鳴らすと、あとで溜まった音が一斉に出てしまうので鳴らさない
      if (!ctx || ctx.state !== 'running') return;
      var size = Math.max(1, Math.floor(ctx.sampleRate * dur));
      var buffer = ctx.createBuffer(1, size, ctx.sampleRate);
      var data = buffer.getChannelData(0);
      for (var i = 0; i < size; i++) data[i] = Math.random() * 2 - 1;
      var noise = ctx.createBufferSource();
      noise.buffer = buffer;
      var filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = freq;
      filter.Q.value = 1.2;
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(gainValue, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
      noise.stop(ctx.currentTime + dur);
    } catch (e) { /* 再生できない環境は無視 */ }
  }
  function clickSoft() { playClack(2600 + Math.random() * 800, 0.018, 0.05); } // スクランブル中の細かい音
  function clickHard() { playClack(1500 + Math.random() * 400, 0.03, 0.14); }  // 文字確定の「カタッ」

  // ブラウザは最初の操作があるまで音を止めるので、操作されたら再生を許可する
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    window.addEventListener(ev, function () {
      var c = getAudio();
      if (c && c.state === 'suspended') c.resume();
    }, { passive: true });
  });

  // ---- タイプライター表示（スクランブル演出） ----
  var FRAME_MS = 55;    // 1コマの長さ（大きいほどゆっくり）
  var PRELUDE_MS = 600; // 表示が始まってから最初の一文字が動き出すまでの余韻
  var SCRAMBLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

  function isSpace(ch) { return /\s/.test(ch); }
  function isWide(ch) { return /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(ch); } // かな・漢字・全角
  function escapeHtml(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // data-text 内の <br> を改行として扱い、それ以外は1文字ずつのトークンに分解する
  function tokenize(text) {
    var tokens = [];
    var brRe = /<br\s*\/?>/gi;
    var lastIndex = 0, m;
    function pushChars(str) {
      Array.from(str).forEach(function (ch) {
        tokens.push({ type: isSpace(ch) ? 'space' : 'char', ch: ch });
      });
    }
    while ((m = brRe.exec(text))) {
      pushChars(text.slice(lastIndex, m.index));
      tokens.push({ type: 'br' });
      lastIndex = brRe.lastIndex;
    }
    pushChars(text.slice(lastIndex));
    return tokens;
  }

  function stopTyping(el) {
    if (el && el._timer) clearTimeout(el._timer);
  }

  // 全トークンを常に並べておく（未出現は不可視）ので、レイアウトは最初から完成形と同じ
  function render(el, queue, frame, withCursor) {
    // カーソルを付ける文字：いちばん最後に出現した文字。まだ何も出ていなければ先頭の文字（その左）
    var curIdx = -1, preIdx = -1;
    queue.forEach(function (q, i) { if (q.type !== 'br' && frame >= q.start) curIdx = i; });
    if (curIdx === -1) preIdx = queue.findIndex(function (q) { return q.type !== 'br'; });

    // 英文（data-wrap="word"）は、単語＋直後の空白をひと固まりにして、単語の途中で折り返さないようにする
    var byWord = el.getAttribute('data-wrap') === 'word';
    var html = '', word = '';
    function flush() { if (word) { html += '<span class="w">' + word + '</span>'; word = ''; } }
    queue.forEach(function (q, i) {
      if (q.type === 'br') { flush(); html += '<br>'; return; }
      var ch = escapeHtml(q.ch);
      var cls = 'c';
      var attr = '';
      if (frame < q.start) cls += ' p';
      else if (frame < q.end) {
        cls += ' s';
        attr = ' data-s="' + SCRAMBLE[Math.floor(Math.random() * SCRAMBLE.length)] + '"';
      }
      if (withCursor && i === curIdx) cls += ' last';
      if (withCursor && i === preIdx) cls += ' pre';
      var style = q.w ? ' style="width:' + q.w + 'px"' : '';
      var piece = '<span class="' + cls + '"' + attr + style + '>' + ch + '</span>';
      if (!byWord || isWide(q.ch)) { flush(); html += piece; return; }   // 日本語は単語にまとめない
      word += piece;
      if (q.type === 'space') flush();
    });
    flush();
    el.innerHTML = html;
  }

  function startTyping(el, onDone) {
    if (!el) return;
    stopTyping(el);
    var sound = el.hasAttribute('data-sound');
    if (sound) { var c0 = getAudio(); if (c0 && c0.state === 'suspended') { try { c0.resume(); } catch (e) {} } }

    // 空白と<br>はスクランブルさせず、順番が来たら即座に確定する
    // 改行のあとは、直前の行を打ち終えてから約1秒待って次の行を始める
    var BR_PAUSE = Math.round(1000 / FRAME_MS);
    var STEP = parseInt(el.getAttribute('data-step'), 10) || 5; // 文字ごとの出現間隔（コマ数。小さいほど速い）
    var cursor = 0, maxEnd = 0, afterBr = false;
    var queue = tokenize(el.getAttribute('data-text') || '').map(function (tok) {
      var start = cursor;
      if (afterBr) { start = Math.max(start, maxEnd + BR_PAUSE); afterBr = false; }
      var scr = STEP >= 5 ? 9 + Math.floor(Math.random() * 6) : 4 + Math.floor(Math.random() * 4);
      var end = tok.type === 'char' ? start + scr : start;
      maxEnd = Math.max(maxEnd, end);
      cursor = start + STEP;
      if (tok.type === 'br') afterBr = true;
      return { type: tok.type, ch: tok.ch, start: start, end: end };
    });

    // 完成形で各文字の幅を一度測って固定する（スクランブル中に幅が変わって全体が揺れるのを防ぐ）
    render(el, queue, Infinity, false);
    var spans = el.querySelectorAll('.c'), k = 0;
    queue.forEach(function (q) { if (q.type !== 'br') q.w = spans[k++].getBoundingClientRect().width; });

    var frame = 0;
    var lastSoft = -2;

    function tick() {
      var done = queue.every(function (q) { return frame >= q.end; });
      render(el, queue, frame, !done);                // 全部打ち終わったらカーソルを消す
      if (sound) {
        // 空白・改行はスクランブルも確定音もないので無音
        var scrambling = queue.some(function (q) { return q.type === 'char' && frame >= q.start && frame < q.end; });
        if (scrambling && frame - lastSoft >= 2) { clickSoft(); lastSoft = frame; }
        queue.forEach(function (q) { if (q.type === 'char' && frame === q.end) clickHard(); });
      }
      frame++;
      if (!done) el._timer = setTimeout(tick, FRAME_MS);
      else if (onDone) onDone();
    }

    render(el, queue, -1, true);                       // 開始前の余韻の間はカーソルだけ点滅
    el._timer = setTimeout(tick, PRELUDE_MS);
  }

  // ---- BOT の言葉：意味のクラスごとの語彙と動詞の「型」から作る、重み付きの状態遷移表（マルコフ連鎖もどき） ----
  // 状態の名前は「単語|印」で、表示するときは「|」より前だけを使う。重みが大きいほど選ばれやすい。
  //   '^'：文の始まり　'$'：節の終わり（そのあと文を終えるか、and / because などで続ける）
  //  ・「いあいあ」は、文頭か、say / write / think（その活用形と受け身）の直後にしか置かない。
  //  ・「はすたー」は「いあいあ」の直後にしか出ず、そのあとは ! か ? 以外つなげない。
  // 表を作るのに0.1秒ほどかかるので、2ページ目に入ってから（または最初に必要になったとき）に作る。
  var brain = null;
  function buildBrain() {
    function words(s) { return s.split(' '); }
    function merge() {
      var o = {};
      for (var i = 0; i < arguments.length; i++) for (var k in arguments[i]) o[k] = (o[k] || 0) + arguments[i][k];
      return o;
    }
    function norm(o, total) {            // 重みの合計が total になるように揃える
      var sum = 0, r = {}, k;
      for (k in o) sum += o[k];
      if (!sum) return r;
      for (k in o) r[k] = o[k] * total / sum;
      return r;
    }
    function setOf(list, w) { var o = {}; list.forEach(function (k) { o[k] = w; }); return o; }
    function has(o) { for (var k in o) return true; return false; }

    // ===== 活用（規則と、不規則なものの表） =====
    var IRR_PL = { man: 'men', woman: 'women', child: 'children', thief: 'thieves', wolf: 'wolves', leaf: 'leaves', mouse: 'mice', knife: 'knives', scarf: 'scarves', shelf: 'shelves', fish: 'fish', deer: 'deer', sheep: 'sheep' };
    function plural(w) {
      if (IRR_PL[w]) return IRR_PL[w];
      if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ies';
      if (/(s|x|z|ch|sh)$/.test(w)) return w + 'es';
      return w + 's';
    }
    function third(v) {
      if (/[^aeiou]y$/.test(v)) return v.slice(0, -1) + 'ies';
      if (/(s|x|z|ch|sh|o)$/.test(v)) return v + 'es';
      return v + 's';
    }
    var IRR_ING = { run: 'running', sit: 'sitting', set: 'setting', stop: 'stopping', drop: 'dropping', begin: 'beginning', hum: 'humming' };
    function ing(v) {
      if (IRR_ING[v]) return IRR_ING[v];
      if (/ie$/.test(v)) return v.slice(0, -2) + 'ying';
      if (/[^aeiouy]e$/.test(v)) return v.slice(0, -1) + 'ing';
      return v + 'ing';
    }
    var IRR_PAST = {
      say: ['said', 'said'], write: ['wrote', 'written'], think: ['thought', 'thought'], find: ['found', 'found'], take: ['took', 'taken'],
      hold: ['held', 'held'], keep: ['kept', 'kept'], lose: ['lost', 'lost'], bring: ['brought', 'brought'], see: ['saw', 'seen'],
      hear: ['heard', 'heard'], meet: ['met', 'met'], tell: ['told', 'told'], read: ['read', 'read'], build: ['built', 'built'],
      break: ['broke', 'broken'], fall: ['fell', 'fallen'], rise: ['rose', 'risen'], sing: ['sang', 'sung'], run: ['ran', 'run'],
      sit: ['sat', 'sat'], stand: ['stood', 'stood'], wake: ['woke', 'woken'], leave: ['left', 'left'], hide: ['hid', 'hidden'],
      know: ['knew', 'known'], blow: ['blew', 'blown'], grow: ['grew', 'grown'], shine: ['shone', 'shone'], freeze: ['froze', 'frozen'],
      forget: ['forgot', 'forgotten'], speak: ['spoke', 'spoken'], sleep: ['slept', 'slept'], draw: ['drew', 'drawn'], come: ['came', 'come'],
      set: ['set', 'set'], drop: ['dropped', 'dropped'], send: ['sent', 'sent'], tear: ['tore', 'torn'], strike: ['struck', 'struck'],
      swing: ['swung', 'swung'], ring: ['rang', 'rung'], begin: ['began', 'begun'], teach: ['taught', 'taught'], light: ['lit', 'lit'],
      kneel: ['knelt', 'knelt'], hum: ['hummed', 'hummed'], spread: ['spread', 'spread'], shake: ['shook', 'shaken'], lead: ['led', 'led']
    };
    function past(v) {                   // → [過去形, 過去分詞]
      if (IRR_PAST[v]) return IRR_PAST[v];
      var p = /e$/.test(v) ? v + 'd' : /[^aeiou]y$/.test(v) ? v.slice(0, -1) + 'ied' : v + 'ed';
      return [p, p];
    }

    // ===== 名詞のクラス：[単数名詞（* は数えられない）, 名詞の前に付く形容詞, 「〜だ」の形で使う形容詞] =====
    var CL = {};
    var NCLASS = {};                     // 名詞 → クラス
    function defClass(name, nouns, a, p) {
      var c = { n: [], mass: {}, a: words(a), p: words(p) };
      words(nouns).forEach(function (w) {
        if (w.slice(-1) === '*') { w = w.slice(0, -1); c.mass[w] = true; }
        c.n.push(w); NCLASS[w] = name;
      });
      CL[name] = c;
    }
    defClass('P', 'priest stranger child man woman girl boy king queen teacher doctor writer visitor prophet witness friend sailor monk poet scholar fool guest neighbor thief soldier farmer baker painter singer traveler captain judge nurse student mother father sister brother uncle servant knight hunter merchant pilgrim shepherd widow orphan lover rival gardener',
      'old young tall small tired kind lonely blind hungry sleepy wise brave shy poor proud calm patient clever gentle quiet strange pale thin',
      'tired kind lonely blind hungry sleepy wise brave shy poor proud calm patient clever gentle quiet strange pale alone awake afraid ready lost asleep free safe late here there gone near far sad happy angry silent');
    defClass('A', 'cat dog bird crow horse fox wolf owl snake spider moth bee rabbit mouse deer cow pig goat frog bat swan raven dove butterfly beetle lion bear whale fish sheep',
      'old young small tiny large wild tame black white grey brown hungry sleepy quiet thin lost',
      'hungry sleepy wild tame quiet lost alone afraid awake asleep gone near far calm');
    defClass('SKY', 'moon sun star comet planet',
      'bright pale silver golden distant cold faint', 'bright pale distant cold faint full gone high far near');
    defClass('WX', 'rain* snow* fog* wind* thunder* lightning* storm cloud mist* frost* ice*',
      'cold light heavy thin soft gentle sudden distant dark grey', 'cold heavy soft gentle gone near far');
    defClass('WAT', 'sea river lake wave ocean water* stream pond fountain',
      'deep wide cold dark still quiet clear narrow frozen black blue', 'deep wide cold dark still quiet clear frozen calm gone');
    defClass('FLO', 'tree flower leaf grass* rose vine bush',
      'old tall small tiny young dead wild green white red blue sweet pale', 'tall small dead green white red sweet pale old alive');
    defClass('LND', 'mountain forest hill valley field desert island shore cliff',
      'tall high old distant dark quiet wide empty green silent', 'tall high distant dark quiet wide empty silent far near');
    defClass('TIM', 'night morning evening day sunrise sunset dawn winter summer autumn spring',
      'long cold dark late early quiet silent golden pale', 'long cold dark late early quiet silent');
    defClass('FIR', 'fire* smoke* dust* light* sand* mud* air* ash* flame',
      'small bright cold dark faint thin thick red white', 'bright cold dark faint thin gone near far');
    defClass('PLC', 'house city room garden bridge road street village tower temple church cellar attic kitchen hall corridor staircase market harbor station library school castle cave shop inn',
      'old small large quiet empty dark cold narrow ancient hidden distant silent', 'old small quiet empty dark cold narrow ancient hidden distant silent open closed far near');
    defClass('DOR', 'door window gate box bag basket cupboard drawer chest',
      'old small large wooden heavy broken locked narrow red black', 'old closed open locked broken heavy small narrow wooden');
    defClass('SND', 'bell clock', 'old large small brass iron broken silent', 'old broken silent loud');
    defClass('FUR', 'table chair bed shelf bench', 'old small wooden broken empty', 'old broken empty wooden');
    defClass('VES', 'cup bottle bowl plate glass jar', 'old small empty broken cracked', 'old empty broken cracked full');
    defClass('WEA', 'hat coat shoe glove scarf', 'old small torn red black wet', 'old torn wet small');
    defClass('LIT', 'lamp candle lantern stove torch', 'small old bright dim broken', 'old bright dim broken');
    defClass('TOL', 'knife rope ladder key lock wheel pipe cart boat curtain carpet mirror picture statue fence needle hammer',
      'old small sharp rusty broken heavy silver golden', 'old sharp rusty broken heavy');
    defClass('TXT', 'letter book page diary poem message note sign story song prayer map word newspaper label chapter',
      'old new short long strange torn blank secret', 'old new short long strange torn blank clear lost');
    defClass('ATM', 'silence* darkness* peace* fear* music* time* love*',
      'deep long soft cold heavy strange quiet', 'deep long soft cold heavy strange gone');
    defClass('IDE', 'memory truth lie promise secret rule game puzzle riddle ritual idea question answer name plan mistake wish dream',
      'old strange simple hidden true false small clear', 'old strange simple hidden secret true false clear wrong right gone');

    // 動詞の目的語にだけ使う、名詞の寄せ集め（形容詞は付けない）
    var VIRT = {
      BOOKS: 'book letter diary newspaper',
      GAMES: 'game puzzle riddle ritual',
      SOLVE: 'puzzle riddle question',
      KEEPS: 'secret promise rule memory',
      GUESS: 'answer riddle name',
      LOSTS: 'name promise memory question answer secret',
      HOLD: 'box bag basket cup bottle bowl plate glass jar lamp lantern candle book letter key'
    };
    var MACRO = {
      NAT: 'SKY WX WAT FLO LND TIM FIR',
      SEE: 'P A SKY WX WAT FLO LND FIR PLC DOR SND FUR LIT TOL',
      HEAR: 'P A WX WAT SND DOR TXT FIR'
    };
    function classNouns(g, num) {        // クラス（または VIRT の名前）に属する名詞のうち、数に合うもの
      var list = CL[g] ? CL[g].n : words(VIRT[g]);
      return list.filter(function (w) {
        var mass = !!CL[NCLASS[w]].mass[w];
        return num === 'ms' ? mass : !mass;
      });
    }
    function nounForm(w, num) { return num === 'pl' ? plural(w) : w; }

    // ===== 動詞の型：「原形 | 主語（クラス名。小文字は名詞そのもの） | 目的語のクラス（空なら自動詞） | 印（c:文を続ける n:nothing x:いあいあ）」 =====
    var VERB_DEFS = [
      // 自動詞
      'walk|P A||m', 'run|P A WAT||m', 'sleep|P A PLC LND||', 'dream|P A||', 'sing|P A WX WAT||', 'laugh|P||', 'cry|P A||', 'smile|P||',
      'wake|P A||', 'stand|P PLC LND FLO||', 'sit|P A||', 'kneel|P||', 'pray|P||', 'wait|P A PLC DOR IDE ATM||', 'stay|P A||',
      'remain|PLC DOR FUR LND IDE ATM TXT||', 'return|P A ATM IDE||m', 'arrive|P||m', 'hide|P A||', 'shiver|P A FLO||', 'listen|P A PLC LND||',
      'speak|P||', 'rest|P A||', 'work|P||', 'wander|P A||m', 'hurry|P||m', 'whisper|P WX||', 'shout|P||', 'travel|P||m', 'leave|P||',
      'gather|P A WX||m', 'breathe|P A||', 'wonder|P||', 'hesitate|P||', 'disappear|P A SKY WX FIR TXT IDE ATM||', 'appear|P A SKY WX FIR TXT IDE||',
      'rise|P SKY WAT FIR LND PLC||m', 'set|SKY||', 'fall|P A WX FLO TIM ATM PLC LIT VES TOL WEA FUR||m', 'hang|WEA TOL||', 'shine|SKY LIT FIR TOL||', 'flow|WAT||m',
      'blow|wind storm||', 'grow|P A FLO ATM IDE||', 'glow|SKY LIT FIR||', 'fade|SKY WX FIR ATM IDE TXT||', 'drift|WX FIR boat||m',
      'burn|FIR LIT PLC TXT||', 'roll|thunder wave||', 'freeze|WAT||', 'melt|snow ice frost||', 'bloom|flower rose vine bush||',
      'open|DOR TXT||', 'close|DOR||', 'ring|bell||', 'strike|clock||', 'tick|clock||', 'break|DOR VES TOL LIT FUR ATM IDE||',
      'turn|P wheel key||', 'move|P A WX WAT||m', 'creak|door gate chair bed bridge staircase||', 'swing|door gate||',
      'rattle|window door gate||', 'hum|P A WX||', 'change|P WX TIM PLC IDE||', 'begin|TIM IDE TXT||', 'end|TIM IDE TXT||',
      'come|P A TIM IDE||m', 'pass|TIM ATM||', 'last|TIM ATM||', 'spread|FIR WX||', 'echo|PLC SND||',
      // 他動詞
      'open|P|DOR BOOKS|', 'close|P|DOR BOOKS|', 'carry|P A WAT wind|HOLD P FLO|m', 'hold|P A|HOLD TOL P|', 'keep|P|HOLD TXT KEEPS|',
      'bring|P A|HOLD TXT|m', 'take|P A|HOLD TXT WEA TOL|m', 'find|P A|HOLD TOL TXT P A DOR IDE|', 'lose|P|HOLD TOL TXT WEA GAMES|',
      'drop|P|HOLD TOL WEA|', 'fix|P|DOR FUR TOL LIT SND|', 'wash|P|VES WEA|', 'push|P|DOR FUR TOL|', 'pull|P|DOR TOL|', 'lock|P|DOR|',
      'unlock|P|DOR|', 'light|P|LIT|', 'light|SKY|PLC|', 'paint|P|PLC DOR FUR WEA|', 'build|P|PLC TOL|', 'clean|P|PLC FUR VES WEA DOR|',
      'move|P|FUR TOL HOLD|', 'break|P|DOR VES TOL LIT FUR SND|', 'cross|P A|WAT PLC LND|', 'climb|P A|LND FLO PLC|', 'enter|P A|PLC|',
      'leave|P A|PLC|', 'visit|P|PLC P|', 'follow|P A|P A PLC|', 'watch|P A|SEE|', 'see|P A|SEE|n', 'hear|P A|HEAR|n', 'meet|P|P A|',
      'help|P|P A|', 'warn|P|P|', 'teach|P|P|', 'greet|P|P A|', 'call|P|P A|', 'ask|P|P|', 'tell|P|P TXT|', 'love|P A|P A FLO PLC IDE ATM|',
      'fear|P A|P A WX ATM IDE|', 'miss|P|P A PLC|', 'trust|P|P|', 'wake|P|P A|', 'sing|P|TXT|', 'read|P|TXT|', 'burn|P|TXT|',
      'copy|P|TXT|', 'tear|P|TXT WEA|', 'send|P|TXT|', 'draw|P|TXT|', 'play|P|GAMES|', 'solve|P|SOLVE|', 'answer|P|SOLVE P|',
      'cover|snow fog dust|PLC LND WAT TOL FUR|', 'fill|ATM smoke light|PLC|', 'touch|P A|P A TOL DOR FLO|', 'shake|wind storm|DOR FLO|',
      'hide|P A WX|SKY LND TOL HOLD|',
      // 文を続ける動詞（know / believe など）と、いあいあにつながる say / write / think
      'know|P|P PLC IDE TXT|cn', 'remember|P|P PLC IDE TXT ATM|cn', 'forget|P|P LOSTS TXT PLC|cn', 'believe|P|P TXT IDE|c',
      'hope|P||c', 'guess|P|GUESS|c', 'notice|P|SEE ATM|cn', 'realize|P||c',
      'say|P TXT||xcn', 'write|P|TXT|xn', 'think|P A||xcn'
    ];

    function specToTokens(spec) {
      var out = [];
      words(spec).forEach(function (t) { if (t) { if (MACRO[t]) out = out.concat(words(MACRO[t])); else out.push(t); } });
      return out;
    }
    var FR = VERB_DEFS.map(function (line, id) {
      var p = line.split('|'), lemma = p[0], ps = past(lemma);
      var f = { id: id, lemma: lemma, flags: p[3] || '', cls: {}, nouns: {}, groups: [] };
      specToTokens(p[1]).forEach(function (t) { if (CL[t]) f.cls[t] = true; else f.nouns[t] = true; });
      specToTokens(p[2]).forEach(function (t) { f.groups.push(t); });
      f.x = f.flags.indexOf('x') >= 0;
      f.B = lemma + '|B:' + id; f.V3 = third(lemma) + '|V3:' + id; f.G = ing(lemma) + '|G:' + id;
      f.PST = ps[0] + '|PST:' + id; f.PF = ps[1] + '|PF:' + id; f.PP = ps[1] + '|PP:' + id;
      return f;
    });
    function subjOK(f, c, noun) { return !!f.cls[c] || (noun && !!f.nouns[noun]); }

    var CHAIN = {};
    function put(k, v) { CHAIN[k] = v; }

    // ===== 名詞句 =====
    var NUMS = ['sg', 'pl', 'ms'];
    var DETS = {
      sg: { the: 6, a: 4, this: 1, that: 1, every: 1, no: 1, one: 1 },
      pl: { the: 6, these: 1, those: 1, some: 2, many: 1, two: 1, three: 1, no: 1 },
      ms: { the: 6, this: 1, that: 1, some: 2, no: 1 }
    };
    var DETS_O = {                       // 目的語・前置詞句の名詞では every / no / one は使わない
      sg: { the: 6, a: 4, this: 1, that: 1 },
      pl: { the: 6, these: 1, those: 1, some: 2, many: 1, two: 1, three: 1 },
      ms: { the: 6, this: 1, that: 1, some: 2 }
    };
    function numOK(g, n) { return classNouns(g, n).length > 0; }
    function detMix(g, role) {           // 「det|role:g:n」→ 重み（合計100）
      var o = {};
      NUMS.forEach(function (n) {
        if (!numOK(g, n)) return;
        var nw = n === 'sg' ? 6 : n === 'pl' ? 3 : 2, dsum = 0, d;
        for (d in DETS_O[n]) dsum += DETS_O[n][d];
        for (d in DETS_O[n]) o[d + '|' + role + ':' + g + ':' + n] = nw * DETS_O[n][d] / dsum;
      });
      return norm(o, 100);
    }
    var OBJ_CACHE = {};
    function objTails(groups, role) {    // 名詞句の始まり（合計100）。role: O=目的語 / Q=前置詞句の中
      role = role || 'O';
      var key = role + ' ' + groups.join(' ');
      if (OBJ_CACHE[key]) return OBJ_CACHE[key];
      var o = {};
      groups.forEach(function (g) {
        var cnt = classNouns(g, 'sg').length + classNouns(g, 'ms').length || 1, k = Math.sqrt(cnt), mix = detMix(g, role);
        for (var s in mix) o[s] = (o[s] || 0) + mix[s] * k;
      });
      return (OBJ_CACHE[key] = norm(o, 100));
    }

    var ADVS = words('again slowly quietly softly gently carefully silently tonight today forever twice now');
    var ADVS_PLACE = words('away home inside outside');   // 動きのある動詞（印 m）のあとだけ
    var PREPS_LOC = { in: 'PLC LND WAT DOR VES FLO TIM', at: 'PLC DOR FUR', on: 'FUR PLC LND WAT', under: 'FLO FUR SKY LND WAT', over: 'PLC LND WAT SKY',
                      behind: 'DOR FLO PLC FUR LND', beside: 'P A FLO PLC FUR DOR WAT', near: 'P PLC WAT FLO LND DOR LIT', by: 'WAT DOR LIT PLC FLO' };
    var PREPS_DIR = { through: 'PLC LND DOR WX', across: 'PLC LND WAT', toward: 'P PLC LND SKY LIT', along: 'WAT PLC LND', from: 'PLC LND WAT' };
    var PREPS = {};
    [PREPS_LOC, PREPS_DIR].forEach(function (o) { for (var p in o) PREPS[p] = o[p]; });
    // 動詞や名詞句のあとの終わり方：そのまま終える／副詞／前置詞句（場所だけ／場所＋方向）
    var END_NOPP = { '$': 140 };
    ADVS.forEach(function (a) { END_NOPP[a + '|ADV'] = 2; put(a + '|ADV', { '$': 1 }); });
    Object.keys(PREPS).forEach(function (p) { put(p + '|PP', objTails(specToTokens(PREPS[p]), 'Q')); });
    var END_LOC = merge(END_NOPP, setOf(Object.keys(PREPS_LOC).map(function (p) { return p + '|PP'; }), 3));
    ADVS_PLACE.forEach(function (a) { put(a + '|ADV', { '$': 1 }); });
    var END_MOV = merge(END_LOC, setOf(Object.keys(PREPS_DIR).map(function (p) { return p + '|PP'; }), 3), setOf(ADVS_PLACE.map(function (a) { return a + '|ADV'; }), 2));
    var END_TAILS = END_LOC;
    var END_PRED = merge({ '$': 140 }, { 'again|ADV': 3, 'now|ADV': 3, 'today|ADV': 3, 'tonight|ADV': 3, 'forever|ADV': 1 });   // 「〜だ」のあと：時を表す副詞だけ

    // 名詞句の状態：限定詞 → (形容詞) → 名詞。S は主語、O は目的語（あとに動詞を続けない）
    var SUBJ_DET = {};                   // 主語の名詞句の始まり（クラスの出やすさ）
    var CW = { P: 8, A: 3, SKY: 2, WX: 2, WAT: 2, FLO: 2, LND: 1, TIM: 1, FIR: 1, PLC: 3, DOR: 2, SND: 1, FUR: 1, VES: 1, WEA: 1, LIT: 1, TOL: 2, TXT: 3, ATM: 2, IDE: 3 };
    var BARE = {};                       // 限定詞なしの複数形・数えられない名詞（Children sing. / Silence falls.）

    var SPECIFIC = {};                   // 特定の名詞だけに使える動詞がある名詞
    FR.forEach(function (f) { for (var n in f.nouns) SPECIFIC[n] = true; });

    var USED_O = {}, USED_Q = {};      // 目的語・前置詞句の中に出てくるクラス（それ以外は O / Q の状態を作らない）
    FR.forEach(function (f) { f.groups.forEach(function (g) { USED_O[g] = true; }); });
    Object.keys(PREPS).forEach(function (p) { specToTokens(PREPS[p]).forEach(function (g) { USED_Q[g] = true; }); });
    function rolesOf(c) { return ['S'].concat(USED_O[c] ? ['O'] : [], USED_Q[c] ? ['Q'] : []); }

    Object.keys(CL).forEach(function (c) {
      var cl = CL[c];
      NUMS.forEach(function (n) {
        var nouns = classNouns(c, n);
        if (!nouns.length) return;
        var nA = cl.a.length;
        rolesOf(c).forEach(function (role) {
          var nounW = {}, adjW = {}, dets = role === 'S' ? DETS : DETS_O;
          nouns.forEach(function (w) { nounW[nounForm(w, n) + '|' + role + ':' + c + ':' + n] = 1; });
          cl.a.forEach(function (a) { adjW[a + '|' + role + ':' + c + ':' + n] = 1; });
          // 形容詞は4回に1回ほど付く
          var tails = merge(norm(nounW, 75), nA ? norm(adjW, 25) : {});
          Object.keys(dets[n]).forEach(function (d) { put(d + '|' + role + ':' + c + ':' + n, tails); });
          cl.a.forEach(function (a) { put(a + '|' + role + ':' + c + ':' + n, nounW); });
        });
      });
    });

    // 目的語にだけ使う名詞の寄せ集め（BOOKS など）：限定詞 → 名詞（形容詞なし）
    Object.keys(VIRT).forEach(function (g) {
      NUMS.forEach(function (n) {
        var nouns = classNouns(g, n);
        if (!nouns.length) return;
        var nounW = {};
        nouns.forEach(function (w) { nounW[nounForm(w, n) + '|O:' + g + ':' + n] = 1; put(nounForm(w, n) + '|O:' + g + ':' + n, END_TAILS); });
        Object.keys(DETS_O[n]).forEach(function (d) { put(d + '|O:' + g + ':' + n, nounW); });
      });
    });

    // ===== 頻度の定数（ここを変えると、BOTの言い回しの偏りが変わる） =====
    var X_W = 22;       // 主語のあとで say / write / think が選ばれる重み（ふつうの動詞は 1）
    var X_IMP = 6;      // 命令文（Say いあいあ …）で say / write / think が選ばれる重み
    var IA_W = 55;      // say / write / think のあとで「いあいあ」が選ばれる重み（ほかの行き先の合計は約 55）

    // ===== 代名詞・文の始まり =====
    var PRON = { 'I|PRN': 3, 'you|PRN': 3, 'we|PRN': 3, 'they|PRN': 4, 'he|PRN': 4, 'she|PRN': 4, 'it|PRN': 4,
                 'someone|PRN': 2, 'somebody|PRN': 1, 'nobody|PRN': 2, 'everyone|PRN': 2, 'everybody|PRN': 1,
                 'I’m|BE:P': 3, 'you’re|BE:P': 2, 'we’re|BE:P': 2, 'they’re|BE:P': 2, 'he’s|BE:P': 2, 'she’s|BE:P': 2, 'it’s|BE:it': 2 };
    var DETNP = {};
    Object.keys(CL).forEach(function (c) {
      var o = {};
      NUMS.forEach(function (n) {
        if (!numOK(c, n)) return;
        var nw = n === 'sg' ? 6 : n === 'pl' ? 3 : 1, dsum = 0, d;
        for (d in DETS[n]) dsum += DETS[n][d];
        for (d in DETS[n]) o[d + '|S:' + c + ':' + n] = nw * DETS[n][d] / dsum;
      });
      var m = norm(o, CW[c]);
      for (var s in m) DETNP[s] = m[s];
    });
    var SUBJ_NP_STARTS = merge(norm(PRON, 50), norm(DETNP, 50));     // 文（節）の主語の始まり
    var CLAUSE_TAILS = merge(norm(SUBJ_NP_STARTS, 92), { 'that|COMP': 8 });

    // ===== 動詞のあとに来る言葉（型ごと） =====
    var INTS = words('hello goodbye yes no sorry thanks');
    INTS.forEach(function (w) { put(w + '|INT', { '$': 1 }); });
    put('nothing|OPN', { '$': 10, 'again|ADV': 1, 'tonight|ADV': 1 });
    put('that|COMP', SUBJ_NP_STARTS);

    var NO_PROG = words('know believe want need see hear');   // 進行形にしない動詞（were knowing など）

    function frameTails(f) {
      var hasObj = f.groups.length > 0, clause = f.flags.indexOf('c') >= 0, nothing = f.flags.indexOf('n') >= 0;
      var parts = [];
      if (hasObj) parts.push(norm(objTails(f.groups), f.x ? 40 : (clause ? 40 : 100)));
      if (clause) parts.push(norm(CLAUSE_TAILS, 40));
      if (nothing) parts.push({ 'nothing|OPN': 8 });
      if (f.lemma === 'say') parts.push(norm(setOf(INTS.map(function (w) { return w + '|INT'; }), 1), 8));
      if (f.x) parts.push({ 'いあいあ': IA_W });
      if (!hasObj && !clause) parts.push(f.x ? { '$': 3 } : norm(f.flags.indexOf('m') >= 0 ? END_MOV : END_LOC, 100));
      else if (clause || nothing) parts.push({ '$': 4 });
      return merge.apply(null, parts);
    }
    FR.forEach(function (f) {
      var t = frameTails(f);
      [f.B, f.V3, f.PST, f.PF].concat(NO_PROG.indexOf(f.lemma) < 0 ? [f.G] : []).forEach(function (k) { put(k, t); });
      // 受け身（The door was opened.）：目的語になれるクラスの名詞が主語になる
      if (f.groups.length) put(f.PP, f.x ? merge(norm(END_TAILS, 60), { 'いあいあ': 40 }) : END_TAILS);   // 受け身になれるのは、目的語を取る型だけ
    });

    // 「It is said / written / thought …」：主語が it のときの受け身
    var PPC = { said: 1, written: 1, thought: 1, believed: 1, known: 1, hoped: 1 };
    Object.keys(PPC).forEach(function (w) {
      var t = { 'that|COMP': 45, '$': 5 };
      if (w === 'said' || w === 'written' || w === 'thought') t['いあいあ'] = IA_W;
      put(w + '|PPC', t);
    });

    // ===== be動詞・助動詞のあと =====
    function appl(c, noun) { return FR.filter(function (f) { return subjOK(f, c, noun); }); }
    function sk(c, noun) { return noun ? c + '~' + noun : c; }   // 状態名に使う主語の種類（特定の名詞だけの動詞を持つ名詞は、専用の種類にする）
    var BE_CACHE = {};
    function beTails(c, noun) {          // 形容詞（〜だ）・進行形・受け身・前置詞句
      var key = sk(c, noun);
      if (BE_CACHE[key]) return BE_CACHE[key];
      var cl = CL[c], preds = {}, prog = {}, pass = {}, pps = {};
      cl.p.forEach(function (a) { preds[a + '|PRED:' + c] = 1; });
      appl(c, noun).forEach(function (f) { if (NO_PROG.indexOf(f.lemma) < 0) prog[f.G] = f.x ? 3 : 1; });
      FR.forEach(function (f) {
        if (f.groups.length && f.groups.indexOf(c) >= 0 && !f.x) pass[f.PP] = 1;
        if (f.groups.length && f.groups.indexOf(c) >= 0 && f.x) pass[f.PP] = 3;
      });
      Object.keys(PREPS_LOC).forEach(function (p) { pps[p + '|PP'] = 1; });
      return (BE_CACHE[key] = merge(norm(preds, 45), norm(prog, 18), norm(pass, 12), norm(pps, 25)));
    }
    Object.keys(CL).forEach(function (c) {
      CL[c].p.forEach(function (a) { put(a + '|PRED:' + c, END_PRED); });
    });
    var BE_FORMS = words('is are am was were isn’t aren’t wasn’t weren’t');
    var MODALS = { can: 3, will: 4, must: 1, should: 2, may: 1, might: 1, would: 2, could: 2, cannot: 1, 'won’t': 1 };
    var AUXN = words('don’t doesn’t didn’t');
    var HAVES = words('has have had');
    var PREADV = words('never always often sometimes still already just also');

    function baseV(c, noun) {            // 原形の動詞（助動詞のあと）
      var o = {};
      appl(c, noun).forEach(function (f) { o[f.B] = f.x ? X_W : 1; });
      return o;
    }
    // 主語の種類（クラス、および特定の名詞）ごとに、be動詞・助動詞の状態を作る
    var SUBJ_KINDS = Object.keys(CL).map(function (c) { return [c, '']; });
    Object.keys(SPECIFIC).forEach(function (n) { SUBJ_KINDS.push([NCLASS[n], n]); });
    SUBJ_KINDS.forEach(function (kn) {
      var c = kn[0], noun = kn[1], k = sk(c, noun);
      BE_FORMS.forEach(function (b) { put(b + '|BE:' + k, beTails(c, noun)); });
      put('be|BEB:' + k, beTails(c, noun));
      var bv = baseV(c, noun), pf = {};
      appl(c, noun).forEach(function (f) { pf[f.PF] = f.x ? X_W : 1; });
      HAVES.forEach(function (h) { put(h + '|HAS:' + k, norm(pf, 100)); });
      Object.keys(MODALS).forEach(function (m) {
        var t = {}; t['be|BEB:' + k] = 12;
        put(m + '|MOD:' + k, merge(norm(bv, 88), t));
      });
      AUXN.forEach(function (a) { put(a + '|AUX:' + k, norm(bv, 100)); });
      if (!noun && (c === 'P' || c === 'A')) {
        PREADV.forEach(function (a) {
          put(a + '|PV:' + c + ':3', norm(merge.apply(null, [setOf([], 0)].concat(appl(c, '').map(function (f) { var o = {}; o[f.V3] = f.x ? X_W : 1; return o; }))), 100));
          put(a + '|PV:' + c + ':B', norm(bv, 100));
        });
      }
    });

    // 主語のあとに続く動詞句の選択肢
    var VPS_CACHE = {};
    function vps(c, num, who, noun) {    // who: 'N'（名詞・he・she など）/ 'I' / 'PL'（you・we・they）
      var key = [c, num, who, noun || ''].join('/'), k = sk(c, noun);
      if (VPS_CACHE[key]) return VPS_CACHE[key];
      var base = who === 'I' || who === 'PL' || num === 'pl';
      var pres = {}, pst = {}, perf = {}, neg = {}, be = {}, mod = {}, pv = {};
      appl(c, noun).forEach(function (f) {
        var w = f.x ? X_W : 1;
        pres[base ? f.B : f.V3] = w;
        pst[f.PST] = w;
      });
      if (who === 'I') { be['am|BE:' + k] = 60; be['was|BE:' + k] = 25; be['wasn’t|BE:' + k] = 7; }
      else if (base) { be['are|BE:' + k] = 60; be['were|BE:' + k] = 25; be['aren’t|BE:' + k] = 8; be['weren’t|BE:' + k] = 7; }
      else if (who === 'NB') { be['is|BE:' + k] = 60; be['was|BE:' + k] = 25; }   // nobody：否定形は使わない
      else { be['is|BE:' + k] = 60; be['was|BE:' + k] = 25; be['isn’t|BE:' + k] = 8; be['wasn’t|BE:' + k] = 7; }
      var hv = (base ? 'have' : 'has') + '|HAS:' + k; perf[hv] = 4; perf['had|HAS:' + k] = 2;
      Object.keys(MODALS).forEach(function (m) { if (who !== 'NB' || (m !== 'cannot' && m !== 'won’t')) mod[m + '|MOD:' + k] = MODALS[m]; });
      if (who !== 'NB') { neg[(base ? 'don’t' : 'doesn’t') + '|AUX:' + k] = 3; neg['didn’t|AUX:' + k] = 2; }
      if (!noun && (c === 'P' || c === 'A')) PREADV.forEach(function (a) { pv[a + '|PV:' + c + ':' + (base ? 'B' : '3')] = 1; });
      var parts = [norm(pres, 44), norm(pst, 14), norm(perf, 5), norm(be, 17), norm(mod, 8), norm(neg, 5)];
      if (has(pv)) parts.push(norm(pv, 7));
      return (VPS_CACHE[key] = merge.apply(null, parts));
    }

    // ===== 名詞の状態（S：主語は動詞句が続く / O：目的語は終わり方が続く） =====
    Object.keys(CL).forEach(function (c) {
      NUMS.forEach(function (n) {
        classNouns(c, n).forEach(function (w) {
          var form = nounForm(w, n);
          if (USED_O[c]) put(form + '|O:' + c + ':' + n, END_TAILS);
          if (USED_Q[c]) put(form + '|Q:' + c + ':' + n, END_NOPP);
          put(form + '|S:' + c + ':' + n, vps(c, n, 'N', SPECIFIC[w] ? w : ''));
        });
      });
    });
    // 限定詞なしの複数形・数えられない名詞（Children sing. / Silence falls.）
    Object.keys(CL).forEach(function (c) {
      NUMS.forEach(function (n) {
        if (n === 'sg') return;
        classNouns(c, n).forEach(function (w) { BARE[nounForm(w, n) + '|S:' + c + ':' + n] = 1; });
      });
    });

    // ===== 代名詞 =====
    put('I|PRN', vps('P', 'sg', 'I'));
    ['you', 'we', 'they'].forEach(function (p) { put(p + '|PRN', vps('P', 'pl', 'PL')); });
    ['he', 'she', 'someone', 'somebody', 'everyone', 'everybody'].forEach(function (p) { put(p + '|PRN', vps('P', 'sg', 'N')); });
    put('nobody|PRN', vps('P', 'sg', 'NB'));
    ['I’m', 'you’re', 'we’re', 'they’re', 'he’s', 'she’s'].forEach(function (p) { put(p + '|BE:P', beTails('P')); });
    // it：天気や時刻の it と、「It is said …」
    var IT_PRED = words('dark late cold quiet still warm early true');
    IT_PRED.forEach(function (a) { put(a + '|PRED:it', END_PRED); });
    var IT_BE = merge(norm(setOf(IT_PRED.map(function (a) { return a + '|PRED:it'; }), 1), 40),
                      norm(setOf(Object.keys(PPC).map(function (w) { return w + '|PPC'; }), 1), 60));
    words('is was isn’t wasn’t').forEach(function (b) { put(b + '|BE:it', IT_BE); });
    put('it’s|BE:it', IT_BE);
    put('it|PRN', { 'is|BE:it': 55, 'was|BE:it': 25, 'isn’t|BE:it': 8, 'wasn’t|BE:it': 6 });

    // ===== 文の始まりと、節のつなぎ方 =====
    var IMP = {};
    var NO_IMP = words('know realize believe hope guess notice love fear miss');
    FR.forEach(function (f) { if (f.cls.P && NO_IMP.indexOf(f.lemma) < 0) IMP[f.B] = f.x ? X_IMP : 1; });
    var IMP_STARTS = merge(norm(IMP, 90), { 'don’t|IMP': 10 });
    put('don’t|IMP', norm(IMP, 100));
    var SA = setOf(words('maybe sometimes perhaps suddenly tonight today slowly then now'), 1);
    Object.keys(SA).forEach(function (w) { put(w + '|SA', SUBJ_NP_STARTS); });
    var LSUB = { when: 2, if: 2, while: 1, as: 1, after: 1, before: 1, because: 1 };
    Object.keys(LSUB).forEach(function (w) { put(w + '|LSUB', SUBJ_NP_STARTS); LSUB[w + '|LSUB'] = LSUB[w]; delete LSUB[w]; });
    put('^M', merge(norm(SUBJ_NP_STARTS, 82), norm(IMP_STARTS, 8), norm(setOf(Object.keys(SA).map(function (w) { return w + '|SA'; }), 1), 6), norm(BARE, 4)));
    put('^', merge(norm(CHAIN['^M'], 86), norm(LSUB, 9), { 'いあいあ': 5 }));        // 「いあいあ」は突然始めてもいい
    put('ENDM', { '$$': 110, 'and|CONJ': 6, 'but|CONJ': 3, 'because|SUB': 2, 'when|SUB': 2, 'while|SUB': 1, 'if|SUB': 1, 'until|SUB': 1, 'before|SUB': 1, 'after|SUB': 1 });
    ['and|CONJ', 'but|CONJ', 'because|SUB', 'when|SUB', 'while|SUB', 'if|SUB', 'until|SUB', 'before|SUB', 'after|SUB'].forEach(function (k) { put(k, SUBJ_NP_STARTS); });

    put('いあいあ', { 'はすたー': 100 });      // 100%：必ず「はすたー」へ遷移する
    put('はすたー', { '$': 1 });                // そのあとは ! か ? （generate で付ける）以外つなげない

    // 各状態から節の終わりまでの最短の歩数（長くなりすぎた文を、無理なく確実に終わらせるために使う）
    var DIST = { '$': 0, '$$': 0 };
    (function () {
      var changed = true;
      while (changed) {
        changed = false;
        Object.keys(CHAIN).forEach(function (k) {
          var t = CHAIN[k];
          for (var n in t) {
            if (n in DIST && (!(k in DIST) || DIST[k] > DIST[n] + 1)) { DIST[k] = DIST[n] + 1; changed = true; }
          }
        });
      }
    })();

    function show(st) { var i = st.indexOf('|'); return i < 0 ? st : st.slice(0, i); }
    function pick(weights, banned) {
      var keys = Object.keys(weights).filter(function (k) { return k !== banned; }), total = 0, i;
      for (i = 0; i < keys.length; i++) total += weights[keys[i]];
      var r = Math.random() * total;
      for (i = 0; i < keys.length; i++) {
        r -= weights[keys[i]];
        if (r < 0) return keys[i];
      }
      return keys[keys.length - 1];
    }
    function shortest(weights, banned) {
      return Object.keys(weights).filter(function (k) { return k !== banned; }).reduce(function (a, b) { return DIST[b] < DIST[a] ? b : a; });
    }

    // 表をたどって1文を作る。
    //  ・節の終わり（'$'）では、文を終えるか、and / but / because … で次の節につなぐ。
    //  ・when / if … で始まった節は、終わったらコンマを付けて、本文の節（'^M'）へ進む（その節には「いあいあ」を置かない）。
    //  ・長くなったら、いちばん早く終われる道を選んで確実に終える。
    function generate() {
      var out = [], w = '^', ctx = 'M', clauses = 1, steps = 0;
      for (;;) {
        var soft = out.length >= 13 || steps > 40;
        var banned = ctx === 'L' ? 'いあいあ' : null;
        w = soft ? shortest(CHAIN[w], banned) : pick(CHAIN[w], banned);
        if (w === '$') {
          if (out[out.length - 1] === 'はすたー') break;               // 「はすたー」のあとは、! か ? だけ
          if (ctx === 'L') { out[out.length - 1] += ','; ctx = 'M'; w = '^M'; continue; }
          if (soft || clauses >= 2) break;
          w = pick(CHAIN.ENDM);
          if (w === '$$') break;
        }
        out.push(show(w));
        steps++;
        if (/\|LSUB$/.test(w)) { ctx = 'L'; clauses++; }
        else if (/\|(CONJ|SUB)$/.test(w)) clauses++;
      }
      out = out.map(function (x, i, arr) { return x === 'a' && /^[aeiou]/.test(arr[i + 1] || '') ? 'an' : x; });   // a owl → an owl
      var text = out.join(' ');
      text = text.charAt(0).toUpperCase() + text.slice(1);
      return text + (out[out.length - 1] === 'はすたー' ? (Math.random() < 0.7 ? '!' : '?') : '.');
    }

    return { generate: generate, CHAIN: CHAIN, DIST: DIST };
  }
  function warmBrain() { if (!brain) brain = buildBrain(); }
  function generate() { warmBrain(); return brain.generate(); }

  // ---- こちらから話しかけたときの返事 ----
  // 「hear」を含む言葉で話しかけると、BOTは必ず「say」と返す（100%）。
  // 「tol」は打ち間違いを見逃す割合：言葉の長さ × tol 文字まで、抜け・余分・間違い・隣同士の入れ替えがあっても同じ言葉として扱う（無ければ一字一句そのまま）。
  // この返事は上の表には無いので、BOTが自分から言い出すことは無い。
  var TALK = [
    { hear: 'ばれなきゃ', say: '犯罪じゃないんですよ' },
    { hear: 'Hello Markov', say: 'No,this is not the one I am looking for. Well, I guess I can not blame you for thinking that, and you were so close. But the introductions are already over. I really want to start all over again, from the very beginning.', tol: 0.2 }  ];

  // 表記ゆれをならす：全角/半角・大文字小文字・カタカナ/ひらがな・空白や句読点の違いを無視する
  function normalize(s) {
    return s.normalize('NFKC').toLowerCase()
      .replace(/[\u30a1-\u30f6]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); })
      .replace(/[\s、。,.!?…・~〜"'“”‘’「」『』()]/g, '');
  }

  // t の中に m が、k文字までの打ち間違い（抜け・余分・間違い・隣同士の入れ替え）を含めて出てくるか。k が 0 なら、そのまま含まれているかどうか。
  function near(t, m, k) {
    if (!k) return t.indexOf(m) !== -1;
    var n = m.length, i, j, v, cur, p2 = null, p1 = [];
    for (i = 0; i <= n; i++) p1[i] = i;
    for (j = 1; j <= t.length; j++) {
      cur = [0];
      for (i = 1; i <= n; i++) {
        v = Math.min(p1[i - 1] + (m.charAt(i - 1) === t.charAt(j - 1) ? 0 : 1), p1[i] + 1, cur[i - 1] + 1);
        if (i > 1 && j > 1 && m.charAt(i - 1) === t.charAt(j - 2) && m.charAt(i - 2) === t.charAt(j - 1)) v = Math.min(v, p2[i - 2] + 1);
        cur[i] = v;
      }
      if (cur[n] <= k) return true;
      p2 = p1; p1 = cur;
    }
    return false;
  }

  function answerTo(msg) {
    var m = normalize(msg);
    for (var i = 0; i < TALK.length; i++) {
      var h = normalize(TALK[i].hear);
      if (near(m, h, Math.floor(h.length * (TALK[i].tol || 0)))) return TALK[i].say;
    }
    return generate();   // 決まった返事がない言葉には、いつものマルコフ連鎖もどきで返す
  }

  // ---- BOT の発話ループ：本文を打ち終えたら、文を作って打ち、少し置いて消す、を繰り返す ----
  var bot = document.getElementById('bot');
  var talk = document.getElementById('talk');
  var msgInput = document.getElementById('msg');
  var botTimer = null;
  var BOT_START_MS = 1500; // 本文を打ち終えてから、最初に喋るまで
  var BOT_HOLD_MS = 3000;  // 喋り終えてから、消えるまで
  var BOT_GAP_MS = 800;    // 消えてから、次の文を始めるまで
  var BOT_REPLY_MS = 500;  // 話しかけられてから、返事を始めるまで

  function stopBot() {
    clearTimeout(botTimer);
    stopTyping(bot);
    bot.innerHTML = '';
  }

  // 1文を打ち、少し置いて消してから、またいつもの発話に戻る
  function utter(text) {
    bot.setAttribute('data-text', text);
    startTyping(bot, function () {
      botTimer = setTimeout(function () {
        bot.innerHTML = '';
        botTimer = setTimeout(speak, BOT_GAP_MS);
      }, BOT_HOLD_MS);
    });
  }

  function speak() { utter(generate()); }

  // 話しかけられたら、いまの発話を止めて返事をする
  function reply(text) {
    stopBot();
    botTimer = setTimeout(function () { utter(text); }, BOT_REPLY_MS);
  }

  // Enter で送信（日本語入力の変換確定の Enter では送らない）
  var composingMsg = false;
  msgInput.addEventListener('compositionstart', function () { composingMsg = true; });
  msgInput.addEventListener('compositionend', function () { setTimeout(function () { composingMsg = false; }, 0); });
  msgInput.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.isComposing || composingMsg || e.keyCode === 229) return;
    var msg = msgInput.value.trim();
    if (!msg) return;
    msgInput.value = '';
    reply(answerTo(msg));
  });

  var homeText = home.querySelector('h1');
  var nextText = next.querySelector('h1');
  function route() {
    var isNext = location.hash === '#test';
    home.classList.toggle('active', !isNext);
    next.classList.toggle('active', isNext);
    stopTyping(isNext ? homeText : nextText);
    stopBot();
    talk.classList.remove('on');
    msgInput.disabled = true;
    msgInput.value = '';
    if (isNext) {
      setTimeout(warmBrain, 1500);   // 本文を打っている間に、BOTの言葉の表を作っておく
      // 本文を打ち終えたら、入力欄が現れてBOTが喋り始める
      startTyping(nextText, function () {
        talk.classList.add('on');
        msgInput.disabled = false;
        botTimer = setTimeout(speak, BOT_START_MS);
      });
    } else {
      startTyping(homeText);
      pending = false; field.readOnly = false; field.value = ''; field.focus();
    }
  }

  function clean() {
    var v = field.value.normalize('NFKC').replace(/[^\x20-\x7E]/g, '');  // 全角英字は半角にそろえてから、ASCII以外を除く
    if (v !== field.value) field.value = v;
  }

  function matches() {
    // 表記ゆれを許容: 大文字小文字・空白・記号の有無/違いを無視
    return field.value.normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '') === 'helloworld';
  }

  function check() {
    if (pending || !matches()) return;
    pending = true;
    field.readOnly = true;
    setTimeout(function () { location.hash = 'test'; }, DELAY_MS);
  }

  field.addEventListener('compositionstart', function () { composing = true; });
  field.addEventListener('compositionend', function () { composing = false; clean(); check(); });
  field.addEventListener('input', function () {
    if (composing) return;
    clean();
    check();
  });
  field.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !composing) check();
  });
  // 最初から入力欄にカーソルを置く。どこをクリック／打鍵しても入力欄に戻す
  function focusField() {
    if (home.classList.contains('active') && document.activeElement !== field) field.focus();
  }
  home.addEventListener('pointerdown', function (e) {
    if (e.target !== field) { e.preventDefault(); focusField(); }
  });
  window.addEventListener('keydown', focusField);
  window.addEventListener('focus', focusField);

  window.addEventListener('hashchange', route);
  route();
})();
