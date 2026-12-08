/* ============================================================
   大屏主逻辑：数据加载 / 统计 / 三处联动 / 轮播 / 北京时间 / UI 参数
   ============================================================ */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var DATA = null, ACTIVE = 0, timer = null, REV = '', OFFSET = 0, PHOTO_N = 2;

  /* ---------------- 北京时间（不依赖本机时区） ---------------- */
  function bj(ms) {
    var t = new Date(ms + 8 * 3600 * 1000);
    return {
      y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(),
      h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), w: t.getUTCDay()
    };
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function clock() {
    var b = bj(Date.now() + OFFSET), wk = ['日', '一', '二', '三', '四', '五', '六'][b.w];
    $('#clock').textContent = pad(b.h) + ':' + pad(b.mi) + ':' + pad(b.s);
    $('#clockDate').textContent = b.y + '年' + b.mo + '月' + b.d + '日　星期' + wk;
  }
  setInterval(clock, 1000); clock();

  /* ---------------- 自适应缩放 ---------------- */
  function fit() {
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    var st = $('#stage');
    st.style.transform = 'translate(-50%,-50%) scale(' + s + ')';
  }
  window.addEventListener('resize', fit); fit();

  /* ---------------- 小工具 ---------------- */
  function el(tag, cls, html) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (html != null) d.innerHTML = html;
    return d;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function countUp(node, to, dec) {
    var t0 = performance.now(), dur = 1100, fin = false;
    (function tick(now) {
      var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      node.textContent = (to * e).toFixed(dec);
      if (k < 1) requestAnimationFrame(tick); else fin = true;
    })(t0);
    setTimeout(function () { if (!fin) node.textContent = to.toFixed(dec); }, dur + 900);
  }

  /* ---------------- 环节归并 ---------------- */
  var STEPS = [
    { k: '投资协议签订', m: ['协议'] },
    { k: '工商注册', m: ['工商', '注册'] },
    { k: '立项备案', m: ['立项', '备案'] },
    { k: '能评手续', m: ['能评', '节能'] },
    { k: '环评手续', m: ['环评', '环境影响'] },
    { k: '用地规划许可', m: ['用地规划', '落地规划', '供地'] },
    { k: '工程规划许可', m: ['工程规划'] },
    { k: '施工许可证', m: ['施工许可'] },
    { k: '工程开工', m: ['开工'] },
    { k: '厂房装修', m: ['装修'] },
    { k: '工程竣工', m: ['竣工', '验收'] },
    { k: '设备进场安装', m: ['设备'] },
    { k: '纳统', m: ['纳统', '统计入库'] },
    { k: '入规', m: ['入规', '规上'] },
    { k: '政策兑现', m: ['兑现', '扶持'] }
  ];
  function stepOf(name) {
    var t = String(name || '');
    for (var i = 0; i < STEPS.length; i++) {
      for (var j = 0; j < STEPS[i].m.length; j++) {
        if (t.indexOf(STEPS[i].m[j]) >= 0) return STEPS[i].k;
      }
    }
    return null;
  }

  /* ---------------- 状态判定 ---------------- */
  function statusOf(p) {
    if (p.statusOverride) {
      var map = { '已入规': 'a', '已投产': 'a', '建设中': 'b', '即将开工': 'b', '前期手续': 'c', '已签约': 'd', '跟踪中': 'd' };
      return { k: map[p.statusOverride] || 'c', t: p.statusOverride };
    }
    var done = function (kw) {
      return (p.nodes || []).some(function (n) { return String(n.name).indexOf(kw) >= 0 && n.done; });
    };
    if (done('入规')) return { k: 'a', t: '已入规' };
    if (done('纳统')) return { k: 'a', t: '已投产' };
    if (done('工程开工') || done('开工') || done('设备进场')) return { k: 'b', t: '建设中' };
    if (done('施工许可')) return { k: 'b', t: '即将开工' };
    if (done('立项') || done('备案')) return { k: 'c', t: '前期手续' };
    if (done('协议')) return { k: 'd', t: '已签约' };
    return { k: 'd', t: '跟踪中' };
  }

  /* ---------------- 脱敏（默认开启，后台可关） ---------------- */
  function maskName(s) {
    var t = String(s || '').trim();
    if (!t) return '';
    if (t.length <= 1) return t;
    return t.charAt(0) + new Array(t.length).join('*');
  }
  function maskPhone(s) {
    return String(s || '').replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
  }
  // scope: 'company' 企业联系人（默认打码，可关闭）；'staff' 政府负责人（默认完整，可打码）
  function priv(kind, val, scope) {
    var p = (DATA && DATA.meta && DATA.meta.privacy) || {};
    var raw = String(val == null ? '' : val);
    var mask = (scope === 'staff') ? (p.maskStaff === true) : (p.maskCompany !== false);
    // 兼容旧字段
    if (scope !== 'staff' && p.maskCompany === undefined && p.maskName === false) mask = false;
    if (scope === 'staff' && p.maskStaff === undefined && p.maskName === false) mask = false;
    if (!mask) return raw;
    return kind === 'name' ? maskName(raw) : maskPhone(raw);
  }
  // 部门名称规范（Excel 里常用旧简称，统一映射到标准部门名）
  var DEPT_ALIAS = {
    '招商部': '投资促进部', '招商局': '投资促进部', '投资促进局': '投资促进部',
    '经济运行部': '经济发展部', '经济发展局': '经济发展部', '经发部': '经济发展部',
    '财务部': '财务管理部',
    '规划建设部': '资源规划建设部', '建设部': '资源规划建设部', '规建部': '资源规划建设部',
    '安环部': '应急环保部', '安环局': '应急环保部', '安全环保部': '应急环保部'
  };
  function deptName(s) {
    var t = String(s || '').replace(/\s/g, '');
    return DEPT_ALIAS[t] || t;
  }
  // 「杨欢18656101131」-> {name:'杨欢', phone:'18656101131'}
  function splitStaff(s) {
    var t = String(s || '').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
    var m = /^(.*?)(1\d{10})?$/.exec(t);
    return { name: (m && m[1] || '').trim(), phone: (m && m[2]) || '' };
  }

  /* ---------------- 统计 ---------------- */
  function compute(d) {
    var ps = d.projects || [], S = {
      total: ps.length, nodes: 0, done: 0, steps: {}, issues: [],
      st: { a: 0, b: 0, c: 0, d: 0 }, byText: {}, depts: {}
    };
    ps.forEach(function (p) {
      p.nodes = p.nodes || [];
      p._done = 0;
      p.nodes.forEach(function (n) {
        S.nodes++;
        if (n.done) { S.done++; p._done++; }
        var sk = stepOf(n.name);
        if (sk) {
          S.steps[sk] = S.steps[sk] || { done: 0, total: 0 };
          S.steps[sk].total++;
          if (n.done) S.steps[sk].done++;
        }
        var dp = deptName(n.dept) || '未指定';
        S.depts[dp] = (S.depts[dp] || 0) + 1;
        if (n.issue) S.issues.push({ seq: p.seq, short: p.short || p.name, node: n.name, text: n.issue });
      });
      p._doing = p.nodes.filter(function (n) { return !n.done; })[0] || p.nodes[p.nodes.length - 1] || null;
      p._status = statusOf(p);
      S.st[p._status.k]++;
      S.byText[p._status.t] = (S.byText[p._status.t] || 0) + 1;
    });
    S.rate = S.nodes ? S.done / S.nodes : 0;
    return S;
  }

  /* ---------------- UI 参数 ---------------- */
  function applyUi(ui) {
    ui = ui || {};
    PHOTO_N = Math.max(1, Math.min(6, +(ui.photoCount || 2)));
    Stars.set({
      count: ui.particleCount != null ? ui.particleCount : 110,
      speed: ui.particleSpeed != null ? ui.particleSpeed : 1,
      link: ui.particleLink !== false,
      glow: ui.particleGlow !== false,
      meteor: ui.particleMeteor !== false
    });
    document.querySelectorAll('.ph-item .scan').forEach(function (s) {
      s.style.display = (ui.scanLine === false) ? 'none' : '';
    });
    // 主题强调色
    if (ui.accent) {
      document.documentElement.style.setProperty('--cyan', ui.accent);
    }
  }

  /* ---------------- 图片地址：统一走服务端出口（本地优先，缺图自动从云端仓库同步） ---------------- */
  function imgSrc(u) {
    if (!u) return '';
    if (/^(data:|blob:)/i.test(u)) return u;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return u;
    return 'api/img?u=' + encodeURIComponent(u);
  }

  /* ---------------- 渲染 ---------------- */
  function render(d) {
    var prevId = DATA && DATA._activeId;
    DATA = d;
    var m = d.meta || {}, ui = m.ui || {}, S = compute(d);
    DATA._S = S;

    var parkNm = m.parkName || '安徽淮北杜集经济开发区';
    $('#parkName').textContent = parkNm;
    // 主标题已经带了园区名时，左上角就不再重复显示文字
    var dupPark = String(m.title || '').indexOf(parkNm) >= 0;
    $('#parkName').style.display = dupPark ? 'none' : '';
    var ttl = m.title || '安徽淮北杜集经济开发区 · 重点项目智慧化管理平台';
    var tel = $('#mainTitle');
    tel.textContent = ttl;
    // 长标题自动收字号，避免超出标题带
    var tl2 = ttl.length;
    if (tl2 > 30) { tel.style.fontSize = '27px'; tel.style.letterSpacing = '2px'; }
    else if (tl2 > 22) { tel.style.fontSize = '32px'; tel.style.letterSpacing = '3px'; }
    else if (tl2 > 16) { tel.style.fontSize = '38px'; tel.style.letterSpacing = '5px'; }
    else { tel.style.fontSize = ''; tel.style.letterSpacing = ''; }
    $('#subTitle').textContent = m.subtitle || '';
    $('#subTitle').style.display = (ui.showSubtitle === false) ? 'none' : '';
    if (ui.showClock === false) { $('.hd-right').style.visibility = 'hidden'; }

    /* KPI：重点项目 / 已办结手续 / 项目已投产 / 正在建设 */
    var kpis = [
      { c: 'k1', ico: '◈', v: S.total, dec: 0, u: '个', l: '重点项目' },
      { c: 'k2', ico: '✔', v: S.done, dec: 0, u: '项', l: '已办结手续' },
      { c: 'k3', ico: '●', v: (S.byText['已投产'] || 0) + (S.byText['已入规'] || 0), dec: 0, u: '个', l: '项目已投产' },
      { c: 'k4', ico: '▲', v: (S.byText['建设中'] || 0), dec: 0, u: '个', l: '正在建设' }
    ];
    var kr = $('#kpiRow'); kr.innerHTML = '';
    kpis.forEach(function (k) {
      var box = el('div', 'kpi ' + k.c,
        '<div class="ico">' + k.ico + '</div><div><div class="num"><span>0</span><small>' + k.u + '</small></div>' +
        '<div class="lbl">' + k.l + '</div></div>');
      kr.appendChild(box);
      countUp(box.querySelector('.num span'), k.v, k.dec);
    });

    /* 责任部门任务分布（环形 + 图例） */
    var rings = $('#rings');
    rings.innerHTML = '';
    var deptArr = Object.keys(S.depts).map(function (k) { return { t: k, v: S.depts[k] }; })
      .sort(function (a, b) { return b.v - a.v; });
    var deptTotal = deptArr.reduce(function (a, b) { return a + b.v; }, 0);
    if (!deptTotal) {
      rings.appendChild(el('div', 'empty', '暂无节点数据'));
    } else {
      var COLORS = ['#4fe3ff', '#35f0b4', '#ffcf5c', '#a98cff', '#ff8ba0', '#63b3ff', '#7bffd9'];
      var R = 40, CF = 2 * Math.PI * R, acc = 0;
      var svg = '<svg width="112" height="112" viewBox="0 0 112 112">' +
        '<circle cx="56" cy="56" r="' + R + '" fill="none" stroke="rgba(120,180,230,.14)" stroke-width="9"/>';
      deptArr.forEach(function (x, i) {
        var seg = x.v / deptTotal * CF;
        var color = COLORS[i % COLORS.length];
        svg += '<circle cx="56" cy="56" r="' + R + '" fill="none" stroke="' + color + '" stroke-width="9" ' +
          'stroke-dasharray="' + Math.max(1, seg - 4.5).toFixed(1) + ' ' + (CF + 5).toFixed(1) + '" ' +
          'stroke-dashoffset="' + (-acc).toFixed(1) + '" transform="rotate(-90 56 56)" ' +
          'style="filter:drop-shadow(0 0 4px ' + color + ')"/>';
        acc += seg;
      });
      svg += '<text x="56" y="53" text-anchor="middle" fill="#ffffff" font-size="23" font-family="Bahnschrift,sans-serif">' + deptTotal + '</text>' +
        '<text x="56" y="70" text-anchor="middle" fill="#8fb4d4" font-size="10.5">个节点</text></svg>';
      rings.innerHTML = '<div class="dept-ring">' + svg + '</div><div class="dept-legend">' +
        deptArr.slice(0, 6).map(function (x, i) {
          return '<div><i style="background:' + COLORS[i % COLORS.length] + '"></i>' +
            '<span title="' + esc(x.t) + '">' + esc(x.t) + '</span><b>' + x.v + '</b></div>';
        }).join('') + '</div>';
    }

    /* 手续办理进度：手动百分比优先，否则按全部项目的节点办结比例自动算 */
    var bars = $('#bars'); bars.innerHTML = '';
    var manual = {};
    if (m.steps && m.steps.length) {
      m.steps.forEach(function (s) { if (s && s.name) manual[s.name] = +s.percent; });
    }
    var hasManual = Object.keys(manual).length > 0;
    var shown = 0;
    STEPS.forEach(function (s) {
      var v = S.steps[s.k];
      var pct = null;
      if (hasManual && manual[s.k] != null && !isNaN(manual[s.k])) {
        pct = Math.max(0, Math.min(100, manual[s.k])) / 100;
      } else if (v && v.total) {
        pct = v.done / v.total;
      }
      if (pct == null) return;
      shown++;
      var row = el('div', 'bar-row',
        '<span class="nm">' + s.k + '</span>' +
        '<span class="track"><i class="' + (pct >= 0.999 ? '' : 'warn') + '"></i></span>' +
        '<span class="pc"><b>' + Math.round(pct * 100) + '</b>%</span>');
      bars.appendChild(row);
      (function (fill, p) {
        setTimeout(function () { fill.style.width = (p * 100).toFixed(1) + '%'; }, 90);
      })(row.querySelector('i'), pct);
    });
    if (!shown) bars.appendChild(el('div', 'empty', '还没有手续节点数据'));

    /* 项目名录 */
    var li = $('#listInner'); li.innerHTML = '';
    (d.projects || []).forEach(function (p, i) {
      var row = el('div', 'li',
        '<span class="no">' + pad(p.seq) + '</span><span class="nm" title="' + esc(p.name) + '">' + esc(p.name) + '</span>' +
        '<span class="st ' + p._status.k + '">' + p._status.t + '</span>');
      row.dataset.i = i;
      row.onclick = function () { setActive(i, true); };
      li.appendChild(row);
    });

    /* 问题列表 */
    var ii = $('#issuesInner'); ii.innerHTML = '';
    if (!S.issues.length) {
      ii.appendChild(el('div', 'empty', '暂无需要协调解决的问题'));
    } else {
      S.issues.forEach(function (it) {
        ii.appendChild(el('div', 'issue',
          '<span class="p">' + pad(it.seq) + '</span><span><b>' + esc(it.short) + ' · ' + esc(it.node) + '</b>：' + esc(it.text) + '</span>'));
      });
    }

    /* 跑马灯 */
    var txt = (d.projects || []).map(function (p) {
      return '<span><em>' + pad(p.seq) + '</em>' + esc(p.name) + '　<b>' + p._status.t + '</b>　' +
        p._done + '/' + p.nodes.length + ' 项手续已办结</span>';
    }).join('');
    if (m.notice && m.notice.length) {
      txt += m.notice.map(function (n) { return '<span><em>◆</em>' + esc(n) + '</span>'; }).join('');
    }
    $('#marqueeInner').innerHTML = txt + txt;

    applyUi(ui);

    var keep = prevId ? (d.projects || []).findIndex(function (p) { return p.id === prevId; }) : -1;
    setActive(keep > 0 ? keep : 0, false);

    if (timer) clearInterval(timer);
    if (ui.rotate === false) return;
    var sec = Math.max(3, Math.min(120, +(ui.cycleSec || m.cycleSec || 8)));
    timer = setInterval(function () {
      if (!DATA || !DATA.projects || !DATA.projects.length) return;
      setActive((ACTIVE + 1) % DATA.projects.length, false);
    }, sec * 1000);
  }

  /* ---------------- 联动切换 ---------------- */
  function setActive(i, manual) {
    if (!DATA || !DATA.projects || !DATA.projects[i]) return;
    ACTIVE = i;
    var p = DATA.projects[i];
    DATA._activeId = p.id;

    document.querySelectorAll('.li').forEach(function (n) {
      n.classList.toggle('on', +n.dataset.i === i);
    });
    scrollListTo(i);

    var color = { a: '#35f0b4', b: '#4fe3ff', c: '#ffcf5c', d: '#a98cff' }[p._status.k];
    $('#nowBar').innerHTML =
      '<div class="nb-row1">' +
        '<span class="nb-seq">' + pad(p.seq) + '</span>' +
        '<span class="nb-name" title="' + esc(p.name) + '">' + esc(p.name) + '</span>' +
        '<span class="nb-st" style="color:' + color + '">' + p._status.t + '</span>' +
      '</div>' +
      '<div class="nb-row2">' +
        '<span class="nb-item"><em>投资方</em><b>' + esc(p.investor || '—') + '</b></span>' +
        '<span class="nb-item"><em>在淮注册</em><b>' + esc(p.company || '—') + '</b></span>' +
        '<span class="nb-item"><em>联系人</em><b>' + esc(priv('name', p.contact || '—', 'company') + (p.phone ? '　' + priv('phone', p.phone, 'company') : '')) + '</b></span>' +
        '<span class="nb-item"><em>手续办结</em><b>' + p._done + ' / ' + p.nodes.length + ' 项</b></span>' +
      '</div>';

    /* 现场照片 */
    var duo = $('#photoDuo'); duo.innerHTML = '';
    var imgs = (p.images || []).filter(Boolean).slice(0, PHOTO_N);
    for (var k = 0; k < PHOTO_N; k++) {
      if (imgs[k]) {
        var box = el('div', 'ph-item',
          '<img src="' + esc(imgSrc(imgs[k])) + '" alt="项目现场">' +
          '<span class="ph-no">SITE ' + pad(k + 1) + '</span>' +
          '<span class="ph-tag">项目现场 · ' + esc(p.short || p.name) + '</span>' +
          '<div class="scan"></div>');
        duo.appendChild(box);
      } else {
        duo.appendChild(el('div', 'ph-empty',
          '<span>▣</span>项目现场照片 · 待上传<small>后台「项目管理 → 编辑 → 现场照片」可上传</small>'));
      }
    }
    $('#phIdx').textContent = pad(i + 1) + ' / ' + pad(DATA.projects.length);

    /* 在办节点 */
    var nb = $('#nodeBody');
    var n = p._doing || null;
    var pct = p.nodes.length ? p._done / p.nodes.length : 0;
    nb.innerHTML = n
      ? '<div class="node-now"><span class="badge">' + (n.done ? '最近节点' : '在办节点') + '</span>' +
        '<strong>' + esc(n.name) + '</strong>' +
        '<em>' + (n.plan && n.plan !== '—' ? '计划 ' + esc(n.plan) : '—') + '</em></div>' +
        '<div class="node-note">' + esc(n.note || '暂无进展说明') + '</div>' +
        '<div class="node-next">下周计划：' + esc(n.next || '按计划推进') + '</div>' +
        '<div class="node-meter"><span>办结进度</span><span class="track"><i style="width:' + (pct * 100).toFixed(1) + '%"></i></span>' +
        '<b>' + p._done + '/' + p.nodes.length + '</b></div>'
      : '<div class="empty">该项目暂无手续节点</div>';

    /* 时间轴：节点名（部门负责人 XX、具体负责人 XX）状态 + 计划日期 */
    var tl = $('#tlInner'); tl.innerHTML = '';
    (p.nodes || []).forEach(function (nd) {
      var dh = splitStaff(nd.deptHead), st = splitStaff(nd.staff);
      var parts = [];
      if (dh.name) parts.push('部门负责人 ' + priv('name', dh.name, 'staff') + (dh.phone ? ' ' + priv('phone', dh.phone, 'staff') : ''));
      if (st.name) parts.push('具体负责人 ' + priv('name', st.name, 'staff') + (st.phone ? ' ' + priv('phone', st.phone, 'staff') : ''));
      var whoLine = parts.length ? '<div class="t3">' + esc(parts.join('　·　')) + '</div>' : '';
      tl.appendChild(el('div', 'tl-item ' + (nd.done ? 'done' : 'undone'),
        '<div class="dot"></div><div class="ct">' +
        '<div class="t1"><span class="nmx">' + esc(nd.name) + '</span>' +
        '<span class="stx" style="color:' + (nd.done ? '#7dffd2' : '#ffd76a') + '">' + (nd.done ? '已办结' : '在办') + '</span>' +
        '<em>' + esc(nd.plan || '—') + '</em></div>' +
        '<div class="t2">' + esc(nd.note || '') + (nd.next ? '　→ ' + esc(nd.next) : '') + '</div>' +
        whoLine +
        '</div>'));
    });
    tl.style.transform = 'translateY(0)';
    SCROLLERS.forEach(function (s) { if (s.innerSel === '#tlInner') { s.top = 0; s.hold = 300; } });

    if (manual) {
      if (timer) clearInterval(timer);
      var sec = Math.max(3, Math.min(120, +(DATA.meta && DATA.meta.ui && DATA.meta.ui.cycleSec || DATA.meta.cycleSec || 8)));
      timer = setInterval(function () {
        setActive((ACTIVE + 1) % DATA.projects.length, false);
      }, sec * 1000);
    }
  }

  /* 名录滚动（固定 8 行） */
  var LIST_ROW_H = 38, LIST_VISIBLE = 8;
  function scrollListTo(i) {
    var inner = $('#listInner'); if (!inner) return;
    var off = i >= LIST_VISIBLE ? (i - LIST_VISIBLE + 1) * LIST_ROW_H : 0;
    inner.style.transform = 'translateY(-' + off + 'px)';
  }

  /* 面板内容缓慢自滚动 */
  var SCROLLERS = [];
  function autoScroll(wrapSel, innerSel, speed) {
    if (SCROLLERS.some(function (s) { return s.wrapSel === wrapSel; })) return;
    SCROLLERS.push({ wrapSel: wrapSel, innerSel: innerSel, speed: speed, top: 0, hold: 320 });
    if (SCROLLERS.length > 1) return;
    (function loop() {
      requestAnimationFrame(loop);
      SCROLLERS.forEach(function (s) {
        var wrap = $(s.wrapSel), inner = $(s.innerSel);
        if (!wrap || !inner) return;
        var max = inner.offsetHeight - wrap.clientHeight;
        if (max <= 4) { inner.style.transform = 'translateY(0)'; return; }
        if (s.hold > 0) { s.hold--; return; }
        s.top += s.speed;
        if (s.top >= max + 20) { s.top = 0; s.hold = 140; }
        inner.style.transform = 'translateY(-' + s.top.toFixed(1) + 'px)';
      });
    })();
  }
  autoScroll('#tlBox', '#tlInner', 0.30);
  autoScroll('#issues', '#issuesInner', 0.24);

  /* ---------------- 数据加载 / 热更新 ---------------- */
  function setConn(ok) {
    var c = $('#conn'); if (!c) return;
    c.classList.toggle('ok', !!ok);
    c.classList.toggle('bad', ok === false);
    c.title = ok ? '数据连接正常' : '数据连接中断，请检查服务是否运行';
  }

  function boot(d) {
    try {
      render(d);
      setConn(true);
      try { localStorage.setItem('djk_data_cache', JSON.stringify(d)); } catch (e) { }
    } catch (e) { console.error('[render]', e); }
  }

  function load(force) {
    // 单文件离线版：数据直接内嵌在页面里，不走网络
    if (window.__EMBEDDED_DATA__) {
      if (!DATA) boot(window.__EMBEDDED_DATA__);
      setConn(true);
      return;
    }
    fetch('api/data?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        if (!j || !j.projects) throw new Error('bad data');
        var rev = String(j.rev || j.meta && j.meta.updateTime || '') + '|' + (j.projects ? j.projects.length : 0);
        if (!force && rev === REV) { setConn(true); return; }
        REV = rev;
        boot(j);
      })
      .catch(function (e) {
        console.warn('[data]', e.message);
        setConn(false);
        if (DATA) return;
        // 纯静态托管（GitHub Pages / Gitee Pages / 直接双击）时回落同目录 data.json
        var fallback = function () {
          var c = null;
          try { c = JSON.parse(localStorage.getItem('djk_data_cache') || 'null'); } catch (x) { }
          if (c && c.projects) boot(c); else showNoData();
        };
        fetch('data.json?t=' + Date.now(), { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) { if (j && j.projects) boot(j); else fallback(); })
          .catch(fallback);
      });
  }

  function showNoData() {
    $('#parkName').textContent = '安徽淮北杜集经济开发区';
    $('#mainTitle').textContent = '安徽淮北杜集经济开发区 · 重点项目智慧化管理平台';
    $('#kpiRow').innerHTML = '';
    $('#photoDuo').innerHTML = '<div class="ph-empty"><span>!</span>未连接数据服务 · 请双击「启动看板.bat」后刷新</div>';
    $('#nodeBody').innerHTML = '<div class="empty">等待数据…</div>';
  }

  // 服务器时间校准（大屏机器时间不准时也能显示正确的北京时间）
  fetch('api/time', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (j) { if (j && j.now) OFFSET = j.now - Date.now(); })
    .catch(function () { })
    .then(function () { clock(); });

  Stars.init(document.getElementById('stars'), { count: 110, speed: 1, link: true });
  load(true);
  setInterval(function () { load(false); }, 6000);   // 每 6 秒检查一次，后台改完大屏自动刷新

  // 调试接口
  window.DJ = { reload: function () { load(true); }, setActive: setActive };
})();
