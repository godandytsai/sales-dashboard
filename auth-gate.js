// ============================================================
// auth-gate.js  儀表板登入閘門
// 放在每個儀表板 <head> 的最前面（要比其他 script 早載入）。
// 1. 沒登入 → 蓋一層登入畫面（用拜訪通的帳號密碼）
// 2. 登入後檢查 sales_rep.role 是否在允許名單（預設 manager、admin）
// 3. 自動把頁面對 Supabase /rest/v1/ 的請求換成「登入者的 token」，
//    原本程式碼裡的 anon key 不用改，關掉匿名權限後也能正常讀寫。
// 用法：<script src="auth-gate.js" data-roles="manager,admin"></script>
// ============================================================
(function () {
  var SB_URL = 'https://trxmfvosyfnlidmyelzs.supabase.co'
  var SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRyeG1mdm9zeWZubGlkbXllbHpzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzgyMTU5NDUsImV4cCI6MjA5Mzc5MTk0NX0.auFOS6ZtcmhsXMWBctFtRr-KnKmGDh4E5jhnk79Vbx0'
  var STORE = 'sd_auth'
  var me = document.currentScript
  var ROLES = ((me && me.getAttribute('data-roles')) || 'manager,admin').split(',').map(function (s) { return s.trim() })
  var origFetch = window.fetch.bind(window)
  var session = null
  var readyResolve
  var ready = new Promise(function (r) { readyResolve = r })

  function load() { try { return JSON.parse(localStorage.getItem(STORE) || 'null') } catch (e) { return null } }
  function save(s) { session = s; try { s ? localStorage.setItem(STORE, JSON.stringify(s)) : localStorage.removeItem(STORE) } catch (e) {} }
  function fromToken(j) { return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600), email: j.user && j.user.email, uid: j.user && j.user.id } }

  function authCall(grant, body) {
    return origFetch(SB_URL + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error_description || j.msg || j.message || ('HTTP ' + r.status)); return fromToken(j) }) })
  }
  function refresh() { return authCall('refresh_token', { refresh_token: session.refresh_token }).then(function (s) { save(s); return s }) }
  function valid() {
    if (!session) return Promise.reject(new Error('no session'))
    if (session.expires_at - 60 > Date.now() / 1000) return Promise.resolve(session)
    return refresh()
  }
  function checkRole(s) {
    return origFetch(SB_URL + '/rest/v1/sales_rep?select=name,role&auth_user_id=eq.' + encodeURIComponent(s.uid), {
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + s.access_token }
    }).then(function (r) { return r.json() }).then(function (rows) {
      var row = Array.isArray(rows) && rows[0]
      if (!row || ROLES.indexOf(row.role) < 0) throw new Error('這個帳號沒有權限看這一頁')
      s.name = row.name; save(s); return s
    })
  }

  // 對 Supabase REST 的請求：等登入完成，再換成登入者的 token
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || ''
    if (url.indexOf(SB_URL + '/rest/v1/') !== 0) return origFetch(input, init)
    var waited = !session
    return ready.then(valid).then(function (s) {
      var opt = Object.assign({}, init || {})
      var h = new Headers(opt.headers || (typeof input !== 'string' && input.headers) || {})
      h.set('apikey', SB_KEY); h.set('Authorization', 'Bearer ' + s.access_token)
      opt.headers = h
      if (waited) delete opt.signal   // 等登入花的時間不要算進原本的逾時
      return origFetch(url, opt)
    })
  }

  // ── 登入畫面 ──────────────────────────────────────────
  function gate(msg) {
    var box = document.getElementById('sd-gate')
    if (!box) {
      box = document.createElement('div'); box.id = 'sd-gate'
      box.setAttribute('style', 'position:fixed;inset:0;z-index:99999;background:#f4f3ef;display:flex;align-items:center;justify-content:center;font-family:system-ui,"Noto Sans TC",sans-serif')
      box.innerHTML = '<form style="background:#fff;padding:28px 26px;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.08);width:min(340px,90vw)">' +
        '<div style="font-size:20px;font-weight:700;margin-bottom:4px">舒寶儀表板</div>' +
        '<div style="font-size:13px;color:#777;margin-bottom:16px">請用拜訪通的帳號登入</div>' +
        '<input name="e" type="email" autocomplete="username" placeholder="Email" required style="width:100%;box-sizing:border-box;font-size:16px;padding:10px 12px;margin-bottom:10px;border:1px solid #ddd;border-radius:8px">' +
        '<input name="p" type="password" autocomplete="current-password" placeholder="密碼" required style="width:100%;box-sizing:border-box;font-size:16px;padding:10px 12px;margin-bottom:12px;border:1px solid #ddd;border-radius:8px">' +
        '<button style="width:100%;font-size:16px;padding:11px;border:0;border-radius:8px;background:#1d1d1b;color:#fff;cursor:pointer">登入</button>' +
        '<div id="sd-gate-msg" style="font-size:13px;color:#c0392b;margin-top:10px;min-height:1em"></div></form>'
      var mount = function () { document.body.appendChild(box) }
      document.body ? mount() : document.addEventListener('DOMContentLoaded', mount)
      box.querySelector('form').addEventListener('submit', function (e) {
        e.preventDefault()
        var f = e.target, btn = f.querySelector('button')
        btn.disabled = true; btn.textContent = '登入中…'
        authCall('password', { email: f.e.value.trim(), password: f.p.value })
          .then(function (s) { save(s); return checkRole(s) })
          .then(function () { box.remove(); badge(); readyResolve() })
          .catch(function (err) { save(null); box.querySelector('#sd-gate-msg').textContent = err.message === 'Invalid login credentials' ? '帳號或密碼錯誤' : err.message; btn.disabled = false; btn.textContent = '登入' })
      })
    }
    if (msg) box.querySelector('#sd-gate-msg').textContent = msg
  }
  function badge() {
    var add = function () {
      var b = document.createElement('div')
      b.setAttribute('style', 'position:fixed;right:10px;bottom:10px;z-index:9999;font:12px system-ui,sans-serif;background:rgba(255,255,255,.92);border:1px solid #ddd;border-radius:14px;padding:4px 10px;color:#555')
      b.textContent = (session.name || session.email || '') + '・'
      var a = document.createElement('a'); a.href = '#'; a.textContent = '登出'; a.style.color = '#555'
      a.onclick = function (e) { e.preventDefault(); save(null); try { localStorage.removeItem('sd_sales'); localStorage.removeItem('sd_smeta') } catch (x) {} location.reload() }
      b.appendChild(a); document.body.appendChild(b)
    }
    document.body ? add() : document.addEventListener('DOMContentLoaded', add)
  }

  session = load()
  valid().then(checkRole).then(function () { badge(); readyResolve() })
    .catch(function (e) { save(null); gate(e && e.message === '這個帳號沒有權限看這一頁' ? e.message : '') })
})()
