// Reading pages: API reference, blog, templates, legal
// (build-docs/features/website-redesign.md, "Inner pages").
// Every page is complete without this file.
(function () {
  const $$ = (sel, from = document) => [...from.querySelectorAll(sel)];

  // The header is clear over the dark band and solid over the page.
  const nav = document.querySelector('.site-nav');
  const mast = document.querySelector('.mast');
  if (nav && mast) {
    const paint = () => nav.classList.toggle('over', mast.getBoundingClientRect().bottom > nav.offsetHeight / 2);
    addEventListener('scroll', paint, { passive: true });
    paint();
  }

  // Instagram guide: a Copy button beside each text to type.
  document.querySelectorAll('.guide-say').forEach((say) => {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'guide-copy'; btn.textContent = 'Copy';
    btn.setAttribute('aria-label', `Copy: ${say.textContent}`);
    btn.addEventListener('click', () => {
      const done = (label) => { btn.textContent = label; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); };
      if (!navigator.clipboard) { done('Copy failed'); return; }
      navigator.clipboard.writeText(say.textContent).then(() => done('Copied'), () => done('Copy failed'));
    });
    say.after(btn);
  });

  // Code blocks: a title bar with the language, a copy button, light colouring.
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  const esc = (s) => s.replace(/[&<>]/g, (c) => ESC[c]);
  const language = (t) => (/^\s*curl /.test(t) ? 'cURL' : /^\s*[[{]/.test(t) ? 'JSON' : /<\?php/.test(t) ? 'PHP' : /\b(require\(|const )/.test(t) ? 'Node.js' : /^\s*(import|from|def) /m.test(t) ? 'Python' : 'Text');
  const TOKENS = /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(^\s*(?:\/\/|#).*$|\s\/\/ .*$)|\b(curl|const|let|return|if|not|import|from|def|require|function|async|await|GET|POST|PUT|PATCH|DELETE|true|false|null)\b/gm;
  function colour(text) {
    let out = ''; let at = 0;
    text.replace(TOKENS, (m, s, n, k, i) => { out += `${esc(text.slice(at, i))}<span class="${s ? 's' : n ? 'n' : 'k'}">${esc(m)}</span>`; at = i + m.length; return m; });
    return out + esc(text.slice(at));
  }
  $$('pre.docs-code').forEach((pre) => {
    const code = pre.querySelector('code');
    const text = code.textContent;
    if (!code.children.length) code.innerHTML = colour(text);
    const name = language(text);
    const block = document.createElement('div');
    block.className = 'docs-block';
    block.innerHTML = `<div class="docs-block-bar"><span>${name}</span><button type="button" class="docs-copy" aria-label="Copy ${name} code">Copy</button></div>`;
    pre.replaceWith(block);
    block.appendChild(pre);
    pre.tabIndex = 0; // it scrolls sideways, so the keyboard must reach it
    const btn = block.querySelector('button');
    btn.addEventListener('click', () => {
      const done = (label) => { btn.textContent = label; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); };
      if (!navigator.clipboard) { done('Copy failed'); return; }
      navigator.clipboard.writeText(text).then(() => done('Copied'), () => done('Copy failed'));
    });
  });

  // The sample request at the top of the API reference.
  const send = document.getElementById('dv-send');
  if (send) {
    const msg = document.getElementById('dv-msg'); const state = document.getElementById('dv-state');
    msg.hidden = true; send.hidden = false; state.textContent = 'Press Send to try it.';
    send.addEventListener('click', () => {
      msg.hidden = true; send.disabled = true; state.textContent = 'Sending…';
      setTimeout(() => { state.innerHTML = '<b>201</b> Accepted by Meta'; }, 500);
      setTimeout(() => { msg.hidden = false; send.disabled = false; send.textContent = 'Send again'; }, 1100);
    });
  }

  const toc = document.querySelector('.docs-toc');
  if (!toc) return;
  const links = new Map($$('a[href^="#"]', toc).map((a) => [a.hash.slice(1), a]));

  // Find: keeps the parts of the reference that mention the word.
  const find = document.getElementById('docs-find');
  if (find) {
    find.hidden = false;
    const none = document.getElementById('docs-none');
    const words = new Map([...links.keys()].map((id) => [id, document.getElementById(id).textContent.toLowerCase()]));
    const run = () => {
      const q = find.value.trim().toLowerCase();
      let shown = 0;
      links.forEach((a, id) => { const on = !q || words.get(id).includes(q); a.parentNode.hidden = !on; shown += on ? 1 : 0; });
      $$('.docs-toc-group', toc).forEach((g) => { let n = g.nextElementSibling; let any = false; while (n && !n.matches('.docs-toc-group')) { any = any || !n.hidden; n = n.nextElementSibling; } g.hidden = !any; });
      none.textContent = shown ? '' : `Nothing mentions “${find.value.trim()}”.`;
    };
    find.addEventListener('input', run);
    find.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { find.value = ''; run(); }
      if (e.key === 'Enter') { const a = [...links.values()].find((x) => !x.parentNode.hidden); if (a) a.click(); }
    });
  }

  // A deep link (/developers#webhooks) scrolls before the fonts load; the text
  // then reflows and the section ends up off screen. Re-align once.
  const target = location.hash && document.getElementById(location.hash.slice(1));
  if (target && document.fonts && document.fonts.ready) document.fonts.ready.then(() => target.scrollIntoView({ behavior: 'auto' }));

  // Mark the part being read, and keep it in view in the phone's sideways row.
  const list = toc.querySelector('ul');
  const parts = [...links.keys()].map((id) => document.getElementById(id)).filter(Boolean);
  let current = null; let asked = false;
  const mark = () => {
    asked = false;
    const line = innerHeight * 0.3;
    const part = parts.filter((x) => x.getBoundingClientRect().top <= line).pop() || null;
    if (part === current) return;
    if (current) links.get(current.id).removeAttribute('aria-current');
    current = part;
    if (!part) return;
    const a = links.get(part.id);
    a.setAttribute('aria-current', 'true');
    if (list.scrollWidth > list.clientWidth) list.scrollLeft = a.offsetLeft - list.offsetLeft - 20;
  };
  addEventListener('scroll', () => { if (!asked) { asked = true; requestAnimationFrame(mark); } }, { passive: true });
  mark();
})();
