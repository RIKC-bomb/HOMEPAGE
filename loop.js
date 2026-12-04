// 巻物：単語パネルを生成して組み込み、無限ループ＋イージング(ぬるぬる)＋クリックで該当パネルへ滑走。
(function () {
  var deck = document.querySelector('.deck');
  if (!deck) return;
  var LANG = document.documentElement.lang === 'en' ? 'en' : 'ja';

  var WORDS = ['modeling','simulation','perspective'];
  // 文章はやめて単語だけで見せる（旧説明文は archive-descriptions.md に退避）
  var DATA = {
    // 親概念を分解した「子概念」を並べる（道具 rhino/python/grasshopper は modeling の実行手段）
    modeling:{k:'モデリング', w:['geometry','construction','sculpting','topology','rhinoceros','python','grasshopper']},
    simulation:{k:'シミュレーション', w:['physics','time','iteration','emergence','generation','calculation']},
    perspective:{k:'パースペクティブ', w:['projection','viewpoint','framing','perception','visualization']}
  };

  // --- 単語パネルを生成し、ヒーロー（と About パネル）の直後に挿入 ---
  var hero = deck.querySelector('#about') || deck.querySelector('.panel.hero') || deck.children[0];
  var after = hero.nextSibling;
  WORDS.forEach(function (w) {
    var d = DATA[w]; if (!d) return;
    var sec = document.createElement('section');
    sec.className = 'panel word-panel';
    sec.id = 'w-' + w;
    sec.innerHTML = '<div class="wrap">'
      + '<h2 class="word-title">' + w + '</h2>'
      + (LANG === 'ja' ? '<p class="word-reading">' + d.k + '</p>' : '')
      + '<ul class="word-list">' + d.w.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'
      + '</div>';
    deck.insertBefore(sec, after);
  });

  // モバイル(タッチ)は横巻物をやめて縦スクロール。横移動は気持ちよくない＆iOSの描画負荷も回避。
  if (window.matchMedia('(pointer: coarse)').matches) {
    Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
      var href = a.getAttribute('href'), t = null;
      if (href.indexOf('word.html?w=') !== -1) t = document.getElementById('w-' + href.split('w=')[1].split('&')[0]);
      else if (href.charAt(0) === '#') t = document.getElementById(href.slice(1));
      if (t) a.addEventListener('click', function (e) { e.preventDefault(); t.scrollIntoView({ behavior: 'smooth' }); });
    });
    return; // トラック化・複製・物理・光はやらない（縦はCSSで素直に積む）
  }

  // --- パネルをトラックに移し、transform で動かす（scrollLeftをやめてチカチカ解消） ---
  var track = document.createElement('div');
  track.className = 'deck-track';
  while (deck.firstChild) track.appendChild(deck.firstChild);
  deck.appendChild(track);

  // --- 無限ループ用に前後へ複製 ---
  var originals = Array.prototype.slice.call(track.children);
  var setCount = originals.length;
  var clones = [];
  // keep a copy's links and controls out of the Tab order (they stay clickable)
  function untab(c) {
    var foc = c.querySelectorAll('a[href], button, input, textarea, select, [tabindex]');
    for (var j = 0; j < foc.length; j++) foc[j].setAttribute('tabindex', '-1');
  }
  function cloneSet() {
    var frag = document.createDocumentFragment();
    originals.forEach(function (p) {
      var c = p.cloneNode(true);
      c.removeAttribute('id');
      var ids = c.querySelectorAll('[id]');
      for (var i = 0; i < ids.length; i++) ids[i].removeAttribute('id');
      c.setAttribute('aria-hidden', 'true');
      // The copies stay clickable: when the deck rests near the loop seam, the hero on screen may be a copy, and its
      // links must work. They are kept out of the Tab order, though (aria-hidden content must not take keyboard focus).
      untab(c);
      clones.push(c);
      // Only the copy of the contact panel is fully inert: no second contact form to type into or send.
      // Its controls are also disabled, so the copied form can never take focus or submit even where inert is unsupported.
      if (c.querySelector('form')) {
        c.setAttribute('inert', '');
        var ctl = c.querySelectorAll('form input, form textarea, form select, form button');
        for (var k = 0; k < ctl.length; k++) ctl[k].disabled = true;
      }
      frag.appendChild(c);
    });
    return frag;
  }
  track.insertBefore(cloneSet(), originals[0]);
  track.appendChild(cloneSet());
  // i18n.js rewrites some panel HTML (the address links in Location) on every language change: untab the copies again
  document.addEventListener('i18n:apply', function () { try { clones.forEach(untab); } catch (e) {} });

  // --- 動きは physics.js の方程式から構成する ---
  var P = window.PHYSICS || {
    damp: function (v, c) { return v * (1 - c); },
    springAccel: function (x, x0, v, k, c) { return -k * (x - x0) - c * v; },
    attenuate: function (I0, r) { return I0 / (1 + r * r); },
    kinetic: function (v, m) { return 0.5 * (m || 1) * v * v; }
  };
  var FRICTION = 0.06;    // 粘性摩擦 c（フリックの滑走：小さいほど長く滑る）
  var WHEEL_GAIN = 0.18;  // ホイール入力 → 速度インパルス
  var SPRING_K = 0.014;   // ばね定数 k（クリック収束の強さ）
  var SPRING_C = 0.18;    // 減衰 c（収束の落ち着き）
  var pos = 0, target = 0, vel = 0, mode = 'free', raf = null, running = false;
  var dragging = false, lastX = 0, lastDX = 0;

  // --- 自然光と影の層（陽が空を移動し、地形に陰影が差す） ---
  var light = document.createElement('div');
  light.className = 'deck-light';
  deck.appendChild(light);
  function shine(v) {
    var ke = P.kinetic(v, 1);                          // 運動エネルギー E = ½mv²
    var a = Math.min(0.075, 0.022 + P.attenuate(ke * 0.05, 0)); // 影の濃さ（動くほどわずかに深く）
    var sw = setW();
    var phase = ((pos % sw) + sw) % sw / sw;           // 巻物の進み 0..1（陽の位置）
    var lx = (12 + phase * 76).toFixed(1);             // 光源が空を 12%→88% 周回
    light.style.background =
      'radial-gradient(135% 115% at ' + lx + '% 8%, rgba(255,249,235,0) 32%, rgba(58,49,36,' + a.toFixed(4) + ') 100%)';
  }

  function setW() { return setCount * window.innerWidth; }
  function render() { track.style.transform = 'translate3d(' + (-pos) + 'px,0,0)'; }
  function wrap() {
    var sw = setW();
    if (pos < sw) { pos += sw; target += sw; }
    else if (pos > sw * 2) { pos -= sw; target -= sw; }
  }
  function tick() {
    if (mode === 'spring') {
      // 減衰調和振動  ẍ = −k(x−x₀) − c·ẋ
      vel += P.springAccel(pos, target, vel, SPRING_K, SPRING_C);
      pos += vel;
      if (Math.abs(target - pos) < 0.3 && Math.abs(vel) < 0.3) { pos = target; vel = 0; }
    } else {
      // 粘性摩擦による慣性滑走  v ← v·(1−c)
      pos += vel;
      vel = P.damp(vel, FRICTION);
      if (Math.abs(vel) < 0.02) vel = 0;
    }
    wrap();
    render();
    shine(vel);
    if (vel !== 0 || (mode === 'spring' && pos !== target)) { raf = requestAnimationFrame(tick); }
    else { running = false; raf = null; shine(0); }
  }
  function start() { if (!running) { running = true; raf = requestAnimationFrame(tick); } }
  function goTo(panel) { if (!panel) return; mode = 'spring'; target = panel.offsetLeft; vel = 0; start(); }

  pos = setW();
  try { var _st = sessionStorage.getItem('deckPos'); if (_st !== null) pos = setW() + (parseFloat(_st) || 0) * window.innerWidth; } catch (e) {}
  // A link from another page to a panel (/#contact from the topic pages) opens the deck at that panel
  try { var _h = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
        var _hp = _h && _h.closest ? _h.closest('.panel') : null;
        if (_hp && _hp.parentNode === track) pos = _hp.offsetLeft; } catch (e) {}
  target = pos; render();
  window.addEventListener('hashchange', function () {
    var t = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    var tp = t && t.closest ? t.closest('.panel') : null;
    if (tp && tp.parentNode === track) goTo(tp);
  });

  // 入力欄（お問い合わせフォーム）からのイベントでは巻物を動かさない：入力・矢印キー・文字選択・欄内スクロールはその欄のもの
  function inField(t) {
    return !!(t && t.closest && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
  }
  // 中身がはみ出してスクロールできるテキスト欄の上では、ホイールはその欄をスクロールする
  function scrollsInside(t) {
    var a = t && t.closest ? t.closest('textarea') : null;
    return !!(a && a.scrollHeight > a.clientHeight + 1);
  }

  // ホイール／トラックパッド（縦・横どちらも横移動に）＝速度へインパルス
  deck.addEventListener('wheel', function (e) {
    if (scrollsInside(e.target)) return;
    var d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    mode = 'free'; vel += d * WHEEL_GAIN; e.preventDefault(); start();
  }, { passive: false });

  // ドラッグ（マウス＋タッチ共通）＝指に追従＋離すと慣性
  deck.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse') return; // マウスは文章の選択・コピーを優先（スクロールはホイールで）
    if (inField(e.target)) return;          // タッチ／ペンで入力欄の文字を選ぶ・欄をスクロールする
    dragging = true; mode = 'free'; lastX = e.clientX; lastDX = 0; vel = 0;
    if (raf) { cancelAnimationFrame(raf); raf = null; } running = false;
    try { deck.setPointerCapture(e.pointerId); } catch (_) {}
  });
  deck.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var dx = e.clientX - lastX;
    lastDX = dx; lastX = e.clientX;
    pos -= dx; target = pos; wrap(); render(); shine(dx);
  });
  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    try { deck.releasePointerCapture(e.pointerId); } catch (_) {}
    mode = 'free'; vel = -lastDX; start();   // 離した瞬間の速度を慣性に
  }
  deck.addEventListener('pointerup', endDrag);
  deck.addEventListener('pointercancel', endDrag);

  // クリック：単語／アンカー → 該当パネルへ滑走（別ページに飛ばさない）
  Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
    var href = a.getAttribute('href');
    if (href.indexOf('word.html?w=') !== -1) {
      var w = href.split('w=')[1].split('&')[0];
      a.addEventListener('click', function (e) { var p = document.getElementById('w-' + w); if (p) { e.preventDefault(); goTo(p); } });
    } else if (href.charAt(0) === '#') {
      a.addEventListener('click', function (e) { var t = document.getElementById(href.slice(1)); if (t) { e.preventDefault(); goTo(t.closest('.panel') || t); } });
    }
  });

  // 矢印キーでもパネル送り（→/↓＝次、←/↑＝前）。最寄りパネルにスナップしてから1枚分スプリング移動。
  window.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (inField(e.target) || (e.target && e.target.isContentEditable)) return;
    if (e.target && e.target.closest && e.target.closest('form')) return;   // any control of the contact form (Send, Copy, …)
    var dir = 0;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') dir = 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') dir = -1;
    else return;
    e.preventDefault();
    var W = window.innerWidth;
    mode = 'spring'; vel = 0;
    target = Math.round(pos / W) * W + dir * W;
    start();
  });

  // キーボード（Tab）でパネル内の要素にフォーカスが移ったら、そのパネルへ滑走する。
  // ブラウザがフォーカス先を見せようとして .deck 自体をスクロールするので、それは 0 に戻す（位置は transform だけで持つ）
  deck.addEventListener('scroll', function () { if (deck.scrollLeft || deck.scrollTop) { deck.scrollLeft = 0; deck.scrollTop = 0; } });
  deck.addEventListener('focusin', function (e) {
    var p = e.target && e.target.closest ? e.target.closest('.panel') : null;
    if (!p || p.parentNode !== track) return;
    if (Math.abs(p.offsetLeft - pos) > 1) goTo(p);
  });

  // 現在のパネルをタブに記憶 → リロードしても同じ位置（トップに戻らない）
  function curOffset() { var u = pos / window.innerWidth; return ((u % setCount) + setCount) % setCount; } // パネル単位の連続値
  function save() { try { sessionStorage.setItem('deckPos', String(curOffset())); } catch (e) {} }
  window.addEventListener('pagehide', save);
  window.addEventListener('beforeunload', save);
  window.addEventListener('resize', function () { var f = curOffset(); pos = setW() + f * window.innerWidth; target = pos; render(); });
})();
