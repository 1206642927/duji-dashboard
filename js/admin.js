/* ============================================================
   管理后台逻辑：登录 / 项目 CRUD / 现场照片 / 大屏参数 / Excel 导入 / 备份 / 账号
   ============================================================ */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var TOKEN_KEY = 'djk_token';

  var state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    user: null,
    mode: 'local',              // local = 连本机服务；cloud = 直连 GitHub 仓库
    cloud: null,                // {owner, repo, branch, path, token, sha}
    data: { meta: {}, projects: [] },
    dirty: false,
    view: 'projects',
    cur: null,          // 当前编辑项目索引
    pending: null       // Excel 导入预览结果
  };

  var DEFAULT_UI = {
    rotate: true, cycleSec: 25, photoCount: 2,
    particleCount: 110, particleSpeed: 1, particleLink: true, particleGlow: true, particleMeteor: true,
    scanLine: true, showSubtitle: true, showClock: true, accent: '#4fe3ff',
    photoMode: 'crop', stepsManual: false
  };

  var STD_NODES = ['投资协议签订', '工商注册', '立项备案', '能评手续', '环评手续', '施工许可证', '工程开工', '纳统', '入规'];

  /* ---------------- 基础工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function norm(s) { return String(s == null ? '' : s).replace(/[\s\u3000]+/g, ''); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function today() {
    var d = new Date(), p = function (n) { return n < 10 ? '0' + n : n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  var toastTimer = null;
  function toast(msg, isErr) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast on' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, 2600);
  }

  function markDirty(on) {
    state.dirty = on === undefined ? true : on;
    var el = $('#tbState');
    el.textContent = state.dirty ? '● 有未保存的修改' : '已发布';
    el.classList.toggle('dirty', state.dirty);
  }

  window.addEventListener('beforeunload', function (e) {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ---------------- API ---------------- */
  function api(path, opts) {
    opts = opts || {};
    var headers = opts.headers || {};
    if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
    var body = opts.body;
    if (body && typeof body === 'object' && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(path, { method: opts.method || 'GET', headers: headers, body: body })
      .then(function (r) {
        return r.text().then(function (txt) {
          var j = null;
          try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; }
          if (!r.ok) {
            if (r.status === 401 && state.token) { logout(true); }
            throw new Error((j && j.error) || ('请求失败 HTTP ' + r.status));
          }
          return j;
        });
      });
  }

  /* ============================================================
     数据存取层：本地服务（默认） / GitHub 云端直连
     ============================================================ */
  function ghBase() { return 'https://api.github.com/repos/' + state.cloud.owner + '/' + state.cloud.repo; }
  function ghPath(p) { return String(p || 'data.json').split('/').map(encodeURIComponent).join('/'); }
  function ghHeaders(json) {
    var h = { 'Accept': 'application/vnd.github+json' };
    if (state.cloud && state.cloud.token) h['Authorization'] = 'Bearer ' + state.cloud.token;
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function b64ToUtf8(b64) {
    var bin = atob(String(b64 || '').replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  function utf8ToB64(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  function ghErr(r, j) {
    var m = (j && (j.message || j.error)) || '';
    if (r.status === 401) m = 'Token 无效或已过期';
    if (r.status === 403) m = 'Token 权限不足（需要 Contents: Read and write）或触发了频率限制';
    if (r.status === 404) m = '仓库 / 分支 / 文件路径不存在';
    return new Error('GitHub ' + r.status + '：' + m);
  }

  function cloudLoad() {
    var c = state.cloud;
    return fetch(ghBase() + '/contents/' + ghPath(c.path) + '?ref=' + encodeURIComponent(c.branch), { headers: ghHeaders() })
      .then(function (r) {
        if (r.status === 404) return null;
        return r.json().then(function (j) {
          if (!r.ok) throw ghErr(r, j);
          return { text: b64ToUtf8(j.content), sha: j.sha };
        });
      })
      .then(function (got) {
        if (!got) { c.sha = null; return { meta: {}, projects: [] }; }
        c.sha = got.sha;
        return JSON.parse(got.text);
      });
  }

  function cloudSave(payload) {
    var c = state.cloud;
    if (!c.token) return Promise.reject(new Error('云端模式需要 Token 才能保存'));
    var text = JSON.stringify(payload, null, 2);
    var body = {
      message: 'update ' + c.path + ' @ ' + new Date().toLocaleString('zh-CN', { hour12: false }),
      content: utf8ToB64(text),
      branch: c.branch
    };
    if (c.sha) body.sha = c.sha;
    return fetch(ghBase() + '/contents/' + ghPath(c.path), {
      method: 'PUT', headers: ghHeaders(true), body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) throw ghErr(r, j);
        try { c.sha = j.content.sha; } catch (e) { }
        return { rev: Date.now(), backup: 'GitHub 提交 ' + (j.commit && j.commit.sha ? j.commit.sha.slice(0, 7) : '') };
      });
    });
  }

  function cloudUploadImage(blob, name) {
    var c = state.cloud;
    if (!c.token) return Promise.reject(new Error('云端模式需要 Token 才能上传照片'));
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var b64 = String(fr.result).split(',')[1] || '';
        var fname = (name || 'photo.jpg').replace(/[^\w\u4e00-\u9fa5.\-]/g, '_');
        var ext = (fname.split('.').pop() || 'jpg').toLowerCase();
        fname = 'uploads/' + fname.replace(/\.[^.]+$/, '') + '-' + Date.now().toString(36) + '.' + ext;
        var body = { message: 'upload ' + fname, content: b64, branch: c.branch };
        fetch(ghBase() + '/contents/' + ghPath(fname), {
          method: 'PUT', headers: ghHeaders(true), body: JSON.stringify(body)
        }).then(function (r) {
          return r.json().then(function (j) {
            if (!r.ok) throw ghErr(r, j);
            resolve(fname);
          });
        }).catch(reject);
      };
      fr.onerror = function () { reject(new Error('图片读取失败')); };
      fr.readAsDataURL(blob);
    });
  }

  function cloudCommits() {
    var c = state.cloud;
    return fetch(ghBase() + '/commits?path=' + encodeURIComponent(c.path) + '&per_page=30', { headers: ghHeaders() })
      .then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) throw ghErr(r, j);
          var list = (Array.isArray(j) ? j : []).map(function (x) {
            return {
              file: x.sha,
              time: x.commit && x.commit.author ? x.commit.author.date : '',
              size: 0,
              note: (x.commit && x.commit.message ? x.commit.message.split('\n')[0] : '')
            };
          });
          return { list: list };
        });
      });
  }

  function cloudRestore(sha) {
    var c = state.cloud;
    return fetch(ghBase() + '/contents/' + ghPath(c.path) + '?ref=' + sha, { headers: ghHeaders() })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw ghErr(r, j); return JSON.parse(b64ToUtf8(j.content)); }); })
      .then(function (d) {
        state.data = ensureData(d);
        renderAll();
        markDirty(true);
        toast('已载入该历史版本，点「保存并发布」才会生效');
      });
  }

  var store = {
    load: function () { return state.mode === 'cloud' ? cloudLoad() : api('api/admin/data'); },
    save: function (payload) { return state.mode === 'cloud' ? cloudSave(payload) : api('api/admin/data', { method: 'POST', body: payload }); },
    upload: function (blob, name) {
      if (state.mode === 'cloud') return cloudUploadImage(blob, name);
      return fetch('api/admin/upload?name=' + encodeURIComponent(name), {
        method: 'POST', headers: { 'Authorization': 'Bearer ' + state.token }, body: blob
      }).then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) throw new Error(j.error || '上传失败');
          return j.url;
        });
      });
    },
    backups: function () { return state.mode === 'cloud' ? cloudCommits() : api('api/admin/backups'); },
    restore: function (file) {
      return state.mode === 'cloud' ? cloudRestore(file) : api('api/admin/restore', { method: 'POST', body: { file: file } });
    }
  };

  /* ---------------- 登录 ---------------- */
  function showLogin() {
    $('#loginWrap').hidden = false;
    $('#app').hidden = true;
  }
  function showApp() {
    $('#loginWrap').hidden = true;
    $('#app').hidden = false;
    var who = '';
    if (state.user) who = state.user.username + ' · ' + (state.user.role === 'super' ? '超级管理员' : '管理员');
    if (state.mode === 'cloud') who = 'GitHub 云端 · ' + state.cloud.owner + '/' + state.cloud.repo;
    $('#whoami').textContent = who;
  }

  /* 登录方式切换 */
  $$('.login-tabs b').forEach(function (b) {
    b.addEventListener('click', function () {
      $$('.login-tabs b').forEach(function (x) { x.classList.remove('on'); });
      b.classList.add('on');
      var isCloud = b.dataset.t === 'cloud';
      $('#loginForm').hidden = isCloud;
      $('#cloudForm').hidden = !isCloud;
    });
  });

  $('#loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    $('#loginErr').textContent = '';
    var btn = $('#loginBtn');
    btn.disabled = true; btn.textContent = '登录中…';
    state.mode = 'local';
    state.cloud = null;
    api('api/login', {
      method: 'POST',
      body: { username: $('#loginUser').value.trim(), password: $('#loginPwd').value }
    }).then(function (j) {
      state.token = j.token;
      state.user = j.user;
      localStorage.setItem(TOKEN_KEY, j.token);
      if (j.mustChange) toast('当前为初始密码，建议到「账号管理」修改');
      return bootApp();
    }).catch(function (err) {
      $('#loginErr').textContent = err.message;
    }).then(function () {
      btn.disabled = false; btn.textContent = '登 录';
    });
  });

  $('#cloudForm').addEventListener('submit', function (e) {
    e.preventDefault();
    $('#cloudErr').textContent = '';
    var btn = $('#cloudBtn');
    var cfg = {
      owner: $('#clOwner').value.trim(),
      repo: $('#clRepo').value.trim(),
      branch: $('#clBranch').value.trim() || 'main',
      path: $('#clPath').value.trim() || 'data.json',
      token: $('#clToken').value.trim()
    };
    if (!cfg.owner || !cfg.repo) { $('#cloudErr').textContent = '请填写 GitHub 用户名与仓库名'; return; }
    btn.disabled = true; btn.textContent = '连接中…';
    state.mode = 'cloud';
    state.cloud = cfg;
    cloudLoad().then(function (d) {
      state.data = ensureData(d);
      localStorage.setItem('djk_cloud', JSON.stringify(cfg));
      showApp();
      renderAll();
      markDirty(false);
      setView('projects');
      toast('已连接云端仓库，修改后点「保存并发布」即生效');
    }).catch(function (err) {
      state.mode = 'local';
      state.cloud = null;
      $('#cloudErr').textContent = err.message;
    }).then(function () {
      btn.disabled = false; btn.textContent = '连接云端仓库';
    });
  });

  function logout(silent) {
    state.token = ''; state.user = null;
    localStorage.removeItem(TOKEN_KEY);
    if (state.mode === 'cloud') localStorage.removeItem('djk_cloud');
    state.mode = 'local';
    state.cloud = null;
    showLogin();
    if (!silent) toast('已退出登录');
  }
  $('#btnLogout').addEventListener('click', function () {
    if (state.dirty && !confirm('还有未保存的修改，确定退出？')) return;
    logout(false);
  });

  /* ---------------- 初始化 ---------------- */
  function ensureData(d) {
    d = d || {};
    d.meta = d.meta || {};
    var ui = d.meta.ui = Object.assign({}, DEFAULT_UI, d.meta.ui || {});
    d.meta.privacy = Object.assign({ maskCompany: true, maskStaff: false }, d.meta.privacy || {});
    d.meta.steps = Array.isArray(d.meta.steps) ? d.meta.steps : [];
    d.meta.parkName = d.meta.parkName || '安徽淮北杜集经济开发区';
    d.meta.title = d.meta.title || '重点项目专班智慧化管理平台';
    d.meta.subtitle = d.meta.subtitle || '签约 · 注册 · 备案 · 能评 · 环评 · 开工 · 纳统 · 入规 全生命周期调度';
    d.meta.dataSource = d.meta.dataSource || '杜集经济开发区管委会项目工作专班推进清单';
    d.meta.updateTime = d.meta.updateTime || today();
    d.meta.notice = Array.isArray(d.meta.notice) ? d.meta.notice : [];
    d.meta.cycleSec = +d.meta.cycleSec || 8;
    d.projects = (Array.isArray(d.projects) ? d.projects : []).map(function (p, i) {
      p.nodes = Array.isArray(p.nodes) ? p.nodes : [];
      p.images = Array.isArray(p.images) ? p.images : [];
      p.seq = i + 1;
      p.id = p.id || ('p' + (i + 1));
      return p;
    });
    return d;
  }

  function bootApp() {
    return store.load().then(function (d) {
      state.data = ensureData(d);
      showApp();
      renderAll();
      markDirty(false);
      setView(state.view || 'projects');
    }).catch(function (e) {
      console.warn(e);
      if (state.mode === 'cloud') throw e;
      if (state.token) logout(true);
    });
  }

  function renderAll() {
    renderProjects();
    renderSettings();
    renderUsers();
    $('#navCount').textContent = state.data.projects.length + ' 个';
  }

  /* ---------------- 导航 ---------------- */
  function setView(v) {
    state.view = v;
    var isSuper2 = state.user && state.user.role === 'super';
    var titles = { projects: '项目管理', settings: '大屏设置', cloud: '云端同步', import: 'Excel 导入', backup: '备份恢复', account: isSuper2 ? '账号管理' : '我的账号' };
    $('#tbTitle').textContent = titles[v] || '项目管理';
    $$('.side nav a').forEach(function (a) { a.classList.toggle('on', a.dataset.view === v); });
    ['projects', 'settings', 'cloud', 'import', 'backup', 'account'].forEach(function (k) {
      $('#view-' + k).hidden = (k !== v);
    });
    if (v === 'backup') renderBackups();
    if (v === 'account') renderUsers();
    if (v === 'import') initDrop();
    if (v === 'cloud') renderRemote();
  }

  /* ---------------- 云端同步面板 ---------------- */
  var remoteBound = false;
  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts), p = function (n) { return n < 10 ? '0' + n : n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function renderRemote() {
    var cloudMode = state.mode === 'cloud';
    $('#cloudLocalCard').hidden = cloudMode;
    $('#cloudCloudCard').hidden = !cloudMode;
    if (cloudMode) {
      $('#cloudInfo').innerHTML =
        '仓库：<b>' + esc(state.cloud.owner + '/' + state.cloud.repo) + '</b>　分支：<b>' + esc(state.cloud.branch) +
        '</b>　文件：<b>' + esc(state.cloud.path) + '</b><br>当前文件版本：<code>' + esc(String(state.cloud.sha || '—').slice(0, 10)) + '</code>' +
        '<br><span class="hint">这里的修改会直接提交到 GitHub；一楼大屏所在的电脑需要开启「本地服务」并配置同仓库的「云端同步」，才会自动跟随更新。</span>';
      return;
    }
    api('api/admin/remote').then(function (j) {
      var c = j.config || {}, s = j.status || {};
      $('#rmOwner').value = c.owner || '';
      $('#rmRepo').value = c.repo || '';
      $('#rmBranch').value = c.branch || 'main';
      $('#rmPath').value = c.path || 'data.json';
      $('#rmProvider').value = c.provider || 'api';
      $('#rmPullSec').value = c.pullSec || 60;
      $('#rmSecTxt').textContent = c.pullSec || 60;
      $('#rmEnabled').checked = !!c.enabled;
      $('#rmAutoPush').checked = c.autoPush !== false;
      $('#rmToken').value = '';
      $('#rmToken').placeholder = c.tokenSet ? '已设置（留空表示不修改）' : '填写 GitHub Token';
      var st = '状态：' + (c.enabled ? '<b style="color:#8dffd3">已启用</b>' : '<b style="color:#ffd76a">未启用</b>') +
        '　上次拉取：' + fmtTime(s.lastPull) + '　上次推送：' + fmtTime(s.lastPush);
      if (s.lastError) st += '<br><span style="color:#ff9fb2">最近错误：' + esc(s.lastError) + '</span>';
      $('#rmStatus').innerHTML = st;
    }).catch(function (e) {
      $('#rmStatus').textContent = '读取配置失败：' + e.message;
    });

    if (remoteBound) return;
    remoteBound = true;

    function formValues() {
      return {
        owner: $('#rmOwner').value.trim(),
        repo: $('#rmRepo').value.trim(),
        branch: $('#rmBranch').value.trim() || 'main',
        path: $('#rmPath').value.trim() || 'data.json',
        provider: $('#rmProvider').value,
        pullSec: +$('#rmPullSec').value || 60,
        enabled: $('#rmEnabled').checked,
        autoPush: $('#rmAutoPush').checked,
        token: $('#rmToken').value.trim()
      };
    }

    $('#btnRmTest').addEventListener('click', function () {
      var v = formValues();
      toast('正在连接 GitHub…');
      api('api/admin/remote/test', { method: 'POST', body: v }).then(function (j) {
        toast('连接成功：' + (j.projects || 0) + ' 个项目，' + (j.bytes || 0) + ' 字节');
        $('#rmStatus').innerHTML = '✅ 连接成功：' + esc(v.owner + '/' + v.repo + '@' + v.branch + '/' + v.path) +
          '　项目 ' + (j.projects || 0) + ' 个　更新日期 ' + esc(j.updateTime || '—');
      }).catch(function (e) {
        toast(e.message, true);
        $('#rmStatus').innerHTML = '<span style="color:#ff9fb2">✗ ' + esc(e.message) + '</span>';
      });
    });

    $('#btnRmSave').addEventListener('click', function () {
      api('api/admin/remote', { method: 'POST', body: formValues() }).then(function () {
        toast('已保存，正在同步…');
        renderRemote();
        setTimeout(function () { load(); }, 1200);
      }).catch(function (e) { toast(e.message, true); });
    });

    $('#btnRmPull').addEventListener('click', function () {
      api('api/admin/remote/pull', { method: 'POST' }).then(function (j) {
        toast(j.changed ? '已从云端拉取最新数据（' + j.projects + ' 个项目）' : '云端与本地一致，无需更新');
        load();
        renderRemote();
      }).catch(function (e) { toast(e.message, true); });
    });

    $('#btnRmPush').addEventListener('click', function () {
      if (!confirm('把本机当前数据推送到 GitHub 仓库？会覆盖云端 data.json。')) return;
      api('api/admin/remote/push', { method: 'POST' }).then(function () {
        toast('已推送到 GitHub');
        renderRemote();
      }).catch(function (e) { toast(e.message, true); });
    });

    $('#btnCloudReload').addEventListener('click', function () {
      cloudLoad().then(function (d) {
        state.data = ensureData(d);
        renderAll();
        markDirty(false);
        toast('已重新加载云端数据');
      }).catch(function (e) { toast(e.message, true); });
    });

    $('#btnCloudSwitch').addEventListener('click', function () { logout(false); });
  }

  function load() {
    return store.load().then(function (d) {
      state.data = ensureData(d);
      renderAll();
      markDirty(false);
      return d;
    }).catch(function (e) { toast(e.message, true); });
  }
  $$('.side nav a').forEach(function (a) {
    a.addEventListener('click', function () { setView(a.dataset.view); });
  });

  /* ---------------- 项目列表 ---------------- */
  function statusOf(p) {
    if (p.statusOverride) return p.statusOverride;
    var done = function (kw) { return (p.nodes || []).some(function (n) { return String(n.name).indexOf(kw) >= 0 && n.done; }); };
    if (done('入规')) return '已入规';
    if (done('纳统')) return '已投产';
    if (done('开工') || done('设备进场')) return '建设中';
    if (done('施工许可')) return '即将开工';
    if (done('立项') || done('备案')) return '前期手续';
    if (done('协议')) return '已签约';
    return '跟踪中';
  }

  function renderProjects() {
    var box = $('#projList');
    box.innerHTML = '';
    if (!state.data.projects.length) {
      box.innerHTML = '<div class="hint">还没有项目，点左上角「新增项目」，或用「Excel 导入」一次性导入清单。</div>';
      return;
    }
    state.data.projects.forEach(function (p, i) {
      var total = p.nodes.length, doneN = p.nodes.filter(function (n) { return n.done; }).length;
      var pct = total ? Math.round(doneN / total * 100) : 0;
      var card = document.createElement('div');
      card.className = 'pcard';
      card.innerHTML =
        '<div class="row1"><span class="seq">' + pad(p.seq) + '</span>' +
        '<span class="nm">' + esc(p.name) + '</span>' +
        '<div class="acts">' +
        '<button class="btn sm" data-a="up" title="上移">↑</button>' +
        '<button class="btn sm" data-a="down" title="下移">↓</button>' +
        '<button class="btn sm" data-a="edit">编辑</button>' +
        (p.images && p.images.length ? '<button class="btn sm ghost" data-a="img">照片 ' + p.images.length + '</button>' : '<button class="btn sm ghost" data-a="img">加照片</button>') +
        '<button class="btn sm danger" data-a="del">删除</button>' +
        '</div></div>' +
        '<div class="row2">' +
        '<div>投资方：<b>' + esc(p.investor || '—') + '</b></div>' +
        '<div>在淮公司：<b>' + esc(p.company || '—') + '</b>　联系人：<b>' + esc((p.contact || '—') + (p.phone ? ' ' + p.phone : '')) + '</b></div>' +
        '</div>' +
        '<div class="row3">' +
        '<span class="tag">' + esc(statusOf(p)) + '</span>' +
        (p.dept ? '<span class="tag" style="border-color:rgba(255,207,92,.5);color:#ffd98a">牵头 ' + esc(p.dept) + '</span>' : '') +
        (p.tag ? '<span class="tag">' + esc(p.tag) + '</span>' : '') +
        '<span class="tag warn">' + doneN + '/' + total + ' 项办结（' + pct + '%）</span>' +
        (p.images && p.images.length ? '<span class="tag pic">现场照片 ' + p.images.length + ' 张</span>' : '<span class="tag pic">未上传照片</span>') +
        '<span class="hint" style="margin-left:auto">台账日期 ' + esc(p.date || '—') + '</span>' +
        '</div>' +
        '<div class="mini">' + (p.nodes.map(function (n) {
          return '<i class="' + (n.done ? 'ok' : '') + '" title="' + esc(n.name) + '"></i>';
        }).join('') || '<i></i>') + '</div>';

      card.querySelectorAll('[data-a]').forEach(function (b) {
        b.addEventListener('click', function () {
          var a = b.dataset.a;
          if (a === 'edit' || a === 'img') openEditor(i);
          else if (a === 'up') moveProject(i, -1);
          else if (a === 'down') moveProject(i, 1);
          else if (a === 'del') delProject(i);
        });
      });
      box.appendChild(card);
    });
  }

  function renumber() {
    state.data.projects.forEach(function (p, i) { p.seq = i + 1; p.id = p.id || ('p' + (i + 1)); });
    $('#navCount').textContent = state.data.projects.length + ' 个';
  }

  function moveProject(i, d) {
    var j = i + d;
    if (j < 0 || j >= state.data.projects.length) return;
    var arr = state.data.projects;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    renumber(); renderProjects(); markDirty();
  }

  function delProject(i) {
    var p = state.data.projects[i];
    if (!confirm('确定删除项目「' + p.name + '」？\n（删除后可在「备份恢复」里找回上一版）')) return;
    state.data.projects.splice(i, 1);
    renumber(); renderProjects(); markDirty();
  }

  function newProject(tpl) {
    var p = {
      id: 'p' + Date.now(),
      seq: state.data.projects.length + 1,
      name: tpl ? '新项目（请改名）' : '',
      short: '',
      tag: '',
      investor: '', company: '', contact: '', phone: '',
      date: today(),
      images: [],
      statusOverride: '',
      nodes: (tpl ? STD_NODES : []).map(function (n) {
        return { name: n, plan: '', done: false, note: '', next: '', issue: '', dept: '', deptHead: '', staff: '', req: '' };
      })
    };
    state.data.projects.push(p);
    renderProjects(); markDirty();
    openEditor(state.data.projects.length - 1);
  }

  $('#btnAddProject').addEventListener('click', function () { newProject(false); });
  $('#btnAddFromTpl').addEventListener('click', function () { newProject(true); });

  /* ---------------- 抽屉编辑 ---------------- */
  function openEditor(i) {
    state.cur = i;
    var p = state.data.projects[i];
    if (!p) return;
    $('#dTitle').textContent = '编辑项目 · ' + pad(p.seq);
    $('#dName').value = p.name || '';
    $('#dShort').value = p.short || '';
    $('#dTag').value = p.tag || '';
    $('#dInvestor').value = p.investor || '';
    $('#dCompany').value = p.company || '';
    $('#dContact').value = p.contact || '';
    $('#dPhone').value = p.phone || '';
    $('#dDate').value = p.date || '';
    $('#dStatus').value = p.statusOverride || '';
    if ($('#dDept')) {
      $('#dDept').innerHTML = projectDeptOptions(p.dept || '');
      $('#dDept').value = p.dept || '';
    }
    renderPhotos();
    renderNodeRows();
    $('#drawer').hidden = false;
    $('#drawerMask').hidden = false;
  }
  function closeEditor() {
    $('#drawer').hidden = true;
    $('#drawerMask').hidden = true;
    state.cur = null;
    renderProjects();
  }
  $('#dClose').addEventListener('click', closeEditor);
  $('#drawerMask').addEventListener('click', closeEditor);
  $('#dSave').addEventListener('click', function () {
    // 把表单值收回项目对象
    var p = state.data.projects[state.cur];
    if (p) {
      p.name = $('#dName').value.trim();
      p.short = $('#dShort').value.trim();
      p.tag = $('#dTag').value.trim();
      p.investor = $('#dInvestor').value.trim();
      p.company = $('#dCompany').value.trim();
      p.contact = $('#dContact').value.trim();
      p.phone = $('#dPhone').value.trim();
      p.date = $('#dDate').value.trim();
      p.statusOverride = $('#dStatus').value;
      p.dept = $('#dDept') ? $('#dDept').value : '';
    }
    markDirty();
    closeEditor();
    toast('已保存到草稿，点右上角「保存并发布」生效');
  });

  // 基础输入变化即标记脏
  ['#dName', '#dShort', '#dTag', '#dInvestor', '#dCompany', '#dContact', '#dPhone', '#dDate', '#dStatus', '#dDept'].forEach(function (s) {
    var node = $(s);
    if (!node) return;
    node.addEventListener('input', function () {
      var p = state.data.projects[state.cur]; if (!p) return;
      var map = {
        '#dName': 'name', '#dShort': 'short', '#dTag': 'tag', '#dInvestor': 'investor',
        '#dCompany': 'company', '#dContact': 'contact', '#dPhone': 'phone', '#dDate': 'date', '#dStatus': 'statusOverride', '#dDept': 'dept'
      };
      p[map[s]] = $(s).value.trim();
      markDirty();
    });
  });

  /* ---------------- 照片 ---------------- */
  function renderPhotos() {
    var p = state.data.projects[state.cur];
    var box = $('#dPhotos');
    box.innerHTML = '';
    (p.images || []).forEach(function (url, k) {
      var d = document.createElement('div');
      d.className = 'ph';
      d.innerHTML = '<img src="' + esc(url) + '" alt="现场照片">' +
        '<span class="idx">第 ' + (k + 1) + ' 张</span>' +
        '<div class="mv"><button data-a="left" title="前移">←</button><button data-a="right" title="后移">→</button></div>' +
        '<button class="del" data-a="del" title="删除">×</button>';
      d.querySelectorAll('[data-a]').forEach(function (b) {
        b.addEventListener('click', function () {
          var a = b.dataset.a;
          if (a === 'del') p.images.splice(k, 1);
          if (a === 'left' && k > 0) { var t = p.images[k - 1]; p.images[k - 1] = p.images[k]; p.images[k] = t; }
          if (a === 'right' && k < p.images.length - 1) { var t2 = p.images[k + 1]; p.images[k + 1] = p.images[k]; p.images[k] = t2; }
          renderPhotos(); markDirty();
        });
      });
      box.appendChild(d);
    });
    var add = document.createElement('div');
    add.className = 'ph add';
    add.innerHTML = '＋ 添加照片';
    add.addEventListener('click', function () { $('#dPhotoInput').click(); });
    box.appendChild(add);
  }

  $('#dPickPhoto').addEventListener('click', function () { $('#dPhotoInput').click(); });
  $('#dPhotoInput').addEventListener('change', function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    var p = state.data.projects[state.cur];
    toast('正在上传 ' + files.length + ' 张照片…');
    var chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () {
        var pmode = (state.data.meta && state.data.meta.ui && state.data.meta.ui.photoMode) || 'crop';
        return compressImage(f, pmode).then(function (blob) {
          var name = (f.name || 'photo').replace(/[\\/:*?"<>|]/g, '_');
          return store.upload(blob, name).then(function (url) {
            p.images.push(url);
            markDirty();
          });
        });
      });
    });
    chain.then(function () {
      renderPhotos();
      toast('照片上传完成');
    }).catch(function (err) {
      toast('上传失败：' + err.message, true);
    });
  });

  // 照片处理：crop = 居中裁成 4:3（手机竖拍也能满屏不变形）；fit = 完整保留只压缩
  function compressImage(file, mode, maxSide, quality) {
    mode = mode || 'crop';
    maxSide = maxSide || 1400;
    quality = quality || 0.85;
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var cv = document.createElement('canvas');
        var ctx;
        if (mode === 'fit') {
          var sc = Math.min(1, maxSide / Math.max(w, h));
          cv.width = Math.max(1, Math.round(w * sc));
          cv.height = Math.max(1, Math.round(h * sc));
          ctx = cv.getContext('2d');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
        } else {
          var ratio = 4 / 3, sw = w, sh = h, sx = 0, sy = 0;
          if (w / h > ratio) { sw = h * ratio; sx = (w - sw) / 2; }
          else { sh = w / ratio; sy = (h - sh) / 2; }
          var outW = Math.min(maxSide, Math.round(sw));
          var outH = Math.round(outW / ratio);
          cv.width = outW; cv.height = outH;
          ctx = cv.getContext('2d');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
        }
        URL.revokeObjectURL(url);
        cv.toBlob(function (blob) {
          if (blob) resolve(blob); else reject(new Error('图片处理失败'));
        }, 'image/jpeg', quality);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
      img.src = url;
    });
  }

  /* ---------------- 部门标准名称 ---------------- */
  var DEPT_LIST = ['投资促进部', '经济发展部', '财务管理部', '资源规划建设部', '应急环保部', '党群工作部'];
  function projectDeptOptions(cur) {
    var c = String(cur || '').trim();
    var list = DEPT_LIST.slice();
    if (c && list.indexOf(c) < 0) list.push(c);
    var html = '<option value=""' + (c ? '' : ' selected') + '>未指定</option>';
    list.forEach(function (d) {
      html += '<option value="' + d + '"' + (d === c ? ' selected' : '') + '>' + d + '</option>';
    });
    return html;
  }
  function deptOptions(cur) { return projectDeptOptions(cur); }

  function renderNodeRows() {
    var p = state.data.projects[state.cur];
    var tb = $('#dNodes');
    tb.innerHTML = '';
    if (!p.nodes.length) {
      tb.innerHTML = '<tr><td colspan="11" class="hint" style="padding:16px">还没有节点，点下面「添加节点」。</td></tr>';
      return;
    }
    p.nodes.forEach(function (n, k) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + (k + 1) + '</td>' +
        '<td><input data-k="name" value="' + esc(n.name) + '"></td>' +
        '<td><input data-k="plan" value="' + esc(n.plan) + '" placeholder="2026-12-31"></td>' +
        '<td style="text-align:center"><input type="checkbox" data-k="done" ' + (n.done ? 'checked' : '') + '></td>' +
        '<td><textarea data-k="note" rows="2">' + esc(n.note) + '</textarea></td>' +
        '<td><textarea data-k="next" rows="2">' + esc(n.next) + '</textarea></td>' +
        '<td><textarea data-k="issue" rows="2">' + esc(n.issue) + '</textarea></td>' +
        '<td><select data-k="dept">' + deptOptions(n.dept) + '</select></td>' +
        '<td><input data-k="deptHead" value="' + esc(n.deptHead) + '"></td>' +
        '<td><input data-k="staff" value="' + esc(n.staff) + '"></td>' +
        '<td><div class="ops">' +
        '<button class="btn sm" data-a="up">↑</button>' +
        '<button class="btn sm" data-a="down">↓</button>' +
        '<button class="btn sm danger" data-a="del">×</button>' +
        '</div></td>';
      tr.querySelectorAll('[data-k]').forEach(function (inp) {
        var ev = (inp.type === 'checkbox' || inp.tagName === 'SELECT') ? 'change' : 'input';
        inp.addEventListener(ev, function () {
          var key = inp.dataset.k;
          n[key] = inp.type === 'checkbox' ? inp.checked : inp.value;
          markDirty();
        });
      });
      tr.querySelectorAll('[data-a]').forEach(function (b) {
        b.addEventListener('click', function () {
          var a = b.dataset.a;
          if (a === 'del') p.nodes.splice(k, 1);
          if (a === 'up' && k > 0) { var t = p.nodes[k - 1]; p.nodes[k - 1] = p.nodes[k]; p.nodes[k] = t; }
          if (a === 'down' && k < p.nodes.length - 1) { var t2 = p.nodes[k + 1]; p.nodes[k + 1] = p.nodes[k]; p.nodes[k] = t2; }
          renderNodeRows(); markDirty();
        });
      });
      tb.appendChild(tr);
    });
  }

  $('#dAddNode').addEventListener('click', function () {
    var p = state.data.projects[state.cur];
    p.nodes.push({ name: '', plan: '', done: false, note: '', next: '', issue: '', dept: '', deptHead: '', staff: '', req: '' });
    renderNodeRows(); markDirty();
  });

  /* ---------------- 大屏设置 ---------------- */
  function renderSettings() {
    var m = state.data.meta, ui = m.ui;
    $('#setParkName').value = m.parkName || '';
    $('#setTitle').value = m.title || '';
    $('#setSubtitle').value = m.subtitle || '';
    $('#setDataSource').value = m.dataSource || '';
    $('#setUpdateTime').value = m.updateTime || '';
    $('#setNotice').value = (m.notice || []).join('\n');

    $('#setCycle').value = ui.cycleSec;
    $('#lbCycle').textContent = ui.cycleSec;
    $('#setPhoto').value = ui.photoCount;
    $('#lbPhoto').textContent = ui.photoCount;
    $('#setRotate').checked = ui.rotate !== false;
    $('#setShowSub').checked = ui.showSubtitle !== false;
    $('#setShowClock').checked = ui.showClock !== false;
    $('#setScan').checked = ui.scanLine !== false;

    $('#setPCount').value = ui.particleCount;
    $('#lbCount').textContent = ui.particleCount;
    $('#setPSpeed').value = Math.round(ui.particleSpeed * 10);
    $('#lbSpeed').textContent = (+ui.particleSpeed).toFixed(1);
    $('#setPLink').checked = ui.particleLink !== false;
    $('#setPGlow').checked = ui.particleGlow !== false;
    $('#setPMeteor').checked = ui.particleMeteor !== false;

    $$('#swatches i').forEach(function (i) {
      i.classList.toggle('on', i.dataset.c === (ui.accent || '#4fe3ff'));
    });

    // 文本类
    bindText('#setParkName', 'parkName');
    bindText('#setTitle', 'title');
    bindText('#setSubtitle', 'subtitle');
    bindText('#setDataSource', 'dataSource');
    bindText('#setUpdateTime', 'updateTime');
    $('#setNotice').addEventListener('input', function () {
      state.data.meta.notice = this.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      markDirty();
    });

    // 数值/开关
    $('#setCycle').addEventListener('input', function () {
      state.data.meta.ui.cycleSec = +this.value;
      state.data.meta.cycleSec = +this.value;
      $('#lbCycle').textContent = this.value;
      markDirty();
    });
    $('#setPhoto').addEventListener('input', function () {
      state.data.meta.ui.photoCount = +this.value;
      $('#lbPhoto').textContent = this.value;
      markDirty();
    });
    bindSwitch('#setRotate', 'rotate');
    bindSwitch('#setShowSub', 'showSubtitle');
    bindSwitch('#setShowClock', 'showClock');
    bindSwitch('#setScan', 'scanLine');
    bindSwitch('#setPLink', 'particleLink');
    bindSwitch('#setPGlow', 'particleGlow');
    bindSwitch('#setPMeteor', 'particleMeteor');

    $('#setPCount').addEventListener('input', function () {
      state.data.meta.ui.particleCount = +this.value;
      $('#lbCount').textContent = this.value;
      markDirty();
    });
    $('#setPSpeed').addEventListener('input', function () {
      state.data.meta.ui.particleSpeed = (+this.value) / 10;
      $('#lbSpeed').textContent = ((+this.value) / 10).toFixed(1);
      markDirty();
    });
    $$('#swatches i').forEach(function (i) {
      i.addEventListener('click', function () {
        $$('#swatches i').forEach(function (x) { x.classList.remove('on'); });
        i.classList.add('on');
        state.data.meta.ui.accent = i.dataset.c;
        markDirty();
      });
    });

    initExtraSettings();
  }

  /* ---------------- 额外设置：照片处理 / 脱敏 / 进度条百分比 ---------------- */
  var STD_STEPS = ['投资协议签订', '工商注册', '立项备案', '能评手续', '环评手续', '用地规划许可', '工程规划许可',
    '施工许可证', '工程开工', '厂房装修', '工程竣工', '设备进场安装', '纳统', '入规', '政策兑现'];
  var extraBound = false;

  function renderStepsEditor() {
    var box = $('#stepsEditor');
    if (!box) return;
    var ui = state.data.meta.ui || {};
    if (!ui.stepsManual) {
      box.innerHTML = '<p class="hint" style="grid-column:1/-1">当前：自动统计（按所有项目节点的办结比例换算）。勾选上面的开关后可逐项手动指定。</p>';
      return;
    }
    var map = {};
    (state.data.meta.steps || []).forEach(function (s) { if (s && s.name) map[s.name] = s.percent; });
    box.innerHTML = STD_STEPS.map(function (nm) {
      var v = map[nm];
      return '<div class="step-row"><span title="' + nm + '">' + nm + '</span>' +
        '<input type="number" min="0" max="100" data-s="' + nm + '" value="' + (v == null ? '' : v) + '"><em>%</em></div>';
    }).join('');
    box.querySelectorAll('[data-s]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var nm = inp.dataset.s, raw = inp.value;
        var arr = (state.data.meta.steps || []).filter(function (s) { return s.name !== nm; });
        if (raw !== '') {
          arr.push({ name: nm, percent: Math.max(0, Math.min(100, Math.round(+raw || 0))) });
        }
        state.data.meta.steps = arr;
        markDirty();
      });
    });
  }

  function initExtraSettings() {
    var ui = state.data.meta.ui || {}, pv = state.data.meta.privacy || {};
    if ($('#setPhotoMode')) $('#setPhotoMode').value = ui.photoMode || 'crop';
    if ($('#setMaskCompany')) $('#setMaskCompany').checked = pv.maskCompany !== false;
    if ($('#setMaskStaff')) $('#setMaskStaff').checked = pv.maskStaff === true;
    if ($('#setStepsManual')) $('#setStepsManual').checked = !!ui.stepsManual;
    renderStepsEditor();
    if (extraBound) return;
    extraBound = true;
    if ($('#setPhotoMode')) {
      $('#setPhotoMode').addEventListener('change', function () {
        state.data.meta.ui.photoMode = this.value; markDirty();
      });
    }
    if ($('#setMaskCompany')) {
      $('#setMaskCompany').addEventListener('change', function () {
        state.data.meta.privacy = state.data.meta.privacy || {};
        state.data.meta.privacy.maskCompany = this.checked; markDirty();
      });
    }
    if ($('#setMaskStaff')) {
      $('#setMaskStaff').addEventListener('change', function () {
        state.data.meta.privacy = state.data.meta.privacy || {};
        state.data.meta.privacy.maskStaff = this.checked; markDirty();
      });
    }
    if ($('#setStepsManual')) {
      $('#setStepsManual').addEventListener('change', function () {
        state.data.meta.ui.stepsManual = this.checked;
        if (!this.checked) state.data.meta.steps = [];
        renderStepsEditor(); markDirty();
      });
    }
  }
  var textBound = {};
  function bindText(sel, key) {
    if (textBound[sel]) return;
    textBound[sel] = true;
    $(sel).addEventListener('input', function () {
      state.data.meta[key] = this.value;
      markDirty();
    });
  }
  var switchBound = {};
  function bindSwitch(sel, key) {
    if (switchBound[sel]) return;
    switchBound[sel] = true;
    $(sel).addEventListener('change', function () {
      state.data.meta.ui[key] = this.checked;
      markDirty();
    });
  }

  /* ---------------- 保存发布 ---------------- */
  function saveAll() {
    var btn = $('#btnSaveTop');
    btn.disabled = true; btn.textContent = '发布中…';
    var payload = JSON.parse(JSON.stringify(state.data));
    payload.meta.updateTime = payload.meta.updateTime || today();
    return store.save(payload)
      .then(function (j) {
        state.data.rev = j.rev;
        markDirty(false);
        toast(state.mode === 'cloud'
          ? '已发布到 GitHub，大屏下次同步（≤' + 60 + ' 秒）自动更新'
          : ('已发布，大屏 6 秒内自动更新' + (j.backup ? '（已备份 ' + j.backup + '）' : '')));
        renderProjects();
      })
      .catch(function (e) {
        toast('保存失败：' + e.message, true);
      })
      .then(function () {
        btn.disabled = false; btn.textContent = '保存并发布';
      });
  }
  $('#btnSaveTop').addEventListener('click', saveAll);
  $('#btnSaveSettings').addEventListener('click', saveAll);

  /* ---------------- Excel 导入 ---------------- */
  var dropInited = false;
  function initDrop() {
    if (dropInited) return;
    dropInited = true;
    var drop = $('#drop'), input = $('#fileInput');
    drop.addEventListener('click', function () { input.click(); });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) {
      var fs = e.dataTransfer && e.dataTransfer.files;
      if (fs && fs.length) handleFiles(fs);
    });
    input.addEventListener('change', function (e) {
      if (e.target.files.length) handleFiles(e.target.files);
      e.target.value = '';
    });
  }

  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList);
    var projects = [], warnings = [], names = [];
    var chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () {
        return new Promise(function (resolve) {
          var fr = new FileReader();
          fr.onload = function () {
            try {
              var r = window.ExcelImport.parse(fr.result, f.name);
              projects = projects.concat(r.projects);
              warnings = warnings.concat(r.warnings || []);
              names.push(f.name + '（' + r.projects.length + ' 个项目）');
              // 原件存档（仅本地服务模式）
              if (state.mode === 'local') {
                fetch('api/admin/import?name=' + encodeURIComponent(f.name), {
                  method: 'POST',
                  headers: { 'Authorization': 'Bearer ' + state.token },
                  body: new Blob([fr.result])
                }).catch(function () { });
              }
            } catch (err) {
              warnings.push(f.name + '：' + err.message);
            }
            resolve();
          };
          fr.onerror = function () { warnings.push(f.name + '：读取失败'); resolve(); };
          fr.readAsArrayBuffer(f);
        });
      });
    });
    chain.then(function () {
      if (!projects.length) {
        toast('没有解析出项目：' + (warnings[0] || '请检查表格格式'), true);
        return;
      }
      state.pending = { projects: projects };
      renderPreview(projects, warnings, names);
    });
  }

  function renderPreview(projects, warnings, names) {
    var tb = $('#previewTable');
    var head = '<thead><tr><th>#</th><th>Sheet</th><th>项目名称</th><th>投资方</th><th>节点</th><th>已办结</th><th>日期</th></tr></thead>';
    var body = projects.map(function (p, i) {
      var doneN = p.nodes.filter(function (n) { return n.done; }).length;
      return '<tr><td>' + pad(i + 1) + '</td><td>' + esc(p.sheet) + '</td><td>' + esc(p.name) + '</td><td>' +
        esc(p.investor || '—') + '</td><td>' + p.nodes.length + '</td><td>' + doneN + '</td><td>' + esc(p.date || '—') + '</td></tr>';
    }).join('');
    tb.innerHTML = head + '<tbody>' + body + '</tbody>';
    $('#previewCount').textContent = projects.length + ' 个项目 / ' +
      projects.reduce(function (a, p) { return a + p.nodes.length; }, 0) + ' 个节点';
    $('#previewCard').hidden = false;
    $('#impMsg').textContent = (warnings || []).length ? ('提示：' + warnings.join('；')) : ('已读取：' + names.join('、'));
  }

  $('#btnImpCancel').addEventListener('click', function () {
    state.pending = null;
    $('#previewCard').hidden = true;
  });

  $('#btnImpApply').addEventListener('click', function () {
    if (!state.pending) return;
    var mode = (document.querySelector('input[name=impMode]:checked') || {}).value || 'merge';
    var inc = state.pending.projects;
    if (mode === 'replace') {
      if (!confirm('将清空现有 ' + state.data.projects.length + ' 个项目，替换为导入的 ' + inc.length + ' 个。确定？')) return;
      state.data.projects = inc.slice();
    } else if (mode === 'append') {
      state.data.projects = state.data.projects.concat(inc.map(function (p) { return JSON.parse(JSON.stringify(p)); }));
    } else {
      inc.forEach(function (np) {
        var hit = state.data.projects.filter(function (p) {
          return norm(p.name) === norm(np.name) || (np.sheet && norm(p.sheet || p.short || '') === norm(np.sheet));
        })[0];
        if (hit) {
          hit.nodes = np.nodes;
          ['name', 'investor', 'company', 'contact', 'phone', 'date', 'sheet'].forEach(function (k) {
            if (np[k]) hit[k] = np[k];
          });
        } else {
          state.data.projects.push(JSON.parse(JSON.stringify(np)));
        }
      });
    }
    state.pending = null;
    $('#previewCard').hidden = true;
    renumber();
    renderProjects();
    markDirty();
    saveAll().then(function () { toast('导入完成并已发布'); });
  });

  /* ---------------- 备份 ---------------- */
  function renderBackups() {
    var tb = $('#backupTable');
    var cloudMode = state.mode === 'cloud';
    store.backups().then(function (j) {
      var list = j.list || [];
      var head = cloudMode
        ? '<thead><tr><th>GitHub 提交</th><th>说明</th><th>提交时间</th><th style="width:140px">操作</th></tr></thead>'
        : '<thead><tr><th>备份文件</th><th>时间</th><th>大小</th><th style="width:120px">操作</th></tr></thead>';
      var body = list.map(function (b) {
        var d = new Date(b.time);
        var p = function (n) { return n < 10 ? '0' + n : n; };
        var t = b.time ? (d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
          p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())) : '—';
        if (cloudMode) {
          return '<tr><td><code>' + esc(String(b.file).slice(0, 7)) + '</code></td><td>' + esc(b.note || '') +
            '</td><td>' + t + '</td><td><button class="btn sm" data-f="' + esc(b.file) + '">载入此版本</button></td></tr>';
        }
        return '<tr><td>' + esc(b.file) + '</td><td>' + t + '</td><td>' + (b.size / 1024).toFixed(1) + ' KB</td>' +
          '<td><button class="btn sm" data-f="' + esc(b.file) + '">恢复此版</button></td></tr>';
      }).join('') || '<tr><td colspan="4" class="hint" style="padding:14px">' +
        (cloudMode ? '还没有提交记录' : '还没有备份（每次保存会生成一份）') + '</td></tr>';
      tb.innerHTML = head + '<tbody>' + body + '</tbody>';
      tb.querySelectorAll('[data-f]').forEach(function (b) {
        b.addEventListener('click', function () {
          var msg = cloudMode
            ? '把该历史版本载入编辑器（点「保存并发布」才会生效）？'
            : '用备份「' + b.dataset.f + '」覆盖当前数据？';
          if (!confirm(msg)) return;
          store.restore(b.dataset.f)
            .then(function () {
              if (!cloudMode) { toast('已恢复'); return bootApp(); }
            })
            .catch(function (e) { toast(e.message, true); });
        });
      });
    }).catch(function (e) { toast(e.message, true); });
  }

  /* ---------------- 账号 ---------------- */
  function fmtTs(ts) {
    if (!ts) return '—';
    var d = new Date(ts), p = function (n) { return n < 10 ? '0' + n : n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function renderUsers() {
    var tb = $('#userTable');
    if (!tb) return;
    if (state.mode === 'cloud') {
      $('#accountManageCard').hidden = true;
      tb.innerHTML = '<thead><tr><th>账号</th><th>说明</th></tr></thead><tbody><tr>' +
        '<td>' + esc(state.cloud.owner) + '</td><td class="hint">云端直连模式下，身份由 GitHub Token 决定；' +
        '如需多人分别维护，可在 GitHub 仓库设置里给协作者各自发放权限。</td></tr></tbody>';
      if ($('#myInfo')) $('#myInfo').innerHTML = '云端直连模式 · <b>' + esc(state.cloud.owner + '/' + state.cloud.repo) + '</b>';
      return;
    }
    api('api/admin/users').then(function (j) {
      var canManage = !!j.canManage;
      $('#accountManageCard').hidden = !canManage;
      var me = state.user || {};
      var mine = (j.users || []).filter(function (u) { return u.username === me.username; })[0] || {};
      if ($('#myInfo')) {
        $('#myInfo').innerHTML =
          '账号：<b>' + esc(me.username || '—') + '</b>　身份：<b>' + (me.role === 'super' ? '超级管理员' : '普通管理员') + '</b>' +
          '<br>登录次数：<b>' + (mine.loginCount || 0) + '</b>　上次登录：' + fmtTs(mine.lastLogin) +
          '<br>最后修改数据：' + fmtTs(mine.lastWrite);
      }
      if (!canManage) {
        tb.innerHTML = '<thead><tr><th>账号</th><th>身份</th></tr></thead><tbody><tr><td>' +
          esc(me.username) + '</td><td>普通管理员</td></tr></tbody>';
        $('#userCount').textContent = '';
        return;
      }
      $('#userCount').textContent = (j.users || []).length + ' 个账号';
      var head = '<thead><tr>' +
        '<th>账号</th><th>姓名 / 部门</th><th>身份</th><th>登录次数</th><th>上次登录</th><th>最后修改数据</th><th>状态</th><th style="width:230px">操作</th>' +
        '</tr></thead>';
      var body = (j.users || []).map(function (u) {
        var isMe = u.username === (me.username);
        var isSuper = u.role === 'super';
        var st = u.disabled ? '<span class="tag" style="border-color:rgba(255,113,137,.5);color:#ffb1c1">已停用</span>'
          : (u.online ? '<span class="tag" style="border-color:rgba(53,240,180,.5);color:#8dffd3">在线</span>'
            : '<span class="tag" style="border-color:rgba(150,180,210,.4);color:#9fc4e0">离线</span>');
        var ops;
        if (isMe) ops = '<span class="hint">当前登录</span>';
        else if (isSuper) ops = '<span class="hint">超级管理员</span>';
        else {
          ops = '<button class="btn sm" data-op="reset" data-u="' + esc(u.username) + '">重置密码</button>' +
            '<button class="btn sm" data-op="status" data-u="' + esc(u.username) + '" data-d="' + (u.disabled ? '0' : '1') + '">' + (u.disabled ? '启用' : '停用') + '</button>' +
            '<button class="btn sm danger" data-op="del" data-u="' + esc(u.username) + '">删除</button>';
        }
        return '<tr>' +
          '<td>' + esc(u.username) + (isMe ? ' <span class="hint">(我)</span>' : '') + '</td>' +
          '<td>' + esc(u.name || '—') + '</td>' +
          '<td>' + (isSuper ? '<b style="color:#ffcf5c">超级管理员</b>' : '普通管理员') + '</td>' +
          '<td>' + (u.loginCount || 0) + '</td>' +
          '<td>' + fmtTs(u.lastLogin) + '</td>' +
          '<td>' + fmtTs(u.lastWrite) + '</td>' +
          '<td>' + st + '</td>' +
          '<td><div class="ops">' + ops + '</div></td>' +
          '</tr>';
      }).join('');
      tb.innerHTML = head + '<tbody>' + body + '</tbody>';

      tb.querySelectorAll('[data-op]').forEach(function (b) {
        b.addEventListener('click', function () {
          var op = b.dataset.op, un = b.dataset.u;
          if (op === 'reset') {
            var np = prompt('给账号「' + un + '」设置新密码（至少 6 位）：');
            if (np === null) return;
            if (np.length < 6) return toast('密码至少 6 位', true);
            api('api/admin/users/reset', { method: 'POST', body: { username: un, password: np } })
              .then(function () { toast('密码已重置'); renderUsers(); })
              .catch(function (e) { toast(e.message, true); });
          } else if (op === 'status') {
            var disabled = b.dataset.d === '1';
            if (!confirm((disabled ? '停用' : '启用') + '账号「' + un + '」？' + (disabled ? '停用后该账号无法登录。' : ''))) return;
            api('api/admin/users/status', { method: 'POST', body: { username: un, disabled: disabled } })
              .then(function () { toast(disabled ? '已停用' : '已启用'); renderUsers(); })
              .catch(function (e) { toast(e.message, true); });
          } else if (op === 'del') {
            if (!confirm('删除账号「' + un + '」？该账号将无法再登录。')) return;
            api('api/admin/users/delete', { method: 'POST', body: { username: un } })
              .then(function () { toast('已删除'); renderUsers(); })
              .catch(function (e) { toast(e.message, true); });
          }
        });
      });
    }).catch(function (e) { toast(e.message, true); });
  }

  $('#btnPwd').addEventListener('click', function () {
    var o = $('#pwdOld').value, n = $('#pwdNew').value, n2 = $('#pwdNew2').value;
    if (!o || !n) return toast('请填写完整', true);
    if (n.length < 6) return toast('新密码至少 6 位', true);
    if (n !== n2) return toast('两次输入的新密码不一致', true);
    api('api/admin/password', { method: 'POST', body: { oldPassword: o, newPassword: n } })
      .then(function (j) {
        if (j.token) { state.token = j.token; localStorage.setItem(TOKEN_KEY, j.token); }
        $('#pwdOld').value = $('#pwdNew').value = $('#pwdNew2').value = '';
        toast('密码已修改');
      })
      .catch(function (e) { toast(e.message, true); });
  });

  $('#btnAddUser').addEventListener('click', function () {
    var u = $('#newUserName').value.trim(), r = $('#newUserReal').value.trim(), p = $('#newUserPwd').value;
    if (!u || !p) return toast('请填写账号与初始密码', true);
    api('api/admin/users', { method: 'POST', body: { username: u, name: r || u, password: p } })
      .then(function () {
        $('#newUserName').value = $('#newUserReal').value = $('#newUserPwd').value = '';
        toast('账号已创建');
        renderUsers();
      })
      .catch(function (e) { toast(e.message, true); });
  });

  /* ---------------- 心跳：保持在线状态与登录有效性 ---------------- */
  setInterval(function () {
    if (state.mode === 'local' && state.token) { api('api/admin/me').catch(function () { }); }
  }, 240000);

  /* ---------------- 启动 ---------------- */
  (function start() {
    var savedCloud = null;
    try { savedCloud = JSON.parse(localStorage.getItem('djk_cloud') || 'null'); } catch (e) { }
    if (savedCloud && savedCloud.owner && savedCloud.repo) {
      $('#clOwner').value = savedCloud.owner;
      $('#clRepo').value = savedCloud.repo;
      $('#clBranch').value = savedCloud.branch || 'main';
      $('#clPath').value = savedCloud.path || 'data.json';
      $('#clToken').value = savedCloud.token || '';
      $$('.login-tabs b').forEach(function (x) { x.classList.toggle('on', x.dataset.t === 'cloud'); });
      $('#loginForm').hidden = true;
      $('#cloudForm').hidden = false;
    }
    if (state.token) {
      api('api/admin/me').then(function (j) {
        state.user = j.user;
        return bootApp();
      }).catch(function () {
        logout(true);
      });
    } else {
      showLogin();
    }
  })();
})();
