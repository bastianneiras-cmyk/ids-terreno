/* ============================================================================
 *  APP IDS EN TERRENO · YUVAL SpA — Frontend PWA
 *  Pantallas: Login · Inicio · Nueva IDS (wizard 5 pasos) · Detalle IDS (PDF) · Administración
 *  Offline: catálogos e IDS en IndexedDB + cola de envío con reintento automático.
 * ========================================================================== */
(function () {
  'use strict';

  const CFG = window.IDS_CONFIG || {};
  const PASOS = ['Datos generales', 'Check list', 'Hallazgos', 'Fotos', 'Cierre y firmas'];
  const $app = document.getElementById('app');
  const $modal = document.getElementById('modal-root');

  const estado = {
    sesion: null, usuario: null, cat: null, listaServidor: [],
    actual: null, errores: {}, red: true, sincronizando: false, pendientes: 0, pendFinal: 0, syncFallo: false, sesionVencida: false
  };

  // ==========================================================================
  // ÍCONOS
  // ==========================================================================
  const svg = (p, w) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w || 2.4}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const ICON = {
    atras: svg('<path d="M15 18l-6-6 6-6"/>', 2.8),
    menu: svg('<circle cx="12" cy="5" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/>'),
    mas: svg('<path d="M12 5v14M5 12h14"/>', 3),
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 3.2),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 2.6),
    camara: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', 2.2),
    basura: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', 2.2),
    pin: svg('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>', 2.2),
    buscar: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', 2.4),
    editar: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>', 2.2)
  };

  // ==========================================================================
  // UTILIDADES
  // ==========================================================================
  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  /** 'YYYY-MM-DDTHH:mm' (hora local) → Date */
  function parseLocal(s) {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
  }
  function aInputLocal(v) {
    const d = v instanceof Date ? v : new Date(v);
    if (isNaN(d)) return '';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function hoyISO() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function fmtFechaHora(v) {
    if (!v) return '';
    const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? parseLocal(v) : new Date(v);
    if (!d || isNaN(d)) return '';
    return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // RUT chileno
  const limpiarRut = (r) => String(r || '').toUpperCase().replace(/[^0-9K]/g, '');
  function dvRut(c) {
    let s = 0, m = 2;
    for (let i = c.length - 1; i >= 0; i--) { s += +c[i] * m; m = m === 7 ? 2 : m + 1; }
    const r = 11 - (s % 11);
    return r === 11 ? '0' : r === 10 ? 'K' : String(r);
  }
  function rutValido(r) {
    const c = limpiarRut(r);
    if (c.length < 2) return false;
    const b = c.slice(0, -1), dv = c.slice(-1);
    return /^\d{1,9}$/.test(b) && dvRut(b) === dv;
  }
  function fmtRut(r) {
    const c = limpiarRut(r);
    if (c.length < 2) return String(r || '');
    const b = c.slice(0, -1).replace(/^0+/, ''), dv = c.slice(-1);
    return b.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + dv;
  }

  let tToast = null;
  function toast(msg, ms) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('ver');
    clearTimeout(tToast);
    tToast = setTimeout(() => t.classList.remove('ver'), ms || 3200);
  }

  // ==========================================================================
  // INDEXEDDB  (kv · ids · sync · archivos)
  // ==========================================================================
  const DB = (() => {
    let dbp = null;
    function abrir() {
      if (dbp) return dbp;
      dbp = new Promise((res, rej) => {
        const r = indexedDB.open('ids_terreno_yuval', 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
          if (!d.objectStoreNames.contains('ids')) d.createObjectStore('ids', { keyPath: 'client_id' });
          if (!d.objectStoreNames.contains('sync')) d.createObjectStore('sync', { keyPath: 'client_id' });
          if (!d.objectStoreNames.contains('archivos')) d.createObjectStore('archivos');
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      return dbp;
    }
    async function tx(store, modo, fn) {
      const d = await abrir();
      return new Promise((res, rej) => {
        const t = d.transaction(store, modo);
        let out;
        const req = fn(t.objectStore(store));
        if (req) req.onsuccess = () => { out = req.result; };
        t.oncomplete = () => res(out);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      });
    }
    return {
      get: (s, k) => tx(s, 'readonly', (o) => o.get(k)),
      put: (s, v, k) => tx(s, 'readwrite', (o) => (k === undefined ? o.put(v) : o.put(v, k))),
      del: (s, k) => tx(s, 'readwrite', (o) => o.delete(k)),
      all: (s) => tx(s, 'readonly', (o) => o.getAll())
    };
  })();
  const claveFoto = (cid, n) => `${cid}:foto:${n}`;
  const claveFirma = (cid, t) => `${cid}:firma:${t}`;

  // ==========================================================================
  // API
  // ==========================================================================
  class ApiError extends Error { constructor(m, c) { super(m); this.code = c; } }

  async function api(action, payload, opt) {
    opt = opt || {};
    if (!CFG.API_URL || /PEGAR/.test(CFG.API_URL)) throw new ApiError('Falta configurar API_URL en config.js', 'CONFIG');
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opt.timeout || 30000);
    let resp;
    try {
      resp = await fetch(CFG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token: CFG.APP_TOKEN, session: opt.sinSesion ? undefined : estado.sesion, payload: payload || {} }),
        signal: ctrl.signal, redirect: 'follow', cache: 'no-store'
      });
    } catch (e) {
      marcarRed(false);
      throw new ApiError('Sin conexión con el servidor', 'RED');
    } finally {
      clearTimeout(t);
    }
    let j;
    try { j = await resp.json(); } catch (e) {
      marcarRed(false);
      throw new ApiError('El servidor no respondió correctamente (' + resp.status + ')', 'RED');
    }
    marcarRed(true);
    if (!j.ok) {
      if (j.code === 'SESION' && !opt.sinSesion) { estado.sesionVencida = true; actualizarRed(); }
      throw new ApiError(j.error || 'Error del servidor', j.code || 'ERROR');
    }
    return j.data;
  }

  function marcarRed(ok) {
    if (estado.red !== ok) { estado.red = ok; actualizarRed(); }
  }

  // ==========================================================================
  // ARRANQUE Y RUTAS
  // ==========================================================================
  async function iniciar() {
    registrarSW();
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* opcional */ }
    try {
      estado.sesion = (await DB.get('kv', 'sesion')) || null;
      estado.usuario = (await DB.get('kv', 'usuario')) || null;
      estado.cat = (await DB.get('kv', 'catalogos')) || null;
      estado.listaServidor = (await DB.get('kv', 'lista_servidor')) || [];
    } catch (e) {
      $app.innerHTML = '<div class="cargando">Este navegador no permite guardar datos (modo privado). Abre la app en modo normal.</div>';
      return;
    }
    estado.red = navigator.onLine;

    $app.addEventListener('click', alClick);
    $app.addEventListener('input', alInput);
    $app.addEventListener('change', alCambio);
    window.addEventListener('hashchange', router);
    window.addEventListener('online', () => { estado.red = true; actualizarRed(); sincronizar(); });
    window.addEventListener('offline', () => { estado.red = false; actualizarRed(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') sincronizar(); else guardarAhora();
    });
    window.addEventListener('pagehide', guardarAhora);
    setInterval(() => { if (estado.pendientes > 0) sincronizar(); }, 45000);

    if (!estado.sesion) location.hash = '#/login';
    else if (!location.hash || location.hash === '#/login') location.hash = '#/inicio';
    router();
    if (estado.sesion) { refrescarCatalogos(); sincronizar(); }
  }

  function router() {
    const h = location.hash.replace(/^#\/?/, '').split('/');
    if (!estado.sesion && h[0] !== 'login') { location.hash = '#/login'; return; }
    if (estado.actual && !(h[0] === 'ids' && h[1] === estado.actual.client_id)) { guardarAhora(); estado.actual = null; }
    cerrarModal();
    switch (h[0]) {
      case 'login': return vistaLogin();
      case 'ids': return abrirWizard(h[1], Number(h[2]) || 0);
      case 'detalle': return vistaDetalle(h[1]);
      case 'admin': return vistaAdmin(h[1]);
      default: return vistaInicio();
    }
  }

  function registrarSW() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'sincronizar') sincronizar(); });
  }
  function registrarSyncFondo() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then((r) => r.sync && r.sync.register('ids-sync')).catch(() => {});
  }

  async function refrescarCatalogos() {
    try {
      const c = await api('catalogos');
      estado.cat = c;
      if (c.usuario) { estado.usuario = c.usuario; await DB.put('kv', c.usuario, 'usuario'); }
      await DB.put('kv', c, 'catalogos');
      return true;
    } catch (e) { return false; }
  }

  // ==========================================================================
  // ESTRUCTURA DE PANTALLA
  // ==========================================================================
  function shell(o) {
    $app.innerHTML = `
      <header class="topbar">
        <div class="topbar-inner">
          ${o.volver ? `<button class="btn-icon" data-accion="ir" data-destino="${esc(o.volver)}" aria-label="Volver">${ICON.atras}</button>`
                     : '<img class="topbar-logo" src="icons/icon-192.png" alt="">'}
          <div class="topbar-txt">
            <div class="topbar-titulo">${esc(o.titulo)}</div>
            ${o.sub ? `<div class="topbar-sub">${esc(o.sub)}</div>` : ''}
          </div>
          <button class="btn-icon" data-accion="menu" aria-label="Menú">${ICON.menu}</button>
        </div>
        ${o.cabeceraExtra || ''}
      </header>
      <div id="netbar" class="netbar" hidden></div>
      <main class="contenido${o.nav ? ' con-nav' : ''}">${o.cuerpo}</main>
      ${o.nav ? `<nav class="wiz-nav">${o.nav}</nav>` : ''}`;
    actualizarRed();
  }

  function actualizarRed() {
    const el = document.getElementById('netbar');
    if (!el) return;
    const n = estado.pendientes;
    const txtN = n === 1 ? '1 IDS pendiente de envío' : `${n} IDS pendientes de envío`;
    let cls = '', html = '';
    if (estado.sesionVencida) {
      cls = 'err';
      html = `<span>Sesión vencida${n ? ' · ' + txtN : ''}</span><button data-accion="relogin">Ingresar</button>`;
    } else if (!estado.red || !navigator.onLine) {
      cls = 'warn';
      html = `<span>Sin conexión${n ? ' · ' + txtN : ' · trabajando sin señal'}</span>`;
    } else if (estado.sincronizando && estado.pendFinal) {
      cls = 'info';
      html = `<span>Enviando ${estado.pendFinal === 1 ? '1 IDS' : estado.pendFinal + ' IDS'}…</span>`;
    } else if (n && estado.syncFallo && !estado.sincronizando) {
      cls = 'info';
      html = `<span>${txtN}</span><button data-accion="sync-ya">Reintentar</button>`;
    }
    el.className = 'netbar ' + cls;
    el.innerHTML = html;
    el.hidden = !html;
  }

  // ==========================================================================
  // LOGIN
  // ==========================================================================
  function vistaLogin() {
    $app.innerHTML = `
      <div class="login">
        <img class="login-logo" src="icons/icon-192.png" alt="">
        <h1>IDS en Terreno</h1>
        <p class="sub">Inspección de seguridad en terreno · YUVAL SpA</p>
        <form class="login-form tarjeta" id="form-login" autocomplete="on" novalidate>
          <div class="campo">
            <label class="lbl" for="l-usuario">Usuario o RUT</label>
            <input id="l-usuario" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(estado.usuario ? estado.usuario.usuario : '')}" required>
          </div>
          <div class="campo">
            <label class="lbl" for="l-pin">PIN</label>
            <input id="l-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password" required>
          </div>
          <button class="btn btn-primario btn-bloque" type="submit" id="l-btn">Ingresar</button>
          <p class="msg-error" id="l-err" role="alert"></p>
        </form>
        <img class="login-yuval" src="img/logo-yuval.png" alt="YUVAL SpA">
      </div>`;
    const f = document.getElementById('form-login');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const usuario = document.getElementById('l-usuario').value.trim();
      const pin = document.getElementById('l-pin').value.trim();
      const err = document.getElementById('l-err');
      const btn = document.getElementById('l-btn');
      err.textContent = '';
      if (!usuario || !pin) { err.textContent = 'Ingresa usuario y PIN'; return; }
      btn.disabled = true; btn.textContent = 'Ingresando…';
      try {
        const r = await api('login', { usuario, pin }, { sinSesion: true });
        estado.sesion = r.session; estado.usuario = r.usuario; estado.sesionVencida = false;
        await DB.put('kv', r.session, 'sesion');
        await DB.put('kv', r.usuario, 'usuario');
        const ok = await refrescarCatalogos();
        if (!ok && !estado.cat) throw new ApiError('No se pudieron descargar los catálogos. Reintenta.', 'RED');
        location.hash = '#/inicio';
        sincronizar();
      } catch (x) {
        err.textContent = x.code === 'RED' ? 'Sin conexión. El primer ingreso requiere señal.' : x.message;
        btn.disabled = false; btn.textContent = 'Ingresar';
      }
    });
    if (estado.usuario) document.getElementById('l-pin').focus();
  }

  // ==========================================================================
  // INICIO
  // ==========================================================================
  async function vistaInicio() {
    const u = estado.usuario;
    const esAdmin = u && u.rol === 'admin';
    const filas = await filasInicio();
    const lista = filas.length ? filas.map(tarjetaIds).join('')
      : `<div class="tarjeta vacio">Aún no tienes IDS. Toca <b>Nueva IDS</b> para comenzar.</div>`;
    shell({
      titulo: 'IDS en Terreno',
      sub: u ? `${u.nombre}${esAdmin ? ' · Administrador' : ''}` : '',
      cuerpo: `
        <button class="btn btn-primario btn-grande btn-bloque" data-accion="nueva">${ICON.mas} Nueva IDS</button>
        <h2 class="h-seccion">${esAdmin ? 'IDS recientes' : 'Mis IDS recientes'}</h2>
        <div class="lista-ids">${lista}</div>`
    });
    if (!vistaInicio.cargando) {
      vistaInicio.cargando = true;
      refrescarLista().finally(() => { vistaInicio.cargando = false; });
    }
  }

  async function refrescarLista() {
    if (!navigator.onLine) return;
    try {
      const r = await api('ids_listar', { limite: 100 });
      estado.listaServidor = r.ids || [];
      await DB.put('kv', estado.listaServidor, 'lista_servidor');
      // IDS reabierta por un admin: la copia FINALIZADA del teléfono queda obsoleta
      for (const s of estado.listaServidor) {
        if (s.estado !== 'BORRADOR') continue;
        const loc = await DB.get('ids', s.client_id);
        // solo si la reapertura es posterior a la finalización local (evita actuar con una lista desactualizada)
        if (loc && loc.estado === 'FINALIZADA' && new Date(s.actualizado_en || 0) > new Date(loc.actualizado_en || 0)) {
          await olvidarLocal(s.client_id);
        }
      }
      if (/^#\/?(inicio)?$/.test(location.hash) || location.hash === '') vistaInicioSinRecarga();
    } catch (e) { /* se mantiene la lista en caché */ }
  }
  async function vistaInicioSinRecarga() {
    const cont = document.querySelector('.lista-ids');
    if (!cont) return;
    const filas = await filasInicio();
    if (filas.length) cont.innerHTML = filas.map(tarjetaIds).join('');
  }

  async function filasInicio() {
    const yo = estado.usuario ? estado.usuario.usuario : '';
    const locales = (await DB.all('ids')).filter((r) => r.dueno_local === yo);
    const syncs = new Map((await DB.all('sync')).map((s) => [s.client_id, s]));
    const mapa = new Map();
    estado.listaServidor.forEach((s) => mapa.set(s.client_id, {
      client_id: s.client_id, id_ids: s.id_ids, estado: s.estado, fecha: s.fecha_hora, zona: s.zona,
      faena: s.faena_actividad, pct: s.cumplimiento_pct, responsable: s.responsable_visita_nombre,
      orden: s.actualizado_en, pendiente: false, error: ''
    }));
    locales.forEach((r) => {
      const s = syncs.get(r.client_id);
      const t = r.estado === 'FINALIZADA' && r.resumen ? r.resumen : totales(r);
      mapa.set(r.client_id, {
        client_id: r.client_id, id_ids: r.id_ids, estado: r.estado, fecha: r.datos.fecha_hora, zona: r.datos.zona,
        faena: r.datos.faena_actividad, pct: t.cumplimiento_pct, responsable: r.responsable ? r.responsable.nombre : '',
        orden: r.actualizado_en, finalizando: r.finalizar_solicitado,
        pendiente: estaPendiente(r, s), error: r.error || (s && s.error) || ''
      });
    });
    return Array.from(mapa.values()).sort((a, b) => new Date(b.orden || 0) - new Date(a.orden || 0));
  }

  function tarjetaIds(f) {
    let chip, cls;
    if (f.estado === 'FINALIZADA') { chip = 'Finalizada'; cls = 'final'; }
    else if (f.finalizando) { chip = 'Pendiente de envío'; cls = 'pend'; }
    else if (f.pendiente) { chip = 'Borrador · sin enviar'; cls = 'pend'; }
    else { chip = 'Borrador'; cls = 'borrador'; }
    if (f.error) { cls = 'error'; chip = f.estado === 'FINALIZADA' ? chip : 'Revisar'; }
    const meta = [fmtFechaHora(f.fecha), f.zona, f.pct !== '' && f.pct !== undefined && f.pct !== null ? `${String(f.pct).replace('.', ',')}% cumplimiento` : '']
      .filter(Boolean);
    if (estado.usuario && estado.usuario.rol === 'admin' && f.responsable) meta.push(f.responsable);
    const destino = f.estado === 'FINALIZADA' || f.finalizando ? `#/detalle/${f.client_id}` : `#/ids/${f.client_id}`;
    return `
      <button class="ids-card" data-accion="ir" data-destino="${esc(destino)}">
        <div class="ids-card-top"><span class="ids-num">${esc(f.id_ids || 'Borrador')}</span><span class="chip ${cls}">${esc(chip)}</span></div>
        <div class="ids-faena">${esc(f.faena || 'Sin faena / actividad')}</div>
        <div class="ids-meta">${esc(meta.join(' · '))}</div>
        ${f.error ? `<div class="ids-error">${esc(f.error)}</div>` : ''}
      </button>`;
  }

  async function nuevaIds() {
    if (!estado.cat || !estado.cat.items || !estado.cat.items.length) {
      const ok = navigator.onLine && await refrescarCatalogos();
      if (!ok) { toast('Conéctate una vez para descargar el check list'); return; }
    }
    const u = estado.usuario;
    const ahora = new Date();
    const r = {
      client_id: uuid(), creado_por: u.usuario, dueno_local: u.usuario,
      creado_en: ahora.toISOString(), actualizado_en: ahora.toISOString(),
      estado: 'BORRADOR', finalizar_solicitado: false, error: '', id_ids: '', pdf_url: '', paso: 1, rev: 1,
      datos: {
        fecha_hora: aInputLocal(ahora), zona: '', empresa_inspeccionada: (estado.cat.config && estado.cat.config.empresa_defecto) || 'YUVAL SpA',
        area: '', mandante: '', n_oo_permiso: '', faena_actividad: '', localizacion: '', lat: '', lng: '',
        jefe_faena_cod: '', jefe_faena_nombre: '', jefe_faena_rut: '', colaboradores: [], observaciones: ''
      },
      respuestas: {}, hallazgos: [], fotos: [], firmas: { visita: null, faena: null },
      responsable: { nombre: u.nombre, rut: u.rut }
    };
    await DB.put('ids', r);
    await DB.put('sync', syncVacio(r.client_id));
    estado.errores = {};
    location.hash = `#/ids/${r.client_id}/1`;
    programarSync(3000);
  }

  function syncVacio(cid) {
    return { client_id: cid, en_servidor: false, rev_guardado: 0, fotos_subidas: {}, firmas_subidas: {}, error: '' };
  }

  // ==========================================================================
  // WIZARD
  // ==========================================================================
  async function abrirWizard(cid, paso) {
    let r = estado.actual && estado.actual.client_id === cid ? estado.actual : await DB.get('ids', cid);
    if (!r) {
      if (!navigator.onLine) { toast('Esta IDS no está en el teléfono y no hay conexión'); location.hash = '#/inicio'; return; }
      $app.innerHTML = '<div class="cargando">Descargando IDS…</div>';
      r = await importarDesdeServidor(cid);
      if (!r) return;
    }
    if (r.estado === 'FINALIZADA' || r.finalizar_solicitado) { location.hash = `#/detalle/${cid}`; return; }
    if (!estado.cat) { toast('Faltan catálogos: conéctate una vez'); location.hash = '#/inicio'; return; }
    if (estado.actual !== r) estado.errores = {};
    estado.actual = r;
    const p = paso >= 1 && paso <= 5 ? paso : (r.paso || 1);
    if (p !== r.paso) { r.paso = p; estado.errores = {}; }
    if (!paso) { history.replaceState(null, '', `#/ids/${cid}/${p}`); }
    renderWizard();
  }

  function renderWizard(o) {
    const r = estado.actual;
    const p = r.paso;
    const y = o && o.mantenerScroll ? window.scrollY : 0;
    const prog = PASOS.map((nombre, i) => {
      const n = i + 1;
      return `<button type="button" class="${n < p ? 'hecho' : n === p ? 'actual' : ''}" data-accion="ir-paso" data-n="${n}" aria-label="Paso ${n}: ${nombre}"${n === p ? ' aria-current="step"' : ''}></button>`;
    }).join('');
    const cuerpos = [paso1, paso2, paso3, paso4, paso5];
    const nav = `
      ${p > 1 ? '<button class="btn btn-sec btn-atras" data-accion="atras">Atrás</button>' : '<button class="btn btn-sec btn-atras" data-accion="ir" data-destino="#/inicio">Salir</button>'}
      ${p < 5 ? '<button class="btn btn-primario" data-accion="siguiente">Siguiente</button>'
              : '<button class="btn btn-primario" data-accion="finalizar">Finalizar y generar PDF</button>'}`;
    shell({
      titulo: r.id_ids || 'Nueva IDS',
      sub: `Paso ${p} de 5 · ${PASOS[p - 1]}`,
      volver: '#/inicio',
      cabeceraExtra: `<div class="progreso">${prog}</div>`,
      cuerpo: cuerpos[p - 1](r),
      nav
    });
    if (p === 4) cargarMiniaturas(r);
    if (p === 5) iniciarFirmas(r);
    window.scrollTo(0, y);
  }

  function irPaso(n) {
    const r = estado.actual;
    // Navegación libre entre los pasos 1 a 5: ningún campo es obligatorio.
    if (!r || n < 1 || n > 5) return;
    estado.errores = {};
    r.paso = n;
    guardarAhora();
    programarSync(800);
    location.hash = `#/ids/${r.client_id}/${n}`;
    window.scrollTo(0, 0);
  }

  // ---------- Paso 1: Datos generales
  function paso1(r) {
    const d = r.datos;
    const P = (estado.cat && estado.cat.parametros) || {};
    const jefe = d.jefe_faena_nombre
      ? `${d.jefe_faena_cod ? esc(d.jefe_faena_cod) + '. ' : ''}${esc(d.jefe_faena_nombre)}`
      : '<span class="ph">Seleccionar jefe de faena</span>';
    const colabs = (d.colaboradores || []).map((c, i) =>
      `<span class="chip-sel"><span>${esc(c.nombre)}</span><button type="button" data-accion="quitar-colab" data-i="${i}" aria-label="Quitar ${esc(c.nombre)}">${ICON.x}</button></span>`).join('');
    return `
      <div class="tarjeta">
        ${campoLista('zona', 'Zona / Delegación', P.ZONA, d.zona)}
        ${campoInput('fecha_hora', 'Fecha y hora', 'datetime-local', d.fecha_hora)}
        ${campoLista('empresa_inspeccionada', 'Empresa inspeccionada', P.EMPRESA, d.empresa_inspeccionada)}
        <div class="fila-2">
          ${campoLista('area', 'Área', P.AREA, d.area)}
          ${campoLista('mandante', 'Mandante', P.MANDANTE, d.mandante)}
        </div>
        ${campoInput('n_oo_permiso', 'N° OO / Permiso', 'text', d.n_oo_permiso)}
        ${campoTexto('faena_actividad', 'Faena y/o actividad', d.faena_actividad)}
      </div>
      <div class="tarjeta">
        ${campoTexto('localizacion', 'Localización de trabajo', d.localizacion)}
        <button type="button" class="btn btn-sec btn-bloque" data-accion="ubicacion" style="margin-top:10px">${ICON.pin} Usar mi ubicación</button>
        ${d.lat !== '' && d.lat !== null && d.lat !== undefined ? `<p class="coords">GPS: ${esc(d.lat)}, ${esc(d.lng)}</p>` : ''}
      </div>
      <div class="tarjeta">
        <div class="campo${cls('jefe')}">
          <span class="lbl">Jefe de faena</span>
          <button type="button" class="picker-btn" data-accion="elegir-jefe">${jefe}</button>
          ${err('jefe')}
        </div>
        <div class="campo">
          <span class="lbl">RUT jefe de faena</span>
          <div class="solo-lectura">${esc(d.jefe_faena_rut) || '—'}</div>
        </div>
        <div class="campo">
          <span class="lbl">Colaboradores</span>
          <button type="button" class="picker-btn" data-accion="elegir-colabs">${d.colaboradores && d.colaboradores.length ? `${d.colaboradores.length} seleccionado${d.colaboradores.length > 1 ? 's' : ''}` : '<span class="ph">Agregar colaboradores</span>'}</button>
          ${colabs ? `<div class="chips">${colabs}</div>` : ''}
        </div>
      </div>
      <div class="tarjeta">
        <div class="fila-2">
          <div class="campo"><span class="lbl">Responsable de la visita</span><div class="solo-lectura">${esc(r.responsable.nombre)}</div></div>
          <div class="campo"><span class="lbl">RUT responsable</span><div class="solo-lectura">${esc(r.responsable.rut)}</div></div>
        </div>
      </div>`;
  }

  // ---------- Paso 2: Check list
  function secciones() {
    const m = new Map();
    (estado.cat.items || []).forEach((i) => {
      if (!m.has(i.seccion_n)) m.set(i.seccion_n, { n: i.seccion_n, titulo: i.seccion, items: [] });
      m.get(i.seccion_n).items.push(i);
    });
    return Array.from(m.values()).sort((a, b) => a.n - b.n);
  }

  function paso2(r) {
    const faltan = new Set(estado.errores._items || []);
    return `
      <div class="tarjeta"><div class="resumen-cl" id="resumen-cl">${resumenChecklist(r)}</div></div>
      ${secciones().map((s) => `
        <section class="sec-card" id="sec-${s.n}">
          <header class="sec-head"><span class="sec-num">${s.n}</span><h3>${esc(s.titulo)}</h3></header>
          <div class="sec-tools">
            <span class="contador" id="cnt-${s.n}">${contadorSec(s, r)}</span>
            <button type="button" class="btn btn-sec btn-sm" data-accion="todo-si" data-sec="${s.n}">Marcar sección todo SÍ</button>
          </div>
          ${s.items.map((i) => itemHtml(i, r.respuestas[i.n_item], faltan.has(i.n_item))).join('')}
        </section>`).join('')}`;
  }

  function itemHtml(i, v, falta) {
    const ops = [['SI', 'SÍ'], ['NO', 'NO'], ['NA', 'N/A']];
    return `
      <div class="item${falta ? ' falta' : ''}" id="it-${i.n_item}">
        <p class="item-txt"><b>${i.n_item}</b> ${esc(i.item)}</p>
        <div class="seg" role="radiogroup" aria-label="Ítem ${i.n_item}">
          ${ops.map(([k, t]) => `<button type="button" role="radio" aria-checked="${v === k}" class="${v === k ? 'on-' + k.toLowerCase() : ''}" data-accion="resp" data-n="${i.n_item}" data-v="${k}">${t}</button>`).join('')}
        </div>
      </div>`;
  }

  function contadorSec(s, r) {
    const n = s.items.filter((i) => r.respuestas[i.n_item]).length;
    return `<span class="${n === s.items.length ? 'completo' : ''}">${n}/${s.items.length}</span>`;
  }

  function resumenChecklist(r) {
    const t = totales(r);
    const total = (estado.cat.items || []).length;
    return `<span>Respondidos ${t.total_si + t.total_no + t.total_na}/${total}</span>
      <span class="si">SÍ ${t.total_si}</span><span class="no">NO ${t.total_no}</span><span class="na">N/A ${t.total_na}</span>`;
  }

  function refrescarItem(n) {
    const r = estado.actual;
    const v = r.respuestas[n];
    const el = document.getElementById('it-' + n);
    if (el) {
      el.classList.remove('falta');
      el.querySelectorAll('.seg button').forEach((b) => {
        const on = b.dataset.v === v;
        b.className = on ? 'on-' + v.toLowerCase() : '';
        b.setAttribute('aria-checked', String(on));
      });
    }
    const s = secciones().find((x) => x.items.some((i) => i.n_item === n));
    const c = s && document.getElementById('cnt-' + s.n);
    if (c) c.innerHTML = contadorSec(s, r);
    const res = document.getElementById('resumen-cl');
    if (res) res.innerHTML = resumenChecklist(r);
  }

  // ---------- Paso 3: Hallazgos
  function itemsNo(r) {
    return (estado.cat.items || []).filter((i) => r.respuestas[i.n_item] === 'NO');
  }

  function maxHallazgos() { return (estado.cat && estado.cat.config && estado.cat.config.max_hallazgos) || 500; }

  /**
   * Hallazgos = lista libre [{id, n_item ('' = sin ítem), hallazgo, accion_correctiva, responsable, plazo}].
   * Varios por ítem y también sin ítem. Convierte el formato antiguo (r.acciones: uno por ítem NO).
   */
  function asegurarHallazgos(r) {
    if (Array.isArray(r.hallazgos)) return r.hallazgos;
    const acc = r.acciones || {};
    r.hallazgos = Object.keys(acc).filter((n) => r.respuestas && r.respuestas[n] === 'NO')
      .sort((a, b) => a - b)
      .map((n) => ({
        id: uuid(), n_item: Number(n), hallazgo: acc[n].hallazgo || '', accion_correctiva: acc[n].accion_correctiva || '',
        responsable: acc[n].responsable || '', plazo: acc[n].plazo || ''
      }))
      .filter((h) => h.hallazgo || h.accion_correctiva || h.responsable || h.plazo);
    delete r.acciones;
    return r.hallazgos;
  }

  function hallazgoVacio(h) { return !h.hallazgo && !h.accion_correctiva && !h.responsable && !h.plazo; }

  function paso3(r) {
    const hs = asegurarHallazgos(r);
    const items = estado.cat.items || [];
    const sinHallazgo = itemsNo(r).filter((i) => !hs.some((h) => h.n_item === i.n_item));
    const lleno = hs.length >= maxHallazgos();
    const corto = (t) => (t.length > 55 ? t.slice(0, 54) + '…' : t);
    const opciones = (sel) => `<option value="">— Sin ítem (hallazgo general) —</option>` + items.map((i) =>
      `<option value="${i.n_item}"${sel === i.n_item ? ' selected' : ''}>${i.n_item}. ${esc(corto(i.item))}${r.respuestas[i.n_item] === 'NO' ? ' · NO' : ''}</option>`).join('');
    const pendientes = sinHallazgo.length ? `
      <div class="tarjeta">
        <h3 class="tarjeta-titulo">Ítems marcados NO sin hallazgo</h3>
        <div class="chips">${sinHallazgo.map((i) => `<button type="button" class="btn btn-sec btn-sm" data-accion="hallazgo-agregar" data-item="${i.n_item}"${lleno ? ' disabled' : ''}>${ICON.mas} Ítem ${i.n_item}</button>`).join('')}</div>
      </div>` : '';
    const tarjetas = hs.map((h, idx) => `
      <div class="tarjeta hallazgo" id="h-${h.id}">
        <div class="foto-head"><span>HALLAZGO ${idx + 1}</span>
          <button type="button" class="btn-icon" data-accion="hallazgo-borrar" data-id="${h.id}" aria-label="Eliminar hallazgo ${idx + 1}">${ICON.basura}</button></div>
        <div class="campo"><label class="lbl" for="hz-${h.id}-n_item">Ítem relacionado (opcional)</label>
          <select id="hz-${h.id}-n_item" data-hz="${h.id}|n_item">${opciones(h.n_item)}</select></div>
        ${campoHallazgo(h, 'hallazgo', 'Hallazgo / desviación', 'textarea')}
        ${campoHallazgo(h, 'accion_correctiva', 'Acción correctiva', 'textarea')}
        <div class="fila-2">
          ${campoHallazgo(h, 'responsable', 'Responsable', 'text')}
          ${campoHallazgo(h, 'plazo', 'Plazo', 'date')}
        </div>
        <button type="button" class="btn btn-sec btn-sm" data-accion="hallazgo-agregar" data-item="${h.n_item}" data-despues="${h.id}"${lleno ? ' disabled' : ''}>${ICON.mas} ${h.n_item !== '' ? `Otro hallazgo para el ítem ${h.n_item}` : 'Otro hallazgo general'}</button>
      </div>`).join('');
    const nombres = (estado.cat.trabajadores || []).map((t) => `<option value="${esc([t.nombre, t.apellido].filter(Boolean).join(' '))}">`).join('');
    return `
      <p class="ayuda">Registra cada hallazgo con su acción correctiva, responsable y plazo. Puedes agregar varios por ítem
        y también hallazgos sin ítem asociado.</p>
      ${pendientes}
      ${tarjetas || '<div class="tarjeta vacio">Aún no hay hallazgos registrados.</div>'}
      <button type="button" class="btn btn-primario btn-bloque" data-accion="hallazgo-agregar" data-item=""${lleno ? ' disabled' : ''} style="margin:4px 0 14px">${ICON.mas} Agregar hallazgo</button>
      <p class="ayuda" style="margin-top:-6px">${hs.length} hallazgo${hs.length === 1 ? '' : 's'}${lleno ? ` · máximo ${maxHallazgos()} por informe` : ''}</p>
      <div class="tarjeta">
        ${campoTexto('observaciones', 'Observaciones generales', r.datos.observaciones)}
      </div>
      <datalist id="dl-trab">${nombres}</datalist>`;
  }

  function campoHallazgo(h, k, label, tipo) {
    const id = `hz-${h.id}-${k}`;
    const val = h[k] || '';
    const ctrl = tipo === 'textarea'
      ? `<textarea id="${id}" data-hz="${h.id}|${k}" rows="2" maxlength="500">${esc(val)}</textarea>`
      : `<input id="${id}" type="${tipo}" data-hz="${h.id}|${k}" value="${esc(val)}"${k === 'responsable' ? ' list="dl-trab" autocomplete="off" maxlength="150"' : ''}>`;
    return `<div class="campo"><label class="lbl" for="${id}">${esc(label)}</label>${ctrl}</div>`;
  }

  function agregarHallazgo(el) {
    const r = estado.actual;
    const hs = asegurarHallazgos(r);
    if (hs.length >= maxHallazgos()) { toast(`Máximo ${maxHallazgos()} hallazgos por informe`); return; }
    const h = { id: uuid(), n_item: el.dataset.item ? Number(el.dataset.item) : '', hallazgo: '', accion_correctiva: '', responsable: '', plazo: '' };
    const i = el.dataset.despues ? hs.findIndex((x) => x.id === el.dataset.despues) : -1;
    if (i >= 0) hs.splice(i + 1, 0, h); else hs.push(h);
    cambio();
    renderWizard({ mantenerScroll: true });
    requestAnimationFrame(() => {
      const t = document.getElementById(`hz-${h.id}-hallazgo`);
      if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); t.focus({ preventScroll: true }); }
    });
  }

  function borrarHallazgo(id) {
    const r = estado.actual;
    const hs = asegurarHallazgos(r);
    const i = hs.findIndex((x) => x.id === id);
    if (i < 0) return;
    if (!hallazgoVacio(hs[i]) && !confirm(`¿Eliminar el hallazgo ${i + 1}?`)) return;
    hs.splice(i, 1);
    cambio();
    renderWizard({ mantenerScroll: true });
  }

  // ---------- Paso 4: Fotos
  function maxFotos() { return (estado.cat && estado.cat.config && estado.cat.config.max_fotos) || 4; }

  function paso4(r) {
    const max = maxFotos();
    const n = r.fotos.length;
    const lleno = n >= max;
    const opcItems = (estado.cat.items || []).map((i) => i.n_item);
    const fotos = r.fotos.slice().sort((a, b) => a.n_foto - b.n_foto).map((f) => `
      <div class="foto" id="foto-${f.n_foto}">
        <div class="foto-head"><span>FOTO ${f.n_foto}</span>
          <button type="button" class="btn-icon" data-accion="foto-borrar" data-n="${f.n_foto}" aria-label="Eliminar foto ${f.n_foto}">${ICON.basura}</button></div>
        <div class="foto-img" id="img-foto-${f.n_foto}">${f.tiene_local ? 'Cargando…' : 'Foto guardada en el servidor'}</div>
        <div class="foto-campos">
          <div class="campo">
            <label class="lbl" for="fi-${f.n_foto}">Ítem N° (opcional)</label>
            <select id="fi-${f.n_foto}" data-foto="${f.n_foto}|n_item">
              <option value="">— Sin ítem —</option>
              ${opcItems.map((x) => `<option value="${x}"${String(f.n_item) === String(x) ? ' selected' : ''}>Ítem ${x}</option>`).join('')}
            </select>
          </div>
          <div class="campo">
            <label class="lbl" for="fd-${f.n_foto}">Descripción</label>
            <input id="fd-${f.n_foto}" type="text" maxlength="200" data-foto="${f.n_foto}|descripcion" value="${esc(f.descripcion)}" placeholder="Descripción corta">
          </div>
        </div>
      </div>`).join('');
    return `
      <div class="tarjeta">
        <p class="ayuda" style="margin-bottom:12px">Máximo ${max} fotografías · <b>${n}/${max}</b></p>
        <label class="btn btn-primario btn-bloque${lleno ? ' deshabilitado' : ''}" aria-disabled="${lleno}">
          ${ICON.camara} ${lleno ? 'Máximo de fotos alcanzado' : 'Agregar foto'}
          <input class="oculto-visual" type="file" accept="image/*" multiple data-subir="foto"${lleno ? ' disabled' : ''}>
        </label>
      </div>
      <div class="fotos-lista">${fotos || '<div class="tarjeta vacio">Sin fotografías. Son opcionales.</div>'}</div>`;
  }

  async function cargarMiniaturas(r) {
    for (const f of r.fotos) {
      if (!f.tiene_local) continue;
      const data = await DB.get('archivos', claveFoto(r.client_id, f.n_foto));
      const cont = document.getElementById('img-foto-' + f.n_foto);
      if (cont) cont.innerHTML = data ? `<img src="${data}" alt="Foto ${f.n_foto}">` : 'Imagen no disponible';
    }
  }

  async function agregarFotos(files) {
    const r = estado.actual;
    const max = maxFotos();
    const lista = Array.from(files || []);
    if (!lista.length) return;
    let agregadas = 0;
    toast('Procesando foto…');
    for (const file of lista) {
      if (r.fotos.length >= max) { toast(`Máximo ${max} fotografías`); break; }
      let data;
      try { data = await comprimirImagen(file, 1600, 0.7); }
      catch (e) { toast('No se pudo leer la imagen'); continue; }
      const usados = new Set(r.fotos.map((f) => f.n_foto));
      let slot = 1;
      while (usados.has(slot)) slot++;
      await DB.put('archivos', data, claveFoto(r.client_id, slot));
      const ahora = Date.now() + agregadas;
      r.fotos.push({ n_foto: slot, n_item: '', descripcion: '', rev: ahora, rev_img: ahora, tiene_local: true });
      agregadas++;
    }
    if (agregadas) {
      cambio({ soloArchivos: true });
      await guardarAhora();
      renderWizard({ mantenerScroll: true });
      toast(agregadas === 1 ? 'Foto agregada' : `${agregadas} fotos agregadas`);
    }
  }

  /** Redimensiona a máx. `lado` px y comprime a JPEG `calidad`. Respeta la orientación EXIF. */
  function comprimirImagen(file, lado, calidad) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * k));
          const h = Math.max(1, Math.round(img.naturalHeight * k));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(url);
          res(c.toDataURL('image/jpeg', calidad));
        } catch (e) { URL.revokeObjectURL(url); rej(e); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('imagen')); };
      img.src = url;
    });
  }

  // ---------- Paso 5: Cierre y firmas
  function paso5(r) {
    const t = totales(r);
    const d = r.datos;
    return `
      <div class="kpis">
        <div class="kpi si"><div class="kpi-num">${t.total_si}</div><div class="kpi-lbl">Ítems SÍ</div></div>
        <div class="kpi no"><div class="kpi-num">${t.total_no}</div><div class="kpi-lbl">Ítems NO</div></div>
        <div class="kpi na"><div class="kpi-num">${t.total_na}</div><div class="kpi-lbl">Ítems N/A</div></div>
        <div class="kpi pct"><div class="kpi-num">${t.cumplimiento_pct === '' ? '—' : String(t.cumplimiento_pct).replace('.', ',') + '%'}</div><div class="kpi-lbl">Cumplimiento</div></div>
      </div>
      <p class="ayuda">Cumplimiento = SÍ ÷ (SÍ + NO) × 100. Los ítems N/A no se consideran.</p>
      ${firmaHtml(r, 'visita', 'Responsable de la visita (Inspector)', r.responsable.nombre, r.responsable.rut)}
      ${firmaHtml(r, 'faena', 'Responsable de faena (Jefe de faena)', d.jefe_faena_nombre, d.jefe_faena_rut)}`;
  }

  function firmaHtml(r, tipo, titulo, nombre, rut) {
    const f = r.firmas[tipo];
    const key = 'firma_' + tipo;
    let caja;
    if (f && f.tiene_local) caja = `<div class="firma-box"><img id="img-firma-${tipo}" alt="Firma ${esc(nombre)}"></div>`;
    else if (f) caja = '<div class="firma-box"><div class="firma-servidor">Firma registrada en el servidor</div></div>';
    else caja = `<div class="firma-box"><div class="firma-guia"></div><span class="firma-ph" id="ph-${tipo}">Firme aquí con el dedo</span><canvas data-firma="${tipo}" aria-label="Recuadro de firma ${esc(titulo)}"></canvas></div>`;
    return `
      <div class="tarjeta${cls(key)}">
        <h3 class="tarjeta-titulo">${esc(titulo)}</h3>
        <div class="firma-datos"><b>${esc(nombre || '—')}</b><div>RUT: ${esc(rut || '—')}</div></div>
        ${caja}
        <div class="firma-pie">
          <span id="fecha-firma-${tipo}">${f ? 'Firmado: ' + esc(fmtFechaHora(f.fecha)) : 'Sin firma'}</span>
          <button type="button" class="btn btn-sec btn-sm" data-accion="firma-limpiar" data-tipo="${tipo}">${f ? 'Firmar de nuevo' : 'Limpiar'}</button>
        </div>
        ${err(key)}
      </div>`;
  }

  async function iniciarFirmas(r) {
    for (const tipo of ['visita', 'faena']) {
      const f = r.firmas[tipo];
      if (f && f.tiene_local) {
        const data = await DB.get('archivos', claveFirma(r.client_id, tipo));
        const img = document.getElementById('img-firma-' + tipo);
        if (img && data) img.src = data;
      }
    }
    document.querySelectorAll('canvas[data-firma]').forEach((c) => padFirma(c, c.dataset.firma));
  }

  function padFirma(canvas, tipo) {
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111'; ctx.fillStyle = '#111';
    let dibujando = false, ult = null, tGuardar = null, hayTrazo = false;
    const pt = (e) => { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const ph = document.getElementById('ph-' + tipo);

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      dibujando = true; ult = pt(e); hayTrazo = true;
      ctx.beginPath(); ctx.arc(ult.x, ult.y, 1.3, 0, Math.PI * 2); ctx.fill();
      if (ph) ph.style.display = 'none';
      clearTimeout(tGuardar);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dibujando) return;
      e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (evs.length ? evs : [e])) {
        const p = pt(ev);
        ctx.beginPath(); ctx.moveTo(ult.x, ult.y);
        ctx.quadraticCurveTo(ult.x, ult.y, (ult.x + p.x) / 2, (ult.y + p.y) / 2);
        ctx.lineTo(p.x, p.y); ctx.stroke();
        ult = p;
      }
    });
    const fin = () => {
      if (!dibujando) return;
      dibujando = false;
      clearTimeout(tGuardar);
      tGuardar = setTimeout(() => { if (hayTrazo) guardarFirma(canvas, tipo); }, 350);
    };
    canvas.addEventListener('pointerup', fin);
    canvas.addEventListener('pointercancel', fin);
    canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    canvas._limpiar = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); hayTrazo = false; if (ph) ph.style.display = ''; };
  }

  /** Recorta la firma al área dibujada (con margen) y la guarda como PNG. */
  async function guardarFirma(canvas, tipo) {
    const r = estado.actual;
    if (!r) return;
    const w = canvas.width, h = canvas.height;
    const px = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (px[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    if (x1 < 0) return;
    const m = 12;
    x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
    const out = document.createElement('canvas');
    out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
    out.getContext('2d').drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    const data = out.toDataURL('image/png');
    await DB.put('archivos', data, claveFirma(r.client_id, tipo));
    const ahora = new Date();
    r.firmas[tipo] = { fecha: ahora.toISOString(), rev: ahora.getTime(), tiene_local: true };
    const lbl = document.getElementById('fecha-firma-' + tipo);
    if (lbl) lbl.textContent = 'Firmado: ' + fmtFechaHora(ahora);
    const card = canvas.closest('.tarjeta');
    if (card) { card.classList.remove('error'); const e = card.querySelector('.msg-error'); if (e) e.remove(); }
    cambio({ soloArchivos: true });
  }

  // ---------- Datos sin completar (solo aviso: ningún campo es obligatorio)
  function sinCompletar(r) {
    const d = r.datos;
    const out = [];
    if (!String(d.zona || '').trim()) out.push('Zona / Delegación');
    if (!String(d.faena_actividad || '').trim()) out.push('Faena y/o actividad');
    if (!String(d.localizacion || '').trim()) out.push('Localización');
    if (!d.jefe_faena_nombre) out.push('Jefe de faena');
    const sinResp = (estado.cat.items || []).filter((i) => !r.respuestas[i.n_item]).length;
    if (sinResp) out.push(`${sinResp} ítem${sinResp > 1 ? 's' : ''} sin responder`);
    const hs = asegurarHallazgos(r);
    const noSinHz = itemsNo(r).filter((i) => !hs.some((h) => h.n_item === i.n_item)).length;
    if (noSinHz) out.push(`${noSinHz} ítem${noSinHz > 1 ? 's' : ''} NO sin hallazgo`);
    const hallazgos = hs.filter((h) => !hallazgoVacio(h) &&
      ['hallazgo', 'accion_correctiva', 'responsable', 'plazo'].some((k) => !String(h[k] || '').trim())).length;
    if (hallazgos) out.push(`${hallazgos} hallazgo${hallazgos > 1 ? 's' : ''} incompleto${hallazgos > 1 ? 's' : ''}`);
    if (!r.firmas.visita) out.push('Firma del responsable de la visita');
    if (!r.firmas.faena) out.push('Firma del jefe de faena');
    return out;
  }

  // ---------- Guardado local
  let tGuardarLocal = null, tSync = null;
  function cambio(o) {
    const r = estado.actual;
    if (!r) return;
    if (!(o && o.soloArchivos)) r.rev++;
    r.actualizado_en = new Date().toISOString();
    clearTimeout(tGuardarLocal);
    tGuardarLocal = setTimeout(guardarAhora, 400);
    programarSync(5000);
  }
  function guardarAhora() {
    clearTimeout(tGuardarLocal);
    tGuardarLocal = null;
    if (!estado.actual) return Promise.resolve();
    return DB.put('ids', estado.actual).catch(() => toast('No se pudo guardar en el teléfono'));
  }
  function programarSync(ms) {
    clearTimeout(tSync);
    tSync = setTimeout(sincronizar, ms || 3000);
  }

  // ---------- Finalizar
  async function finalizar(btn) {
    const r = estado.actual;
    const faltan = sinCompletar(r);
    const aviso = faltan.length ? `\n\nQuedará sin completar:\n• ${faltan.join('\n• ')}` : '';
    if (!confirm(`¿Finalizar la IDS?${aviso}`)) return;
    btn.disabled = true;
    r.finalizar_solicitado = true;
    r.error = '';
    r.actualizado_en = new Date().toISOString();
    await guardarAhora();
    const cid = r.client_id;
    estado.actual = null;
    registrarSyncFondo();
    toast(navigator.onLine ? 'Enviando IDS…' : 'Sin conexión: la IDS se enviará al recuperar señal', 4000);
    location.hash = `#/detalle/${cid}`;
    sincronizar();
  }

  // ==========================================================================
  // DETALLE
  // ==========================================================================
  const clavePdf = (cid) => `${cid}:pdf`;
  const detalleCache = new Map();          // client_id → respuesta de ids_obtener (solo en memoria)
  const pdfMem = { cid: null, nombre: '', buf: null, cargando: false, error: '', finalizada: false, pendiente: false };
  const puedeCompartirArchivos = (() => {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] })); } catch (e) { return false; }
  })();

  async function vistaDetalle(cid) {
    const r = await DB.get('ids', cid);
    const sv = estado.listaServidor.find((x) => x.client_id === cid);
    const det = detalleCache.get(cid);
    if (!r && !sv && !det) { toast('IDS no encontrada'); location.hash = '#/inicio'; return; }
    const s = r ? await DB.get('sync', cid) : null;
    const di = det ? det.ids : null;
    const finalizada = (r && r.estado === 'FINALIZADA') || (!r && (di || sv).estado === 'FINALIZADA');
    const pendiente = !!(r && r.finalizar_solicitado);
    const t = di || (r ? (r.estado === 'FINALIZADA' && r.resumen ? r.resumen : totales(r)) : sv);
    const id = (di && di.id_ids) || (r && r.id_ids) || (sv && sv.id_ids) || '';
    const esAdmin = estado.usuario && estado.usuario.rol === 'admin';

    // PDF: se conserva en memoria mientras se navega la misma IDS; en el teléfono queda en IndexedDB
    if (pdfMem.cid !== cid) {
      Object.assign(pdfMem, { cid, nombre: '', buf: null, cargando: false, error: '' });
      const c = await DB.get('archivos', clavePdf(cid));
      if (c && c.buf) { pdfMem.nombre = c.nombre; pdfMem.buf = c.buf; }
    }
    pdfMem.finalizada = finalizada; pdfMem.pendiente = pendiente;

    // Datos a mostrar: servidor (completo) > teléfono > resumen de la lista
    const d = di ? {
      fecha_hora: di.fecha_hora, zona: di.zona, area: di.area, mandante: di.mandante, n_oo_permiso: di.n_oo_permiso,
      empresa_inspeccionada: di.empresa_inspeccionada, faena_actividad: di.faena_actividad, localizacion: di.localizacion,
      jefe: [di.jefe_faena_nombre, di.jefe_faena_rut].filter(Boolean).join(' · '),
      responsable: [di.responsable_visita_nombre, di.responsable_visita_rut].filter(Boolean).join(' · '),
      colaboradores: String(di.colaboradores || ''), observaciones: di.observaciones || ''
    } : r ? {
      fecha_hora: r.datos.fecha_hora, zona: r.datos.zona, area: r.datos.area, mandante: r.datos.mandante, n_oo_permiso: r.datos.n_oo_permiso,
      empresa_inspeccionada: r.datos.empresa_inspeccionada, faena_actividad: r.datos.faena_actividad, localizacion: r.datos.localizacion,
      jefe: [r.datos.jefe_faena_nombre, r.datos.jefe_faena_rut].filter(Boolean).join(' · '),
      responsable: r.responsable ? [r.responsable.nombre, r.responsable.rut].filter(Boolean).join(' · ') : '',
      colaboradores: (r.datos.colaboradores || []).map((c) => c.nombre).join(', '), observaciones: r.datos.observaciones || ''
    } : {
      fecha_hora: sv.fecha_hora, zona: sv.zona, area: sv.area, mandante: sv.mandante, faena_actividad: sv.faena_actividad,
      responsable: sv.responsable_visita_nombre
    };
    const textoItem = (n) => {
      if (det) { const x = det.respuestas.find((y) => Number(y.n_item) === n); if (x) return x.item; }
      const it = estado.cat && estado.cat.items ? estado.cat.items.find((y) => Number(y.n_item) === n) : null;
      return it ? it.item : '';
    };
    const numItem = (v) => (v === '' || v === null || v === undefined ? '' : Number(v));
    const acciones = det
      ? det.acciones.map((a) => ({ n: numItem(a.n_item), hallazgo: a.hallazgo, accion: a.accion_correctiva, responsable: a.responsable, plazo: a.plazo }))
      : r ? asegurarHallazgos(r).filter((h) => !hallazgoVacio(h)).map((h) => ({ n: numItem(h.n_item), hallazgo: h.hallazgo, accion: h.accion_correctiva, responsable: h.responsable, plazo: h.plazo }))
        : null;
    const nFotos = det ? det.fotos.length : r ? r.fotos.length : null;

    let aviso = '';
    if (pendiente) {
      aviso = `<div class="aviso warn">Finalizada en el teléfono · pendiente de envío. Se enviará automáticamente cuando haya señal.</div>`;
    } else if (r && r.error) {
      aviso = `<div class="aviso err">No se pudo finalizar: ${esc(r.error)}<br><button class="btn btn-sec btn-sm" style="margin-top:10px" data-accion="ir" data-destino="#/ids/${esc(cid)}">Corregir</button></div>`;
    } else if (!finalizada) {
      aviso = `<div class="aviso warn">Borrador: aún no se finaliza.<br><button class="btn btn-sec btn-sm" style="margin-top:10px" data-accion="ir" data-destino="#/ids/${esc(cid)}">Continuar</button></div>`;
    }
    if (s && s.error && !(r && r.error)) aviso += `<div class="aviso err">${esc(s.error)}</div>`;
    const fila = (k, v) => (v ? `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>` : '');
    const pct = t.cumplimiento_pct === '' || t.cumplimiento_pct === undefined || t.cumplimiento_pct === null ? '—' : String(t.cumplimiento_pct).replace('.', ',') + '%';
    shell({
      titulo: id || 'IDS',
      sub: finalizada ? 'Finalizada' : (pendiente ? 'Pendiente de envío' : 'Borrador'),
      volver: '#/inicio',
      cuerpo: `
        ${aviso}
        ${finalizada || pendiente ? `<div class="tarjeta pdf-card"><h2 class="tarjeta-titulo">Informe PDF</h2><div id="pdf-zona">${htmlPdf()}</div></div>` : ''}
        ${finalizada && !pendiente ? `<button class="btn btn-sec btn-bloque" style="margin-bottom:14px" data-accion="reabrir" data-cid="${esc(cid)}">${ICON.editar} Editar IDS</button>` : ''}
        <div class="kpis">
          <div class="kpi si"><div class="kpi-num">${esc(t.total_si)}</div><div class="kpi-lbl">Ítems SÍ</div></div>
          <div class="kpi no"><div class="kpi-num">${esc(t.total_no)}</div><div class="kpi-lbl">Ítems NO</div></div>
          <div class="kpi na"><div class="kpi-num">${esc(t.total_na)}</div><div class="kpi-lbl">Ítems N/A</div></div>
          <div class="kpi pct"><div class="kpi-num">${pct}</div><div class="kpi-lbl">Cumplimiento</div></div>
        </div>
        <h2 class="h-seccion">Datos generales</h2>
        <div class="tarjeta">
          <dl class="dl">
            ${fila('Fecha y hora', fmtFechaHora(d.fecha_hora))}
            ${fila('Zona / Delegación', d.zona)}
            ${fila('Empresa inspeccionada', d.empresa_inspeccionada)}
            ${fila('Área', d.area)}
            ${fila('Mandante', d.mandante)}
            ${fila('N° OO / Permiso', d.n_oo_permiso)}
            ${fila('Faena y/o actividad', d.faena_actividad)}
            ${fila('Localización', d.localizacion)}
            ${fila('Jefe de faena', d.jefe)}
            ${fila('Responsable de la visita', d.responsable)}
            ${fila('Colaboradores', d.colaboradores)}
          </dl>
        </div>
        ${acciones ? `
          <h2 class="h-seccion">Hallazgos y acciones (${acciones.length})</h2>
          ${acciones.length ? acciones.map((a) => `
            <div class="tarjeta hallazgo">
              <p class="item-txt">${a.n === '' ? '<b>Hallazgo general</b> (sin ítem)' : `<b>${a.n}.</b> ${esc(textoItem(a.n))}`}</p>
              <dl class="dl">
                ${fila('Hallazgo / desviación', a.hallazgo)}
                ${fila('Acción correctiva', a.accion)}
                ${fila('Responsable', a.responsable)}
                ${fila('Plazo', fmtFecha(a.plazo))}
              </dl>
            </div>`).join('') : '<div class="tarjeta vacio">Sin hallazgos registrados.</div>'}` : ''}
        ${d.observaciones ? `<h2 class="h-seccion">Observaciones</h2><div class="tarjeta texto-largo">${esc(d.observaciones)}</div>` : ''}
        ${nFotos !== null ? `<p class="ayuda" style="margin-top:14px">${nFotos === 1 ? '1 fotografía' : nFotos + ' fotografías'} · firmas en el PDF.</p>` : ''}
        ${esAdmin && finalizada ? `
          <h2 class="h-seccion">Administrador</h2>
          <div class="tarjeta botones-col">
            <button class="btn btn-sec btn-bloque" data-accion="pdf-regenerar" data-cid="${esc(cid)}">Regenerar PDF</button>
          </div>` : ''}`
    });

    if (finalizada && navigator.onLine) {
      if (!pdfMem.buf && !pdfMem.cargando && !pdfMem.error) prepararPdf(cid, false);
      if (!det) cargarDetalle(cid);
    }
  }

  function fmtFecha(v) {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : String(v || '');
  }

  async function cargarDetalle(cid) {
    try {
      const d = await api('ids_obtener', { client_id: cid });
      detalleCache.set(cid, d);
      if (location.hash === `#/detalle/${cid}`) vistaDetalle(cid);
    } catch (e) { /* se muestra lo que hay en el teléfono */ }
  }

  function htmlPdf() {
    if (!pdfMem.finalizada) {
      return '<p class="ayuda" style="margin:0">El PDF se generará cuando la IDS llegue al servidor.</p>';
    }
    if (pdfMem.cargando) {
      return '<button class="btn btn-sec btn-bloque" disabled>Preparando PDF…</button><p class="ayuda" style="margin:10px 2px 0">Puede tardar unos segundos.</p>';
    }
    if (pdfMem.buf) {
      const kb = Math.max(1, Math.round(pdfMem.buf.byteLength / 1024));
      return `
        <div class="botones-col">
          ${puedeCompartirArchivos ? '<button class="btn btn-primario btn-bloque" data-accion="pdf-compartir">Compartir PDF</button>' : ''}
          <button class="btn ${puedeCompartirArchivos ? 'btn-sec' : 'btn-primario'} btn-bloque" data-accion="pdf-abrir">Descargar / abrir PDF</button>
        </div>
        <p class="ayuda" style="margin:10px 2px 0">${esc(pdfMem.nombre)} · ${kb} KB · disponible sin conexión</p>`;
    }
    if (pdfMem.error) {
      return `<div class="aviso err" style="margin-bottom:10px">${esc(pdfMem.error)}</div>
        <button class="btn btn-sec btn-bloque" data-accion="pdf-obtener">Reintentar</button>`;
    }
    return navigator.onLine
      ? '<button class="btn btn-primario btn-bloque" data-accion="pdf-obtener">Obtener PDF</button>'
      : '<p class="ayuda" style="margin:0">Sin conexión: el PDF se descargará al recuperar señal.</p>';
  }

  function pintarPdf(cid) {
    const z = document.getElementById('pdf-zona');
    if (z && pdfMem.cid === cid && location.hash === `#/detalle/${cid}`) z.innerHTML = htmlPdf();
  }

  async function prepararPdf(cid, regenerar) {
    if (pdfMem.cid !== cid || pdfMem.cargando) return;
    pdfMem.cargando = true; pdfMem.error = '';
    pintarPdf(cid);
    try {
      const r = await api('ids_pdf', { client_id: cid, regenerar: !!regenerar }, { timeout: 120000 });
      const bin = atob(r.base64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      await DB.put('archivos', { nombre: r.nombre, buf: u8.buffer, fecha: Date.now() }, clavePdf(cid));
      if (pdfMem.cid === cid) { pdfMem.buf = u8.buffer; pdfMem.nombre = r.nombre; }
      if (regenerar) toast('PDF regenerado');
    } catch (e) {
      if (pdfMem.cid === cid) pdfMem.error = e.code === 'RED' ? 'Sin conexión: no se pudo descargar el PDF.' : 'No se pudo obtener el PDF: ' + e.message;
    } finally {
      if (pdfMem.cid === cid) { pdfMem.cargando = false; pintarPdf(cid); }
    }
  }

  /** Descarga (Android/PC) o vista previa (iPhone) del PDF guardado en memoria. Síncrono: conserva el gesto del usuario. */
  function abrirPdf() {
    if (!pdfMem.buf) return;
    const url = URL.createObjectURL(new Blob([pdfMem.buf], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url; a.download = pdfMem.nombre || 'IDS.pdf'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function compartirPdf() {
    if (!pdfMem.buf) return;
    const file = new File([pdfMem.buf], pdfMem.nombre || 'IDS.pdf', { type: 'application/pdf' });
    navigator.share({ files: [file], title: pdfMem.nombre.replace(/\.pdf$/i, '') })
      .catch((e) => { if (e && e.name !== 'AbortError') { toast('No se pudo compartir. Usa "Descargar / abrir PDF".'); } });
  }

  async function reabrirIds(cid) {
    if (!navigator.onLine) { toast('Editar una IDS finalizada requiere conexión'); return; }
    const resp = prompt('Editar IDS\n\nLa IDS vuelve a borrador. Al finalizarla de nuevo conserva su N° y se genera un PDF nuevo.\n\nMotivo del cambio (opcional):', '');
    if (resp === null) return; // canceló
    const motivo = resp.trim();
    try {
      await api('ids_reabrir', { client_id: cid, motivo });
      await olvidarLocal(cid);
      const sv = estado.listaServidor.find((x) => x.client_id === cid);
      if (sv) { sv.estado = 'BORRADOR'; sv.pdf_url = ''; await DB.put('kv', estado.listaServidor, 'lista_servidor'); }
      toast('IDS lista para editar');
      location.hash = `#/ids/${cid}`;
    } catch (e) { toast(e.message, 5000); }
  }

  /** Borra la copia local (IDS, cola, imágenes y PDF) para volver a descargarla del servidor. */
  async function olvidarLocal(cid) {
    const r = await DB.get('ids', cid);
    if (r) {
      for (const f of r.fotos || []) await DB.del('archivos', claveFoto(cid, f.n_foto));
      for (const t of ['visita', 'faena']) await DB.del('archivos', claveFirma(cid, t));
    }
    await DB.del('ids', cid);
    await DB.del('sync', cid);
    await DB.del('archivos', clavePdf(cid));
    detalleCache.delete(cid);
    if (pdfMem.cid === cid) pdfMem.cid = null;
    if (estado.actual && estado.actual.client_id === cid) estado.actual = null;
  }

  // ==========================================================================
  // ADMINISTRACIÓN (solo admin, requiere conexión)
  // ==========================================================================
  const ADM_TABS = [['usuarios', 'Usuarios'], ['trabajadores', 'Trabajadores'], ['listas', 'Listas']];
  const LISTAS_NOMBRE = { ZONA: 'Zonas / Delegaciones', AREA: 'Áreas', MANDANTE: 'Mandantes', EMPRESA: 'Empresas' };
  const adm = { usuarios: null, trabajadores: null, parametros: null, listas: null, q: '', cargando: false, error: '' };

  async function vistaAdmin(tab) {
    if (!estado.usuario || estado.usuario.rol !== 'admin') { location.hash = '#/inicio'; return; }
    if (!ADM_TABS.some((x) => x[0] === tab)) { history.replaceState(null, '', '#/admin/usuarios'); tab = 'usuarios'; }
    const tabs = `<div class="tabs" role="tablist">${ADM_TABS.map(([k, n]) =>
      `<button role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}" data-accion="ir" data-destino="#/admin/${k}">${n}</button>`).join('')}</div>`;
    shell({ titulo: 'Administración', sub: 'Usuarios, trabajadores y listas', volver: '#/inicio', cabeceraExtra: tabs, cuerpo: '<div id="adm-cuerpo"></div>' });
    pintarAdmin(tab);
    const k = tab === 'listas' ? 'parametros' : tab;
    if (!adm[k]) await cargarAdmin(tab);
  }

  async function cargarAdmin(tab) {
    if (!navigator.onLine) { adm.error = 'Administración requiere conexión.'; pintarAdmin(tab); return; }
    adm.cargando = true; adm.error = ''; pintarAdmin(tab);
    try {
      if (tab === 'usuarios') adm.usuarios = (await api('usuarios_listar')).usuarios;
      else if (tab === 'trabajadores') adm.trabajadores = (await api('trabajadores_listar')).trabajadores;
      else { const r = await api('parametros_listar'); adm.parametros = r.parametros; adm.listas = r.listas; }
    } catch (e) { adm.error = e.code === 'RED' ? 'Sin conexión: Administración requiere señal.' : e.message; }
    adm.cargando = false;
    pintarAdmin(tab);
  }

  function tabActual() { const h = location.hash.split('/'); return h[1] === 'admin' ? h[2] : ''; }

  const activoTxt = (v) => (v === true || /^(true|verdadero|si|sí|1)$/i.test(String(v)));

  function pintarAdmin(tab) {
    const c = document.getElementById('adm-cuerpo');
    if (!c || tabActual() !== tab) return;
    const k = tab === 'listas' ? 'parametros' : tab;
    let html = adm.error ? `<div class="aviso err">${esc(adm.error)} <button class="btn btn-sec btn-sm" style="margin-top:8px" data-accion="adm-recargar" data-tab="${tab}">Reintentar</button></div>` : '';
    if (adm.cargando && !adm[k]) { c.innerHTML = html + '<div class="cargando">Cargando…</div>'; return; }
    if (!adm[k]) { c.innerHTML = html; return; }

    if (tab === 'usuarios') {
      const lista = adm.usuarios.slice().sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
      html += `<button class="btn btn-primario btn-bloque" data-accion="adm-usuario" data-u="">${ICON.mas} Nuevo usuario</button>
        <p class="ayuda" style="margin-top:12px">Toca un usuario para editarlo o cambiar su PIN.</p>
        <div class="adm-lista">${lista.map((u) => `
          <button class="adm-fila${activoTxt(u.activo) ? '' : ' inactivo'}" data-accion="adm-usuario" data-u="${esc(u.usuario)}">
            <span class="adm-txt"><b>${esc(u.nombre)}</b><small>${esc(u.usuario)} · RUT ${esc(u.rut)}</small></span>
            <span class="chip ${u.rol === 'admin' ? 'final' : 'borrador'}">${u.rol === 'admin' ? 'Admin' : 'Inspector'}</span>
            ${activoTxt(u.activo) ? '' : '<span class="chip error">Inactivo</span>'}
          </button>`).join('')}</div>`;
    } else if (tab === 'trabajadores') {
      const q = norm(adm.q).split(/\s+/).filter(Boolean);
      const qr = limpiarRut(adm.q);
      const todos = adm.trabajadores;
      const filtrados = todos.filter((t) => {
        const base = norm(`${t.cod} ${t.nombre} ${t.apellido} ${t.rut} ${t.cargo}`);
        return q.every((w) => base.includes(w)) || (qr.length > 3 && limpiarRut(t.rut).includes(qr));
      });
      const activos = todos.filter((t) => activoTxt(t.activo)).length;
      html += `
        <div class="botones-col">
          <button class="btn btn-oscuro btn-bloque" data-accion="adm-importar">Importar desde Asistencia 2026</button>
          <button class="btn btn-sec btn-bloque" data-accion="adm-trabajador" data-cod="">${ICON.mas} Nuevo trabajador</button>
        </div>
        <p class="ayuda" style="margin-top:12px">${todos.length} trabajadores · ${activos} activos. Solo los activos aparecen en el selector de la IDS.</p>
        <div class="campo"><input type="search" data-adm-buscar="1" value="${esc(adm.q)}" placeholder="Buscar por nombre, código o RUT" aria-label="Buscar trabajador" autocomplete="off"></div>
        <div class="adm-lista" id="adm-trab">${filasTrabajadores(filtrados)}</div>`;
    } else {
      const listas = adm.listas || Object.keys(LISTAS_NOMBRE);
      html += `<p class="ayuda">Valores de los selectores de la IDS. Desactivar un valor lo oculta en IDS nuevas sin afectar las ya registradas.</p>` +
        listas.map((l) => {
          const vals = adm.parametros.filter((p) => p.lista === l).sort((a, b) => String(a.valor).localeCompare(String(b.valor)));
          return `<div class="tarjeta">
            <h2 class="tarjeta-titulo">${esc(LISTAS_NOMBRE[l] || l)} <small class="cuenta">${vals.length}</small></h2>
            ${vals.length ? `<div class="adm-lista compacta">${vals.map((p) => `
              <button class="adm-fila${activoTxt(p.activo) ? '' : ' inactivo'}" data-accion="adm-param" data-lista="${esc(l)}" data-valor="${esc(p.valor)}">
                <span class="adm-txt"><b>${esc(p.valor)}</b></span>${activoTxt(p.activo) ? '' : '<span class="chip error">Inactivo</span>'}
              </button>`).join('')}</div>` : '<p class="ayuda" style="margin:0 0 12px">Sin valores: en la IDS se escribe a mano.</p>'}
            <button class="btn btn-sec btn-sm" data-accion="adm-param" data-lista="${esc(l)}" data-valor="">${ICON.mas} Agregar</button>
          </div>`;
        }).join('');
    }
    c.innerHTML = html;
  }

  function filasTrabajadores(lista) {
    if (!lista.length) return '<div class="vacio">Sin resultados</div>';
    const max = 200;
    return lista.slice(0, max).map((t) => `
      <button class="adm-fila${activoTxt(t.activo) ? '' : ' inactivo'}" data-accion="adm-trabajador" data-cod="${esc(t.cod)}">
        <span class="adm-txt"><b>${esc(t.cod)}. ${esc([t.nombre, t.apellido].filter(Boolean).join(' '))}</b><small>RUT ${esc(t.rut)}${t.cargo ? ' · ' + esc(t.cargo) : ''}</small></span>
        ${activoTxt(t.activo) ? '' : '<span class="chip error">Inactivo</span>'}
      </button>`).join('') + (lista.length > max ? `<p class="ayuda" style="text-align:center">Mostrando ${max} de ${lista.length}. Usa el buscador.</p>` : '');
  }

  /** Formulario genérico en hoja inferior. campos: [{k, label, tipo, valor, opciones, soloLectura, ayuda, req}] */
  function abrirFormulario(o) {
    const campo = (c) => {
      const id = `fm-${c.k}`;
      if (c.tipo === 'check') {
        return `<label class="check-fila"><input type="checkbox" id="${id}" ${c.valor ? 'checked' : ''}> <span>${esc(c.label)}</span></label>`;
      }
      const lbl = `<label class="lbl" for="${id}">${esc(c.label)}${c.req ? ' <span class="req">*</span>' : ''}</label>`;
      const ayuda = c.ayuda ? `<p class="ayuda" style="margin:6px 2px 0">${esc(c.ayuda)}</p>` : '';
      if (c.tipo === 'select') {
        return `<div class="campo">${lbl}<select id="${id}">${c.opciones.map(([v, n]) => `<option value="${esc(v)}"${v === c.valor ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>${ayuda}</div>`;
      }
      const extra = c.tipo === 'pin' ? ' inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password"' : ' autocomplete="off"';
      return `<div class="campo">${lbl}<input id="${id}" type="${c.tipo === 'pin' ? 'password' : 'text'}" value="${esc(c.valor || '')}"${c.soloLectura ? ' readonly class="solo-lectura"' : ''}${extra} autocapitalize="${c.k === 'usuario' ? 'none' : 'sentences'}">${ayuda}</div>`;
    };
    $modal.innerHTML = `
      <div class="modal-fondo" data-cerrar="1">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(o.titulo)}">
          <div class="sheet-head"><h2>${esc(o.titulo)}</h2><button class="btn-icon" data-cerrar="1" aria-label="Cerrar">${ICON.x}</button></div>
          <form class="sheet-body" style="padding:16px" novalidate>
            ${o.campos.map(campo).join('')}
            <p class="msg-error" id="fm-err" role="alert"></p>
            <button class="btn btn-primario btn-bloque" type="submit" style="margin-top:8px">Guardar</button>
          </form>
        </div>
      </div>`;
    const fondo = $modal.firstElementChild;
    fondo.addEventListener('click', (e) => { if (e.target === fondo || e.target.closest('.btn-icon[data-cerrar]')) cerrarModal(); });
    o.campos.filter((c) => c.k === 'rut').forEach((c) => {
      const el = document.getElementById(`fm-${c.k}`);
      el.addEventListener('blur', () => { if (el.value) el.value = fmtRut(el.value); });
    });
    const form = fondo.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const vals = {};
      o.campos.forEach((c) => { const el = document.getElementById(`fm-${c.k}`); vals[c.k] = c.tipo === 'check' ? el.checked : el.value.trim(); });
      const em = document.getElementById('fm-err');
      const btn = form.querySelector('button[type=submit]');
      const falta = o.campos.find((c) => c.req && !vals[c.k]);
      if (falta) { em.textContent = `Completa: ${falta.label}`; return; }
      if (vals.rut !== undefined && vals.rut && !rutValido(vals.rut)) { em.textContent = 'RUT inválido: revisa el dígito verificador'; return; }
      em.textContent = ''; btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        await o.guardar(vals);
        cerrarModal();
      } catch (x) {
        em.textContent = x.code === 'RED' ? 'Sin conexión. Intenta de nuevo con señal.' : x.message;
        btn.disabled = false; btn.textContent = 'Guardar';
      }
    });
    const primero = form.querySelector('input:not([readonly]):not([type=checkbox])');
    if (primero && window.matchMedia('(min-width: 700px)').matches) primero.focus();
  }

  function editarUsuario(usuario) {
    const u = usuario ? adm.usuarios.find((x) => x.usuario === usuario) : null;
    abrirFormulario({
      titulo: u ? 'Editar usuario' : 'Nuevo usuario',
      campos: [
        { k: 'usuario', label: 'Usuario (para ingresar)', valor: u ? u.usuario : '', soloLectura: !!u, req: true, ayuda: u ? '' : 'Sin espacios, ej. jperez' },
        { k: 'nombre', label: 'Nombre y apellido', valor: u ? u.nombre : '', req: true },
        { k: 'rut', label: 'RUT', valor: u ? u.rut : '', req: true },
        { k: 'email', label: 'Correo (opcional)', valor: u ? u.email : '' },
        { k: 'rol', label: 'Rol', tipo: 'select', valor: u ? u.rol : 'inspector', opciones: [['inspector', 'Inspector'], ['admin', 'Administrador']] },
        { k: 'pin', label: u ? 'Nuevo PIN (opcional)' : 'PIN', tipo: 'pin', valor: '', req: !u, ayuda: u ? 'Déjalo en blanco para mantener el PIN actual. 4 a 6 dígitos.' : '4 a 6 dígitos. Entrégalo al usuario en persona.' },
        { k: 'activo', label: 'Usuario activo (puede ingresar)', tipo: 'check', valor: u ? activoTxt(u.activo) : true }
      ],
      guardar: async (v) => {
        if (v.pin && !/^\d{4,6}$/.test(v.pin)) throw new ApiError('El PIN debe tener de 4 a 6 dígitos', 'VALIDACION');
        const r = await api('usuario_guardar', { usuario: v.usuario.toLowerCase(), nombre: v.nombre, rut: v.rut, email: v.email, rol: v.rol, activo: v.activo, pin: v.pin || undefined });
        const i = adm.usuarios.findIndex((x) => x.usuario === r.usuario.usuario);
        if (i >= 0) adm.usuarios[i] = r.usuario; else adm.usuarios.push(r.usuario);
        toast(u ? 'Usuario actualizado' : 'Usuario creado');
        pintarAdmin('usuarios');
      }
    });
  }

  function editarTrabajador(cod) {
    const t = cod ? adm.trabajadores.find((x) => String(x.cod) === cod) : null;
    abrirFormulario({
      titulo: t ? 'Editar trabajador' : 'Nuevo trabajador',
      campos: [
        { k: 'cod', label: 'Código (COD)', valor: t ? t.cod : '', soloLectura: !!t, req: true },
        { k: 'nombre', label: 'Nombre', valor: t ? t.nombre : '', req: true },
        { k: 'apellido', label: 'Apellido', valor: t ? t.apellido : '' },
        { k: 'rut', label: 'RUT', valor: t ? t.rut : '', req: true },
        { k: 'cargo', label: 'Cargo', valor: t ? t.cargo : '' },
        { k: 'activo', label: 'Activo (aparece en el selector)', tipo: 'check', valor: t ? activoTxt(t.activo) : true }
      ],
      guardar: async (v) => {
        const r = await api('trabajador_guardar', v);
        const i = adm.trabajadores.findIndex((x) => String(x.cod) === String(r.trabajador.cod));
        if (i >= 0) adm.trabajadores[i] = r.trabajador; else adm.trabajadores.push(r.trabajador);
        toast(t ? 'Trabajador actualizado' : 'Trabajador agregado');
        pintarAdmin('trabajadores');
        refrescarCatalogos();
      }
    });
  }

  function editarParametro(lista, valor) {
    const p = valor ? adm.parametros.find((x) => x.lista === lista && x.valor === valor) : null;
    abrirFormulario({
      titulo: `${p ? 'Editar' : 'Agregar'} · ${LISTAS_NOMBRE[lista] || lista}`,
      campos: [
        { k: 'valor', label: 'Nombre', valor: p ? p.valor : '', req: true, ayuda: p ? 'Renombrar no cambia las IDS ya registradas.' : '' },
        { k: 'activo', label: 'Activo (aparece en la IDS)', tipo: 'check', valor: p ? activoTxt(p.activo) : true }
      ],
      guardar: async (v) => {
        const r = await api('parametro_guardar', { lista, valor: v.valor, valor_anterior: p ? p.valor : undefined, activo: v.activo });
        // si el valor ya existía, el servidor lo actualiza (no crea duplicado): reflejar lo mismo aquí
        const ex = p || adm.parametros.find((x) => x.lista === lista && x.valor === r.parametro.valor);
        if (ex) Object.assign(ex, r.parametro); else adm.parametros.push(r.parametro);
        toast('Lista actualizada');
        pintarAdmin('listas');
        refrescarCatalogos();
      }
    });
  }

  async function importarTrabajadoresAdmin(btn) {
    if (!navigator.onLine) { toast('Requiere conexión'); return; }
    if (!confirm('¿Importar trabajadores desde "2. Asistencia 2026" (pestaña INFO)?\n\nAgrega los nuevos, actualiza los existentes y desactiva los que ya no aparecen.')) return;
    btn.disabled = true; btn.textContent = 'Importando…';
    try {
      const r = await api('trabajadores_importar', {}, { timeout: 120000 });
      alert(`Importación lista\n\nLeídos: ${r.leidos}\nNuevos: ${r.nuevos}\nActualizados: ${r.actualizados}\nDesactivados: ${r.desactivados}` +
        (r.rut_invalidos ? `\nRUT con dígito inválido: ${r.rut_invalidos}` : '') + `\nTotal en la app: ${r.total}`);
      adm.trabajadores = (await api('trabajadores_listar')).trabajadores;
      refrescarCatalogos();
    } catch (e) { toast(e.message, 6000); }
    pintarAdmin('trabajadores');
  }

  // ==========================================================================
  // EVENTOS (delegados)
  // ==========================================================================
  const ACCIONES = {
    ir: (el) => { location.hash = el.dataset.destino; },
    menu: () => abrirMenu(),
    relogin: () => { location.hash = '#/login'; },
    'sync-ya': () => sincronizar(),
    nueva: () => nuevaIds(),
    'pdf-obtener': () => { pdfMem.error = ''; prepararPdf(pdfMem.cid, false); },
    'pdf-abrir': () => abrirPdf(),
    'pdf-compartir': () => compartirPdf(),
    'pdf-regenerar': (el) => {
      if (!confirm('¿Generar de nuevo el PDF de esta IDS? El archivo anterior se envía a la papelera de Drive.')) return;
      pdfMem.buf = null; pdfMem.error = '';
      DB.del('archivos', clavePdf(el.dataset.cid));
      prepararPdf(el.dataset.cid, true);
      window.scrollTo(0, 0);
    },
    reabrir: (el) => reabrirIds(el.dataset.cid),
    'adm-recargar': (el) => cargarAdmin(el.dataset.tab),
    'adm-usuario': (el) => editarUsuario(el.dataset.u),
    'adm-trabajador': (el) => editarTrabajador(el.dataset.cod),
    'adm-param': (el) => editarParametro(el.dataset.lista, el.dataset.valor),
    'adm-importar': (el) => importarTrabajadoresAdmin(el),
    'ir-paso': (el) => irPaso(Number(el.dataset.n)),
    atras: () => irPaso(estado.actual.paso - 1),
    siguiente: () => irPaso(estado.actual.paso + 1),
    finalizar: (el) => finalizar(el),
    'hallazgo-agregar': (el) => agregarHallazgo(el),
    'hallazgo-borrar': (el) => borrarHallazgo(el.dataset.id),
    resp: (el) => {
      const r = estado.actual;
      const n = Number(el.dataset.n);
      r.respuestas[n] = el.dataset.v;
      if (estado.errores._items) estado.errores._items = estado.errores._items.filter((x) => x !== n);
      refrescarItem(n);
      cambio();
    },
    'todo-si': (el) => {
      const r = estado.actual;
      const s = secciones().find((x) => String(x.n) === el.dataset.sec);
      if (!s) return;
      const otras = s.items.filter((i) => r.respuestas[i.n_item] && r.respuestas[i.n_item] !== 'SI').length;
      if (otras && !confirm(`Hay ${otras} ítem(s) marcados NO o N/A en esta sección. ¿Cambiarlos a SÍ?`)) return;
      s.items.forEach((i) => { r.respuestas[i.n_item] = 'SI'; refrescarItem(i.n_item); });
      if (estado.errores._items) estado.errores._items = estado.errores._items.filter((x) => !s.items.some((i) => i.n_item === x));
      cambio();
    },
    ubicacion: (el) => usarUbicacion(el),
    'elegir-jefe': () => elegirJefe(),
    'elegir-colabs': () => elegirColaboradores(),
    'quitar-colab': (el) => {
      estado.actual.datos.colaboradores.splice(Number(el.dataset.i), 1);
      cambio();
      renderWizard({ mantenerScroll: true });
    },
    'foto-borrar': async (el) => {
      const r = estado.actual;
      const n = Number(el.dataset.n);
      if (!confirm(`¿Eliminar la foto ${n}?`)) return;
      r.fotos = r.fotos.filter((f) => f.n_foto !== n);
      await DB.del('archivos', claveFoto(r.client_id, n));
      cambio({ soloArchivos: true });
      renderWizard({ mantenerScroll: true });
    },
    'firma-limpiar': async (el) => {
      const r = estado.actual;
      const tipo = el.dataset.tipo;
      if (r.firmas[tipo]) {
        if (!confirm('¿Borrar la firma y firmar de nuevo?')) return;
        r.firmas[tipo] = null;
        await DB.del('archivos', claveFirma(r.client_id, tipo));
        cambio({ soloArchivos: true });
        renderWizard({ mantenerScroll: true });
      } else {
        const c = document.querySelector(`canvas[data-firma="${tipo}"]`);
        if (c && c._limpiar) c._limpiar();
      }
    }
  };

  function alClick(e) {
    const el = e.target.closest('[data-accion]');
    if (!el || el.disabled) return;
    const fn = ACCIONES[el.dataset.accion];
    if (fn) { e.preventDefault(); fn(el, e); }
  }

  function alInput(e) {
    const el = e.target;
    if (el.dataset.admBuscar) {
      adm.q = el.value;
      const c = document.getElementById('adm-trab');
      if (c && adm.trabajadores) {
        const q = norm(adm.q).split(/\s+/).filter(Boolean);
        const qr = limpiarRut(adm.q);
        c.innerHTML = filasTrabajadores(adm.trabajadores.filter((t) => {
          const base = norm(`${t.cod} ${t.nombre} ${t.apellido} ${t.rut} ${t.cargo}`);
          return q.every((w) => base.includes(w)) || (qr.length > 3 && limpiarRut(t.rut).includes(qr));
        }));
      }
      return;
    }
    const r = estado.actual;
    if (!r) return;
    if (el.dataset.campo) {
      r.datos[el.dataset.campo] = el.value;
      limpiarError(el, el.dataset.campo);
      cambio();
    } else if (el.dataset.hz) {
      const [id, k] = el.dataset.hz.split('|');
      const h = asegurarHallazgos(r).find((x) => x.id === id);
      if (!h) return;
      if (k === 'n_item') {
        h.n_item = el.value ? Number(el.value) : '';
        cambio();
        renderWizard({ mantenerScroll: true }); // actualiza "ítems NO sin hallazgo" y el botón "Otro hallazgo…"
        return;
      }
      h[k] = el.value;
      cambio();
    } else if (el.dataset.foto) {
      const [n, k] = el.dataset.foto.split('|');
      const f = r.fotos.find((x) => x.n_foto === Number(n));
      if (f) { f[k] = k === 'n_item' ? (el.value ? Number(el.value) : '') : el.value; f.rev = Date.now(); cambio({ soloArchivos: true }); }
    }
  }

  function alCambio(e) {
    const el = e.target;
    if (el.dataset.subir === 'foto') { agregarFotos(el.files); el.value = ''; return; }
    if (el.tagName === 'SELECT' && el.dataset.campo && el.value === '__otra') {
      const v = (prompt('Escribe el valor:') || '').trim();
      estado.actual.datos[el.dataset.campo] = v;
      cambio();
      renderWizard({ mantenerScroll: true });
      return;
    }
    if (el.tagName === 'SELECT' || el.type === 'date' || el.type === 'datetime-local') alInput(e);
  }

  function limpiarError(el, key) {
    if (!estado.errores[key]) return;
    delete estado.errores[key];
    const c = el.closest('.campo');
    if (c) { c.classList.remove('error'); const m = c.querySelector('.msg-error'); if (m) m.remove(); }
  }

  // ---------- Helpers de campos
  function err(k) { return estado.errores[k] ? `<p class="msg-error">${esc(estado.errores[k])}</p>` : ''; }
  function cls(k) { return estado.errores[k] ? ' error' : ''; }
  const req = (r) => (r ? ' <span class="req">*</span>' : '');

  function campoInput(k, label, tipo, val, requerido) {
    return `<div class="campo${cls(k)}"><label class="lbl" for="f-${k}">${esc(label)}${req(requerido)}</label>
      <input id="f-${k}" type="${tipo}" data-campo="${k}" value="${esc(val)}"${tipo === 'text' ? ' autocomplete="off"' : ''}>${err(k)}</div>`;
  }
  function campoTexto(k, label, val, requerido) {
    return `<div class="campo${cls(k)}"><label class="lbl" for="f-${k}">${esc(label)}${req(requerido)}</label>
      <textarea id="f-${k}" data-campo="${k}" rows="2">${esc(val)}</textarea>${err(k)}</div>`;
  }
  /** Lista de PARAMETROS como select (con opción "Otra…"); si la lista está vacía, campo de texto. */
  function campoLista(k, label, opciones, val, requerido) {
    const ops = (opciones || []).slice();
    if (!ops.length) return campoInput(k, label, 'text', val, requerido);
    if (val && ops.indexOf(val) < 0) ops.unshift(val);
    return `<div class="campo${cls(k)}"><label class="lbl" for="f-${k}">${esc(label)}${req(requerido)}</label>
      <select id="f-${k}" data-campo="${k}">
        <option value=""${val ? '' : ' selected'}>Seleccionar…</option>
        ${ops.map((o) => `<option value="${esc(o)}"${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('')}
        <option value="__otra">Otra (escribir)…</option>
      </select>${err(k)}</div>`;
  }

  // ---------- Ubicación
  function usarUbicacion(btn) {
    if (!navigator.geolocation) { toast('Este equipo no permite obtener la ubicación'); return; }
    const r = estado.actual;
    btn.disabled = true;
    btn.innerHTML = `${ICON.pin} Buscando ubicación…`;
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const lat = Math.round(pos.coords.latitude * 1e6) / 1e6;
      const lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
      r.datos.lat = lat; r.datos.lng = lng;
      let dir = '';
      if (navigator.onLine) { try { dir = (await api('geo_inversa', { lat, lng }, { timeout: 10000 })).direccion || ''; } catch (e) { dir = ''; } }
      const coords = `Lat ${lat}, Lng ${lng}`;
      const nuevo = dir || coords;
      if (r.datos.localizacion && r.datos.localizacion.trim() && r.datos.localizacion !== nuevo &&
          !confirm(`¿Reemplazar la localización escrita por:\n\n${nuevo}?`)) {
        cambio(); if (estado.actual === r) renderWizard({ mantenerScroll: true });
        return;
      }
      r.datos.localizacion = nuevo;
      delete estado.errores.localizacion;
      cambio();
      if (estado.actual === r) renderWizard({ mantenerScroll: true });
      toast(dir ? 'Ubicación agregada · puedes editarla' : 'Sin dirección: se guardaron las coordenadas GPS');
    }, (e) => {
      const msg = e.code === 1 ? 'Permiso de ubicación denegado. Actívalo en Ajustes.' : 'No se pudo obtener la ubicación. Escríbela a mano.';
      toast(msg, 4500);
      if (estado.actual === r) renderWizard({ mantenerScroll: true });
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  }

  // ==========================================================================
  // SELECTOR DE TRABAJADORES (hoja inferior con buscador)
  // ==========================================================================
  function abrirSelector(o) {
    const lista = estado.cat.trabajadores || [];
    const sel = new Set(o.seleccion || []);
    $modal.innerHTML = `
      <div class="modal-fondo" data-cerrar="1">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(o.titulo)}">
          <div class="sheet-head">
            <h2>${esc(o.titulo)}</h2>
            ${o.multiple ? '<button class="btn btn-primario btn-sm" data-listo="1">Listo</button>' : ''}
            <button class="btn-icon" data-cerrar="1" aria-label="Cerrar">${ICON.x}</button>
          </div>
          <div class="sheet-buscar"><input type="search" placeholder="Buscar por nombre, código o RUT" aria-label="Buscar trabajador" autocomplete="off"></div>
          <div class="sheet-body" id="sel-lista"></div>
          ${o.manual ? '<div class="sheet-pie"><button class="btn btn-sec btn-bloque" data-manual="1">No está en la lista · ingresar a mano</button></div>' : ''}
        </div>
      </div>`;
    const cont = $modal.querySelector('#sel-lista');
    const buscar = $modal.querySelector('input[type=search]');
    const pintar = () => {
      const q = norm(buscar.value).split(/\s+/).filter(Boolean);
      const qr = limpiarRut(buscar.value);
      const filtrados = lista.filter((t) => {
        const base = norm(t.label);
        return q.every((w) => base.includes(w)) || (qr.length > 3 && limpiarRut(t.rut).includes(qr));
      }).slice(0, 300);
      cont.innerHTML = filtrados.length ? filtrados.map((t) => `
        <button class="opcion${sel.has(t.cod) ? ' sel' : ''}" data-cod="${esc(t.cod)}">
          ${o.multiple ? `<span class="marca">${sel.has(t.cod) ? ICON.check : ''}</span>` : ''}
          <span>${esc(t.cod)}. ${esc([t.nombre, t.apellido].filter(Boolean).join(' '))}<small>RUT ${esc(t.rut)}${t.cargo ? ' · ' + esc(t.cargo) : ''}</small></span>
        </button>`).join('')
        : `<div class="vacio">${lista.length ? 'Sin resultados' : 'No hay trabajadores cargados. Pide al administrador importarlos.'}</div>`;
    };
    pintar();
    buscar.addEventListener('input', pintar);
    $modal.firstElementChild.addEventListener('click', (e) => {
      if (e.target.closest('[data-cerrar]') && (e.target.dataset.cerrar || e.target.closest('.btn-icon'))) { cerrarModal(); return; }
      if (e.target.closest('[data-listo]')) { o.alListo(lista.filter((t) => sel.has(t.cod))); cerrarModal(); return; }
      if (e.target.closest('[data-manual]')) { formularioManual(o); return; }
      const op = e.target.closest('.opcion');
      if (!op) return;
      const t = lista.find((x) => x.cod === op.dataset.cod);
      if (!o.multiple) { o.alListo([t]); cerrarModal(); return; }
      if (sel.has(t.cod)) sel.delete(t.cod); else sel.add(t.cod);
      op.classList.toggle('sel');
      op.querySelector('.marca').innerHTML = sel.has(t.cod) ? ICON.check : '';
    });
    if (window.matchMedia('(min-width: 700px)').matches) buscar.focus();
  }

  function formularioManual(o) {
    const body = $modal.querySelector('.sheet-body');
    $modal.querySelector('.sheet-buscar').style.display = 'none';
    const pie = $modal.querySelector('.sheet-pie');
    if (pie) pie.style.display = 'none';
    body.innerHTML = `
      <form style="padding:16px" id="f-manual" novalidate>
        <div class="campo"><label class="lbl" for="m-nombre">Nombre y apellido <span class="req">*</span></label><input id="m-nombre" type="text" autocomplete="off"></div>
        <div class="campo"><label class="lbl" for="m-rut">RUT (opcional)</label><input id="m-rut" type="text" inputmode="text" placeholder="12.345.678-9" autocomplete="off"></div>
        <p class="msg-error" id="m-err"></p>
        <button class="btn btn-primario btn-bloque" type="submit">Usar estos datos</button>
      </form>`;
    const rut = body.querySelector('#m-rut');
    rut.addEventListener('blur', () => { if (rut.value) rut.value = fmtRut(rut.value); });
    body.querySelector('#f-manual').addEventListener('submit', (e) => {
      e.preventDefault();
      const nombre = body.querySelector('#m-nombre').value.trim();
      const r = rut.value.trim();
      const em = body.querySelector('#m-err');
      if (!nombre) { em.textContent = 'Ingresa el nombre'; return; }
      if (r && !rutValido(r)) { em.textContent = 'RUT inválido: revisa el dígito verificador (o déjalo en blanco)'; return; }
      o.alListo([{ cod: '', nombre, apellido: '', rut: r ? fmtRut(r) : '', label: nombre }]);
      cerrarModal();
    });
    body.querySelector('#m-nombre').focus();
  }

  function cerrarModal() { $modal.innerHTML = ''; }

  function elegirJefe() {
    const d = estado.actual.datos;
    abrirSelector({
      titulo: 'Jefe de faena', multiple: false, manual: true, seleccion: d.jefe_faena_cod ? [d.jefe_faena_cod] : [],
      alListo: ([t]) => {
        if (!t) return;
        d.jefe_faena_cod = t.cod;
        d.jefe_faena_nombre = [t.nombre, t.apellido].filter(Boolean).join(' ');
        d.jefe_faena_rut = t.rut;
        delete estado.errores.jefe;
        cambio();
        renderWizard({ mantenerScroll: true });
      }
    });
  }

  function elegirColaboradores() {
    const d = estado.actual.datos;
    const previos = d.colaboradores || [];
    abrirSelector({
      titulo: 'Colaboradores', multiple: true, manual: false, seleccion: previos.filter((c) => c.cod).map((c) => c.cod),
      alListo: (lista) => {
        const sinCod = previos.filter((c) => !c.cod); // ingresados a mano o traídos del servidor
        d.colaboradores = sinCod.concat(lista.map((t) => ({ cod: t.cod, nombre: [t.nombre, t.apellido].filter(Boolean).join(' '), rut: t.rut })));
        cambio();
        renderWizard({ mantenerScroll: true });
      }
    });
  }

  // ==========================================================================
  // MENÚ
  // ==========================================================================
  function abrirMenu() {
    const u = estado.usuario || {};
    $modal.innerHTML = `
      <div class="modal-fondo" data-cerrar="1">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Menú">
          <div class="sheet-head"><h2>Menú</h2><button class="btn-icon" data-cerrar="1" aria-label="Cerrar">${ICON.x}</button></div>
          <div class="menu-usuario"><b>${esc(u.nombre || '')}</b><span>${esc(u.usuario || '')} · ${u.rol === 'admin' ? 'Administrador' : 'Inspector'}</span></div>
          <div class="sheet-body">
            ${u.rol === 'admin' ? '<button class="opcion" data-op="admin">Administración</button>' : ''}
            <button class="opcion" data-op="catalogos">Actualizar trabajadores y listas</button>
            <button class="opcion" data-op="sync">Enviar pendientes ahora</button>
            <button class="opcion" data-op="salir">Cerrar sesión</button>
          </div>
          <div class="sheet-pie"><span class="ayuda" style="margin:0">Versión ${esc(CFG.VERSION || '')}</span></div>
        </div>
      </div>`;
    $modal.firstElementChild.addEventListener('click', async (e) => {
      if (e.target.dataset.cerrar || e.target.closest('.btn-icon')) { cerrarModal(); return; }
      const op = e.target.closest('[data-op]');
      if (!op) return;
      cerrarModal();
      if (op.dataset.op === 'admin') {
        adm.usuarios = adm.trabajadores = adm.parametros = null; adm.error = '';
        location.hash = '#/admin/usuarios';
      } else if (op.dataset.op === 'catalogos') {
        toast((await refrescarCatalogos()) ? 'Catálogos actualizados' : 'Sin conexión: se mantienen los catálogos guardados');
      } else if (op.dataset.op === 'sync') {
        sincronizar().then(() => toast(estado.pendientes ? `${estado.pendientes} pendiente(s): se reintentará` : 'Todo enviado'));
      } else if (op.dataset.op === 'salir') {
        const msg = estado.pendientes
          ? `Tienes ${estado.pendientes} IDS sin enviar. Quedarán guardadas en el teléfono y se enviarán cuando vuelvas a ingresar.\n\n¿Cerrar sesión?`
          : '¿Cerrar sesión?';
        if (!confirm(msg)) return;
        await guardarAhora();
        estado.actual = null; estado.sesion = null; estado.listaServidor = [];
        await DB.del('kv', 'sesion');
        await DB.del('kv', 'lista_servidor');
        location.hash = '#/login';
      }
    });
  }

  // ==========================================================================
  // SINCRONIZACIÓN (cola de envío)
  // ==========================================================================
  function totales(r) {
    let si = 0, no = 0, na = 0;
    Object.values(r.respuestas || {}).forEach((v) => { if (v === 'SI') si++; else if (v === 'NO') no++; else if (v === 'NA') na++; });
    return { total_si: si, total_no: no, total_na: na, cumplimiento_pct: si + no > 0 ? Math.round((si / (si + no)) * 1000) / 10 : '' };
  }

  function estaPendiente(r, s) {
    if (!r || r.estado === 'FINALIZADA') return false;
    if (!s) return true;
    if (!s.en_servidor || r.rev > s.rev_guardado) return true;
    for (const f of r.fotos) { const sf = s.fotos_subidas[f.n_foto]; if (!sf || sf.rev !== f.rev) return true; }
    for (const k of Object.keys(s.fotos_subidas)) if (!r.fotos.some((f) => String(f.n_foto) === k)) return true;
    for (const t of ['visita', 'faena']) { const f = r.firmas[t]; if (f && s.firmas_subidas[t] !== f.rev) return true; }
    return !!r.finalizar_solicitado;
  }

  function payloadIds(r) {
    const d = r.datos;
    const fh = parseLocal(d.fecha_hora);
    return {
      client_id: r.client_id,
      fecha_hora: fh ? fh.toISOString() : '',
      zona: d.zona, empresa_inspeccionada: d.empresa_inspeccionada, area: d.area, mandante: d.mandante,
      n_oo_permiso: d.n_oo_permiso, faena_actividad: d.faena_actividad, localizacion: d.localizacion,
      lat: d.lat, lng: d.lng, jefe_faena_cod: d.jefe_faena_cod, jefe_faena_nombre: d.jefe_faena_nombre,
      jefe_faena_rut: d.jefe_faena_rut,
      colaboradores: (d.colaboradores || []).map((c) => c.nombre).join(', '),
      observaciones: d.observaciones,
      firma_visita_fecha: r.firmas.visita ? r.firmas.visita.fecha : '',
      firma_faena_fecha: r.firmas.faena ? r.firmas.faena.fecha : '',
      respuestas: Object.keys(r.respuestas).map((n) => ({ n_item: Number(n), respuesta: r.respuestas[n] })),
      acciones: asegurarHallazgos(r).filter((h) => !hallazgoVacio(h)).map((h) => ({
        n_item: h.n_item === '' ? '' : Number(h.n_item), hallazgo: h.hallazgo || '', accion_correctiva: h.accion_correctiva || '',
        responsable: h.responsable || '', plazo: h.plazo || '', estado: 'ABIERTA'
      }))
    };
  }

  let syncEnCurso = null, syncOtraVez = false;
  function sincronizar() {
    if (syncEnCurso) { syncOtraVez = true; return syncEnCurso; }
    syncEnCurso = cicloSync().finally(() => {
      syncEnCurso = null;
      if (syncOtraVez) { syncOtraVez = false; setTimeout(sincronizar, 600); }
    });
    return syncEnCurso;
  }

  async function contarPendientes() {
    if (!estado.usuario) return [];
    const yo = estado.usuario.usuario;
    const regs = (await DB.all('ids')).filter((r) => r.dueno_local === yo);
    const syncs = new Map((await DB.all('sync')).map((s) => [s.client_id, s]));
    const pend = regs.filter((r) => estaPendiente(estado.actual && estado.actual.client_id === r.client_id ? estado.actual : r, syncs.get(r.client_id)));
    estado.pendientes = pend.length;
    estado.pendFinal = pend.filter((r) => r.finalizar_solicitado).length;
    if (!pend.length) estado.syncFallo = false;
    actualizarRed();
    return pend;
  }

  async function cicloSync() {
    if (!estado.sesion || estado.sesionVencida) { await contarPendientes(); return; }
    await guardarAhora();
    const pend = await contarPendientes();
    if (!pend.length || !navigator.onLine) return;
    estado.sincronizando = true;
    actualizarRed();
    let huboFinal = false;
    try {
      // Primero las finalizadas pendientes, luego los borradores
      pend.sort((a, b) => Number(!!b.finalizar_solicitado) - Number(!!a.finalizar_solicitado));
      for (const r of pend) {
        if (await sincronizarUno(r.client_id)) huboFinal = true;
      }
    } catch (e) {
      if (e.code === 'SESION') { estado.sesionVencida = true; toast('Tu sesión venció. Ingresa de nuevo para enviar las IDS.', 5000); }
    } finally {
      estado.sincronizando = false;
      await contarPendientes();
      estado.syncFallo = estado.pendientes > 0;
      actualizarRed();
      const h = location.hash;
      if (h === '' || h === '#/inicio' || h === '#/') { if (huboFinal) refrescarLista(); else vistaInicioSinRecarga(); }
      else if (h.startsWith('#/detalle/')) vistaDetalle(h.split('/')[2]);
    }
  }

  /** Envía una IDS: guardar → borrar/subir fotos → firmas → finalizar. Devuelve true si se finalizó. */
  async function sincronizarUno(cid) {
    let r = await DB.get('ids', cid);
    if (!r || r.estado === 'FINALIZADA') return false;
    if (estado.actual && estado.actual.client_id === cid) { await guardarAhora(); r = estado.actual; }
    const s = (await DB.get('sync', cid)) || syncVacio(cid);
    const guardarS = () => DB.put('sync', s);
    try {
      if (!s.en_servidor || r.rev > s.rev_guardado) {
        const rev = r.rev;
        await api('ids_guardar', payloadIds(r));
        s.en_servidor = true; s.rev_guardado = rev;
        await guardarS();
      }
      for (const k of Object.keys(s.fotos_subidas)) {
        if (!r.fotos.some((f) => String(f.n_foto) === k)) {
          await api('ids_foto_eliminar', { client_id: cid, n_foto: Number(k) });
          delete s.fotos_subidas[k];
          await guardarS();
        }
      }
      for (const f of r.fotos.slice()) {
        const sf = s.fotos_subidas[f.n_foto];
        if (sf && sf.rev === f.rev) continue;
        const p = { client_id: cid, tipo: 'foto', n_foto: f.n_foto, n_item: f.n_item, descripcion: f.descripcion };
        if (!sf || sf.rev_img !== f.rev_img) {
          const data = await DB.get('archivos', claveFoto(cid, f.n_foto));
          if (data) p.data = data; else if (!sf) continue;
        }
        const rev = f.rev, revImg = f.rev_img;
        await api('ids_archivo', p, { timeout: 120000 });
        s.fotos_subidas[f.n_foto] = { rev, rev_img: revImg };
        await guardarS();
      }
      for (const t of ['visita', 'faena']) {
        const f = r.firmas[t];
        if (!f || s.firmas_subidas[t] === f.rev) continue;
        const data = await DB.get('archivos', claveFirma(cid, t));
        if (!data) continue;
        const rev = f.rev;
        await api('ids_archivo', { client_id: cid, tipo: 'firma_' + t, data, fecha: f.fecha }, { timeout: 90000 });
        s.firmas_subidas[t] = rev;
        await guardarS();
      }
      if (r.finalizar_solicitado) {
        const res = await api('ids_finalizar', payloadIds(r), { timeout: 180000 });
        await marcarFinalizada(cid, res.ids);
        toast(`${res.ids.id_ids} finalizada y enviada`, 4500);
        if (s.error) { s.error = ''; await guardarS(); }
        return true;
      }
      if (s.error) { s.error = ''; await guardarS(); }
      return false;
    } catch (e) {
      if (['RED', 'SESION', 'OCUPADO', 'CONFIG', 'TOKEN'].indexOf(e.code) >= 0) throw e;
      if (e.code === 'FINALIZADA') {
        try { const d = await api('ids_obtener', { client_id: cid }); await marcarFinalizada(cid, d.ids); } catch (x) { /* reintenta luego */ }
        return true;
      }
      s.error = e.message;
      await guardarS();
      const rr = await DB.get('ids', cid);
      if (rr && rr.finalizar_solicitado) {
        rr.finalizar_solicitado = false;
        rr.error = e.message;
        await DB.put('ids', rr);
        toast('No se pudo finalizar: ' + e.message, 6000);
      }
      return false;
    }
  }

  async function marcarFinalizada(cid, ids) {
    const r = await DB.get('ids', cid);
    if (!r) return;
    Object.assign(r, {
      estado: 'FINALIZADA', finalizar_solicitado: false, error: '', id_ids: ids.id_ids, pdf_url: ids.pdf_url || '',
      resumen: { total_si: ids.total_si, total_no: ids.total_no, total_na: ids.total_na, cumplimiento_pct: ids.cumplimiento_pct },
      actualizado_en: new Date().toISOString()
    });
    await DB.put('ids', r);
    // Libera espacio: las imágenes ya están en Drive
    for (const f of r.fotos) await DB.del('archivos', claveFoto(cid, f.n_foto));
    for (const t of ['visita', 'faena']) await DB.del('archivos', claveFirma(cid, t));
    if (estado.actual && estado.actual.client_id === cid) estado.actual = null;
  }

  /** Trae un borrador desde el servidor (otro equipo, o reabierto por admin). */
  async function importarDesdeServidor(cid) {
    try {
      const d = await api('ids_obtener', { client_id: cid });
      const s = d.ids;
      if (s.estado === 'FINALIZADA') { location.hash = `#/detalle/${cid}`; return null; }
      const respuestas = {};
      d.respuestas.forEach((x) => { respuestas[Number(x.n_item)] = x.respuesta; });
      const hallazgos = d.acciones.map((x) => ({
        id: uuid(), n_item: x.n_item === '' || x.n_item === null ? '' : Number(x.n_item),
        hallazgo: x.hallazgo || '', accion_correctiva: x.accion_correctiva || '', responsable: x.responsable || '',
        plazo: x.plazo ? String(x.plazo).slice(0, 10) : ''
      }));
      const r = {
        client_id: cid, creado_por: s.creado_por, dueno_local: estado.usuario.usuario,
        creado_en: s.creado_en, actualizado_en: s.actualizado_en || new Date().toISOString(),
        estado: 'BORRADOR', finalizar_solicitado: false, error: '', id_ids: s.id_ids || '', pdf_url: s.pdf_url || '', paso: 1, rev: 1,
        datos: {
          fecha_hora: s.fecha_hora ? aInputLocal(s.fecha_hora) : '', zona: s.zona || '', empresa_inspeccionada: s.empresa_inspeccionada || '',
          area: s.area || '', mandante: s.mandante || '', n_oo_permiso: s.n_oo_permiso || '', faena_actividad: s.faena_actividad || '',
          localizacion: s.localizacion || '', lat: s.lat, lng: s.lng, jefe_faena_cod: s.jefe_faena_cod || '',
          jefe_faena_nombre: s.jefe_faena_nombre || '', jefe_faena_rut: s.jefe_faena_rut || '',
          colaboradores: String(s.colaboradores || '').split(',').map((x) => x.trim()).filter(Boolean).map((n) => ({ cod: '', nombre: n, rut: '' })),
          observaciones: s.observaciones || ''
        },
        respuestas, hallazgos,
        fotos: d.fotos.map((f) => ({
          n_foto: Number(f.n_foto), n_item: f.n_item === '' ? '' : Number(f.n_item), descripcion: f.descripcion || '',
          rev: 1, rev_img: 1, tiene_local: false
        })),
        firmas: {
          visita: s.firma_visita_url ? { fecha: s.firma_visita_fecha, rev: 1, tiene_local: false } : null,
          faena: s.firma_faena_url ? { fecha: s.firma_faena_fecha, rev: 1, tiene_local: false } : null
        },
        responsable: { nombre: s.responsable_visita_nombre, rut: s.responsable_visita_rut }
      };
      const sy = syncVacio(cid);
      sy.en_servidor = true; sy.rev_guardado = 1;
      r.fotos.forEach((f) => { sy.fotos_subidas[f.n_foto] = { rev: 1, rev_img: 1 }; });
      if (r.firmas.visita) sy.firmas_subidas.visita = 1;
      if (r.firmas.faena) sy.firmas_subidas.faena = 1;
      await DB.put('ids', r);
      await DB.put('sync', sy);
      return r;
    } catch (e) {
      toast(e.message, 4500);
      location.hash = '#/inicio';
      return null;
    }
  }

  // Exponer solo para pruebas automatizadas
  window.__IDS = { estado, DB, sincronizar, rutValido, fmtRut };

  iniciar();
})();
