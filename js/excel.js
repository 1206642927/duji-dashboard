/* ============================================================
   Excel 解析（浏览器端，SheetJS）
   规则与 tools/excel2json.py 一致：
     1 个 Sheet = 1 个项目；前若干行是项目头部；表头按关键词匹配；
     表头之后每行 = 1 个手续节点；合并单元格按左上角值填充。
   对外：ExcelImport.parse(arrayBuffer) -> {projects:[], sheets:[], warnings:[]}
   ============================================================ */
(function () {
  'use strict';

  // 部门名称规范（与后台/大屏保持一致）
  var DEPT_ALIAS = {
    '招商部': '投资促进部', '招商局': '投资促进部', '投资促进局': '投资促进部',
    '经济运行部': '经济发展部', '经济发展局': '经济发展部', '经发部': '经济发展部',
    '财务部': '财务管理部',
    '规划建设部': '资源规划建设部', '建设部': '资源规划建设部', '规建部': '资源规划建设部',
    '安环部': '应急环保部', '安环局': '应急环保部', '安全环保部': '应急环保部'
  };
  function deptName(s) {
    var t = String(s == null ? '' : s).replace(/[\s\u3000]+/g, '');
    return DEPT_ALIAS[t] || t;
  }
  function norm(s) { return String(s == null ? '' : s).replace(/[\s\u3000]+/g, ''); }
  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/\r/g, '')
      .replace(/[ \t\u3000]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  function fmtDate(d) {
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function normDate(v) {
    var s = String(v || '').trim();
    if (!s) return '';
    var m = /^(\d{4})[-\/年.](\d{1,2})[-\/月.](\d{1,2})/.exec(s.replace(/\s/g, ''));
    if (m) {
      var p = function (n) { return String(n).length < 2 ? '0' + n : '' + n; };
      return m[1] + '-' + p(m[2]) + '-' + p(m[3]);
    }
    return s;
  }

  /* ---------- 取二维数组（含合并填充） ---------- */
  function sheetGrid(ws) {
    var out = [];
    if (!ws || !ws['!ref']) return out;
    var range = XLSX.utils.decode_range(ws['!ref']);
    for (var r = range.s.r; r <= range.e.r; r++) {
      var row = [];
      for (var c = range.s.c; c <= range.e.c; c++) {
        var cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
        var v = '';
        if (cell) {
          if (cell.t === 'd' && cell.v instanceof Date) v = fmtDate(cell.v);
          else if (cell.w != null) v = cell.w;
          else if (cell.v != null) v = cell.v;
        }
        row.push(clean(v));
      }
      out.push(row);
    }
    (ws['!merges'] || []).forEach(function (m) {
      var r0 = m.s.r - range.s.r, c0 = m.s.c - range.s.c;
      var v = (out[r0] && out[r0][c0]) || '';
      for (var r = m.s.r; r <= m.e.r; r++) {
        var rr = r - range.s.r;
        if (!out[rr]) continue;
        for (var c = m.s.c; c <= m.e.c; c++) {
          var cc = c - range.s.c;
          if (cc >= out[rr].length) continue;
          if (!out[rr][cc]) out[rr][cc] = v;
        }
      }
    });
    return out;
  }

  /* ---------- 表头识别 ---------- */
  function isHeaderRow(row) {
    var t = norm(row.join(''));
    var score = 0;
    ['计划完成', '是否完成', '进展情况', '推进计划', '责任单位', '负责人'].forEach(function (kw) {
      if (t.indexOf(kw) >= 0) score++;
    });
    return score >= 3;
  }

  function findCol(header, must, nots) {
    for (var i = 0; i < header.length; i++) {
      var t = norm(header[i]);
      if (!t) continue;
      var ok = true;
      for (var a = 0; a < must.length; a++) if (t.indexOf(must[a]) < 0) { ok = false; break; }
      if (!ok) continue;
      if (nots) for (var b = 0; b < nots.length; b++) if (t.indexOf(nots[b]) >= 0) { ok = false; break; }
      if (ok) return i;
    }
    return -1;
  }
  function pick(header) {
    for (var i = 1; i < arguments.length; i++) {
      var rule = arguments[i], idx = findCol(header, rule[0], rule[1]);
      if (idx >= 0) return idx;
    }
    return -1;
  }

  function looksLikeName(s) {
    var t = norm(s);
    return !!t && t.length <= 120 && t.indexOf('项目') >= 0 && t.indexOf('杜集经济开发区管委会') !== 0;
  }

  /* ---------- 头部信息 ---------- */
  function parseHead(rows, sheetName) {
    var info = { name: '', investor: '', company: '', contact: '', phone: '', date: '' };
    var flat = [];
    rows.forEach(function (row) {
      (row || []).forEach(function (v) { if (v && String(v).trim()) flat.push(String(v).trim()); });
    });
    flat.forEach(function (v) {
      var t = norm(v), m;
      if (!info.name && (m = /^项目名称[:：](.+)$/.exec(t))) { info.name = m[1]; return; }
      if (!info.investor && (m = /^(?:投资方|投资单位)[:：](.+)$/.exec(t))) { info.investor = m[1]; return; }
      if (!info.company && (m = /^(?:在淮注册公司|拟注册公司|注册公司)[:：](.+)$/.exec(t))) { info.company = m[1]; return; }
      if (!info.date && (m = /^(?:日期|填报日期|统计日期)[:：](.+)$/.exec(t))) { info.date = m[1]; return; }
      if (t.indexOf('联系人') >= 0) {
        var body = t.replace(/^.*?联系人[:：]?/, '');
        var mm = /^([\u4e00-\u9fa5A-Za-z·]{0,12})(1\d{10})?$/.exec(body);
        if (mm) {
          if (!info.contact && mm[1]) info.contact = mm[1];
          if (!info.phone && mm[2]) info.phone = mm[2];
        }
      }
    });
    if (!info.name) {
      for (var i = 0; i < flat.length; i++) if (looksLikeName(flat[i])) { info.name = flat[i]; break; }
    }
    if (!info.name) info.name = sheetName;
    if (info.company) {
      var mi = info.company.search(/联系人/);
      if (mi >= 0) {
        var tail = info.company.slice(mi);
        info.company = info.company.slice(0, mi).trim();
        var m2 = /联系人[:：]?\s*([\u4e00-\u9fa5A-Za-z·]{1,12})\s*(1\d{10})?/.exec(tail);
        if (m2) {
          info.contact = info.contact || m2[1];
          info.phone = info.phone || (m2[2] || '');
        }
      }
    }
    info.date = normDate(info.date);
    return info;
  }

  function truthy(v) {
    var t = norm(v);
    return ['是', '√', '✓', '已完成', '已办结', '完成', 'Y', 'YES', 'TRUE', '1'].indexOf(t) >= 0;
  }

  /* ---------- 单表 ---------- */
  function parseSheet(sheetName, grid, warnings) {
    var headerIdx = -1;
    for (var i = 0; i < Math.min(8, grid.length); i++) {
      if (isHeaderRow(grid[i])) { headerIdx = i; break; }
    }
    if (headerIdx < 0) { warnings.push(sheetName + '：未找到表头，已跳过'); return null; }
    var header = grid[headerIdx];
    var col = {
      name: pick(header, [['工作目标']], [['工作项目']], [['工作事项']], [['环节'], ['内容']]),
      plan: pick(header, [['计划完成']], [['完成时间']], [['完成日期']]),
      done: pick(header, [['是否完成']], [['完成情况']]),
      note: pick(header, [['进展情况']], [['进展'], ['计划']]),
      next: pick(header, [['推进计划']], [['下一步']], [['下周']]),
      issue: pick(header, [['提示函']], [['协调']], [['问题'], ['进展']]),
      dept: pick(header, [['责任单位']], [['责任部门']]),
      head: pick(header, [['部门责任人']], [['部门负责人']]),
      staff: pick(header, [['具体负责人']], [['负责人'], ['部门']]),
      req: pick(header, [['办理程序']], [['所需材料']], [['工作内容']])
    };
    if (col.name < 0) { warnings.push(sheetName + '：未识别到「工作目标/工作项目」列，已跳过'); return null; }

    var info = parseHead(grid.slice(0, headerIdx), sheetName);
    var nodes = [];
    for (var r = headerIdx + 1; r < grid.length; r++) {
      var row = grid[r] || [];
      var get = function (k) { return col[k] >= 0 && col[k] < row.length ? clean(row[col[k]]) : ''; };
      var nm = get('name');
      if (!nm || nm === '工作目标' || nm === '合计' || nm === '备注') continue;
      if (/^[\d\.\-\/]+$/.test(nm) && nm.length < 6) continue;
      var node = {
        name: nm,
        plan: normDate(get('plan')),
        done: truthy(get('done')),
        note: get('note'),
        next: get('next'),
        issue: get('issue'),
        dept: deptName(get('dept')),
        deptHead: get('head'),
        staff: get('staff'),
        req: get('req')
      };
      var prev = nodes[nodes.length - 1];
      if (prev && prev.name === node.name) {
        if (node.note && prev.note.indexOf(node.note) < 0) prev.note = (prev.note + ' ' + node.note).trim();
        if (node.next && !prev.next) prev.next = node.next;
        if (node.issue && !prev.issue) prev.issue = node.issue;
        prev.done = prev.done || node.done;
        continue;
      }
      nodes.push(node);
    }
    if (!nodes.length) { warnings.push(sheetName + '：没有解析到手续节点，已跳过'); return null; }

    return {
      sheet: sheetName,
      short: sheetName,
      tag: '',
      name: info.name,
      investor: info.investor,
      company: info.company,
      contact: info.contact,
      phone: info.phone,
      date: info.date,
      images: [],
      statusOverride: '',
      nodes: nodes
    };
  }

  /* ---------- 对外 ---------- */
  function parse(buffer, filename) {
    var wb = XLSX.read(new Uint8Array(buffer), { type: 'array', cellDates: true, cellText: false });
    var out = { projects: [], warnings: [], file: filename || '', sheets: [] };
    wb.SheetNames.forEach(function (sn) {
      var ws = wb.Sheets[sn];
      if (!ws || !ws['!ref']) return;
      var grid = sheetGrid(ws);
      out.sheets.push(sn);
      var p;
      try {
        p = parseSheet(sn, grid, out.warnings);
      } catch (e) {
        out.warnings.push(sn + '：解析异常 ' + e.message);
        return;
      }
      if (p) out.projects.push(p);
    });
    if (!out.projects.length) out.warnings.push('没有解析出任何项目 —— 请确认表格结构与《项目工作专班推进清单》一致。');
    return out;
  }

  window.ExcelImport = { parse: parse };
})();
