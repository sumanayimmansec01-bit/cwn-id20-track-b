"""เปิดหน้า Vast.ai ด้วย storage state นอก repository และเบลออีเมล ยอดเงิน API key ก่อนจับทุกภาพ"""
BLUR = r"""
(() => {
  if (window.__blur) return; window.__blur = 1;
  const st = document.createElement('style');
  st.textContent = '.hwblur{filter:blur(9px)!important} [class*=crisp],#crisp-chatbox,.osano-cm-window{display:none!important}';
  document.documentElement.append(st);
  const hit = s => /[\w.+-]+@[\w-]+\.\w+/.test(s) || /\b[0-9a-f]{32,}\b/i.test(s) || /(credit|balance)/i.test(s) || /(visa|mastercard|amex)\b.*\d{4}/i.test(s);
  const money = s => /\$\s?\d/.test(s);
  // ค่าเช่าต่อชั่วโมงและแถวบิลของ instance ต้องเห็นได้ · ยอดเงินที่อื่นเบลอทั้งหมด
  const rent = el => { for (let e = el, i = 0; e && i < 9; e = e.parentElement, i++) { const t = e.innerText || ''; if (t.length > 1500) return false; if (/hw-20[ab]|instance\s*#?\s*\d{5,}/i.test(t)) return true; } return false; };
  const keep = el => el.closest('[data-hwkeep]');
  const run = () => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const t = w.currentNode, p = t.parentElement;
      if (!p || keep(p) || !(hit(t.data) || (money(t.data) && !rent(p)))) continue;
      p.classList.add('hwblur');
      if (/(credit|balance)/i.test(t.data) && p.parentElement && p.parentElement.innerText.length < 80) p.parentElement.classList.add('hwblur'); }
    document.querySelectorAll('input').forEach(i => { if (hit(i.value)) i.classList.add('hwblur'); });
    document.querySelectorAll('header,nav,aside').forEach(h => h.querySelectorAll('*').forEach(e => { if (!e.children.length && /\$/.test(e.textContent)) e.classList.add('hwblur'); }));
  };
  run(); new MutationObserver(run).observe(document.documentElement, {childList: true, subtree: true, characterData: true});
})()
"""

def context(browser, state, **kw):
    c = browser.new_context(storage_state=state, viewport={"width": 1280, "height": 720}, **kw)
    c.add_init_script("addEventListener('DOMContentLoaded',()=>{%s});" % BLUR)
    return c
