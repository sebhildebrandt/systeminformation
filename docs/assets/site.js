// systeminformation v6 docs - site chrome, navigation, search (Cmd-K) and page enhancements
(function () {
  'use strict';

  const VERSION = '6.3.1';
  const GITHUB = 'https://github.com/sebhildebrandt/systeminformation';

  // single source for navigation: [page, title, icon]
  const NAV = [
    {
      title: 'Getting Started',
      items: [
        ['index', 'Overview', 'fa-solid fa-house'],
        ['gettingstarted', 'Quick Start', 'fa-solid fa-rocket'],
        ['general', 'General', 'fa-solid fa-sliders'],
        ['statsfunctions', 'Observers / Stats', 'fa-solid fa-chart-line'],
      ],
    },
    {
      title: 'Hardware',
      items: [
        ['system', 'System', 'fa-solid fa-server'],
        ['cpu', 'CPU', 'fa-solid fa-microchip'],
        ['memory', 'Memory', 'fa-solid fa-memory'],
        ['graphics', 'Graphics', 'fa-solid fa-display'],
        ['filesystem', 'Disks / FS', 'fa-solid fa-hard-drive'],
        ['battery', 'Battery', 'fa-solid fa-battery-three-quarters'],
        ['audio', 'Audio', 'fa-solid fa-volume-high'],
        ['camera', 'Camera', 'fa-solid fa-video'],
        ['keyboard', 'Keyboard', 'fa-solid fa-keyboard'],
        ['mouse', 'Mouse', 'fa-solid fa-computer-mouse'],
        ['printer', 'Printer', 'fa-solid fa-print'],
        ['usb', 'USB / Serial', 'fa-brands fa-usb'],
        ['thunderbolt', 'Thunderbolt', 'fa-solid fa-bolt'],
        ['pci', 'PCI', 'fa-solid fa-plug'],
        ['bluetooth', 'Bluetooth', 'fa-brands fa-bluetooth-b'],
      ],
    },
    {
      title: 'OS & Software',
      items: [
        ['os', 'OS', 'fa-solid fa-terminal'],
        ['platformsecurity', 'Platform Security', 'fa-solid fa-lock'],
        ['processes', 'Processes / Services', 'fa-solid fa-list-check'],
        ['software', 'Software', 'fa-solid fa-box-open'],
        ['docker', 'Docker', 'fa-brands fa-docker'],
        ['vbox', 'VirtualBox', 'fa-solid fa-cube'],
      ],
    },
    {
      title: 'Network',
      items: [
        ['network', 'Network', 'fa-solid fa-network-wired'],
        ['wifi', 'Wifi', 'fa-solid fa-wifi'],
      ],
    },
    {
      title: 'Project',
      items: [
        ['sponsor', 'Sponsor', 'fa-solid fa-mug-hot'],
        ['security', 'Security Advisories', 'fa-solid fa-shield-halved'],
        ['changes', 'Version 6 Changes', 'fa-solid fa-code-compare'],
        ['migration', 'Migrating from v5', 'fa-solid fa-right-left'],
        ['issues', 'Known Issues', 'fa-solid fa-triangle-exclamation'],
        ['history', 'Version History', 'fa-solid fa-clock-rotate-left'],
        ['tests', 'Testing', 'fa-solid fa-vial'],
        ['contributors', 'Contributors', 'fa-solid fa-users'],
        ['copyright', 'Copyright & License', 'fa-solid fa-scale-balanced'],
        ['trademarks', 'Trademarks', 'fa-solid fa-trademark'],
        ['v5/index', 'Version 5 Docs', 'fa-solid fa-book'],
      ],
    },
  ];

  const page = document.body.dataset.page || 'index';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const pageInfo = {};
  NAV.forEach((g) => g.items.forEach(([p, t, i]) => (pageInfo[p] = { title: t, icon: i, group: g.title })));

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const href = (p) => p + '.html';
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // must match tools/build-index.mjs
  function slug(text) {
    return (
      text
        .toLowerCase()
        .replace(/<[^>]+>/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'section'
    );
  }

  // ---------- chrome ----------
  function navHtml() {
    return NAV.map(
      (g) =>
        `<div class="nav-group"><h2 class="nav-title">${g.title}</h2><ul class="nav-list">${g.items
          .map(([p, t, i]) => `<li><a href="${href(p)}"${p === page ? ' aria-current="page"' : ''}><i class="${i}" aria-hidden="true"></i>${escapeHtml(t)}</a></li>`)
          .join('')}</ul></div>`,
    ).join('');
  }

  function renderChrome() {
    const top = $('#topbar');
    if (top) {
      top.innerHTML = `
        <a class="skip-link" href="#main">Skip to content</a>
        <div class="topbar-inner">
          <button class="icon-btn menu-btn" type="button" aria-label="Open navigation" aria-haspopup="dialog"><i class="fa-solid fa-bars" aria-hidden="true"></i></button>
          <a class="brand" href="index.html" aria-label="systeminformation home">
            <img class="logo-light" src="assets/logo-light.svg?v=2" alt="" width="32" height="32" />
            <img class="logo-dark" src="assets/logo-dark.svg?v=2" alt="" width="32" height="32" />
            <span>systeminformation</span>
          </a>
          <span class="badge version-badge" title="Current release">v${VERSION}</span>
          <button class="search-trigger" type="button" aria-haspopup="dialog" aria-label="Search functions and pages">
            <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><span>Search docs…</span><kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd>
          </button>
          <a class="icon-btn coffee-btn" href="sponsor.html" aria-label="Support systeminformation: buy me a coffee"><i class="fa-solid fa-mug-hot" aria-hidden="true"></i><span>Sponsor</span></a>
          <button class="icon-btn theme-btn" type="button" aria-label="Toggle dark mode"><i class="fa-solid fa-moon" aria-hidden="true"></i></button>
          <a class="icon-btn" href="${GITHUB}" aria-label="systeminformation on GitHub"><i class="fa-brands fa-github" aria-hidden="true"></i></a>
        </div>`;
    }
    const side = $('#sidebar');
    if (side) side.innerHTML = navHtml();
    const foot = $('#footer');
    if (foot) {
      foot.innerHTML = `
        <div class="footer-inner">
          <div>
            <a class="brand" href="index.html"><img class="logo-light" src="assets/logo-light.svg?v=2" alt="" width="28" height="28" /><img class="logo-dark" src="assets/logo-dark.svg?v=2" alt="" width="28" height="28" /><span>systeminformation</span></a>
            <p class="footer-note">System and OS information library for Node.js. MIT licensed, zero dependencies.</p>
            <p class="footer-note">&copy; 2026 <a href="https://www.plus-innovations.com">Sebastian Hildebrandt, +innovations</a></p>
          </div>
          <div><h2>Docs</h2><ul>
            <li><a href="gettingstarted.html">Quick Start</a></li>
            <li><a href="index.html#reference">Function reference</a></li>
            <li><a href="general.html">General</a></li>
            <li><a href="statsfunctions.html">Observers / Stats</a></li>
            <li><a href="changes.html">Version 6 Changes</a></li>
            <li><a href="migration.html">Migrating from v5</a></li>
          </ul></div>
          <div><h2>Project</h2><ul>
            <li><a href="sponsor.html">Sponsor</a></li>
            <li><a href="security.html">Security Advisories</a></li>
            <li><a href="history.html">Version History</a></li>
            <li><a href="issues.html">Known Issues</a></li>
            <li><a href="tests.html">Testing</a></li>
            <li><a href="v5/index.html">Version 5 docs</a></li>
          </ul></div>
          <div><h2>About</h2><ul>
            <li><a href="${GITHUB}">GitHub</a></li>
            <li><a href="https://npmjs.org/package/systeminformation">npm</a></li>
            <li><a href="contributors.html">Contributors</a></li>
            <li><a href="copyright.html">Copyright &amp; License</a></li>
            <li><a href="trademarks.html">Trademarks</a></li>
          </ul></div>
        </div>`;
    }
  }

  // ---------- theme ----------
  function setupTheme() {
    const btn = $('.theme-btn');
    if (!btn) return;
    const sync = () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      btn.innerHTML = `<i class="fa-solid ${dark ? 'fa-sun' : 'fa-moon'}" aria-hidden="true"></i>`;
      btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    };
    sync();
    btn.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      const apply = () => {
        document.documentElement.dataset.theme = next;
        sync();
      };
      try {
        localStorage.setItem('si-theme', next);
      } catch (e) {}
      if (document.startViewTransition && !reduceMotion) document.startViewTransition(apply);
      else apply();
    });
    // follow the OS while the user has not chosen
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      let stored = null;
      try {
        stored = localStorage.getItem('si-theme');
      } catch (err) {}
      if (!stored) {
        document.documentElement.dataset.theme = e.matches ? 'dark' : 'light';
        sync();
      }
    });
  }

  // ---------- mobile drawer ----------
  function setupDrawer() {
    const btn = $('.menu-btn');
    if (!btn) return;
    const dlg = document.createElement('dialog');
    dlg.className = 'drawer';
    dlg.setAttribute('aria-label', 'Navigation');
    dlg.innerHTML = `<div class="drawer-head"><a class="brand" href="index.html"><img class="logo-light" src="assets/logo-light.svg?v=2" alt="" width="28" height="28" /><img class="logo-dark" src="assets/logo-dark.svg?v=2" alt="" width="28" height="28" /><span>systeminformation</span></a>
      <button class="icon-btn" type="button" aria-label="Close navigation"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div><nav aria-label="Documentation">${navHtml()}</nav>`;
    document.body.appendChild(dlg);
    btn.addEventListener('click', () => {
      dlg.showModal();
      const cur = $('[aria-current="page"]', dlg);
      if (cur) cur.scrollIntoView({ block: 'center' });
    });
    $('.drawer-head button', dlg).addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  }

  // ---------- content enhancements ----------
  function enhanceContent() {
    const main = $('#main');
    if (!main) return;

    // ids + anchor links for headings
    const used = new Set($$('[id]').map((el) => el.id));
    $$('.doc h2:not(.nav-title)', main).forEach((h) => {
      if (!h.id) {
        let id = slug(h.textContent);
        let n = 2;
        const base = id;
        while (used.has(id)) id = base + '-' + n++;
        h.id = id;
        used.add(id);
      }
    });
    $$('.doc h2[id], .fn', main).forEach((el) => {
      const h = el.classList.contains('fn') ? $('h3', el) : el;
      if (!h || $('.heading-anchor', h)) return;
      const a = document.createElement('a');
      a.className = 'heading-anchor';
      a.href = '#' + el.id;
      a.setAttribute('aria-label', 'Link to ' + h.textContent.trim());
      a.innerHTML = '<i class="fa-solid fa-link" aria-hidden="true"></i>';
      h.appendChild(a);
    });

    // platform cells: "X" -> check icon with text for screen readers
    const osNames = { L: 'Linux', B: 'BSD', M: 'macOS', W: 'Windows', S: 'SunOS' };
    $$('td.os-cell', main).forEach((td) => {
      const yes = td.textContent.trim() !== '';
      const name = osNames[td.dataset.os] || '';
      td.classList.toggle('yes', yes);
      td.innerHTML = yes
        ? `<i class="fa-solid fa-check os-yes" aria-hidden="true"></i><span class="sr-only">${name} supported</span>`
        : `<span class="os-no" aria-hidden="true"></span><span class="sr-only">${name} not supported</span>`;
    });

    // syntax highlighting
    if (window.hljs) {
      window.hljs.configure({ ignoreUnescapedHTML: true });
      $$('pre code', main).forEach((el) => window.hljs.highlightElement(el));
    }

    // copy buttons
    $$('pre', main).forEach((pre) => {
      if (pre.classList.contains('console-out')) return;
      addCopy(pre, () => pre.innerText.replace(/^\$\s+/gm, '').trim());
    });
    $$('[data-copy]').forEach((el) => addCopy(el, () => el.dataset.copy));

    if (page === 'security') buildAdvisories(main);
  }

  function addCopy(container, getText) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-btn';
    btn.setAttribute('aria-label', 'Copy to clipboard');
    btn.innerHTML = '<i class="fa-regular fa-copy" aria-hidden="true"></i>';
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(getText());
        btn.classList.add('done');
        btn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i>';
        btn.setAttribute('aria-label', 'Copied');
        setTimeout(() => {
          btn.classList.remove('done');
          btn.innerHTML = '<i class="fa-regular fa-copy" aria-hidden="true"></i>';
          btn.setAttribute('aria-label', 'Copy to clipboard');
        }, 1600);
      } catch (e) {
        btn.setAttribute('aria-label', 'Copy failed');
      }
    });
    container.appendChild(btn);
  }

  // security page: group each h2 block into an advisory card with severity badges
  function buildAdvisories(main) {
    $$('h2', main).forEach((h2) => {
      const art = document.createElement('article');
      art.className = 'advisory';
      art.id = h2.id;
      h2.removeAttribute('id');
      h2.before(art);
      art.appendChild(h2);
      let el = art.nextElementSibling;
      while (el && el.tagName !== 'H2') {
        const next = el.nextElementSibling;
        if (el.tagName === 'HR' || (el.tagName === 'BR' && !el.textContent)) el.remove();
        else art.appendChild(el);
        el = next;
      }
      const meta = art.querySelector('p');
      const text = meta ? meta.textContent : '';
      const sev = (text.match(/CVSS Score:\s*([\d.?]+)\s*\((\w+)\)/) || []).slice(1);
      const date = (text.match(/Date:\s*([\d-]+)/) || [])[1];
      const badges = document.createElement('div');
      badges.className = 'advisory-badges';
      if (sev.length) {
        const level = sev[1].toLowerCase();
        const cls = level === 'high' || level === 'critical' ? 'badge-danger' : level === 'medium' ? 'badge-warn' : '';
        badges.innerHTML += `<span class="badge ${cls}">${escapeHtml(sev[1])} · CVSS ${escapeHtml(sev[0])}</span>`;
      }
      if (date) badges.innerHTML += `<span class="badge">${escapeHtml(date)}</span>`;
      if (/version 6 not affected/i.test(text)) badges.innerHTML += '<span class="badge badge-ok">v6 not affected</span>';
      art.prepend(badges);
      art.insertBefore(h2, badges.nextSibling);
    });
  }

  // ---------- table of contents + scrollspy ----------
  // heading text without badges (e.g. "New in v6")
  function headingText(h) {
    const c = h.cloneNode(true);
    $$('.badge', c).forEach((b) => b.remove());
    return c.textContent.trim();
  }

  function buildToc() {
    const toc = $('#toc');
    const main = $('#main');
    if (!toc || !main || page === 'index') return;
    const targets = $$('.doc > h2[id], .doc .advisory[id], .doc .fn[id]', main);
    if (targets.length < 2) return;
    const items = targets.map((el) => {
      const isFn = el.classList.contains('fn');
      const label = isFn ? $('h3 code', el).textContent.replace(/^si\./, '').replace(/\(.*$/, '()') : headingText(el.classList.contains('advisory') ? $('h2', el) : el);
      return `<li><a href="#${el.id}" class="${isFn ? 'lvl-3' : 'lvl-2'}">${escapeHtml(label)}</a></li>`;
    });
    toc.innerHTML = `<h2 class="toc-title">On this page</h2><ul>${items.join('')}</ul>`;
    const links = new Map($$('a', toc).map((a) => [a.getAttribute('href').slice(1), a]));
    let current = null;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) current = e.target.id;
        });
        links.forEach((a, id) => a.classList.toggle('active', id === current));
      },
      { rootMargin: '-72px 0px -65% 0px' },
    );
    targets.forEach((t) => io.observe(t));
  }

  // ---------- search (Cmd-K) ----------
  function searchItems() {
    const idx = window.SI_INDEX || { functions: [], sections: [] };
    const items = [];
    NAV.forEach((g) =>
      g.items.forEach(([p, t, i]) => {
        if (p.indexOf('/') === -1) items.push({ kind: 'Pages', title: t, desc: g.title, url: href(p), icon: i, key: t.toLowerCase() });
      }),
    );
    idx.functions.forEach((f) => {
      const info = pageInfo[f.page] || {};
      items.push({
        kind: 'Functions',
        title: f.sig,
        name: f.name,
        desc: f.desc,
        url: href(f.page) + '#' + f.id,
        icon: info.icon || 'fa-solid fa-code',
        pageTitle: info.title || f.page,
        key: f.name.toLowerCase(),
        fn: true,
        isNew: !!f.isNew,
      });
    });
    idx.sections.forEach((s) => {
      const info = pageInfo[s.page] || {};
      items.push({ kind: 'Sections', title: s.title, desc: info.title || s.page, url: href(s.page) + '#' + s.id, icon: 'fa-solid fa-hashtag', key: s.title.toLowerCase() });
    });
    return items;
  }

  function score(item, q) {
    const k = item.key;
    let s = 0;
    if (k === q) s = 100;
    else if (k.startsWith(q)) s = 80;
    else if (k.includes(q)) s = 60;
    else if (item.title.toLowerCase().includes(q)) s = 45;
    else if (item.desc && item.desc.toLowerCase().includes(q)) s = 20;
    if (s && item.fn) s += 5;
    return s;
  }

  function highlight(text, q) {
    const i = text.toLowerCase().indexOf(q);
    if (!q || i < 0) return escapeHtml(text);
    return escapeHtml(text.slice(0, i)) + '<mark>' + escapeHtml(text.slice(i, i + q.length)) + '</mark>' + escapeHtml(text.slice(i + q.length));
  }

  function setupSearch() {
    const trigger = $('.search-trigger');
    const dlg = document.createElement('dialog');
    dlg.className = 'cmdk';
    dlg.setAttribute('aria-label', 'Search documentation');
    dlg.innerHTML = `
      <div class="cmdk-head"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
        <input class="cmdk-input" type="text" role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search functions, pages, sections…" aria-label="Search" />
        <kbd>Esc</kbd></div>
      <ul class="cmdk-list" id="cmdk-list" role="listbox" aria-label="Results"></ul>
      <div class="cmdk-foot" aria-hidden="true"><span><kbd>↑</kbd> <kbd>↓</kbd> navigate</span><span><kbd>↵</kbd> open</span><span><kbd>Esc</kbd> close</span></div>`;
    document.body.appendChild(dlg);
    const input = $('.cmdk-input', dlg);
    const list = $('.cmdk-list', dlg);
    let items = null;
    let results = [];
    let active = 0;

    function render() {
      const q = input.value.trim().toLowerCase().replace(/^si\./, '');
      if (!items) items = searchItems();
      if (q) {
        results = items
          .map((it) => ({ it, s: score(it, q) }))
          .filter((r) => r.s > 0)
          .sort((a, b) => b.s - a.s || a.it.title.localeCompare(b.it.title))
          .slice(0, 30)
          .map((r) => r.it);
      } else {
        const start = ['Quick Start', 'General', 'Security Advisories', 'Migrating from v5'];
        results = items.filter((it) => it.kind === 'Pages' && start.includes(it.title)).concat(items.filter((it) => it.fn && ['cpu', 'mem', 'osInfo', 'networkInterfaces', 'get'].includes(it.name)));
      }
      active = 0;
      if (!results.length) {
        list.innerHTML = `<li class="cmdk-empty" role="presentation">No results for “${escapeHtml(input.value)}”. <a href="index.html#reference">Browse all functions</a></li>`;
        input.removeAttribute('aria-activedescendant');
        return;
      }
      const order = ['Functions', 'Pages', 'Sections'];
      const grouped = order.map((k) => results.filter((r) => r.kind === k)).filter((g) => g.length);
      results = grouped.flat();
      let n = 0;
      list.innerHTML = grouped
        .map(
          (g) =>
            `<li class="cmdk-group" role="presentation">${q ? g[0].kind : g[0].kind === 'Pages' ? 'Start here' : 'Popular functions'}</li>` +
            g
              .map((r) => {
                const id = 'cmdk-opt-' + n++;
                const title = r.fn ? `<code>${highlight(r.title, q)}</code>${r.isNew ? ' <span class="badge badge-new">New</span>' : ''}` : highlight(r.title, q);
                return `<li class="cmdk-item" role="option" id="${id}" aria-selected="false" data-url="${escapeHtml(r.url)}"><i class="${r.icon}" aria-hidden="true"></i><span class="t">${title}</span><span class="p">${escapeHtml(r.fn ? r.pageTitle : r.kind === 'Sections' ? r.desc : '')}</span><span class="d">${escapeHtml(r.fn ? r.desc.replace(/<[^>]+>/g, ' ') : r.kind === 'Pages' ? r.desc : '')}</span></li>`;
              })
              .join(''),
        )
        .join('');
      setActive(0);
    }

    function setActive(i) {
      const opts = $$('.cmdk-item', list);
      if (!opts.length) return;
      active = (i + opts.length) % opts.length;
      opts.forEach((o, j) => o.setAttribute('aria-selected', j === active ? 'true' : 'false'));
      input.setAttribute('aria-activedescendant', opts[active].id);
      opts[active].scrollIntoView({ block: 'nearest' });
    }

    function go(url) {
      dlg.close();
      const [p, hash] = url.split('#');
      if (p === href(page) && hash) {
        location.hash = '';
        location.hash = hash;
      } else location.href = url;
    }

    function open() {
      if (dlg.open) return;
      input.value = '';
      render();
      dlg.showModal();
      input.focus();
    }

    input.addEventListener('input', render);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive(active + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive(active - 1);
      } else if (e.key === 'Enter') {
        const opt = $$('.cmdk-item', list)[active];
        if (opt) go(opt.dataset.url);
      }
    });
    list.addEventListener('click', (e) => {
      const opt = e.target.closest('.cmdk-item');
      if (opt) go(opt.dataset.url);
    });
    list.addEventListener('mousemove', (e) => {
      const opt = e.target.closest('.cmdk-item');
      if (opt) {
        const i = $$('.cmdk-item', list).indexOf(opt);
        if (i !== active) setActive(i);
      }
    });
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
    if (trigger) trigger.addEventListener('click', open);
    $$('[data-open-search]').forEach((el) => el.addEventListener('click', open));
    document.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        open();
      } else if (e.key === '/' && !typing && !dlg.open) {
        e.preventDefault();
        open();
      }
    });
  }

  // ---------- home page ----------
  function colorizeOutput(text) {
    return escapeHtml(text)
      .replace(/^(\s*)([\w$]+)(:)/gm, '$1<span class="key">$2</span>$3')
      .replace(/(&#39;[^\n]*?&#39;)/g, '<span class="str">$1</span>')
      .replace(/(:\s)(-?\d+(?:\.\d+)?)(,?)$/gm, '$1<span class="num">$2</span>$3')
      .replace(/(:\s)(true|false|null)(,?)$/gm, '$1<span class="num">$2</span>$3');
  }

  function setupConsole() {
    const root = $('.console');
    if (!root) return;
    const tabs = $$('.console-tab', root);
    const outs = $$('.console-out', root);
    const cmd = $('.console-cmd .f', root);
    const bar = $('.console-progress span', root);
    const pauseBtn = $('.console-pause', root);
    outs.forEach((o) => (o.innerHTML = colorizeOutput(o.textContent)));
    let idx = 0;
    let timer = null;
    let playing = !reduceMotion;

    function show(i, animate) {
      idx = (i + tabs.length) % tabs.length;
      tabs.forEach((t, j) => {
        t.setAttribute('aria-selected', j === idx ? 'true' : 'false');
        t.tabIndex = j === idx ? 0 : -1;
      });
      outs.forEach((o, j) => {
        o.hidden = j !== idx;
        if (j === idx && animate && !reduceMotion) {
          o.classList.remove('swap');
          void o.offsetWidth;
          o.classList.add('swap');
        }
      });
      cmd.textContent = tabs[idx].dataset.call;
      schedule();
    }
    function schedule() {
      clearTimeout(timer);
      if (bar) {
        bar.classList.remove('run');
        void bar.offsetWidth;
      }
      if (!playing) return;
      if (bar) bar.classList.add('run');
      timer = setTimeout(() => show(idx + 1, true), 5000);
    }
    function setPlaying(p) {
      playing = p;
      pauseBtn.innerHTML = `<i class="fa-solid ${p ? 'fa-pause' : 'fa-play'}" aria-hidden="true"></i>`;
      pauseBtn.setAttribute('aria-label', p ? 'Pause rotating examples' : 'Play rotating examples');
      schedule();
    }
    tabs.forEach((t, i) =>
      t.addEventListener('click', () => {
        setPlaying(false);
        show(i, true);
      }),
    );
    $('.console-tabs', root).addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      setPlaying(false);
      show(idx + (e.key === 'ArrowRight' ? 1 : -1), true);
      tabs[idx].focus();
    });
    pauseBtn.addEventListener('click', () => setPlaying(!playing));
    setPlaying(playing);
    show(0, false);
  }

  function buildCatalog() {
    const root = $('#catalog');
    const idx = window.SI_INDEX;
    if (!root || !idx) return;
    const byPage = {};
    idx.functions.forEach((f) => (byPage[f.page] = byPage[f.page] || []).push(f));
    const os = (s) => s.split('').join(' ');
    root.innerHTML = NAV.flatMap((g) => g.items)
      .filter(([p]) => byPage[p])
      .map(
        ([p, t, i]) =>
          `<section class="cat"><h3 class="cat-head"><i class="${i}" aria-hidden="true"></i><a href="${href(p)}">${escapeHtml(t)}</a></h3><ul>${byPage[p]
            .filter((f) => !/-\d+$/.test(f.id))
            .map(
              (f) =>
                `<li><a href="${href(p)}#${f.id}" title="${escapeHtml(f.desc.replace(/<[^>]+>/g, ' '))}"><code>${escapeHtml(f.name)}()</code>${f.isNew ? '<span class="badge badge-new">New</span>' : ''}<span class="d" aria-label="Platforms ${escapeHtml(os(f.os))}">${escapeHtml(os(f.os))}</span></a></li>`,
            )
            .join('')}</ul></section>`,
      )
      .join('');
    const count = $('#fn-count');
    if (count) count.textContent = String(idx.functions.filter((f) => !/-\d+$/.test(f.id)).length);
  }

  function setupAdvisoryBanner() {
    const el = $('#advisory-latest');
    const a = window.SI_INDEX && window.SI_INDEX.advisory;
    if (!el || !a) return;
    el.innerHTML = `<i class="fa-solid fa-shield-halved" aria-hidden="true"></i><span>Latest security advisory${a.date ? ' · ' + escapeHtml(a.date) : ''}:</span> <a class="t" href="security.html#${a.id}">${escapeHtml(a.title)}</a><a class="all" href="security.html">All advisories <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a>`;
  }

  function setupDownloads() {
    const el = $('#downloads');
    if (!el) return;
    fetch('https://api.npmjs.org/downloads/point/last-month/systeminformation')
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => {
        const target = d.downloads;
        if (typeof target !== 'number') return;
        const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1e3) + 'k');
        if (reduceMotion) {
          el.textContent = fmt(target);
          return;
        }
        const t0 = performance.now();
        const step = (t) => {
          const p = Math.min(1, (t - t0) / 1200);
          el.textContent = fmt(target * (1 - Math.pow(1 - p, 4)));
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      })
      .catch(() => {
        el.textContent = 'millions';
      });
  }

  // ---------- init ----------
  renderChrome();
  setupTheme();
  setupDrawer();
  enhanceContent();
  buildToc();
  setupSearch();
  if (page === 'index') {
    const hero = $('.hero');
    const top = $('#topbar');
    if (hero && top) new IntersectionObserver(([e]) => top.classList.toggle('on-hero', e.isIntersecting), { rootMargin: '-60px 0px 0px 0px' }).observe(hero);
    setupConsole();
    buildCatalog();
    setupAdvisoryBanner();
    setupDownloads();
  }
  // re-trigger :target flash after load-time anchor jumps
  if (location.hash) {
    const t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (t) requestAnimationFrame(() => t.scrollIntoView());
  }
})();
