/* ============================================================
   浏览器兼容垫片
   - 太老的内核（IE / 360 兼容模式）直接给出提示页
   - 不支持 flex gap 的内核（Chromium < 84）自动挂 html.no-flexgap，由 CSS 兜底间距
   放在页面脚本最前面执行。
   ============================================================ */
(function () {
  var doc = document;
  var html = doc.documentElement;

  // 1) 基础能力：Promise / fetch / JSON / querySelector / bind
  var ok = !!(window.Promise && window.fetch && window.JSON && doc.querySelector && Function.prototype.bind);

  // 2) flex gap 实测（不看 CSS 解析结果，直接量位置）
  var flexGapOk = (function () {
    try {
      var p = doc.createElement('div');
      p.style.cssText = 'display:flex;gap:10px;position:absolute;left:-9999px;top:0;visibility:hidden';
      var a = doc.createElement('div'), b = doc.createElement('div');
      a.style.width = '10px'; b.style.width = '10px';
      p.appendChild(a); p.appendChild(b);
      doc.body.appendChild(p);
      var okGap = (b.offsetLeft - a.offsetLeft) === 20;
      doc.body.removeChild(p);
      return okGap;
    } catch (e) { return false; }
  })();
  if (!flexGapOk) html.className += ' no-flexgap';

  // 3) 太老的内核：给出人话提示
  if (!ok) {
    var tip = function () {
      var d = doc.createElement('div');
      d.setAttribute('style', 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:99999;' +
        'background:#04122b;color:#eaf7ff;display:flex;align-items:center;justify-content:center;' +
        'text-align:center;padding:40px;font-family:"微软雅黑","Microsoft YaHei",sans-serif');
      d.innerHTML = '<div>' +
        '<div style="font-size:26px;letter-spacing:2px;margin-bottom:20px">请用 Chrome / Edge / 360 极速模式打开</div>' +
        '<div style="font-size:14px;line-height:2.1;color:#9fc4e0">' +
        '当前浏览器内核版本过低，看板无法正常显示。<br>' +
        '360 浏览器：点地址栏右侧的 <b style="color:#4fe3ff">闪电 / e 图标</b> → 选择「极速模式」→ 刷新页面。<br>' +
        '建议使用 Chrome 90 以上 / Edge 90 以上的电脑，并把本页加入收藏夹。' +
        '</div></div>';
      doc.body.appendChild(d);
    };
    if (doc.body) tip();
    else doc.addEventListener('DOMContentLoaded', tip);
  }
})();
