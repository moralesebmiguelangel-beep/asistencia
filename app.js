/* Asistencia — aplicación de control de asistencia sin conexión.
 * Todo se guarda en este dispositivo (IndexedDB) y se sincroniza con una
 * Hoja de Google privada del docente mediante Google Apps Script.
 */
'use strict';

const APP_VERSION = '3.3.0';
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DIA_LETRA = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const ESTADO_TXT = { A: 'Asistencia', F: 'Falta', '': 'Sin registrar' };

/* Días de clase precargados del horario 2026-2027 (Tecnología). Editables en Configuración. */
const DIAS_PRECARGADOS = { '1A': [1, 2, 3], '1B': [1, 2, 3], '2A': [1, 3, 5], '2B': [1, 3, 4], '3A': [1, 2, 4], '3B': [2, 4, 5] };
/* Días sin clase del calendario escolar SEP 2026-2027 (días hábiles). Editables en Configuración. */
function calendarioPrecargado() {
  const l = [];
  const add = (f, m) => l.push({ f, m });
  const rango = (a, b, m) => { for (let f = a; f <= b; f = sumarDias(f, 1)) { const d = aFecha(f).getDay(); if (d > 0 && d < 6) add(f, m); } };
  add('2026-09-16', 'Suspensión de labores'); add('2026-09-25', 'Consejo Técnico Escolar');
  add('2026-10-30', 'Consejo Técnico Escolar'); add('2026-11-02', 'Suspensión de labores');
  add('2026-11-16', 'Suspensión de labores'); add('2026-11-27', 'Consejo Técnico Escolar');
  rango('2026-12-21', '2026-12-31', 'Vacaciones'); add('2027-01-01', 'Suspensión de labores');
  rango('2027-01-04', '2027-01-05', 'Vacaciones'); add('2027-01-06', 'Suspensión de labores');
  add('2027-01-29', 'Consejo Técnico Escolar'); add('2027-02-01', 'Suspensión de labores');
  add('2027-02-26', 'Consejo Técnico Escolar'); add('2027-03-15', 'Suspensión de labores');
  rango('2027-03-22', '2027-04-02', 'Vacaciones'); add('2027-04-30', 'Consejo Técnico Escolar');
  add('2027-05-05', 'Suspensión de labores'); add('2027-05-28', 'Consejo Técnico Escolar');
  add('2027-06-25', 'Consejo Técnico Escolar');
  for (const x of l) if (x.f === '2026-12-25') x.m = 'Suspensión de labores';
  return l;
}

/* ---------------- Utilidades ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
function h(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function aFecha(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function sumarDias(s, n) { const d = aFecha(s); d.setDate(d.getDate() + n); return ymd(d); }
function hoy() { return ymd(new Date()); }
function fmtF(s) { if (!s) return ''; const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; }
function fmtLargo(s) { const d = aFecha(s); return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`; }
function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ]/g, ''); }
function normNombre(s) { return String(s || '').toUpperCase().replace(/\s+/g, ' ').trim(); }
function claveNombre(s) { return normNombre(s).normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function canon(o) { if (o === null || typeof o !== 'object') return JSON.stringify(o); if (Array.isArray(o)) return '[' + o.map(canon).join(',') + ']'; return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}'; }
function aleatorio(n = 8) { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, n); }
function nuevaVer() { return Date.now().toString(36) + '-' + (S.meta.deviceId || 'x') + '-' + aleatorio(4); }
function horaDeVer(v) { const t = parseInt(String(v || '').split('-')[0], 36); return isFinite(t) && t > 0 ? new Date(t) : null; }
function fmtHora(d) { return d ? d.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }) : '—'; }
function descargar(nombre, contenido, tipo) {
  const blob = contenido instanceof Blob ? contenido : new Blob([contenido], { type: tipo });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function csvCelda(v) { v = String(v == null ? '' : v); return /[",;\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function aCSV(filas) { return '﻿' + filas.map(f => f.map(csvCelda).join(',')).join('\r\n'); }

/* ---------------- Estado en memoria ---------------- */
const S = {
  db: null,
  items: new Map(),      // k -> {k,t,id,d,del,ver,sv}
  outbox: new Set(),     // claves con cambios pendientes de sincronizar
  conflicts: new Map(),  // k -> {k, local:{d,del,ver}, remote:{d,del,ver}}
  meta: {},
  fechaLista: hoy(),
  busqueda: '',
  deshacer: null,
  sincronizando: false,
  errorSync: '',
  pendienteRender: false,
  vistaActual: '',
  importacion: null,
  desbloqueos: {},      // 'grupo|fecha' -> hora (ms) en que se vuelve a bloquear
  estadoBloqueo: '',
};

/* ---------------- IndexedDB ---------------- */
function abrirDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('asistencia-db', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('items', { keyPath: 'k' });
      d.createObjectStore('outbox', { keyPath: 'k' });
      d.createObjectStore('conflicts', { keyPath: 'k' });
      d.createObjectStore('meta', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function leerTodo(store) {
  return new Promise((res, rej) => { const r = S.db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
function transaccion(stores, fn) {
  return new Promise((res, rej) => {
    const t = S.db.transaction(stores, 'readwrite');
    fn(t);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Transacción cancelada'));
  });
}
async function cargar() {
  S.db = await abrirDB();
  const [items, outbox, conflicts, meta] = await Promise.all(['items', 'outbox', 'conflicts', 'meta'].map(leerTodo));
  items.forEach(i => S.items.set(i.k, i));
  outbox.forEach(o => S.outbox.add(o.k));
  conflicts.forEach(c => S.conflicts.set(c.k, c));
  meta.forEach(m => { S.meta[m.k] = m.v; });
  if (!S.meta.deviceId) await setMeta('deviceId', aleatorio(6));
  if (!S.items.has('c:general')) {
    await guardar([{ t: 'c', id: 'general', d: { escuela: 'Escuela Secundaria Técnica No. 202 “Gustavo Baz Prada”', docente: '', asignatura: 'Tecnología', inicio: '2026-08-31', fin: '2027-07-09', sinClase: calendarioPrecargado() } }]);
  }
}
async function setMeta(k, v) {
  S.meta[k] = v;
  await transaccion(['meta'], t => t.objectStore('meta').put({ k, v }));
}

/* Guarda cambios (lista de {t,id,d,del}) de inmediato y los marca como pendientes. */
async function guardar(cambios) {
  const nuevos = cambios.map(c => {
    const k = c.t + ':' + c.id;
    const ant = S.items.get(k);
    return { k, t: c.t, id: c.id, d: c.d, del: !!c.del, ver: nuevaVer(), sv: ant ? ant.sv || '' : '' };
  });
  nuevos.forEach(n => { S.items.set(n.k, n); S.outbox.add(n.k); });
  try {
    await transaccion(['items', 'outbox'], t => {
      const si = t.objectStore('items'), so = t.objectStore('outbox');
      nuevos.forEach(n => { si.put(n); so.put({ k: n.k }); });
    });
  } catch (e) {
    alert('No se pudo guardar en este dispositivo: ' + (e && e.message || e) + '\nRevisa el espacio disponible.');
    throw e;
  }
  pedirPersistencia();
  programarSync();
  pintarEstado();
}

let persistenciaPedida = false;
function pedirPersistencia() {
  if (persistenciaPedida || !navigator.storage || !navigator.storage.persist) return;
  persistenciaPedida = true;
  navigator.storage.persist().catch(() => {});
}

/* ---------------- Modelo ---------------- */
function vivos(t) { const r = []; for (const it of S.items.values()) if (it.t === t && !it.del) r.push(it); return r; }
function config() { const c = S.items.get('c:general'); return c ? c.d : { sinClase: [] }; }
function grupos() { return vivos('g').map(i => i.d).sort((a, b) => (a.orden || 0) - (b.orden || 0) || String(a.id).localeCompare(b.id)); }
function grupo(id) { const it = S.items.get('g:' + id); return it && !it.del ? it.d : null; }
function alumnosDe(g) { return vivos('s').map(i => i.d).filter(s => s.g === g); }
function alumno(id) { const it = S.items.get('s:' + id); return it && !it.del ? it.d : null; }
function nombreCompleto(s) { return [s.ap, s.am, s.n].filter(Boolean).join(' ').trim() || s.nc || '(sin nombre)'; }
function ordenar(lista, modo) {
  const l = lista.slice();
  if (modo === 'az') l.sort((a, b) => nombreCompleto(a).localeCompare(nombreCompleto(b), 'es', { sensitivity: 'base' }));
  else l.sort((a, b) => (a.o || 0) - (b.o || 0) || nombreCompleto(a).localeCompare(nombreCompleto(b), 'es'));
  return l;
}
function activoEn(s, f) { return !(s.bajas || []).some(b => b.desde <= f && (!b.hasta || f < b.hasta)); }
function bajaVigente(s) { return (s.bajas || []).find(b => !b.hasta) || null; }
function bajaEn(s, f) { return (s.bajas || []).find(b => b.desde <= f && (!b.hasta || f < b.hasta)) || null; }
/* ---- Escuelas y materias ---- */
const ESCUELAS_PRECARGADAS = [
  { id: '202', corto: 'EST 202', nombre: 'Escuela Secundaria Técnica No. 202 “Gustavo Baz Prada”', cct: '15DST0211O' },
  { id: '184', corto: 'EST 184', nombre: 'Escuela Secundaria Técnica No. 184 “Carlos Hank González”', cct: '15DST0194O' },
];
const ORDEN_MAT = ['TEC', 'ART', 'TUT'];
function escuelas() { const e = config().escuelas; return Array.isArray(e) && e.length ? e : ESCUELAS_PRECARGADAS; }
function escuela(id) { return escuelas().find(e => e.id === id) || { id, corto: 'Escuela ' + id, nombre: 'Escuela ' + id }; }
function escDe(gid) { const g = grupo(gid); if (g && g.esc) return g.esc; const p = String(gid).split('-'); return p.length > 1 ? p[0] : '202'; }
function escuelasEnUso() { const s = new Set(grupos().map(g => g.esc || '202')); return escuelas().filter(e => s.has(e.id)); }
function nombreEscuelaReporte(esc) { return esc === '202' ? (config().escuela || escuela('202').nombre) : escuela(esc).nombre; }
function nombreGrupoL(gid) { const n = nombreGrupoH(gid); return escuelasEnUso().length > 1 || escDe(gid) !== '202' ? `${n} · ${escuela(escDe(gid)).corto}` : n; }
function matDe(d) { return (d && d.m) || 'TEC'; }
function materiasDe(gid) {
  const esc = escDe(gid), set = new Set();
  Object.values(horarioEsc(esc).clases || {}).forEach(c => { if (c.g === gid) set.add(c.m); });
  if (!set.size && esc === '202') set.add('TEC');
  return ORDEN_MAT.filter(m => set.has(m)).concat([...set].filter(m => !ORDEN_MAT.includes(m)));
}
function diasDe(gid, m) {
  const ds = new Set();
  Object.entries(horarioEsc(escDe(gid)).clases || {}).forEach(([k, c]) => { if (c.g === gid && c.m === m) ds.add(Number(k.split('-')[0])); });
  if (!ds.size && m === 'TEC') { const g = grupo(gid); (g && g.dias || []).forEach(d => ds.add(d)); }
  return [...ds].sort();
}
function clasesDelDia(gid, d) {   // [{m, n, ini}] de un grupo en un día de la semana, en orden de hora
  const hz = horarioEsc(escDe(gid));
  return (hz.modulos || []).filter(x => x.n !== 'R').map(x => ({ x, c: hz.clases[d + '-' + x.n] })).filter(o => o.c && o.c.g === gid).map(o => ({ m: o.c.m, n: o.x.n, ini: o.x.ini }));
}
function materiaDeHoy(gid, f = hoy()) { const cs = clasesDelDia(gid, aFecha(f).getDay()); return cs.length ? cs[0].m : null; }
function sufMat(m) { return !m || m === 'TEC' ? '' : '|' + m; }
function estado(sid, f, m = 'TEC') { const it = S.items.get('r:' + sid + '|' + f + sufMat(m)); return it && !it.del ? (it.d.e || '') : ''; }
function sinClaseSet() { return new Map((config().sinClase || []).map(x => [x.f, x.m])); }
function esDiaDeClase(g, f, sc = sinClaseSet(), m = 'TEC') {
  const gr = grupo(g); if (!gr) return false;
  const c = config();
  if (c.inicio && f < c.inicio) return false;
  if (c.fin && f > c.fin) return false;
  return diasDe(g, m).includes(aFecha(f).getDay()) && !sc.has(f);
}
function cambiarEstado(s, f, e, m = 'TEC') { const d = { s: s.id, g: s.g, f, e }; if (m && m !== 'TEC') d.m = m; return { t: 'r', id: s.id + '|' + f + sufMat(m), d }; }
/* ---------------- Interfaz general ---------------- */
function toast(msg, opc = {}) {
  const cont = $('#toasts');
  const el = document.createElement('div'); el.className = 'toast';
  el.innerHTML = `<span>${h(msg)}</span>` + (opc.accion ? `<button type="button">${h(opc.accion)}</button>` : '');
  cont.appendChild(el);
  while (cont.children.length > 3) cont.firstChild.remove();
  const cerrar = () => el.remove();
  if (opc.accion) el.querySelector('button').onclick = () => { cerrar(); opc.alPulsar && opc.alPulsar(); };
  setTimeout(cerrar, opc.ms || 4500);
  return cerrar;
}
function dialogo({ titulo, html, ok = 'Aceptar', cancelar = 'Cancelar', peligro = false, alAbrir }) {
  return new Promise(res => {
    const d = $('#dlg');
    const abrir = () => {
      $('#dlg-titulo').textContent = titulo;
      $('#dlg-cuerpo').innerHTML = html || '';
      $('#dlg-ok').textContent = ok;
      $('#dlg-ok').className = 'btn ' + (peligro ? 'danger' : 'primary');
      $('#dlg-cancelar').textContent = cancelar;
      $('#dlg-cancelar').hidden = cancelar === null;
      d.returnValue = '';
      d.onclose = () => res(d.returnValue === 'ok' ? ($('#dlg-cuerpo')) : null);
      d.showModal();
      alAbrir && alAbrir($('#dlg-cuerpo'));
    };
    // Si hay otro diálogo abierto, se cierra y se espera su evento «close» antes de abrir el nuevo
    if (d.open) { d.close('cancel'); setTimeout(abrir, 0); } else abrir();
  });
}
async function confirmar(titulo, texto, ok = 'Sí, continuar', peligro = true) {
  return !!(await dialogo({ titulo, html: `<p>${h(texto)}</p>`, ok, peligro }));
}

function infoEstado() {
  const p = S.outbox.size, c = S.conflicts.size;
  if (c) return { cls: 'warn', txt: `Conflictos (${c})`, href: '#/conflictos' };
  if (!navigator.onLine) return { cls: 'off', txt: p ? `Sin conexión · ${p} pendientes` : 'Sin conexión', href: '#/config' };
  if (!syncConfigurado()) return { cls: 'local', txt: 'Solo en este dispositivo', href: '#/config' };
  if (S.sincronizando) return { cls: 'busy', txt: 'Sincronizando…', href: '#/config' };
  if (p) return { cls: 'pend', txt: `Cambios pendientes (${p})`, href: '#/config' };
  if (S.errorSync) return { cls: 'warn', txt: 'Error al sincronizar', href: '#/config' };
  return { cls: 'ok', txt: 'Sincronizado', href: '#/config' };
}
function pintarEstado() {
  const i = infoEstado(), el = $('#estado');
  el.className = 'pill ' + i.cls; el.textContent = i.txt; el.href = i.href;
}

/* ---------------- Enrutador ---------------- */
function ruta() { const p = (location.hash || '#/').slice(2).split('/').map(decodeURIComponent); return { vista: p[0] || '', args: p.slice(1) }; }
let rutaPrevia = null;
function alCambiarRuta() {
  const r = ruta();
  // Advertencia discreta al salir de una lista con alumnos pendientes
  const ant = rutaPrevia;
  if (ant && ant.vista === 'lista' && ant.args[0] && !(['lista', 'trabajos', 'trabajo'].includes(r.vista) && r.args[0] === ant.args[0])) {
    const g = ant.args[0], f = S.fechaLista, m = S.mat || 'TEC';
    const pend = alumnosDe(g).filter(s => activoEn(s, f) && !estado(s.id, f, m)).length;
    if (grupo(g) && pend > 0 && !listaBloqueada(g, f, m)) toast(`${nombreGrupoL(g)} · ${nombreMateria(m, g)}: quedaron ${pend} sin registrar.`, { accion: 'Volver', alPulsar: () => { location.hash = '#/lista/' + encodeURIComponent(g) + '/' + m; }, ms: 6000 });
  }
  rutaPrevia = r;
  render();
}
function escActual() { const e = S.meta.escuela; return e && escuelas().some(x => x.id === e) ? e : null; }
function fijarEscuela(esc) { if (esc && S.meta.escuela !== esc) setMeta('escuela', esc); }
function gruposEsc(esc = escActual() || '202') { return grupos().filter(g => (g.esc || '202') === esc); }
function pintarBarraEscuela(r) {
  let bar = $('#barra-esc');
  if (!bar) { bar = document.createElement('div'); bar.id = 'barra-esc'; $('header.top').after(bar); }
  const esc = escActual();
  if (!esc || r.vista === '' || r.vista === 'inicio' || !grupos().length) { bar.hidden = true; return; }
  const e = escuela(esc);
  bar.hidden = false;
  bar.className = 'barra-esc esc-' + esc;
  bar.innerHTML = `<span>🏫 <b>${h(e.corto)}</b> · ${h(e.nombre.replace(/^Escuela Secundaria Técnica No\. \d+\s*/, '').replace(/[“”"]/g, ''))}</span><a href="#/" class="btn small">Cambiar escuela</a>`;
}
function render() {
  const r = ruta();
  S.vistaActual = r.vista;
  if (r.vista !== '' && r.vista !== 'inicio') document.body.classList.remove('alerta-pend');
  // Las vistas de un grupo fijan la escuela de ese grupo
  if (['lista', 'trabajos', 'trabajo', 'grupo'].includes(r.vista) && r.args[0] && grupo(r.args[0])) fijarEscuela(escDe(r.args[0]));
  if (r.vista === 'e' && r.args[0]) fijarEscuela(r.args[0]);
  const ng = $('nav a[data-nav=grupos]'); if (ng) ng.href = '#/e/' + (escActual() || '202');
  $$('nav.bottom a').forEach(a => a.classList.toggle('activo', (a.dataset.nav === 'inicio' && ['', 'inicio'].includes(r.vista)) || (a.dataset.nav === 'grupos' && ['e', 'grupos', 'lista', 'trabajos', 'trabajo', 'grupo', 'alumno', 'evidencias'].includes(r.vista)) || a.dataset.nav === r.vista || (a.dataset.nav === 'config' && ['importar', 'conflictos'].includes(r.vista)) || (a.dataset.nav === 'bitacora' && r.vista === 'inc')));
  pintarBarraEscuela(r);
  const v = $('#vista');
  v.onclick = null;
  try {
    switch (r.vista) {
      case '': case 'inicio': vistaInicio(v); break;
      case 'e': vistaGrupos(v); break;
      case 'grupos': if (escActual()) vistaGrupos(v); else vistaInicio(v); break;
      case 'lista': vistaLista(v, r.args[0], r.args[1]); break;
      case 'reporte': vistaReporte(v); break;
      case 'config': vistaConfig(v); break;
      case 'importar': vistaImportar(v); break;
      case 'grupo': vistaGrupo(v, r.args[0]); break;
      case 'trabajos': vistaTrabajos(v, r.args[0], r.args[1]); break;
      case 'trabajo': vistaTrabajo(v, r.args[0], r.args[1]); break;
      case 'conflictos': vistaConflictos(v); break;
      case 'horario': vistaHorario(v); break;
      case 'bitacora': vistaBitacora(v); break;
      case 'alumno': vistaAlumno(v, r.args[0]); break;
      case 'evidencias': vistaEvidencias(v, r.args[0], r.args[1]); break;
      case 'inc': vistaIncidencia(v, r.args[0]); break;
      default: vistaInicio(v);
    }
  } catch (e) { console.error(e); v.innerHTML = `<div class="error">Ocurrió un error al mostrar esta pantalla: ${h(e.message)}</div>`; }
  pintarEstado();
}
/* ---------------- Vista: Grupos ---------------- */
/* ---------------- Sonidos (marimba) ---------------- */
let AUDIO = null;
function audioCtx(crear) {
  if (!AUDIO && crear) { try { AUDIO = new (window.AudioContext || window.webkitAudioContext)(); } catch { AUDIO = null; } }
  if (AUDIO && AUDIO.state === 'suspended' && crear) { try { AUDIO.resume(); } catch { } }
  return AUDIO && AUDIO.state === 'running' ? AUDIO : null;
}
function notaS(f, d, v, tipo = 'sine', cuando = 0) {
  const ctx = audioCtx(false); if (!ctx) return;
  try {
    const t = ctx.currentTime + cuando, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = tipo; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + d + 0.02);
  } catch { }
}
const PENTA = [523, 587, 659, 784, 880, 1047];
function marimba(f, cuando = 0, v = 0.12) { notaS(f, 0.35, v, 'sine', cuando); notaS(f * 4, 0.08, v * 0.35, 'sine', cuando); }
function marimbaFinal() { [523, 659, 784, 1047, 1319].forEach((f, i) => marimba(f, i * 0.09, 0.13)); }
function ladridoS() {
  const ctx = audioCtx(true); if (!ctx || S.meta.mikeMudo) return;
  [0, 0.22].forEach(d => { try { const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + d; o.type = 'sawtooth'; o.frequency.setValueAtTime(1000, t); o.frequency.exponentialRampToValueAtTime(480, t + 0.12); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14); o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.15); } catch { } });
}

/* ---------------- Mike, la mascota ---------------- */
const MIKE_SVG = `<svg viewBox="0 0 160 152" role="img" aria-label="Mike, tu chihuahua"><g class="mk-todo">
<path class="mk-cola" d="M107 106 Q126 100 128 80 Q129 72 125 72 Q123 88 104 98 Z" fill="#e3bb84"/>
<g class="mk-cuerpo"><ellipse cx="80" cy="114" rx="28" ry="23" fill="#ecc993"/><ellipse cx="78" cy="118" rx="14" ry="17" fill="#f8ecd6"/>
<rect x="68" y="124" width="7" height="22" rx="3.5" fill="#f3dcb4"/><rect x="85" y="124" width="7" height="22" rx="3.5" fill="#f3dcb4"/>
<ellipse cx="71" cy="146" rx="6" ry="3" fill="#faf1e1"/><ellipse cx="89" cy="146" rx="6" ry="3" fill="#faf1e1"/>
<ellipse class="mk-pata" cx="103" cy="134" rx="9" ry="9" fill="#e3bb84"/></g>
<g class="mk-cabeza">
<path d="M60 52 L42 8 Q56 12 73 38 Z" fill="#ecc993"/><path d="M60 47 L47 16 Q57 20 69 40 Z" fill="#f2b9b0"/>
<path d="M100 52 L118 8 Q104 12 87 38 Z" fill="#ecc993"/><path d="M100 47 L113 16 Q103 20 91 40 Z" fill="#f2b9b0"/>
<circle cx="80" cy="61" r="26" fill="#f0d5a6"/><ellipse cx="80" cy="64" rx="18" ry="19" fill="#f8ecd6"/><ellipse cx="80" cy="74" rx="12" ry="9" fill="#fbf4e6"/>
<g class="mk-ojo"><circle cx="69" cy="58" r="6.5" fill="#2b1d14"/><circle cx="91" cy="58" r="6.5" fill="#2b1d14"/><circle cx="71" cy="56" r="2.2" fill="#fff"/><circle cx="93" cy="56" r="2.2" fill="#fff"/></g>
<g class="mk-ojc"><path d="M62 59 Q69 63 76 59" stroke="#2b1d14" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M84 59 Q91 63 98 59" stroke="#2b1d14" stroke-width="2.2" fill="none" stroke-linecap="round"/></g>
<g class="mk-ojm"><circle cx="69" cy="59" r="6" fill="#2b1d14"/><circle cx="91" cy="59" r="6" fill="#2b1d14"/><rect x="62" y="51" width="14" height="8" fill="#f8ecd6"/><rect x="84" y="51" width="14" height="8" fill="#f8ecd6"/></g>
<ellipse cx="80" cy="69" rx="5" ry="3.6" fill="#d9958d"/><ellipse cx="79" cy="68" rx="1.6" ry="1" fill="#f6c9c2"/>
<path d="M74 75 Q77 78 80 75 Q83 78 86 75" stroke="#8a5a50" stroke-width="1.5" fill="none" stroke-linecap="round"/>
<ellipse class="mk-boca" cx="80" cy="79" rx="5" ry="5" fill="#c4545b"/>
<circle cx="65" cy="70" r="3.5" fill="#f2b9b0" opacity=".55"/><circle cx="95" cy="70" r="3.5" fill="#f2b9b0" opacity=".55"/>
<path d="M60 86 Q80 96 100 86 L99 91 Q80 101 61 91 Z" fill="#185FA5"/><circle cx="80" cy="98" r="6" fill="#EF9F27"/>
<text x="80" y="100" text-anchor="middle" font-size="5" font-weight="700" fill="#633806" font-family="Arial,sans-serif">MIKE</text>
<path class="mk-pata2" d="M118 72 Q126 98 108 114 L100 106 Q112 94 108 74 Z" fill="#e3bb84"/></g>
<g class="mk-zzz" font-family="Arial,sans-serif" font-weight="700" fill="#378ADD"><text class="mk-z1" x="108" y="40" font-size="16">z</text><text class="mk-z2" x="112" y="34" font-size="13">z</text><text class="mk-z3" x="116" y="28" font-size="11">z</text></g>
</g></svg>`;
/* Mascotas: chihuahua, pastor inglés y mestizo (mismas partes animadas) */
const MASCOTAS = { chihuahua: 'Chihuahua', pastor: 'Pastor inglés', mestizo: 'Mestizo café' };
function mascotaTipo() { return MASCOTAS[S.meta.mascota] ? S.meta.mascota : 'chihuahua'; }
function mascotaNombre() { return (S.meta.mascotaNombre || 'Mike').slice(0, 10); }
function svgMascota(tipo = mascotaTipo(), nombre = mascotaNombre()) {
  const placa = h(nombre.toUpperCase());
  const zzz = `<g class="mk-zzz" font-family="Arial,sans-serif" font-weight="700" fill="#378ADD"><text class="mk-z1" x="108" y="40" font-size="16">z</text><text class="mk-z2" x="112" y="34" font-size="13">z</text><text class="mk-z3" x="116" y="28" font-size="11">z</text></g>`;
  const collar = (y, c = '#185FA5') => `<path d="M60 ${y} Q80 ${y + 10} 100 ${y} L99 ${y + 5} Q80 ${y + 15} 61 ${y + 5} Z" fill="${c}"/><circle cx="80" cy="${y + 12}" r="6.5" fill="#EF9F27"/><text x="80" y="${y + 14}" text-anchor="middle" font-size="${placa.length > 5 ? 3.6 : 5}" font-weight="700" fill="#633806" font-family="Arial,sans-serif">${placa}</text>`;
  const ojos = (y, lid) => `<g class="mk-ojo"><circle cx="69" cy="${y}" r="6.5" fill="#2b1d14"/><circle cx="91" cy="${y}" r="6.5" fill="#2b1d14"/><circle cx="71" cy="${y - 2}" r="2.2" fill="#fff"/><circle cx="93" cy="${y - 2}" r="2.2" fill="#fff"/></g>
<g class="mk-ojc"><path d="M62 ${y + 1} Q69 ${y + 5} 76 ${y + 1}" stroke="#2b1d14" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M84 ${y + 1} Q91 ${y + 5} 98 ${y + 1}" stroke="#2b1d14" stroke-width="2.2" fill="none" stroke-linecap="round"/></g>
<g class="mk-ojm"><circle cx="69" cy="${y + 1}" r="6" fill="#2b1d14"/><circle cx="91" cy="${y + 1}" r="6" fill="#2b1d14"/><rect x="62" y="${y - 7}" width="14" height="8" fill="${lid}"/><rect x="84" y="${y - 7}" width="14" height="8" fill="${lid}"/></g>`;
  if (tipo === 'pastor') return `<svg viewBox="0 0 160 152" role="img" aria-label="${h(nombre)}, tu pastor inglés"><g class="mk-todo">
<g class="mk-cola"><circle cx="112" cy="100" r="9" fill="#8e8e98"/><circle cx="118" cy="94" r="6" fill="#a1a1aa"/></g>
<g class="mk-cuerpo"><g fill="#8e8e98"><circle cx="100" cy="112" r="19"/><circle cx="104" cy="126" r="15"/></g>
<g fill="#f4f2ee"><circle cx="80" cy="96" r="17"/><circle cx="70" cy="112" r="22"/><circle cx="82" cy="122" r="20"/><circle cx="64" cy="128" r="16"/></g>
<rect x="66" y="128" width="9" height="18" rx="4.5" fill="#f4f2ee"/><rect x="84" y="128" width="9" height="18" rx="4.5" fill="#f4f2ee"/>
<ellipse cx="70" cy="146" rx="7" ry="3.5" fill="#e4e1da"/><ellipse cx="89" cy="146" rx="7" ry="3.5" fill="#e4e1da"/>
<ellipse class="mk-pata" cx="105" cy="136" rx="10" ry="9" fill="#a1a1aa"/></g>
<g class="mk-cabeza">
<g fill="#8e8e98"><circle cx="52" cy="58" r="11"/><circle cx="108" cy="58" r="11"/></g>
<g fill="#f4f2ee"><circle cx="80" cy="40" r="20"/><circle cx="62" cy="46" r="15"/><circle cx="98" cy="46" r="15"/><circle cx="58" cy="64" r="14"/><circle cx="102" cy="64" r="14"/><circle cx="80" cy="64" r="24"/><circle cx="66" cy="82" r="12"/><circle cx="94" cy="82" r="12"/></g>
${ojos(60, '#ecebe6')}
<path transform="translate(0 -6)" d="M56 54 Q64 42 72 52 Q76 44 80 52 Q84 44 88 52 Q96 42 104 54 Q98 60 90 57 Q84 61 80 57 Q76 61 70 57 Q62 60 56 54Z" fill="#ecebe6"/>
<ellipse cx="80" cy="73" rx="7" ry="5" fill="#1d1d1f"/><ellipse cx="78" cy="71.5" rx="2" ry="1.2" fill="#5a5a5e"/>
<path d="M74 79 Q77 82 80 79 Q83 82 86 79" stroke="#8a5a50" stroke-width="1.5" fill="none" stroke-linecap="round"/>
<ellipse class="mk-boca" cx="80" cy="83" rx="5" ry="5" fill="#c4545b"/>
${collar(90)}
<path class="mk-pata2" d="M118 72 Q126 98 108 114 L100 106 Q112 94 108 74 Z" fill="#a1a1aa"/></g>
${zzz}</g></svg>`;
  if (tipo === 'mestizo') return `<svg viewBox="0 0 160 152" role="img" aria-label="${h(nombre)}, tu perro mestizo"><g class="mk-todo">
<path class="mk-cola" d="M106 106 Q130 98 134 72 Q135 64 130 66 Q126 88 104 98 Z" fill="#8a5528"/>
<g class="mk-cuerpo"><ellipse cx="80" cy="114" rx="29" ry="24" fill="#a8683a"/><ellipse cx="78" cy="119" rx="13" ry="16" fill="#c98d5c"/>
<rect x="67" y="124" width="8" height="22" rx="4" fill="#a8683a"/><rect x="85" y="124" width="8" height="22" rx="4" fill="#a8683a"/>
<ellipse cx="71" cy="146" rx="6.5" ry="3.2" fill="#6b3f1d"/><ellipse cx="89" cy="146" rx="6.5" ry="3.2" fill="#6b3f1d"/>
<ellipse class="mk-pata" cx="103" cy="134" rx="9.5" ry="9" fill="#8a5528"/></g>
<g class="mk-cabeza">
<path d="M58 46 Q44 30 46 58 Q50 70 60 62 Z" fill="#6b3f1d"/><path d="M102 46 Q116 30 114 58 Q110 70 100 62 Z" fill="#6b3f1d"/>
<circle cx="80" cy="60" r="25" fill="#a8683a"/><ellipse cx="80" cy="46" rx="10" ry="8" fill="#b8784a"/>
${ojos(57, '#a8683a')}
<path d="M66 64 Q80 58 94 64 Q98 80 80 84 Q62 80 66 64Z" fill="#2b211b"/>
<ellipse cx="80" cy="68" rx="5.5" ry="4" fill="#0e0b09"/><ellipse cx="78.5" cy="67" rx="1.6" ry="1" fill="#4a3f38"/>
<path d="M74 75 Q77 78 80 75 Q83 78 86 75" stroke="#0e0b09" stroke-width="1.5" fill="none" stroke-linecap="round"/>
<ellipse class="mk-boca" cx="80" cy="80" rx="5" ry="5" fill="#c4545b"/>
${collar(84, '#d70015')}
<path class="mk-pata2" d="M118 72 Q126 98 108 114 L100 106 Q112 94 108 74 Z" fill="#8a5528"/></g>
${zzz}</g></svg>`;
  return MIKE_SVG.replace('aria-label="Mike, tu chihuahua"', `aria-label="${h(nombre)}, tu chihuahua"`).replace(/<text x="80" y="100"[^>]*>MIKE<\/text>/, `<text x="80" y="100" text-anchor="middle" font-size="${placa.length > 5 ? 3.6 : 5}" font-weight="700" fill="#633806" font-family="Arial,sans-serif">${placa}</text>`);
}
const MK = { estado: '', hasta: 0, ultimaAct: Date.now(), t: null };
function mikeVisible() { return !S.meta.mikeOculto && !(navigator.webdriver && !window.__mikePrueba); }
function mikeEstado(e, ms = 0, globo = '') {
  const el = $('#mike'); if (!el) return;
  MK.estado = e; MK.hasta = ms ? Date.now() + ms : 0;
  el.className = 'mk-' + e;
  const g = $('#mike-globo');
  if (g) { g.textContent = globo; g.hidden = !globo; }
}
function mikeElegir() {
  if (!$('#mike') || Date.now() < MK.hasta) return;
  const ahora = new Date(), hh = ahora.getHours(), dw = ahora.getDay();
  const quieto = Date.now() - MK.ultimaAct;
  if (hh >= 21 || hh < 6 || dw === 0 || dw === 6 || quieto > 45000) { if (MK.estado !== 'durmiendo') mikeEstado('durmiendo'); return; }
  const opciones = ['sentado', 'sentado', 'rascando', 'aburrido', 'caminando', 'feliz'];
  const e = opciones[Math.floor(Math.random() * opciones.length)];
  mikeEstado(e, e === 'sentado' ? 0 : 3500);
}
function mikeFestejo(txt = '¡Bien hecho!') { if (!$('#mike')) return; mikeEstado('feliz', 3000, txt); if (!S.meta.mikeMudo) marimbaFinal(); }
function montarMike() {
  let el = $('#mike');
  if (!mikeVisible()) { if (el) el.remove(); return; }
  if (el) return;
  el = document.createElement('div'); el.id = 'mike';
  el.innerHTML = `<div id="mike-globo" hidden></div>${svgMascota()}`;
  document.body.appendChild(el);
  const pos = S.meta.mikePos;
  const colocar = (x, y) => { const w = el.offsetWidth || 74, hgt = el.offsetHeight || 70; x = Math.max(0, Math.min(innerWidth - w, x)); y = Math.max(60, Math.min(innerHeight - hgt - 64, y)); el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto'; };
  if (pos) requestAnimationFrame(() => colocar(pos.x * innerWidth, pos.y * innerHeight));
  let ini = null, movido = false;
  el.addEventListener('pointerdown', ev => { ini = { x: ev.clientX, y: ev.clientY, l: el.getBoundingClientRect().left, t: el.getBoundingClientRect().top }; movido = false; el.setPointerCapture(ev.pointerId); });
  el.addEventListener('pointermove', ev => { if (!ini) return; const dx = ev.clientX - ini.x, dy = ev.clientY - ini.y; if (!movido && Math.hypot(dx, dy) < 8) return; movido = true; colocar(ini.l + dx, ini.t + dy); });
  el.addEventListener('pointerup', () => {
    if (!ini) return; ini = null;
    if (movido) { const r = el.getBoundingClientRect(); setMeta('mikePos', { x: r.left / innerWidth, y: r.top / innerHeight }); return; }
    MK.ultimaAct = Date.now(); mikeEstado('ladrando', 1400, '¡Guau!'); ladridoS();
  });
  mikeEstado('sentado');
  clearInterval(MK.t); MK.t = setInterval(mikeElegir, 4000);
}
['pointerdown', 'keydown', 'scroll'].forEach(t => addEventListener(t, () => {
  const dormido = MK.estado === 'durmiendo';
  MK.ultimaAct = Date.now();
  if (dormido && $('#mike')) { const hh = new Date().getHours(), dw = new Date().getDay(); if (!(hh >= 21 || hh < 6 || dw === 0 || dw === 6)) mikeEstado('feliz', 1500); }
}, { passive: true, capture: true }));
addEventListener('resize', () => { const el = $('#mike'), pos = S.meta.mikePos; if (el && pos) { el.style.left = Math.min(innerWidth - el.offsetWidth, pos.x * innerWidth) + 'px'; el.style.top = Math.min(innerHeight - el.offsetHeight - 64, pos.y * innerHeight) + 'px'; } });
// Festeja cuando un contador de «Sin registrar» llega a cero
function mikeRevisarPendientes(clave, pend, total) {
  const ant = (S.mikePend || {})[clave];
  S.mikePend = { ...(S.mikePend || {}), [clave]: pend };
  if (ant > 0 && pend === 0 && total > 0) mikeFestejo('¡Lista completa!');
}

/* ---------------- Perfil del alumno (v3.2) ---------------- */
function rangoPerfil(per) {
  const f = hoy();
  if (per === 'semana') { const [a] = rangoSemana(f); return [a, f, 'Esta semana']; }
  if (per === 'ciclo') return [config().inicio || '2026-08-01', f, 'Todo el ciclo'];
  return [f.slice(0, 8) + '01', f, MESES[aFecha(f).getMonth()]];
}
function datosPerfil(s, ini, fin) {
  const r = { A: 0, F: 0, porMat: {}, faltas: [], T: 0, AV: 0, N: 0, nTrab: 0 };
  const mat = m => r.porMat[m] || (r.porMat[m] = { A: 0, F: 0, pts: 0, n: 0 });
  for (const it of S.items.values()) {
    if (it.t !== 'r' || it.del || !it.d || it.d.s !== s.id || it.d.f < ini || it.d.f > fin) continue;
    const m = it.d.m || 'TEC', e = it.d.e;
    if (e === 'A') { r.A++; mat(m).A++; } else if (e === 'F') { r.F++; mat(m).F++; r.faltas.push({ f: it.d.f, m }); }
  }
  vivos('a').map(i => i.d).filter(a => a.g === s.g && a.entrega >= ini && a.entrega <= fin && activoEn(s, a.entrega)).forEach(a => {
    const e = estTrabEf(a, s.id).e; if (!e) return;
    const x = mat(matDe(a)); x.n++; r.nTrab++;
    if (e === 'T') { r.T++; x.pts += 1; } else if (e === 'A') { r.AV++; x.pts += 0.5; } else r.N++;
  });
  r.faltas.sort((a, b) => b.f.localeCompare(a.f));
  r.pctAsis = r.A + r.F ? Math.round(100 * r.A / (r.A + r.F)) : null;
  r.cumpl = r.nTrab ? Math.round(100 * (r.T + r.AV / 2) / r.nTrab) : null;
  return r;
}
function vistaAlumno(v, sid) {
  const s = alumno(sid);
  if (!s) { v.innerHTML = '<div class="error">No se encontró al alumno.</div><p><a class="btn" href="#/">Ir al inicio</a></p>'; return; }
  fijarEscuela(escDe(s.g));
  $('#titulo').textContent = 'Perfil del alumno';
  const per = S.perPerfil || 'mes', [ini, fin, txtPer] = rangoPerfil(per);
  const d = datosPerfil(s, ini, fin), f = hoy();
  const incs = incidencias().filter(o => o.s === s.id).sort((a, b) => (b.f + (b.hora || '')).localeCompare(a.f + (a.hora || '')));
  const incsPer = incs.filter(o => o.f >= ini && o.f <= fin);
  const mats = materiasDe(s.g), hoyE = mats.map(m => [m, estado(s.id, f, m)]).filter(([, e]) => e);
  const img = fotoDe(s.id), volver = S.vistaPrevPerfil || `#/lista/${encodeURIComponent(s.g)}`;
  const ESTX = { A: 'Asistencia', F: 'Falta', B: 'Ya no viene' };
  const tot = d.T + d.AV + d.N, pc = n => tot ? (100 * n / tot).toFixed(1) : 0;
  const pend = pendientesTodos().filter(p => !p.hecho && p.g === s.g);
  const baja = (s.bajas || []).some(b => b.desde <= f && (!b.hasta || b.hasta >= f));
  v.innerHTML = `<div class="perfil">
    <div class="pf-cab">
      <a class="pf-volver" href="${h(volver)}">‹ Volver</a>
      <div class="pf-id">
        <button type="button" class="pf-foto" data-acc="foto" data-s="${h(s.id)}" aria-label="${img ? 'Ver o cambiar foto' : 'Agregar foto'}">${img ? `<img src="${img}" alt="">` : `<span>${h(iniciales(s))}</span>`}<i>📷</i></button>
        <div><h2>${h(nombreCompleto(s))}</h2>
          <p>${h(nombreGrupoH(s.g))} · ${h(escuela(escDe(s.g)).corto)}${s.nc ? ` · N.° lista ${h(s.nc)}` : ''}${baja ? ' · <b>ya no viene</b>' : ''}</p>
          <p class="pf-hoy">${hoyE.length ? hoyE.map(([m, e]) => `<span class="est-${e}">Hoy ${h(nombreMateria(m, s.g).replace(/ (I|II|III)$/, ''))}: ${ESTX[e] || e}</span>`).join('') : '<span>Hoy: sin registrar</span>'}</p></div>
      </div>
    </div>
    <div class="seg pf-seg">${[['semana', 'Semana'], ['mes', 'Mes'], ['ciclo', 'Ciclo']].map(([k, t]) => `<button type="button" data-acc="per" data-p="${k}" class="${per === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="pf-stats">
      <div class="pf-st ok"><b>${d.A}</b><span>Asistencias${d.pctAsis != null ? ` · ${d.pctAsis}%` : ''}</span></div>
      <div class="pf-st mal"><b>${d.F}</b><span>Faltas</span></div>
      <div class="pf-st tr"><b>${d.cumpl == null ? '—' : d.cumpl + '%'}</b><span>Trabajos cumplidos</span></div>
      <div class="pf-st inc"><b>${incsPer.length}</b><span>Incidencias</span></div>
    </div>
    <button type="button" class="btn pf-inc" data-acc="inc" data-s="${h(s.id)}">📝 Registrar incidencia</button>
    <div class="card">
      <h3>Trabajos · ${h(txtPer)}</h3>
      ${tot ? `<div class="pf-barra"><span style="width:${pc(d.T)}%;background:var(--verde)"></span><span style="width:${pc(d.AV)}%;background:var(--ambar)"></span><span style="width:${pc(d.N)}%;background:var(--rojo)"></span></div>
      <p class="tenue">${d.T} terminó · ${d.AV} avance · ${d.N} no hizo nada (de ${tot} actividades)</p>` : '<p class="tenue">Sin trabajos registrados en este periodo.</p>'}
      ${mats.length ? `<h3>Por materia</h3><ul class="pf-lista">${mats.map(m => { const x = d.porMat[m] || { A: 0, F: 0, n: 0, pts: 0 }; return `<li><span>${h(nombreMateria(m, s.g))}</span><span class="tenue">${x.A} asist. · ${x.F} falta(s) · ${x.n ? Math.round(100 * x.pts / x.n) + '% trabajos' : 'sin trabajos'}</span></li>`; }).join('')}</ul>` : ''}
    </div>
    <div class="card">
      <h3>Faltas · ${h(txtPer)}</h3>
      ${d.faltas.length ? `<ul class="pf-lista">${d.faltas.slice(0, 12).map(x => `<li><span>${h(fmtLargo(x.f))}</span><span class="pf-f">${h(nombreMateria(x.m, s.g).replace(/ (I|II|III)$/, ''))}</span></li>`).join('')}</ul>${d.faltas.length > 12 ? `<p class="tenue">y ${d.faltas.length - 12} más.</p>` : ''}` : '<p class="tenue">Sin faltas en este periodo. 🎉</p>'}
    </div>
    <div class="card">
      <h3>Incidencias (bitácora) · todas</h3>
      ${incs.length ? `<ul class="pf-lista">${incs.map(o => `<li><a href="#/inc/${encodeURIComponent(o.id)}"><span>Folio ${folioTxt(o.folio)} · ${h(fmtF(o.f))} · ${h(tiposTxt(o) || 'sin tipo')}</span><span class="${incCompleta(o) ? 'pf-ok' : 'pf-pend'}">${incCompleta(o) ? 'Lista' : 'Por redactar'}</span></a></li>`).join('')}</ul>` : '<p class="tenue">Sin incidencias registradas.</p>'}
    </div>
    ${pend.length ? `<div class="card"><h3>Pendientes con su grupo</h3><ul class="pf-lista">${pend.map(p => `<li><span>${h(p.txt)}</span><span class="tenue">${h(etiquetaFecha(p))}</span></li>`).join('')}</ul></div>` : ''}
  </div>`;
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    if (b.dataset.acc === 'per') { S.perPerfil = b.dataset.p; render(); }
    else if (b.dataset.acc === 'foto') abrirFoto(s.id);
    else if (b.dataset.acc === 'inc') { await abrirIncidencia(s.id, hoy(), materiaDeHoy(s.g) || mats[0] || 'TEC'); render(); }
  };
}

/* ---------------- Evidencias fotográficas (v3.2) ----------------
   Las fotos se guardan SOLO en este dispositivo (base aparte), porque pesan
   demasiado para la Hoja de Google de sincronización. */
let EVDB = null;
function evDB() {
  if (EVDB) return Promise.resolve(EVDB);
  return new Promise((res, rej) => {
    const r = indexedDB.open('asistencia-evidencias', 1);
    r.onupgradeneeded = () => { const st = r.result.createObjectStore('fotos', { keyPath: 'id' }); st.createIndex('gm', 'gm'); };
    r.onsuccess = () => { EVDB = r.result; res(EVDB); };
    r.onerror = () => rej(r.error);
  });
}
async function evOp(modo, fn) { const db = await evDB(); return new Promise((res, rej) => { const t = db.transaction('fotos', modo), st = t.objectStore('fotos'); const out = fn(st); t.oncomplete = () => res(out && 'result' in out ? out.result : out); t.onerror = () => rej(t.error); }); }
const evTodas = gm => evOp('readonly', st => gm ? st.index('gm').getAll(gm) : st.getAll());
const evGuardar = foto => evOp('readwrite', st => st.put(foto));
const evBorrar = id => evOp('readwrite', st => st.delete(id));
async function reducirEvidencia(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('formato no compatible')); i.src = url; });
    const max = 1280, k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(im, 0, 0, c.width, c.height);
    return { img: c.toDataURL('image/jpeg', 0.72), w: c.width, hgt: c.height };
  } finally { URL.revokeObjectURL(url); }
}
let entradaEv = null, evPara = null;
function pedirEvidencia(g, m, f) {
  evPara = { g, m, f: f || hoy() };
  if (!entradaEv) {
    entradaEv = document.createElement('input');
    entradaEv.type = 'file'; entradaEv.accept = 'image/*'; entradaEv.multiple = true; entradaEv.hidden = true;
    document.body.appendChild(entradaEv);
    entradaEv.onchange = async () => {
      const files = [...entradaEv.files], p = evPara; entradaEv.value = '';
      if (!files.length || !p) return;
      const act = vivos('a').map(i => i.d).find(a => a.g === p.g && matDe(a) === p.m && a.entrega === p.f && a.nombre);
      const r = await dialogo({ titulo: `📷 ${files.length} foto(s) · ${nombreGrupoH(p.g)} · ${nombreMateria(p.m, p.g)}`, ok: 'Guardar evidencia',
        html: `<label class="campo"><span>Actividad o tema</span><input type="text" name="t" value="${h(act ? act.nombre : '')}" placeholder="Ej. Canción con teclado"></label>
          <label class="campo"><span>Descripción (opcional)</span><textarea name="d" rows="2" placeholder="Ej. Los equipos ensayan la melodía"></textarea></label>
          <label class="campo"><span>Fecha</span><input type="date" name="f" value="${h(p.f)}"></label>
          <p class="tenue">Las fotos se guardan en este dispositivo para tu informe.</p>` });
      if (!r) return;
      const t = r.querySelector('[name=t]').value.trim(), d = r.querySelector('[name=d]').value.trim(), f = r.querySelector('[name=f]').value || p.f;
      let ok = 0;
      for (const file of files) {
        try { const x = await reducirEvidencia(file); await evGuardar({ id: 'e' + Date.now().toString(36) + aleatorio(4), gm: p.g + '|' + p.m, g: p.g, m: p.m, esc: escDe(p.g), f, t, d, ...x, creada: new Date().toISOString() }); ok++; }
        catch (e) { toast('No se pudo usar una imagen: ' + (e.message || e), { ms: 6000 }); }
      }
      if (ok) { toast(`${ok} evidencia(s) guardada(s).`, { accion: 'Ver', alPulsar: () => { location.hash = `#/evidencias/${encodeURIComponent(p.g)}/${p.m}`; } }); if (S.vistaActual === 'evidencias') render(); }
    };
  }
  entradaEv.click();
}
function vistaEvidencias(v, gid, m) {
  const esc = escActual() || '202';
  const ops = []; gruposEsc(esc).forEach(g => materiasDe(g.id).forEach(mm => ops.push([g.id, mm])));
  if (!ops.length) { v.innerHTML = '<div class="card"><h2>Evidencias</h2><p class="tenue">No hay grupos en esta escuela.</p></div>'; return; }
  const foco = claseQueToca();
  if (!gid || !grupo(gid)) { const x = foco && escDe(foco.c.g) === esc ? [foco.c.g, foco.c.m] : (S.evSel || ops[0]); location.replace(`#/evidencias/${encodeURIComponent(x[0])}/${x[1]}`); return; }
  m = m || materiasDe(gid)[0] || 'TEC'; S.evSel = [gid, m];
  $('#titulo').textContent = 'Evidencias · ' + nombreGrupoH(gid);
  const f = hoy(), ini = S.evIni || f.slice(0, 8) + '01', fin = S.evFin || f;
  v.innerHTML = `<div class="card">
      <h2>📷 Evidencias de trabajo</h2>
      <label class="campo"><span>Grupo y materia</span><select id="ev-gm">${ops.map(([g, mm]) => `<option value="${h(g + '|' + mm)}"${g === gid && mm === m ? ' selected' : ''}>${h(nombreGrupoH(g))} · ${h(nombreMateria(mm, g))}</option>`).join('')}</select></label>
      <button type="button" class="btn primary ev-tomar" data-acc="ev-tomar">📷 Tomar o elegir fotos</button>
      <p class="tenue">Las fotos se guardan solo en este dispositivo (no se sincronizan) para que no se llene tu Hoja de Google.</p>
    </div>
    <div class="card"><h3>Informe de evidencias</h3>
      <div class="fila"><label class="campo" style="flex:1;min-width:140px"><span>Desde</span><input type="date" id="ev-ini" value="${h(ini)}"></label><label class="campo" style="flex:1;min-width:140px"><span>Hasta</span><input type="date" id="ev-fin" value="${h(fin)}"></label></div>
      <button type="button" class="btn" data-acc="ev-imp">🖨️ Imprimir informe (PDF)</button>
    </div>
    <div id="ev-galeria"><p class="tenue">Cargando fotos…</p></div>`;
  const pintar = async () => {
    const todas = (await evTodas(gid + '|' + m)).sort((a, b) => (b.f + b.creada).localeCompare(a.f + a.creada));
    const gal = $('#ev-galeria'); if (!gal) return;
    if (!todas.length) { gal.innerHTML = '<div class="card"><p class="tenue">Aún no hay fotos de este grupo y materia. Toca «📷 Tomar o elegir fotos».</p></div>'; return; }
    const porDia = {}; todas.forEach(x => (porDia[x.f] = porDia[x.f] || []).push(x));
    gal.innerHTML = Object.entries(porDia).map(([dia, xs]) => `<div class="card"><h3>${h(fmtLargo(dia))}</h3><div class="ev-grid">${xs.map(x => `<button type="button" class="ev-ft" data-acc="ev-ver" data-id="${h(x.id)}"><img src="${x.img}" alt="${h(x.t || 'Evidencia')}" loading="lazy">${x.t ? `<span>${h(x.t)}</span>` : ''}</button>`).join('')}</div></div>`).join('');
    S.evCache = todas;
  };
  pintar();
  $('#ev-gm').onchange = e => { const [g, mm] = e.target.value.split('|'); location.hash = `#/evidencias/${encodeURIComponent(g)}/${mm}`; };
  $('#ev-ini').onchange = e => { S.evIni = e.target.value; };
  $('#ev-fin').onchange = e => { S.evFin = e.target.value; };
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    if (b.dataset.acc === 'ev-tomar') pedirEvidencia(gid, m, hoy());
    else if (b.dataset.acc === 'ev-imp') imprimirEvidencias(gid, m, $('#ev-ini').value || ini, $('#ev-fin').value || fin);
    else if (b.dataset.acc === 'ev-ver') {
      const x = (S.evCache || []).find(y => y.id === b.dataset.id); if (!x) return;
      const r = await dialogo({ titulo: x.t || 'Evidencia', ok: 'Guardar cambios', html: `<img src="${x.img}" alt="" class="ev-grande">
        <label class="campo"><span>Actividad o tema</span><input type="text" name="t" value="${h(x.t || '')}"></label>
        <label class="campo"><span>Descripción</span><textarea name="d" rows="2">${h(x.d || '')}</textarea></label>
        <label class="campo"><span>Fecha</span><input type="date" name="f" value="${h(x.f)}"></label>
        <p><button type="button" class="btn danger small" id="ev-borrar">Eliminar foto</button></p>`,
        alAbrir: c => { c.querySelector('#ev-borrar').onclick = async () => { if (await confirmar('Eliminar foto', 'Esta foto se borrará de este dispositivo. No se puede recuperar.', 'Eliminar')) { await evBorrar(x.id); toast('Foto eliminada.'); pintar(); } }; } });
      if (!r) return;
      await evGuardar({ ...x, t: r.querySelector('[name=t]').value.trim(), d: r.querySelector('[name=d]').value.trim(), f: r.querySelector('[name=f]').value || x.f });
      toast('Evidencia actualizada.'); pintar();
    }
  };
}
async function imprimirEvidencias(gid, m, ini, fin) {
  const xs = (await evTodas(gid + '|' + m)).filter(x => x.f >= ini && x.f <= fin).sort((a, b) => (a.f + a.creada).localeCompare(b.f + b.creada));
  if (!xs.length) { toast('No hay fotos en ese periodo.'); return; }
  const esc = escDe(gid), db = typeof datosBit === 'function' ? datosBit(esc) : { nombre: nombreEscuelaReporte(esc), cct: '' };
  const pag = []; for (let i = 0; i < xs.length; i += 4) pag.push(xs.slice(i, i + 4));
  let st = $('#estilo-pagina'); if (!st) { st = document.createElement('style'); st.id = 'estilo-pagina'; document.head.appendChild(st); }
  st.textContent = '@page{size:letter portrait;margin:12mm 14mm}';
  $('#impresion').innerHTML = `<div class="evi">${pag.map((p, k) => `<section class="evi-pag">
    <div class="evi-cab"><div><b>${h(db.nombre)}</b>${db.cct ? ` · C.C.T. ${h(db.cct)}` : ''}<br>Docente: ${h(typeof docenteBit === 'function' ? docenteBit() : '')}</div><div class="evi-der">EVIDENCIAS DE TRABAJO<br><small>${h(nombreGrupoH(gid))} · ${h(nombreMateria(m, gid))} · ${h(fmtF(ini))} al ${h(fmtF(fin))}</small></div></div>
    <div class="evi-grid">${p.map(x => `<figure><img src="${x.img}" alt=""><figcaption><b>${h(fmtF(x.f))}${x.t ? ' · ' + h(x.t) : ''}</b>${x.d ? `<br>${h(x.d)}` : ''}</figcaption></figure>`).join('')}</div>
    <div class="evi-pie">Página ${k + 1} de ${pag.length} · ${xs.length} evidencia(s)</div></section>`).join('')}</div>`;
  setTimeout(() => window.print(), 150);
}

/* ---------------- Mis pendientes (v3.0) ---------------- */
function pendientesTodos() { return vivos('n').map(i => i.d); }
function pendEsc(d) { return d.g ? escDe(d.g) : (d.esc || '202'); }
function pendUrgente(d) { if (d.hecho) return false; const f = hoy(); return d.f < f || (d.f === f && bloqueoNatural(f, pendEsc(d))); }
function pendAbiertos() {
  return pendientesTodos().filter(d => !d.hecho).sort((a, b) => (pendUrgente(b) - pendUrgente(a)) || (a.f || '9').localeCompare(b.f || '9') || (b.imp ? 1 : 0) - (a.imp ? 1 : 0) || String(a.creado).localeCompare(String(b.creado)));
}
function pendUrgentesHoy() { return pendientesTodos().filter(pendUrgente); }
function pendDelGrupo(gid, m) { return pendientesTodos().filter(d => !d.hecho && d.g === gid && (!d.m || !m || d.m === m) && d.f <= sumarDias(hoy(), 14)); }
function proxClase(gid, m) {
  const ahora = new Date(), f0 = hoy(), mm = ahora.getHours() * 60 + ahora.getMinutes(), dias = diasDe(gid, m), sc = sinClaseSet();
  for (let i = 0; i < 60; i++) {
    const f = sumarDias(f0, i), dw = aFecha(f).getDay();
    if (!dias.includes(dw) || sc.has(f)) continue;
    if (i === 0 && !sesionesDelDia(dw).some(x => x.c.g === gid && x.c.m === m && aMin(x.ini) > mm)) continue;
    return f;
  }
  return sumarDias(f0, 1);
}
function etiquetaFecha(d) {
  const f = hoy();
  if (d.hecho) return 'Hecho';
  if (d.f < f) return `Atrasado · ${fmtCorta(d.f)}`;
  if (d.f === f) return 'Para hoy';
  if (d.f === sumarDias(f, 1)) return 'Mañana';
  return fmtCorta(d.f);
}
function fmtCorta(s) { const d = aFecha(s); return `${DIAS[d.getDay()].slice(0, 3).toLowerCase()} ${d.getDate()} ${MESES[d.getMonth()].slice(0, 3).toLowerCase()}`; }
function htmlPendiente(d) {
  const urg = pendUrgente(d), g = d.g && grupo(d.g);
  return `<div class="pn${urg ? ' urg' : ''}${d.hecho ? ' hecho' : ''}">
    <button type="button" class="pn-ck" data-acc="pend-ok" data-id="${h(d.id)}" aria-label="${d.hecho ? 'Marcar como pendiente' : 'Marcar como hecho'}">${d.hecho ? '✓' : ''}</button>
    <button type="button" class="pn-t" data-acc="pend-ed" data-id="${h(d.id)}"><span>${h(d.txt)}</span><span class="pn-tags">${urg ? '<i class="tg u">Urgente</i>' : d.imp && !d.hecho ? '<i class="tg i">Importante</i>' : ''}${g ? `<i class="tg g">${h(nombreGrupoH(d.g))}${d.m ? ' · ' + h(nombreMateria(d.m, d.g)) : ''}</i>` : '<i class="tg">General</i>'}<i class="tg">${h(etiquetaFecha(d))}</i></span></button></div>`;
}
function htmlCardPendientes() {
  const abiertos = pendAbiertos(), urg = abiertos.filter(pendUrgente);
  const hechosHoy = pendientesTodos().filter(d => d.hecho && d.hechoF === hoy());
  const ver = S.verTodosPend ? abiertos : abiertos.slice(0, 6);
  const fin = finJornada('202').replace(/^(\d+):/, (x, hh) => (Number(hh) > 12 ? Number(hh) - 12 : Number(hh)) + ':');
  return `<div class="card dash-c mis-pend" id="mis-pend">
    <div class="dash-ct"><b class="mp-tit">Mis pendientes</b><button type="button" class="btn primary small" data-acc="pend-add">＋ Agregar</button></div>
    ${urg.length && !S.alertaVista ? `<div class="mp-alerta"><span class="camp">🔔</span><span><span>¡Tienes <b>${urg.length}</b> pendiente(s) de hoy sin hacer!</span><small>Ya terminó tu jornada${urg.every(d => pendEsc(d) === '202') ? ` (${fin})` : ''}</small></span><button type="button" class="btn small" data-acc="pend-visto">Ya lo vi</button></div>` : ''}
    ${ver.map(htmlPendiente).join('') || '<p class="tenue mp-vacio">No tienes pendientes. Toca «＋ Agregar» para anotar uno.</p>'}
    ${abiertos.length > 6 ? `<button type="button" class="btn small" data-acc="pend-todos">${S.verTodosPend ? 'Ver menos' : `Ver los ${abiertos.length}`}</button>` : ''}
    ${hechosHoy.map(htmlPendiente).join('')}
  </div>`;
}
function opcionesPara() {
  const ops = [['', '', 'General']];
  escuelas().forEach(e => gruposEsc(e.id).forEach(g => materiasDe(g.id).forEach(m => ops.push([g.id, m, `${g.nombre}${materiasDe(g.id).length > 1 || e.id !== '202' ? ' · ' + nombreMateria(m, g.id).replace(/ (I|II|III)$/, '') : ''}${escuelasEnUso().length > 1 ? ` (${e.corto.replace('EST ', '')})` : ''}`]))));
  return ops;
}
async function editarPendiente(id, def = {}) {
  const d0 = id ? pendientesTodos().find(x => x.id === id) : null;
  const d = d0 || { txt: '', g: def.g || '', m: def.m || '', f: hoy(), imp: false };
  const ops = opcionesPara(), clave = (d.g || '') + '|' + (d.m || '');
  const cuando = d0 ? 'fecha' : 'hoy';
  const r = await dialogo({
    titulo: d0 ? 'Editar pendiente' : 'Nuevo pendiente', ok: 'Guardar',
    html: `<label class="campo"><span>¿Qué tienes que hacer?</span><textarea name="txt" rows="2" placeholder="Ej. Hacer canción con los niños en el teclado">${h(d.txt)}</textarea></label>
      <p class="mini-tit">¿Para quién?</p><div class="chips">${ops.map(([g, m, t]) => `<label class="chip"><input type="radio" name="para" value="${h(g + '|' + m)}"${g + '|' + m === clave ? ' checked' : ''}><span>${h(t)}</span></label>`).join('')}</div>
      <p class="mini-tit">¿Para cuándo?</p><div class="chips">
        <label class="chip"><input type="radio" name="cuando" value="hoy"${cuando === 'hoy' ? ' checked' : ''}><span>Hoy</span></label>
        <label class="chip"><input type="radio" name="cuando" value="man"><span>Mañana</span></label>
        <label class="chip"><input type="radio" name="cuando" value="prox"><span>Próxima clase del grupo</span></label>
        <label class="chip"><input type="radio" name="cuando" value="fecha"${cuando === 'fecha' ? ' checked' : ''}><span>Elegir fecha</span></label></div>
      <label class="campo"><span>Fecha</span><input type="date" name="f" value="${h(d.f || hoy())}"></label>
      <div class="chips"><label class="chip"><input type="checkbox" name="imp"${d.imp ? ' checked' : ''}><span>⭐ Importante</span></label></div>
      ${d0 ? `<p><button type="button" class="btn danger small" id="pn-borrar">Eliminar pendiente</button></p>` : ''}
      <p class="tenue" id="pn-aviso"></p>`,
    alAbrir: cuerpo => {
      const fIn = cuerpo.querySelector('[name=f]');
      const calc = () => {
        const c = (cuerpo.querySelector('[name=cuando]:checked') || {}).value, [g, m] = (cuerpo.querySelector('[name=para]:checked') || { value: '|' }).value.split('|');
        const av = cuerpo.querySelector('#pn-aviso');
        if (c === 'hoy') fIn.value = hoy(); else if (c === 'man') fIn.value = sumarDias(hoy(), 1);
        else if (c === 'prox') { if (g) { fIn.value = proxClase(g, m); av.textContent = `Próxima clase: ${fmtLargo(fIn.value)}.`; return; } av.textContent = 'Elige un grupo para calcular su próxima clase.'; return; }
        av.textContent = '';
      };
      cuerpo.querySelectorAll('[name=cuando],[name=para]').forEach(x => x.addEventListener('change', calc));
      fIn.addEventListener('change', () => { const r = cuerpo.querySelector('[name=cuando][value=fecha]'); if (r) r.checked = true; });
      const bb = cuerpo.querySelector('#pn-borrar');
      if (bb) bb.onclick = async () => { if (await confirmar('Eliminar pendiente', '¿Eliminar este pendiente?', 'Eliminar')) { await guardar([{ t: 'n', id: d0.id, d: d0, del: true }]); toast('Pendiente eliminado.'); render(); } };
      setTimeout(() => cuerpo.querySelector('[name=txt]').focus(), 50);
    },
  });
  if (!r) return;
  const txt = r.querySelector('[name=txt]').value.trim();
  if (!txt) { toast('No se guardó: escribe qué tienes que hacer.'); return; }
  const [g, m] = (r.querySelector('[name=para]:checked') || { value: '|' }).value.split('|');
  const nuevo = { ...d, id: d0 ? d0.id : 'n' + Date.now().toString(36) + aleatorio(4), txt, g, m, esc: g ? escDe(g) : (escActual() || '202'), f: r.querySelector('[name=f]').value || hoy(), imp: r.querySelector('[name=imp]').checked, creado: d.creado || new Date().toISOString() };
  await guardar([{ t: 'n', id: nuevo.id, d: nuevo }]);
  toast(d0 ? 'Pendiente actualizado.' : `Pendiente guardado · ${etiquetaFecha(nuevo).toLowerCase()}.`);
  revisarAlerta(false); render();
}
async function marcarPendiente(id) {
  const d = pendientesTodos().find(x => x.id === id); if (!d) return;
  const n = { ...d, hecho: !d.hecho, hechoF: d.hecho ? null : hoy() };
  await guardar([{ t: 'n', id, d: n }]);
  if (n.hecho) { const quedan = pendUrgentesHoy().length; mikeFestejo(quedan ? '¡Uno menos!' : '¡Todo listo!'); }
  revisarAlerta(false); render();
}
async function manejarPendiente(acc, b) {
  if (acc === 'ev-rapida') { pedirEvidencia(b.dataset.g, b.dataset.m, S.vistaActual === 'lista' ? S.fechaLista : S.vistaActual === 'trabajos' ? S.fechaTrab : hoy()); return true; }
  if (acc === 'pend-add') { editarPendiente(null, { g: b.dataset.g || '', m: b.dataset.m || '' }); return true; }
  if (acc === 'pend-ok') { marcarPendiente(b.dataset.id); return true; }
  if (acc === 'pend-ed') { editarPendiente(b.dataset.id); return true; }
  if (acc === 'pend-visto') { S.alertaVista = true; revisarAlerta(false); render(); return true; }
  if (acc === 'pend-todos') { S.verTodosPend = !S.verTodosPend; render(); return true; }
  return false;
}
function htmlPendGrupo(gid, m) {
  const ps = pendDelGrupo(gid, m);
  return `<div class="pend-grupo">${ps.map(d => `<div class="pg${pendUrgente(d) ? ' urg' : ''}"><span>📌 <b>${h(d.txt)}</b><small>${h(etiquetaFecha(d))}</small></span><button type="button" class="btn small" data-acc="pend-ok" data-id="${h(d.id)}">Hecho</button></div>`).join('')}
    <div class="pg-acc"><button type="button" class="pg-add" data-acc="pend-add" data-g="${h(gid)}" data-m="${h(m)}">＋ Pendiente para este grupo</button><button type="button" class="pg-add" data-acc="ev-rapida" data-g="${h(gid)}" data-m="${h(m)}">📷 Foto de evidencia</button><a class="pg-add" href="#/evidencias/${encodeURIComponent(gid)}/${h(m)}">Ver evidencias</a></div></div>`;
}
/* -- Alerta roja y sonido -- */
function alarmaS() { if (!audioCtx(false)) return; [0, 0.5].forEach(b => [[988, 0], [784, 0.14], [988, 0.28]].forEach(([f, c]) => { notaS(f, 0.16, 0.12, 'triangle', b + c); notaS(f * 2, 0.08, 0.03, 'sine', b + c); })); }
function revisarAlerta(conSonido) {
  const urg = pendUrgentesHoy(), activa = urg.length > 0 && !S.alertaVista;
  document.body.classList.toggle('alerta-pend', activa && (S.vistaActual === '' || S.vistaActual === 'inicio'));
  if (!activa) { S.alertaSono = false; return; }
  if (!S.alertaSono || conSonido) {
    if (audioCtx(false)) { S.alertaSono = true; alarmaS(); setTimeout(() => { if ($('#mike')) { mikeEstado('ladrando', 1600, '¡Tienes pendientes!'); ladridoS(); } }, 900); }
  }
  if ($('#mike') && MK.estado !== 'ladrando' && Date.now() > MK.hasta) mikeEstado('aburrido', 3800, '¡Pendientes!');
}
setInterval(() => { if (document.visibilityState === 'visible') revisarAlerta(false); }, 60000);

/* ---------------- Inicio moderno (v2.7) ---------------- */
function partesDocente() {
  const w = docenteBit().trim().split(/\s+/);
  const tit = /\.$/.test(w[0]) ? w.shift() : '';
  const nombres = w.length > 2 ? w.slice(0, -2).join(' ') : w.join(' ');
  return { formal: (tit ? tit + ' ' : '') + nombres, nombre: nombres };
}
function saludoHora() { const hh = new Date().getHours(); return hh < 12 ? 'Buenos días' : hh < 19 ? 'Buenas tardes' : 'Buenas noches'; }
function textoVacaciones(f) {
  const sc = (config().sinClase || []).filter(x => /vacaciones/i.test(x.m)).map(x => x.f).sort();
  if (sc.includes(f)) return '¡Felices vacaciones!';
  const prox = sc.find(x => x > f);
  const dif = x => Math.round((aFecha(x) - aFecha(f)) / 864e5);
  if (prox) { const n = dif(prox); return n === 1 ? 'Mañana empiezan las vacaciones' : `Faltan ${n} días para vacaciones`; }
  const fin = config().fin; if (fin && fin > f) return `Faltan ${dif(fin)} días para fin de ciclo`;
  return '';
}
function pctAsist(esc, fechas) {
  const gs = new Set(gruposEsc(esc).map(g => g.id)), fs = new Set(fechas);
  let a = 0, fa = 0; const por = {};
  for (const it of S.items.values()) {
    if (it.t !== 'r' || it.del || !it.d || !fs.has(it.d.f) || !gs.has(it.d.g)) continue;
    const x = por[it.d.f] || (por[it.d.f] = { a: 0, f: 0 });
    if (it.d.e === 'A') { a++; x.a++; } else if (it.d.e === 'F') { fa++; x.f++; }
  }
  const p = (A, F) => A + F ? Math.round(100 * A / (A + F)) : null;
  return { total: p(a, fa), dia: Object.fromEntries(Object.entries(por).map(([k, v]) => [k, p(v.a, v.f)])) };
}
function cumplimientoGrupo(gid, ini, fin) {
  const acts = vivos('a').map(i => i.d).filter(a => a.diaria && a.g === gid && a.entrega >= ini && a.entrega <= fin);
  let pts = 0, n = 0;
  acts.forEach(a => alumnosDeLista(gid, a.entrega).forEach(s => { const e = estTrabEf(a, s.id).e; if (!e) return; n++; pts += e === 'T' ? 1 : e === 'A' ? 0.5 : 0; }));
  return n ? Math.round(100 * pts / n) : null;
}
function alumnosEnRiesgo(esc) {
  const f = hoy(), desde = sumarDias(f, -30), r = [];
  const faltas = {};
  for (const it of S.items.values()) if (it.t === 'r' && !it.del && it.d && it.d.e === 'F' && it.d.f >= desde && it.d.f <= f) faltas[it.d.s] = (faltas[it.d.s] || 0) + 1;
  gruposEsc(esc).forEach(g => {
    const acts = vivos('a').map(i => i.d).filter(a => a.diaria && a.g === g.id && a.entrega <= f).sort((x, y) => y.entrega.localeCompare(x.entrega)).slice(0, 5);
    alumnosDe(g.id).filter(s => activoEn(s, f)).forEach(s => {
      const nNada = acts.filter(a => estTrabEf(a, s.id).e === 'N').length, nF = faltas[s.id] || 0;
      const motivos = [];
      if (nF >= 3) motivos.push(`${nF} faltas en 30 días`);
      if (nNada >= 3) motivos.push(`${nNada} de sus últimas ${acts.length} actividades sin trabajar`);
      if (motivos.length) r.push({ s, motivos });
    });
  });
  return r;
}
function anilloClase(pct, centro, abajo) {
  const r = 34, c = 2 * Math.PI * r, l = Math.max(0, Math.min(1, pct)) * c;
  return `<svg class="anillo" width="78" height="78" viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="${r}" fill="none" stroke="#1d4f86" stroke-width="9"/><circle cx="42" cy="42" r="${r}" fill="none" stroke="#5dcaa5" stroke-width="9" stroke-linecap="round" stroke-dasharray="${l.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 42 42)"/><text x="42" y="41" text-anchor="middle" class="a1">${h(centro)}</text><text x="42" y="57" text-anchor="middle" class="a2">${h(abajo)}</text></svg>`;
}
function tarjetaHero(ahora) {
  const d = ahora.getDay(), mm = ahora.getHours() * 60 + ahora.getMinutes(), f = ymd(ahora);
  const motivo = sinClaseSet().get(f);
  const ses = d >= 1 && d <= 5 && !motivo ? sesionesDelDia(d) : [];
  const act = ses.find(o => mm >= aMin(o.ini) && mm < aMin(o.fin)), sig = ses.find(o => aMin(o.ini) > mm && o !== act);
  const txt = o => `${nombreGrupoH(o.c.g)} · ${nombreMateria(o.c.m, o.c.g)}`;
  const btn = o => grupo(o.c.g) ? `<a class="hero-btn" href="#/lista/${encodeURIComponent(o.c.g)}/${o.c.m}">✓ Pasar lista</a>` : '';
  if (act) {
    const dur = aMin(act.fin) - aMin(act.ini), falta = aMin(act.fin) - mm;
    return `<div class="hero">${anilloClase((dur - falta) / dur, String(falta), 'min')}<div class="hero-t"><span class="hero-et">● En clase ahora · ${h(escuela(act.esc).corto)}</span><b>${h(txt(act))}</b><small>${act.ini} – ${act.fin}${sig ? ` · sigue ${h(nombreGrupoH(sig.c.g))} a las ${sig.ini}` : ''}</small>${btn(act)}</div></div>`;
  }
  if (sig) {
    const falta = aMin(sig.ini) - mm;
    return `<div class="hero">${anilloClase(0, falta > 99 ? Math.round(falta / 60) + 'h' : String(falta), falta > 99 ? 'aprox.' : 'min')}<div class="hero-t"><span class="hero-et">Siguiente clase · ${h(escuela(sig.esc).corto)}</span><b>${h(txt(sig))}</b><small>Empieza a las ${sig.ini}</small>${btn(sig)}</div></div>`;
  }
  const msg = d < 1 || d > 5 ? 'Fin de semana' : motivo ? motivo : ses.length ? 'Jornada terminada' : 'Hoy no tienes clases';
  const sub = d < 1 || d > 5 ? '¡Descansa!' : motivo ? 'Sin clases según tu calendario' : ses.length ? `Diste ${ses.length} clase(s) hoy` : '';
  return `<div class="hero">${anilloClase(ses.length && !motivo ? 1 : 0, ses.length && !motivo ? '✓' : '—', '')}<div class="hero-t"><span class="hero-et">Hoy</span><b>${h(msg)}</b><small>${h(sub)}</small></div></div>`;
}
function pendientesHoy(ahora) {
  const d = ahora.getDay(), mm = ahora.getHours() * 60 + ahora.getMinutes(), f = ymd(ahora);
  const ses = d >= 1 && d <= 5 && !sinClaseSet().has(f) ? sesionesDelDia(d).filter(o => grupo(o.c.g)) : [];
  const listas = [], trabs = [];
  ses.forEach(o => {
    const al = alumnosDeLista(o.c.g, f);
    if (aMin(o.ini) <= mm && al.length && al.some(s => !estado(s.id, f, o.c.m))) listas.push(o);
    if (aMin(o.fin) <= mm) { const a = actDiariaPseudo(o.c.g, o.c.m, f); if (al.some(s => !estTrabEf(a, s.id).e)) trabs.push(o); }
  });
  return { listas, trabs };
}
function vistaInicio(v) {
  $('#titulo').textContent = 'Inicio';
  if (!grupos().length) {
    v.innerHTML = `<div class="card"><h2>Bienvenido</h2>
      <p>Aún no hay grupos en este dispositivo.</p>
      <p><a class="btn primary" href="#/importar">Importar mi archivo «reporte»</a></p>
      <p class="tenue">¿Ya los importaste en otro dispositivo? Ve a <a href="#/config">Configuración → Sincronización</a> y vincula este dispositivo para descargarlos.</p></div>`;
    return;
  }
  const ahora = new Date(), f = ymd(ahora), dw = ahora.getDay(), mm = ahora.getHours() * 60 + ahora.getMinutes();
  const ses = dw >= 1 && dw <= 5 && !sinClaseSet().has(f) ? sesionesDelDia(dw) : [];
  const actual = ses.find(o => mm >= aMin(o.ini) && mm < aMin(o.fin)), sig = ses.find(o => aMin(o.ini) > mm && o !== actual);
  const foco = actual || sig;
  const destacada = (foco || {}).esc;
  const escs = escuelas().filter(e => gruposEsc(e.id).length);
  const escSt = S.escStats && escs.some(e => e.id === S.escStats) ? S.escStats : (escActual() && escs.some(e => e.id === escActual()) ? escActual() : (escs[0] || {}).id || '202');
  const pd = partesDocente(), vac = textoVacaciones(f);
  const pendArriba = pendUrgentesHoy().length > 0;
  // accesos
  const escA = escActual() || (foco ? foco.esc : '202');
  const ult = S.meta['ultimoGrupo_' + escA];
  const gLista = foco && grupo(foco.c.g) ? `#/lista/${encodeURIComponent(foco.c.g)}/${foco.c.m}` : '#/lista';
  const gTrab = foco && grupo(foco.c.g) ? `#/trabajos/${encodeURIComponent(foco.c.g)}/${foco.c.m}` : ult && grupo(ult) ? `#/trabajos/${encodeURIComponent(ult)}` : '#/lista';
  const icono = (href, color, sim, txt, extra = '') => `<a class="ico" href="${href}"${extra}><span class="ico-q" style="background:${color}">${sim}</span><small>${txt}</small></a>`;
  const SV = p => `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const iconos = [
    icono(gLista, '#1d9e75', SV('<path d="M9 11l3 3l8 -8"/><path d="M20 12v6a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h9"/>'), 'Pasar lista'),
    icono(gTrab, '#ba7517', SV('<path d="M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2"/><rect x="9" y="3" width="6" height="4" rx="2"/><path d="M9 12h6M9 16h4"/>'), 'Trabajos'),
    icono('#/bitacora', '#a32d2d', SV('<path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-11a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1m3 0v18"/><path d="M13 8h2M13 12h2"/>'), 'Bitácora'),
    icono('#/horario', '#534ab7', SV('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>'), 'Horario'),
    icono('#/reporte', '#185fa5', SV('<path d="M3 12h4v8h-4zM10 8h4v12h-4zM17 4h4v16h-4z"/>'), 'Reportes'),
    icono(`#/e/${h(escA)}`, '#0f6e56', SV('<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2M16 3.13a4 4 0 0 1 0 7.75M21 21v-2a4 4 0 0 0 -3 -3.85"/>'), 'Grupos'),
    icono('whatsapp://', '#25d366', SV('<path d="M3 21l1.65 -3.8a9 9 0 1 1 3.4 2.9l-5.05 .9"/><path d="M9 10a.5 .5 0 0 0 1 0v-1a.5 .5 0 0 0 -1 0v1a5 5 0 0 0 5 5h1a.5 .5 0 0 0 0 -1h-1a.5 .5 0 0 0 0 1"/>'), 'WhatsApp', ' data-acc="whatsapp"'),
    icono('#/evidencias', '#ff9500', SV('<path d="M5 7h1a2 2 0 0 0 2 -2a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2"/><circle cx="12" cy="13" r="3"/>'), 'Evidencias'),
  ].join('');
  // estadísticas de la semana
  const [lun] = rangoSemana(f), dias = [0, 1, 2, 3, 4].map(i => sumarDias(lun, i)).filter(x => x <= f);
  const st = pctAsist(escSt, dias), ant = pctAsist(escSt, [0, 1, 2, 3, 4].map(i => sumarDias(lun, i - 7)));
  const LET = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];
  const barras = [0, 1, 2, 3, 4].map(i => { const x = sumarDias(lun, i), p = st.dia[x]; const alto = p == null ? 4 : Math.max(8, Math.round((Math.max(p, 50) - 50) / 50 * 60)); return `<div class="br${x === f ? ' hoy' : ''}"><small>${p == null ? '' : p + '%'}</small><div class="b${p == null ? ' vacia' : ''}" style="height:${alto}px"></div><small>${x === f ? 'Hoy' : LET[i]}</small></div>`; }).join('');
  const dif = st.total != null && ant.total != null ? st.total - ant.total : null;
  const cumpl = gruposEsc(escSt).map(g => ({ g, p: cumplimientoGrupo(g.id, lun, f) }));
  const conDatos = cumpl.filter(x => x.p != null), prom = conDatos.length ? Math.round(conDatos.reduce((t, x) => t + x.p, 0) / conDatos.length) : null;
  const selEsc = escs.length > 1 ? `<div class="seg">${escs.map(e => `<button type="button" data-acc="esc-st" data-esc="${h(e.id)}" class="${e.id === escSt ? 'on' : ''}">${h(e.corto)}</button>`).join('')}</div>` : '';
  // pendientes
  const pen = pendientesHoy(ahora), incs = incidencias().filter(d => !incCompleta(d)), riesgo = alumnosEnRiesgo(escSt);
  const fila = (acc, href, color, txt, n, extra = '') => `<${href ? `a href="${href}"` : `button type="button" data-acc="${acc}"`} class="pend-f${n ? '' : ' ok'}"><span class="pend-i" style="color:${n ? color : 'var(--verde)'}">${n ? '●' : '✓'}</span><span class="pend-t">${txt}${extra}</span><b>${n || ''}</b><span class="pend-c">›</span></${href ? 'a' : 'button'}>`;
  const l0 = pen.listas[0], t0 = pen.trabs[0];
  v.innerHTML = `<div class="dash">
    <div class="dash-top">
      <p class="dash-f">${h(fmtLargo(f))}${vac ? ` · ${h(vac)}` : ''}</p>
      <h2 class="dash-h">${h(saludoHora())}, ${h(pd.nombre)}</h2>
      ${tarjetaHero(ahora)}
    </div>
    ${pendArriba ? htmlCardPendientes() : ''}
    <div class="icos">${iconos}</div>
    ${pendArriba ? '' : htmlCardPendientes()}
    <div class="card dash-c">
      <div class="dash-ct"><div><small>Asistencia de la semana</small><b class="big">${st.total == null ? '—' : st.total + '%'}</b></div>
        <div class="dash-cr">${selEsc}${dif == null ? '' : `<span class="chip-d ${dif >= 0 ? 'sube' : 'baja'}">${dif >= 0 ? '▲ +' : '▼ '}${dif}% vs. semana pasada</span>`}</div></div>
      <div class="barras">${barras}</div>
    </div>
    <div class="card dash-c">
      <div class="dash-ct"><div><small>Trabajos cumplidos esta semana</small></div><b class="mid">${prom == null ? '—' : prom + '%'}</b></div>
      ${cumpl.map(({ g, p }) => `<a class="cum" href="#/trabajos/${encodeURIComponent(g.id)}"><span>${h(g.nombre)}</span><span class="cum-t"><span style="width:${p || 0}%;background:${p == null ? 'transparent' : p >= 70 ? '#1d9e75' : p >= 50 ? '#ef9f27' : '#e24b4a'}"></span></span><span class="cum-p">${p == null ? 'sin datos' : p + '%'}</span></a>`).join('')}
    </div>
    <h3 class="dash-s">Pendientes</h3>
    <div class="pend">
      ${fila('', l0 ? `#/lista/${encodeURIComponent(l0.c.g)}/${l0.c.m}` : '#/lista', '#ba7517', pen.listas.length ? 'Listas sin completar hoy' : 'Listas de hoy al día', pen.listas.length, l0 ? `<small>${h(nombreGrupoH(l0.c.g))} · ${h(nombreMateria(l0.c.m, l0.c.g))}</small>` : '')}
      ${fila('', t0 ? `#/trabajos/${encodeURIComponent(t0.c.g)}/${t0.c.m}` : gTrab, '#ba7517', pen.trabs.length ? 'Trabajos sin registrar hoy' : 'Trabajos de hoy al día', pen.trabs.length, t0 ? `<small>${h(nombreGrupoH(t0.c.g))} · ${h(nombreMateria(t0.c.m, t0.c.g))}</small>` : '')}
      ${fila('', '#/bitacora', '#a32d2d', incs.length ? 'Incidencias por redactar' : 'Bitácora al día', incs.length)}
      ${fila('riesgo', '', '#a32d2d', riesgo.length ? 'Alumnos en riesgo' : 'Sin alumnos en riesgo', riesgo.length, `<small>${h(escuela(escSt).corto)} · faltas y trabajos</small>`)}
    </div>
    <h3 class="dash-s">Tus escuelas</h3>
    <div class="escuelas mini">${escuelas().map(e => {
      const gs = gruposEsc(e.id), nAl = gs.reduce((t, g) => t + alumnosDe(g.id).filter(s => activoEn(s, f)).length, 0);
      const nombre = e.nombre.replace(/^Escuela Secundaria Técnica No\. \d+\s*/, '').replace(/[“”"]/g, '');
      return `<a class="esc-btn esc-${h(e.id)} ${e.id === destacada ? 'destacada' : ''}" href="#/e/${h(e.id)}" data-esc="${h(e.id)}"><span class="esc-num">${h(e.corto)}</span><strong>${h(nombre)}</strong><small>${gs.length ? `${gs.length} grupo(s) · ${nAl} alumnos` : 'Sin alumnos todavía'}</small></a>`;
    }).join('')}</div>
  </div>`;
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    if (await manejarPendiente(b.dataset.acc, b)) return;
    if (b.dataset.acc === 'esc-st') { S.escStats = b.dataset.esc; render(); }
    else if (b.dataset.acc === 'whatsapp') { ev.preventDefault(); location.href = 'whatsapp://'; }
    else if (b.dataset.acc === 'riesgo') {
      if (!riesgo.length) { toast('Ningún alumno en riesgo por ahora. ¡Bien!'); return; }
      dialogo({ titulo: `Alumnos en riesgo · ${escuela(escSt).corto}`, ok: 'Cerrar', cancelar: null,
        html: `<p class="tenue">3 o más faltas en los últimos 30 días, o 3 o más «No hizo nada» en sus últimas 5 actividades diarias.</p><ul class="riesgo">${riesgo.map(x => `<li><a href="#/trabajos/${encodeURIComponent(x.s.g)}"><b>${h(nombreCompleto(x.s))}</b> <span class="tenue">${h(nombreGrupoH(x.s.g))}</span><small>${h(x.motivos.join(' · '))}</small></a></li>`).join('')}</ul>` });
    }
  };
  revisarAlerta(false);
}
setInterval(() => { if (S.vistaActual === '' || S.vistaActual === 'inicio') { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') render(); } }, 30000);

/* -- Bienvenida: una vez al día, con letras y sonido -- */
function mostrarBienvenida() {
  if (navigator.webdriver || !grupos().length || $('#splash')) return;
  const pd = partesDocente();
  const sp = document.createElement('div');
  sp.id = 'splash';
  sp.innerHTML = `<div class="sp-logo">${'<svg viewBox="0 0 24 24" width="42" height="42" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 9l-10 -4l-10 4l10 4l10 -4v6"/><path d="M6 10.6v5.4a6 3 0 0 0 12 0v-5.4"/></svg>'}</div>
    <p class="sp1" id="sp1"></p><p class="sp2" id="sp2"></p><p class="sp3" id="sp3">${h(saludoHora() === 'Buenos días' ? 'Que tengas un excelente día con tus grupos' : 'Que tengas una excelente jornada')} · ${h(fmtLargo(hoy()))}</p>
    <button type="button" class="sp-go" id="sp-go">▶ Toca para comenzar</button><button type="button" class="sp-saltar" id="sp-saltar">Saltar</button>`;
  document.body.appendChild(sp);
  requestAnimationFrame(() => sp.classList.add('on'));
  let corriendo = false, cerrado = false, nLetra = 0;
  const esp = ms => new Promise(r => setTimeout(r, ms));
  const cerrar = () => { if (cerrado) return; cerrado = true; sp.classList.add('fuera'); setTimeout(() => { sp.remove(); revisarAlerta(true); }, 400); };
  const escribe = async (el, t, vel) => { for (const ch of t) { if (cerrado) return; el.textContent += ch; if (ch !== ' ') marimba(PENTA[nLetra++ % PENTA.length], 0, 0.07); await esp(vel); } };
  const correr = async () => {
    if (corriendo) { cerrar(); return; }
    corriendo = true; $('#sp-go', sp).remove();
    sp.querySelector('.sp-logo').classList.add('on'); marimba(392, 0, 0.1);
    await esp(120);
    await escribe($('#sp1', sp), 'Bienvenido', 28);
    await escribe($('#sp2', sp), pd.formal, 30);
    marimbaFinal();
    $('#sp3', sp).classList.add('on');
    await esp(600); cerrar();
  };
  $('#sp-saltar', sp).onclick = ev => { ev.stopPropagation(); cerrar(); };
  sp.onclick = () => { audioCtx(true); correr(); };   // espera a que el docente toque
}

function vistaGrupos(v) {
  const esc = escActual() || '202';
  $('#titulo').textContent = escuela(esc).corto;
  const gs = gruposEsc(esc);
  if (!gs.length) {
    v.innerHTML = `<div class="card"><h2>${h(escuela(esc).nombre)}</h2><p>Aún no hay grupos de esta escuela.</p>
      <p><a class="btn primary" href="#/importar">Importar la lista de alumnos</a></p></div>`;
    return;
  }
  const f = hoy(), sc = sinClaseSet(), d = aFecha(f).getDay();
  const boton = g => {
    const act = alumnosDe(g.id).filter(s => activoEn(s, f));
    const hoyM = [...new Set(clasesDelDia(g.id, d).map(c => c.m))].filter(m => esDiaDeClase(g.id, f, sc, m));
    const lineas = hoyM.map(m => {
      const reg = act.filter(s => estado(s.id, f, m)).length;
      return reg === act.length && act.length ? `<small class="hecho">✓ ${h(nombreMateria(m, g.id))}: lista completa</small>` : `<small>Hoy ${h(nombreMateria(m, g.id))}: ${reg} de ${act.length}</small>`;
    }).join('');
    const mats = materiasDe(g.id).map(m => nombreMateria(m, g.id)).join(' · ');
    return `<a class="grupo-btn" href="#/lista/${encodeURIComponent(g.id)}${hoyM.length ? '/' + hoyM[0] : ''}"><strong>${h(g.nombre)}</strong>${lineas || '<small>Hoy sin clase</small>'}<small>${act.length} alumnos · ${h(mats)}</small></a>`;
  };
  v.innerHTML = `<p class="tenue" style="margin-top:0">${h(fmtLargo(f))}</p><div class="grupos">${gs.map(boton).join('')}</div>`;
}
/* ---------------- Vista: Pasar lista ---------------- */
function vistaLista(v, gid, mArg) {
  if (!gid) {
    const foco = claseQueToca();
    if (foco) { fijarEscuela(foco.esc); location.replace('#/lista/' + encodeURIComponent(foco.c.g) + '/' + foco.c.m); return; }
    if (!escActual() && escuelasEnUso().length > 1) { vistaInicio(v); return; }
    const esc = escActual() || '202', ult = S.meta['ultimoGrupo_' + esc] || (esc === '202' ? S.meta.ultimoGrupo : null);
    if (ult && grupo(ult) && escDe(ult) === esc) { location.replace('#/lista/' + encodeURIComponent(ult)); return; }
    $('#titulo').textContent = 'Pasar lista';
    v.innerHTML = '<p>Elige un grupo:</p>';
    const d = document.createElement('div'); v.appendChild(d); vistaGrupos(d); $('#titulo').textContent = 'Pasar lista'; return;
  }
  const g = grupo(gid);
  if (!g) { v.innerHTML = '<div class="error">Ese grupo no existe.</div>'; return; }
  if (S.meta['ultimoGrupo_' + escDe(gid)] !== gid) setMeta('ultimoGrupo_' + escDe(gid), gid);
  const f = S.fechaLista;
  const mats = materiasDe(gid);
  const m = mats.includes(mArg) ? mArg : (materiaDeHoy(gid, f) && mats.includes(materiaDeHoy(gid, f)) ? materiaDeHoy(gid, f) : (mats[0] || 'TEC'));
  S.mat = m;
  const nm = nombreMateria(m, gid);
  $('#titulo').textContent = 'Pasar lista · ' + g.nombre;
  const clase = esDiaDeClase(gid, f, sinClaseSet(), m);
  const motivo = sinClaseSet().get(f);
  const modo = S.meta.orden || 'reporte';
  const inactivos = alumnosDe(gid).filter(s => !activoEn(s, f)).length;
  const bloq = listaBloqueada(gid, f, m);
  v.innerHTML = `${tabsGrupo(gid, 'l')}
  ${mats.length > 1 ? `<div class="mats" role="tablist">${mats.map(x => `<a role="tab" href="#/lista/${encodeURIComponent(gid)}/${x}" class="mat-${x} ${x === m ? 'activo' : ''}" aria-selected="${x === m}">${h(nombreMateria(x, gid))}</a>`).join('')}</div>` : ''}
  <div class="cab-lista">
    <h2>${h(g.nombre)} <span class="sub-mat mat-${m}">${h(nm)}</span></h2>
    <div class="fecha-sel">
      <button class="btn" data-acc="dia-ant" aria-label="Día de clase anterior">◀</button>
      <input type="date" id="fecha" value="${f}" aria-label="Fecha de la lista">
      <button class="btn" data-acc="dia-sig" aria-label="Día de clase siguiente">▶</button>
    </div>
  </div>
  <div class="tenue">${h(fmtLargo(f))}${f === hoy() ? ' (hoy)' : ''}${clase ? '' : ` · <b>${motivo ? h(motivo) : `No hay ${h(nm)} con este grupo este día`}</b>; puedes registrar igualmente.`}</div>
  <div class="contadores" id="contadores"></div>
  <div id="copiar-asis"></div>
  ${htmlPendGrupo(gid, m)}
  ${avisoBloqueo(gid, f, m)}
  <div class="herr">
    <input type="search" id="buscar" placeholder="Buscar alumno…" value="${h(S.busqueda)}" aria-label="Buscar por nombre">
    <button class="btn" data-acc="orden">${modo === 'az' ? 'Orden: A–Z' : 'Orden: reporte'}</button>
    <button class="btn todos" data-acc="todos"${bloq ? ' disabled' : ''}>Marcar asistencia a todos los pendientes</button>
  </div>
  <ul class="alumnos" id="alumnos"></ul>
  <p class="tenue">${inactivos ? `${inactivos} alumno(s) con «Ya no viene» no aparecen en esta fecha. ` : ''}<a href="#/grupo/${encodeURIComponent(gid)}">Ver alumnos inactivos y administrar grupo</a></p>`;
  S.estadoBloqueo = gid + '|' + f + '|' + m + '|' + bloq + '|' + bloqueoNatural(f, escDe(gid));
  pintarAlumnos(gid);
  $('#fecha').onchange = e => { if (e.target.value) { S.fechaLista = e.target.value; S.deshacer = null; render(); } };
  $('#buscar').oninput = e => { S.busqueda = e.target.value; pintarAlumnos(gid); };
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    const acc = b.dataset.acc;
    if (acc === 'foto') { abrirFoto(b.dataset.s); return; }
    if (acc === 'filtro') { tocarFiltro(b.dataset.fil); return; }
    if (acc === 'perfil') { S.vistaPrevPerfil = location.hash; location.hash = '#/alumno/' + encodeURIComponent(b.dataset.s); return; }
    if (await manejarPendiente(acc, b)) return;
    if (acc === 'inc') { abrirIncidencia(b.dataset.s, S.fechaLista, m); return; }
    if (acc === 'dia-ant' || acc === 'dia-sig') { S.fechaLista = diaDeClaseVecino(gid, S.fechaLista, acc === 'dia-sig' ? 1 : -1, m); render(); }
    else if (acc === 'orden') { await setMeta('orden', modo === 'az' ? 'reporte' : 'az'); render(); }
    else if (acc === 'todos') marcarTodos(gid);
    else if (acc === 'copiar') copiarAsistencia(gid, b.dataset.de);
    else if (acc === 'desbloquear') {
      if (!await confirmar('Corregir asistencia', `¿Seguro que quieres corregir la lista de ${g.nombre} (${nm}) del ${fmtF(S.fechaLista)}? Quedará abierta ${MIN_DESBLOQUEO} minutos y cada cambio quedará anotado.`, 'Sí, corregir', false)) return;
      S.desbloqueos[gid + '|' + S.fechaLista + '|' + m] = Date.now() + MIN_DESBLOQUEO * 60000; render();
    } else if (acc === 'bloquear') { delete S.desbloqueos[gid + '|' + S.fechaLista + '|' + m]; render(); }
    else if (acc === 'A' || acc === 'F') marcar(gid, b.dataset.s, acc);
    else if (acc === 'B') darDeBaja(b.dataset.s);
  };
}
function diaDeClaseVecino(gid, f, dir, m = S.mat || 'TEC') {
  const sc = sinClaseSet();
  if (!grupo(gid) || !diasDe(gid, m).length) return sumarDias(f, dir);
  let x = f;
  for (let i = 0; i < 60; i++) { x = sumarDias(x, dir); if (esDiaDeClase(gid, x, sc, m)) return x; }
  return sumarDias(f, dir);
}
function alumnosDeLista(gid, f) {
  return ordenar(alumnosDe(gid).filter(s => activoEn(s, f)), S.meta.orden || 'reporte');
}
/* ---- Bloqueo de la lista al terminar la jornada ---- */
const MIN_DESBLOQUEO = 10;
function finJornada(esc = '202') { const ms = (horarioEsc(esc).modulos || []).filter(x => x.fin); return ms.length ? ms[ms.length - 1].fin : '13:40'; }
function bloqueoNatural(f, esc = '202') {
  const h0 = hoy(); if (f < h0) return true; if (f > h0) return false;
  const n = new Date(); return n.getHours() * 60 + n.getMinutes() >= aMin(finJornada(esc));
}
function desbloqueada(g, f, m = 'TEC') { const t = S.desbloqueos[g + '|' + f + '|' + m]; return !!t && t > Date.now(); }
function listaBloqueada(g, f, m = 'TEC') { return bloqueoNatural(f, escDe(g)) && !desbloqueada(g, f, m); }
function avisoBloqueo(gid, f, m = 'TEC') {
  const esc = escDe(gid);
  if (!bloqueoNatural(f, esc)) return '';
  if (desbloqueada(gid, f, m)) {
    const t = new Date(S.desbloqueos[gid + '|' + f + '|' + m]), hasta = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    return `<div class="bloqueo abierto"><span>🔓 Corrección permitida hasta las <b>${hasta}</b>. Los cambios quedan anotados.</span><button class="btn small" data-acc="bloquear">🔒 Bloquear ya</button></div>`;
  }
  const motivo = f < hoy() ? 'Lista de un día pasado' : `La jornada terminó a las ${finJornada(esc)}`;
  return `<div class="bloqueo"><span>🔒 <b>${motivo}:</b> la asistencia está bloqueada.</span><button class="btn small primary" data-acc="desbloquear">🔓 Desbloquear para corregir</button></div>`;
}
function correccion(s, f, de, a, m = 'TEC') { const d = { g: s.g, s: s.id, f, de, a, cuando: new Date().toISOString() }; if (m !== 'TEC') d.m = m; return { t: 'h', id: 'h' + Date.now().toString(36) + aleatorio(5), d }; }
/* Filtro al tocar un contador: muestra solo los alumnos de ese estado */
function claveFiltro() { return location.hash + '|' + (S.vistaActual === 'lista' ? S.fechaLista : S.vistaActual === 'trabajos' ? S.fechaTrab : ''); }
function filtroActivo() { return S.filtro && S.filtro.k === claveFiltro() ? S.filtro.v : ''; }
function contadoresHtml(items) { const fa = filtroActivo(); return items.map(([cls, fil, n, txt, extra]) => `<button type="button" class="contador ${cls}${fa === fil ? ' sel' : ''}" data-acc="filtro" data-fil="${fil}" aria-pressed="${fa === fil}" title="Mostrar solo: ${txt}"><b>${n}</b>${txt}${extra || ''}</button>`).join(''); }
function aplicarFiltro() {
  const ul = $('#alumnos'), c = $('#contadores'); if (!ul || !c) return;
  const fa = filtroActivo();
  if (fa) ul.dataset.filtro = fa; else delete ul.dataset.filtro;
  let av = $('#filtro-aviso');
  if (!fa) { if (av) av.remove(); return; }
  const b = c.querySelector(`[data-fil="${fa}"]`), n = b ? b.querySelector('b').textContent : '0', txt = b ? b.textContent.slice(n.length).replace(/\d+ faltó$/, '') : '';
  if (!av) { av = document.createElement('div'); av.id = 'filtro-aviso'; c.after(av); }
  av.className = 'filtro-aviso';
  av.innerHTML = `<span>Mostrando solo: <b>${h(txt)}</b> (${n})${n === '0' ? ' · no hay alumnos' : ''}</span><button type="button" class="btn small" data-acc="filtro" data-fil="">Ver todos</button>`;
}
function tocarFiltro(fil) {
  const v = !fil || filtroActivo() === fil ? '' : fil;
  S.filtro = { k: claveFiltro(), v };
  $$('#contadores .contador').forEach(b => { const on = !!v && b.dataset.fil === v; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on); });
  aplicarFiltro();
}
function filaAlumno(s, i, f, m = S.mat || 'TEC') {
  const e = estado(s.id, f, m);
  const cls = e || 'N';
  const dis = listaBloqueada(s.g, f, m) ? ' disabled' : '';
  const nInc = incDe(s.id, f).length;
  return `<li class="alumno st-${cls}" id="al-${h(s.id)}">
    <div class="nom">${avatar(s)}<span class="nom-t" data-acc="perfil" data-s="${h(s.id)}" role="button" tabindex="0" title="Ver perfil"><span class="num">${i}.</span><b>${h(nombreCompleto(s))}</b></span><button type="button" class="b-inc${nInc ? ' con' : ''}" data-acc="inc" data-s="${h(s.id)}" aria-label="Incidencia de ${h(nombreCompleto(s))}">📝${nInc ? `<b>${nInc}</b>` : ''}</button><span class="estado-txt ${cls}">${e === 'A' ? '✓ ' : e === 'F' ? '✗ ' : ''}${ESTADO_TXT[e]}</span></div>
    <div class="botones">
      <button class="b-est A" data-acc="A" data-s="${h(s.id)}" aria-pressed="${e === 'A'}"${dis}>${e === 'A' ? '✓ ' : ''}Asistencia</button>
      <button class="b-est F" data-acc="F" data-s="${h(s.id)}" aria-pressed="${e === 'F'}"${dis}>${e === 'F' ? '✗ ' : ''}Falta</button>
      <button class="b-est B" data-acc="B" data-s="${h(s.id)}"${dis}>Ya no viene</button>
    </div></li>`;
}
function pintarAlumnos(gid) {
  const f = S.fechaLista, q = claveNombre(S.busqueda);
  const lista = alumnosDeLista(gid, f);
  const ul = $('#alumnos'); if (!ul) return;
  const html = lista.map((s, i) => q && !claveNombre(nombreCompleto(s)).includes(q) ? '' : filaAlumno(s, i + 1, f)).join('');
  ul.innerHTML = html || `<li class="tenue">${lista.length ? 'Ningún alumno coincide con la búsqueda.' : 'No hay alumnos activos en esta fecha.'}</li>`;
  pintarContadores(gid);
}
function pintarContadores(gid) {
  const f = S.fechaLista, m = S.mat || 'TEC', lista = alumnosDeLista(gid, f);
  let a = 0, fa = 0; lista.forEach(s => { const e = estado(s.id, f, m); if (e === 'A') a++; else if (e === 'F') fa++; });
  const c = $('#contadores'); if (!c) return;
  pintarCopiar(gid);
  mikeRevisarPendientes('L|' + gid + '|' + f + '|' + m, lista.length - a - fa, lista.length);
  c.innerHTML = contadoresHtml([['a', 'A', a, 'Asistencias'], ['f', 'F', fa, 'Faltas'], ['p', 'pL', lista.length - a - fa, 'Sin registrar']]);
  aplicarFiltro();
}
async function marcar(gid, sid, e) {
  const s = alumno(sid); if (!s) return;
  const f = S.fechaLista, m = S.mat || 'TEC';
  if (listaBloqueada(gid, f, m)) { toast('La lista está bloqueada. Usa «Desbloquear para corregir».'); render(); return; }
  const actual = estado(sid, f, m);
  const nuevo = actual === e ? '' : e;   // tocar de nuevo el mismo botón lo regresa a «Sin registrar»
  const cambios = [cambiarEstado(s, f, nuevo, m)];
  if (bloqueoNatural(f, escDe(gid))) cambios.push(correccion(s, f, actual, nuevo, m));
  await guardar(cambios);
  const li = document.getElementById('al-' + sid);
  if (li) { const n = li.querySelector('.num').textContent.replace('.', ''); li.outerHTML = filaAlumno(s, n, f, m); }
  pintarContadores(gid);
}
function claseQueToca(ahora = new Date()) {
  const d = ahora.getDay(), mm = ahora.getHours() * 60 + ahora.getMinutes(), f = ymd(ahora);
  if (d < 1 || d > 5 || sinClaseSet().has(f)) return null;
  const ses = sesionesDelDia(d).filter(o => grupo(o.c.g));
  return ses.find(o => mm >= aMin(o.ini) && mm < aMin(o.fin)) || ses.find(o => aMin(o.ini) > mm) || null;
}
function fuenteCopia(gid, f, m) {   // otra materia del mismo grupo y día con lista ya pasada
  const al = alumnosDeLista(gid, f), pend = al.filter(s => !estado(s.id, f, m));
  if (!pend.length) return null;
  let mejor = null;
  materiasDe(gid).filter(x => x !== m).forEach(x => {
    const n = pend.filter(s => ['A', 'F'].includes(estado(s.id, f, x))).length;
    if (n && (!mejor || n > mejor.n)) mejor = { m: x, n, a: pend.filter(s => estado(s.id, f, x) === 'A').length, fa: pend.filter(s => estado(s.id, f, x) === 'F').length };
  });
  return mejor;
}
function pintarCopiar(gid) {
  const el = $('#copiar-asis'); if (!el) return;
  const f = S.fechaLista, m = S.mat || 'TEC', src = listaBloqueada(gid, f, m) ? null : fuenteCopia(gid, f, m);
  el.innerHTML = src ? `<div class="copiar"><span>📋 Hoy ya pasaste lista en <b>${h(nombreMateria(src.m, gid))}</b>. ¿Copiar a ${h(nombreMateria(m, gid))}? <small>${src.a} asistencia(s) · ${src.fa} falta(s)</small></span><button class="btn primary small" data-acc="copiar" data-de="${src.m}">Copiar</button></div>` : '';
}
async function copiarAsistencia(gid, de) {
  const f = S.fechaLista, m = S.mat || 'TEC';
  if (listaBloqueada(gid, f, m)) { toast('La lista está bloqueada. Usa «Desbloquear para corregir».'); return; }
  const pend = alumnosDeLista(gid, f).filter(s => !estado(s.id, f, m) && ['A', 'F'].includes(estado(s.id, f, de)));
  if (!pend.length) { toast('No hay nada que copiar.'); return; }
  const corr = bloqueoNatural(f, escDe(gid));
  await guardar(pend.flatMap(s => { const e = estado(s.id, f, de); return corr ? [cambiarEstado(s, f, e, m), correccion(s, f, '', e, m)] : [cambiarEstado(s, f, e, m)]; }));
  const ids = pend.map(s => s.id);
  pintarAlumnos(gid);
  toast(`Se copió la asistencia de ${nombreMateria(de, gid)} a ${ids.length} alumno(s). Revisa si alguien llegó o se fue.`, {
    accion: 'Deshacer', ms: 10000, alPulsar: async () => {
      if (listaBloqueada(gid, f, m)) { toast('La lista ya se bloqueó; desbloquéala para deshacer.'); return; }
      const cambios = ids.map(id => alumno(id)).filter(s => s && estado(s.id, f, m)).flatMap(s => { const e = estado(s.id, f, m); return corr ? [cambiarEstado(s, f, '', m), correccion(s, f, e, '', m)] : [cambiarEstado(s, f, '', m)]; });
      await guardar(cambios); render(); toast('Se deshizo la copia.');
    }
  });
}
async function marcarTodos(gid) {
  const f = S.fechaLista, m = S.mat || 'TEC';
  const pend = alumnosDeLista(gid, f).filter(s => !estado(s.id, f, m));
  if (listaBloqueada(gid, f, m)) { toast('La lista está bloqueada. Usa «Desbloquear para corregir».'); return; }
  if (!pend.length) { toast('No hay alumnos pendientes.'); return; }
  const corr = bloqueoNatural(f, escDe(gid));
  await guardar(pend.flatMap(s => corr ? [cambiarEstado(s, f, 'A', m), correccion(s, f, '', 'A', m)] : [cambiarEstado(s, f, 'A', m)]));
  const ids = pend.map(s => s.id);
  pintarAlumnos(gid);
  toast(`Se marcó asistencia a ${ids.length} alumno(s).`, {
    accion: 'Deshacer', ms: 10000, alPulsar: async () => {
      if (listaBloqueada(gid, f, m)) { toast('La lista ya se bloqueó; desbloquéala para deshacer.'); return; }
      const cambios = ids.map(id => alumno(id)).filter(s => s && estado(s.id, f, m) === 'A').flatMap(s => corr ? [cambiarEstado(s, f, '', m), correccion(s, f, 'A', '', m)] : [cambiarEstado(s, f, '', m)]);
      await guardar(cambios); render(); toast('Se deshizo «Marcar asistencia a todos».');
    }
  });
}
async function darDeBaja(sid) {
  const s = alumno(sid); if (!s) return;
  const f = S.fechaLista;
  if (listaBloqueada(s.g, f, S.mat || 'TEC')) { toast('La lista está bloqueada. Usa «Desbloquear para corregir».'); return; }
  const r = await dialogo({
    titulo: 'Ya no viene', ok: 'Confirmar baja',
    html: `<p><b>${h(nombreCompleto(s))}</b> dejará de aparecer en las listas a partir de la fecha indicada.</p>
      <label class="campo"><span>No aparece a partir de:</span><input type="date" name="desde" value="${f}" required></label>
      <p class="tenue">Aplica a todas sus materias. Su historial anterior se conserva. Los días posteriores no se cuentan como faltas. Podrás reactivarlo desde la administración del grupo.</p>`
  });
  if (!r) return;
  const desde = r.querySelector('[name=desde]').value || f;
  await guardar([{ t: 's', id: s.id, d: { ...s, bajas: [...(s.bajas || []).filter(b => b.hasta), { desde }] } }]);
  toast(`${nombreCompleto(s)}: baja desde ${fmtF(desde)}.`, {
    accion: 'Deshacer', ms: 8000, alPulsar: async () => { const a = alumno(sid); await guardar([{ t: 's', id: sid, d: { ...a, bajas: (a.bajas || []).filter(b => b.hasta) } }]); render(); }
  });
  render();
}

/* ---------------- Fotos de alumnos ---------------- */
function fotoDe(sid) { const it = S.items.get('p:' + sid); return it && !it.del && it.d && it.d.img ? it.d.img : ''; }
function verFotos() { return S.meta.verFotos !== false; }
function iniciales(s) {
  if (s.n && s.ap) return (s.n.trim()[0] || '') + (s.ap.trim()[0] || '');
  const p = nombreCompleto(s).split(/\s+/).filter(Boolean); return ((p[2] || p[p.length - 1] || '')[0] || '') + ((p[0] || '')[0] || '');
}
function avatar(s) {
  if (!verFotos()) return '';
  const img = fotoDe(s.id);
  return `<button type="button" class="avatar${img ? ' con' : ''}" data-acc="foto" data-s="${h(s.id)}" aria-label="${img ? 'Ver foto de' : 'Agregar foto de'} ${h(nombreCompleto(s))}">${img ? `<img src="${img}" alt="">` : `<span>${h(iniciales(s))}</span>`}</button>`;
}
let entradaFoto = null, fotoPara = null;
function pedirArchivoFoto(sid) {
  fotoPara = sid;
  if (!entradaFoto) {
    entradaFoto = document.createElement('input');
    entradaFoto.type = 'file'; entradaFoto.accept = 'image/*'; entradaFoto.hidden = true;
    document.body.appendChild(entradaFoto);
    entradaFoto.onchange = async () => {
      const file = entradaFoto.files[0], sid2 = fotoPara; entradaFoto.value = '';
      if (!file || !sid2) return;
      try {
        const img = await reducirFoto(file);
        await guardar([{ t: 'p', id: sid2, d: { s: sid2, img } }]);
        toast('Foto guardada.'); refrescarFilaFoto(sid2);
      } catch (e) { toast('No se pudo usar esa imagen: ' + (e.message || e), { ms: 7000 }); }
    };
  }
  entradaFoto.click();   // debe llamarse durante el toque del usuario
}
async function reducirFoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('formato no compatible')); i.src = url; });
    const lado = Math.min(im.naturalWidth, im.naturalHeight); if (!lado) throw new Error('imagen vacía');
    const sx = (im.naturalWidth - lado) / 2, sy = Math.max(0, (im.naturalHeight - lado) / 2 - lado * 0.08);   // recorte cuadrado, un poco hacia arriba (cara)
    const c = document.createElement('canvas'); c.width = c.height = 192;
    const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(im, sx, sy, lado, lado, 0, 0, 192, 192);
    let q = 0.75, data = c.toDataURL('image/jpeg', q);
    while (data.length > 38000 && q > 0.3) { q -= 0.1; data = c.toDataURL('image/jpeg', q); }
    return data;
  } finally { URL.revokeObjectURL(url); }
}
function refrescarFilaFoto(sid) {
  if (S.vistaActual === 'alumno') { render(); return; }
  document.querySelectorAll(`.avatar[data-s="${CSS.escape(sid)}"]`).forEach(b => { const s = alumno(sid); if (s) b.outerHTML = avatar(s); });
}
function abrirFoto(sid) {
  const s = alumno(sid); if (!s) return;
  const img = fotoDe(sid);
  if (!img) { pedirArchivoFoto(sid); return; }
  dialogo({
    titulo: nombreCompleto(s), ok: 'Cerrar', cancelar: null,
    html: `<img src="${img}" alt="Foto de ${h(nombreCompleto(s))}" class="foto-grande">
      <div class="fila" style="justify-content:center;margin-top:.6rem"><button type="button" class="btn" id="foto-cambiar">📷 Cambiar foto</button><button type="button" class="btn danger" id="foto-quitar">Quitar foto</button></div>`,
    alAbrir: cuerpo => {
      cuerpo.querySelector('#foto-cambiar').onclick = () => { $('#dlg').close('cancel'); pedirArchivoFoto(sid); };
      cuerpo.querySelector('#foto-quitar').onclick = async () => {
        if (!await confirmar('Quitar foto', `¿Quitar la foto de ${nombreCompleto(s)}?`, 'Quitar')) return;
        await guardar([{ t: 'p', id: sid, d: { s: sid }, del: true }]); toast('Foto quitada.'); refrescarFilaFoto(sid);
      };
    }
  });
}

/* ---------------- Vista: administración de un grupo ---------------- */
function vistaGrupo(v, gid) {
  const g = grupo(gid);
  if (!g) { v.innerHTML = '<div class="error">Ese grupo no existe.</div>'; return; }
  $('#titulo').textContent = 'Grupo ' + nombreGrupoL(gid);
  const todos = ordenar(alumnosDe(gid), S.meta.orden || 'reporte');
  const act = todos.filter(s => !bajaVigente(s)), inact = todos.filter(s => bajaVigente(s));
  v.innerHTML = `
  <p><a href="#/lista/${encodeURIComponent(gid)}">← Volver a pasar lista</a></p>
  <div class="card"><h2>Alumnos inactivos («Ya no viene»)</h2>
    ${inact.length ? `<ul class="lista-simple">${inact.map(s => `<li><span><b>${h(nombreCompleto(s))}</b><br><span class="tenue">No viene desde ${fmtF(bajaVigente(s).desde)}</span></span>
      <button class="btn small" data-acc="reactivar" data-s="${h(s.id)}">Reactivar</button></li>`).join('')}</ul>` : '<p class="tenue">No hay alumnos inactivos.</p>'}
  </div>
  <div class="card"><h2>Materias y días de clase de ${h(g.nombre)}</h2>
    <ul class="lista-simple">${materiasDe(gid).map(m => `<li><span><b>${h(nombreMateria(m, gid))}</b></span><span>${diasDe(gid, m).map(d => DIAS[d]).join(', ') || 'sin días'}</span></li>`).join('') || '<li class="tenue">Este grupo no tiene clases en tu horario.</li>'}</ul>
    <p class="tenue">Salen de tu horario (${h(escuela(escDe(gid)).corto)}). Para cambiarlos usa la pestaña <a href="#/horario">Horario → Modificar horario</a>. Solo esos días, sin contar los días sin clase del calendario, aparecen como columnas en el concentrado.</p>
  </div>
  <div class="card"><h2>Alumnos activos (${act.length})</h2>
    <ul class="lista-simple">${act.map(s => `<li><span>${h(nombreCompleto(s))}<br><span class="tenue">ID: ${h(s.id)}</span></span>
      <button class="btn small danger" data-acc="borrar-al" data-s="${h(s.id)}">Eliminar</button></li>`).join('')}</ul>
    <h3>Agregar alumno</h3>
    <div class="fila"><input type="text" id="nuevo-nombre" placeholder="APELLIDOS NOMBRE(S)" style="flex:1;min-width:220px"><button class="btn" data-acc="agregar">Agregar</button></div>
    <p class="tenue">Úsalo para altas a mitad de ciclo. Para cargas masivas usa «Importar».</p>
  </div>
  <div class="card"><h2>Correcciones con permiso (${vivos('h').filter(x => x.d.g === gid).length})</h2>
    ${(() => { const hs = vivos('h').map(x => x.d).filter(x => x.g === gid).sort((a, b) => b.cuando.localeCompare(a.cuando));
      if (!hs.length) return '<p class="tenue">No se han corregido listas después de cerrarse.</p>';
      return `<details><summary>Ver las últimas ${Math.min(hs.length, 100)}</summary><div class="scroll"><table class="t"><thead><tr><th>Clase del</th><th>Materia</th><th>Alumno</th><th>Cambio</th><th>Corregido el</th></tr></thead><tbody>${hs.slice(0, 100).map(x => { const al = alumno(x.s); return `<tr><td>${fmtF(x.f)}</td><td>${h(nombreMateria(matDe(x), gid))}</td><td>${h(al ? nombreCompleto(al) : x.s)}</td><td>${ESTADO_TXT[x.de || '']} → <b>${ESTADO_TXT[x.a || '']}</b></td><td>${h(fmtHora(new Date(x.cuando)))}</td></tr>`; }).join('')}</tbody></table></div></details>
        <button class="btn small" data-acc="csv-corr" style="margin-top:.5rem">Descargar correcciones (CSV)</button>`; })()}
  </div>
  <div class="card"><h2>Borrar registros de un día</h2>
    <div class="fila"><input type="date" id="dia-borrar" value="${S.fechaLista}" style="width:auto">${materiasDe(gid).length > 1 ? `<select id="mat-borrar" style="width:auto">${materiasDe(gid).map(m => `<option value="${m}">${h(nombreMateria(m, gid))}</option>`).join('')}</select>` : ''}<button class="btn danger" data-acc="borrar-dia">Borrar la lista de ese día</button></div>
  </div>
  <div class="card"><h2>Eliminar grupo</h2>
    <p class="tenue">Borra el grupo, sus alumnos y todas sus asistencias. Crea un respaldo antes.</p>
    <button class="btn danger" data-acc="borrar-grupo">Eliminar ${h(g.nombre)}</button>
  </div>`;
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    const acc = b.dataset.acc, s = b.dataset.s ? alumno(b.dataset.s) : null;
    if (acc === 'reactivar' && s) {
      const r = await dialogo({ titulo: 'Reactivar alumno', ok: 'Reactivar', html: `<p><b>${h(nombreCompleto(s))}</b> volverá a aparecer en las listas a partir de:</p><label class="campo"><span>Fecha de regreso</span><input type="date" name="f" value="${hoy()}"></label>` });
      if (!r) return;
      const f = r.querySelector('[name=f]').value || hoy();
      const bajas = (s.bajas || []).map(x => x.hasta ? x : { ...x, hasta: f < x.desde ? x.desde : f });
      await guardar([{ t: 's', id: s.id, d: { ...s, bajas } }]); toast('Alumno reactivado.'); render();
    } else if (acc === 'borrar-al' && s) {
      if (!await confirmar('Eliminar alumno', `Se eliminará a ${nombreCompleto(s)} y todos sus registros de asistencia. Si solo dejó de asistir, usa «Ya no viene». ¿Eliminar?`, 'Eliminar')) return;
      const cambios = [{ t: 's', id: s.id, d: s, del: true }];
      vivos('r').filter(r => r.d.s === s.id).forEach(r => cambios.push({ t: 'r', id: r.id, d: r.d, del: true }));
      vivos('w').filter(w => w.d.s === s.id).forEach(w => cambios.push({ t: 'w', id: w.id, d: w.d, del: true }));
      if (fotoDe(s.id)) cambios.push({ t: 'p', id: s.id, d: { s: s.id }, del: true });
      await guardar(cambios); toast('Alumno eliminado.'); render();
    } else if (acc === 'agregar') {
      const nom = $('#nuevo-nombre').value.trim(); if (!nom) return;
      const id = 'm-' + aleatorio(8);
      const maxo = Math.max(0, ...alumnosDe(gid).map(x => x.o || 0));
      await guardar([{ t: 's', id, d: { id, g: gid, ap: '', am: '', n: '', nc: normNombre(nom), o: maxo + 1, bajas: [] } }]);
      toast('Alumno agregado.'); render();
    } else if (acc === 'csv-corr') {
      const filas = [['Grupo', 'Materia', 'Fecha de la clase', 'ID alumno', 'Alumno', 'Antes', 'Después', 'Corregido el']];
      vivos('h').map(x => x.d).filter(x => x.g === gid).sort((a, b) => a.cuando.localeCompare(b.cuando)).forEach(x => { const al = alumno(x.s); filas.push([nombreGrupoL(gid), nombreMateria(matDe(x), gid), x.f, x.s, al ? nombreCompleto(al) : '', ESTADO_TXT[x.de || ''], ESTADO_TXT[x.a || ''], fmtHora(new Date(x.cuando))]); });
      descargar(`correcciones_${gid}_${hoy()}.csv`, aCSV(filas), 'text/csv;charset=utf-8');
    } else if (acc === 'borrar-dia') {
      const f = $('#dia-borrar').value; if (!f) return;
      const mb = $('#mat-borrar') ? $('#mat-borrar').value : (materiasDe(gid)[0] || 'TEC');
      const regs = vivos('r').filter(r => r.d.g === gid && r.d.f === f && r.d.e && matDe(r.d) === mb);
      if (!regs.length) { toast('No hay registros ese día.'); return; }
      if (!await confirmar('Borrar registros', `Se borrarán ${regs.length} registro(s) de ${g.nombre} (${nombreMateria(mb, gid)}) del ${fmtF(f)}. Los alumnos quedarán «Sin registrar». ¿Continuar?`, 'Borrar')) return;
      await guardar(regs.map(r => ({ t: 'r', id: r.id, d: { ...r.d, e: '' } }))); toast('Registros borrados.');
    } else if (acc === 'borrar-grupo') {
      if (!await confirmar('Eliminar grupo', `Se eliminará ${g.nombre}, sus ${alumnosDe(gid).length} alumnos y todos sus registros. Esta acción no se puede deshacer salvo con un respaldo. ¿Eliminar?`, 'Eliminar grupo')) return;
      const cambios = [{ t: 'g', id: gid, d: g, del: true }];
      alumnosDe(gid).forEach(s => { cambios.push({ t: 's', id: s.id, d: s, del: true }); if (fotoDe(s.id)) cambios.push({ t: 'p', id: s.id, d: { s: s.id }, del: true }); });
      vivos('r').filter(r => r.d.g === gid).forEach(r => cambios.push({ t: 'r', id: r.id, d: r.d, del: true }));
      vivos('a').filter(a => a.d.g === gid).forEach(a => cambios.push({ t: 'a', id: a.id, d: a.d, del: true }));
      vivos('w').filter(w => w.d.g === gid).forEach(w => cambios.push({ t: 'w', id: w.id, d: w.d, del: true }));
      await guardar(cambios); toast('Grupo eliminado.'); location.hash = '#/e/' + escDe(gid);
    }
  };
}

/* ---------------- Lectura de archivos .xlsx y .csv (sin bibliotecas externas) ---------------- */
async function leerZip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('El archivo no es un .xlsx válido. Si es .xls antiguo, ábrelo en Excel y guárdalo como .xlsx o .csv.');
  const n = dv.getUint16(eocd + 10, true); let off = dv.getUint32(eocd + 16, true);
  const archivos = {}; const td = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(off + 10, true), tam = dv.getUint32(off + 20, true);
    const ln = dv.getUint16(off + 28, true), lx = dv.getUint16(off + 30, true), lc = dv.getUint16(off + 32, true), loc = dv.getUint32(off + 42, true);
    archivos[td.decode(u8.subarray(off + 46, off + 46 + ln))] = { metodo, tam, loc };
    off += 46 + ln + lx + lc;
  }
  return async nombre => {
    const f = archivos[nombre.replace(/^\//, '')]; if (!f) return null;
    const ln = dv.getUint16(f.loc + 26, true), lx = dv.getUint16(f.loc + 28, true);
    const datos = u8.subarray(f.loc + 30 + ln + lx, f.loc + 30 + ln + lx + f.tam);
    let out;
    if (f.metodo === 0) out = datos;
    else if (f.metodo === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador es muy antiguo para leer .xlsx. Actualízalo o usa un archivo .csv.');
      const st = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      out = new Uint8Array(await new Response(st).arrayBuffer());
    } else throw new Error('Compresión no soportada en el .xlsx');
    return td.decode(out);
  };
}
function xml(txt) { return new DOMParser().parseFromString(txt, 'application/xml'); }
function porNombre(nodo, n) { return Array.from(nodo.getElementsByTagNameNS('*', n)); }
function colIndice(ref) { let c = 0; for (const ch of ref.replace(/\d+/g, '')) c = c * 26 + (ch.charCodeAt(0) - 64); return c - 1; }
async function leerXlsx(buf) {
  const leer = await leerZip(buf);
  const wb = await leer('xl/workbook.xml'); if (!wb) throw new Error('No se encontró el libro dentro del .xlsx');
  const rels = xml(await leer('xl/_rels/workbook.xml.rels') || '<r/>');
  const destino = {}; porNombre(rels, 'Relationship').forEach(r => { destino[r.getAttribute('Id')] = r.getAttribute('Target'); });
  const ssTxt = await leer('xl/sharedStrings.xml');
  const compartidas = ssTxt ? porNombre(xml(ssTxt), 'si').map(si => porNombre(si, 't').filter(t => !t.parentNode || t.parentNode.localName !== 'rPh').map(t => t.textContent).join('')) : [];
  const hojas = [];
  for (const sh of porNombre(xml(wb), 'sheet')) {
    const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let t = destino[rid] || ''; t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
    const sx = await leer(t); if (!sx) continue;
    const filas = [];
    porNombre(xml(sx), 'row').forEach(row => {
      const ri = Number(row.getAttribute('r')) - 1;
      const fila = [];
      porNombre(row, 'c').forEach((c, j) => {
        const ref = c.getAttribute('r'); const ci = ref ? colIndice(ref) : j;
        const tipo = c.getAttribute('t'); const v = porNombre(c, 'v')[0];
        let val = '';
        if (tipo === 's') val = compartidas[Number(v && v.textContent)] || '';
        else if (tipo === 'inlineStr') val = porNombre(c, 't').map(x => x.textContent).join('');
        else val = v ? v.textContent : '';
        fila[ci] = String(val).trim();
      });
      filas[ri >= 0 ? ri : filas.length] = fila;
    });
    hojas.push({ nombre: sh.getAttribute('name') || 'Hoja', filas: Array.from(filas, f => Array.from(f || [], x => x || '')) });
  }
  return hojas;
}
function leerCSV(txt, nombre) {
  txt = txt.replace(/^﻿/, '');
  const primera = txt.split(/\r?\n/)[0] || '';
  const sep = (primera.match(/;/g) || []).length > (primera.match(/,/g) || []).length ? ';' : (primera.includes('\t') ? '\t' : ',');
  const filas = []; let fila = [], campo = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { campo += '"'; i++; } else q = false; } else campo += c; }
    else if (c === '"') q = true;
    else if (c === sep) { fila.push(campo.trim()); campo = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; fila.push(campo.trim()); filas.push(fila); fila = []; campo = ''; }
    else campo += c;
  }
  if (campo || fila.length) { fila.push(campo.trim()); filas.push(fila); }
  return [{ nombre: nombre.replace(/\.[^.]+$/, ''), filas }];
}

/* ---------------- Importación ---------------- */
const CAMPOS = [
  ['np', 'Número de lista (opcional; ignora renglones sin número, como firmas)', ['np', 'nl', 'nolista', 'numerodelista', 'nodelista', 'num', 'no']],
  ['id', 'Identificador del alumno (opcional)', ['id', 'idalumno', 'matricula', 'clave', 'folio', 'numerodecontrol', 'nocontrol', 'numcontrol']],
  ['ap', 'Apellido paterno', ['apellidopaterno', 'primerapellido', 'paterno']],
  ['am', 'Apellido materno', ['apellidomaterno', 'segundoapellido', 'materno']],
  ['n', 'Nombre(s)', ['nombres', 'nombre']],
  ['nc', 'Nombre completo (si viene en una sola columna)', ['nombrecompleto', 'alumno', 'nombredelalumno', 'nombrealumno', 'alumnoa', 'apellidopaternomaternonombres', 'apellidopaternomaternonombre', 'apellidopaternomaternoynombres', 'apellidosynombres', 'apellidosynombre', 'nombredelalumnoa', 'nombrecompletodelalumno']],
  ['grado', 'Grado', ['grado']],
  ['grupo', 'Grupo', ['grupo']],
];
function detectarEncabezado(filas) {
  // Busca el renglón de encabezados; las columnas de nombre pesan más que las demás.
  const peso = new Map();
  CAMPOS.forEach(([c, , cands]) => cands.forEach(x => { if (!peso.has(x)) peso.set(x, ['ap', 'am', 'n', 'nc'].includes(c) ? 3 : 1); }));
  let mejor = 0, pts = -1;
  for (let i = 0; i < Math.min(40, filas.length); i++) {
    const p = (filas[i] || []).reduce((t, x) => t + (peso.get(norm(x)) || 0), 0);
    if (p > pts) { pts = p; mejor = i; }
  }
  return mejor;
}
function mapeoAutomatico(enc) {
  const m = {};
  CAMPOS.forEach(([campo, , cands]) => {
    for (const cand of cands) { const i = enc.findIndex(x => norm(x) === cand); if (i >= 0) { m[campo] = i; break; } }
  });
  if (m.nc == null && m.n == null && m.ap == null) { const i = enc.findIndex(x => norm(x).includes('nombre') || norm(x).includes('alumno')); if (i >= 0) m.nc = i; }
  if (m.nc != null && m.n != null && m.ap != null) delete m.nc;
  m.fuenteGrupo = (m.grado != null || m.grupo != null) ? 'cols' : 'hoja';
  return m;
}
function escuelaDelArchivo(hojas) {
  const txt = hojas.slice(0, 3).map(hj => hj.filas.slice(0, 15).map(f => (f || []).join(' ')).join(' ')).join(' ').toUpperCase();
  const e = escuelas().find(x => new RegExp('(NO\\.?|N°|NÚM\\.?|NUM\\.?)\\s*' + x.id + '\\b').test(txt) || (x.cct && txt.includes(x.cct)));
  return e ? e.id : (escActual() || '202');
}
function hojaEsDeGrupo(nombre) { return /\d/.test(nombre) && /^[^A-Za-zÁÉÍÓÚÑáéíóúñ]*\d+\D{0,4}[A-Za-zÑñ]\s*$/.test(String(nombre).trim()); }
function grupoDesde(texto) {
  const t = String(texto || '').toUpperCase();
  const num = (t.match(/\d+/) || [''])[0];
  const letras = t.replace(/[^A-ZÑ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const letra = letras.length ? letras[letras.length - 1] : '';
  if (num && letra && letra.length <= 2) return { id: num + letra, nombre: `${num}° ${letra}`, grado: num, letra };
  const limpio = String(texto || '').replace(/[^\p{L}\p{N} °-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return limpio ? { id: norm(limpio).toUpperCase() || limpio, nombre: limpio } : null;
}
function prepararImportacion(hojas, m, incluirDupsExistentes, esc = '202') {
  const filas = [], errores = [];
  const vistos = new Map();
  hojas.forEach(hoja => {
    const ie = hoja.enc;
    hoja.filas.slice(ie + 1).forEach((f, idx) => {
      if (!f || !f.some(x => x)) return;
      const val = k => m[k] != null && m[k] !== '' ? String(f[m[k]] || '').trim() : '';
      let ap = val('ap'), am = val('am'), n = val('n'), nc = val('nc');
      if (!ap && !am && !n && !nc) return;
      if (m.np != null && m.np !== '' && !/^\d+$/.test(val('np'))) return;   // renglones sin número de lista (firmas, notas)
      let g;
      if (m.fuenteGrupo === 'hoja') g = grupoDesde(hoja.nombre);
      else if (m.grado != null && m.grupo != null) g = grupoDesde(val('grado') + ' ' + val('grupo'));
      else g = grupoDesde(val('grupo') || val('grado'));
      if (!g) { errores.push(`Hoja «${hoja.nombre}», fila ${ie + idx + 2}: no se pudo determinar el grupo.`); return; }
      if (esc !== '202') g = { ...g, id: esc + '-' + g.id };
      g.esc = esc;
      const nombre = normNombre([ap, am, n].filter(Boolean).join(' ') || nc);
      const id = val('id').replace(/\s+/g, '') || null;
      filas.push({ hoja: hoja.nombre, filaNum: ie + idx + 2, orden: idx + 1, g, ap: normNombre(ap), am: normNombre(am), n: normNombre(n), nc: (ap || am || n) ? '' : normNombre(nc), nombre, id });
    });
  });
  // Detección de duplicados y coincidencias con alumnos existentes
  const existentes = vivos('s').map(i => i.d);
  const porNombreExist = new Map(existentes.map(s => [s.g + '|' + claveNombre(nombreCompleto(s)), s]));
  const nombresArchivo = new Map();
  filas.forEach(r => {
    if (r.id) {
      if (vistos.has(r.id)) { r.accion = 'omitir'; r.nota = `ID repetido en el archivo (ya aparece en hoja «${vistos.get(r.id).hoja}», fila ${vistos.get(r.id).filaNum})`; return; }
      vistos.set(r.id, r);
    }
    const kn = r.g.id + '|' + claveNombre(r.nombre);
    if (nombresArchivo.has(kn)) r.aviso = 'Mismo nombre que otro alumno del archivo en este grupo (posible duplicado)';
    nombresArchivo.set(kn, r);
    let ex = r.id ? alumno(r.id) : null;
    if (!ex && !r.id) ex = porNombreExist.get(kn) || null;
    if (ex) { r.accion = 'actualizar'; r.sid = ex.id; r.nota = 'Ya existe: se actualiza nombre, grupo y orden; sus asistencias se conservan'; return; }
    const mismo = porNombreExist.get(kn);
    if (mismo) {
      r.aviso = `Ya hay un alumno con el mismo nombre en ${r.g.nombre} con otro identificador (posible duplicado)`;
      if (!incluirDupsExistentes) { r.accion = 'omitir'; r.nota = 'Omitido por posible duplicado'; return; }
    }
    r.accion = 'nuevo'; r.sid = r.id || ('n-' + aleatorio(10));
  });
  return { filas, errores };
}
async function aplicarImportacion(prep) {
  const cambios = [];
  const gruposArchivo = new Map();
  prep.filas.forEach(r => { if (r.accion !== 'omitir' && !gruposArchivo.has(r.g.id)) gruposArchivo.set(r.g.id, r.g); });
  let orden = grupos().length;
  const ordenados = [...gruposArchivo.values()].sort((a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true }));
  ordenados.forEach(g => {
    if (!grupo(g.id)) { const d = { id: g.id, nombre: g.nombre, orden: ++orden, dias: g.esc === '202' && DIAS_PRECARGADOS[g.id] ? DIAS_PRECARGADOS[g.id].slice() : [] }; if (g.esc && g.esc !== '202') d.esc = g.esc; cambios.push({ t: 'g', id: g.id, d }); }
  });
  prep.filas.forEach(r => {
    if (r.accion === 'omitir') return;
    const prev = alumno(r.sid);
    cambios.push({ t: 's', id: r.sid, d: { id: r.sid, g: r.g.id, ap: r.ap, am: r.am, n: r.n, nc: r.nc, o: r.orden, bajas: prev ? prev.bajas || [] : [] } });
  });
  await guardar(cambios);
  return cambios;
}
function vistaImportar(v) {
  $('#titulo').textContent = 'Importar alumnos';
  const st = S.importacion;
  if (!st) {
    v.innerHTML = `<div class="card"><h2>Importar desde tu archivo «reporte»</h2>
      <p>Selecciona el archivo (.xlsx o .csv). Se leerá <b>solo en este dispositivo</b>: no se sube a ningún lado.</p>
      <p>De todas las columnas, la aplicación solo guarda el identificador, los nombres y el grupo. Los demás datos (CURP, domicilio, teléfonos, tutores) se ignoran.</p>
      <input type="file" id="archivo" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv">
      <p class="tenue">Importar de nuevo no borra alumnos ni asistencias anteriores: actualiza a los que ya existen y agrega a los nuevos.</p></div>`;
    $('#archivo').onchange = async e => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const esCSV = /\.(csv|txt)$/i.test(file.name);
        const hojas = esCSV ? leerCSV(new TextDecoder().decode(buf), file.name) : await leerXlsx(buf);
        const utiles = hojas.filter(hj => hj.filas.some(f => f && f.some(x => x)));
        if (!utiles.length) throw new Error('El archivo no tiene datos.');
        utiles.forEach(hj => { hj.enc = detectarEncabezado(hj.filas); });
        const deGrupo = utiles.filter(hj => hojaEsDeGrupo(hj.nombre));
        const sel = new Set((deGrupo.length ? deGrupo : utiles).map(hj => hj.nombre));
        const base = utiles.find(hj => sel.has(hj.nombre)) || utiles[0];
        const enc = base.filas[base.enc] || [];
        S.importacion = { archivo: file.name, todas: utiles, sel, enc, m: mapeoAutomatico(enc), incluirDups: false, esc: escuelaDelArchivo(utiles) };
        render();
      } catch (err) { console.error(err); toast('No se pudo leer el archivo: ' + err.message, { ms: 8000 }); }
    };
    return;
  }
  const { enc, m } = st;
  const hojas = st.todas.filter(hj => st.sel.has(hj.nombre));
  const difieren = hojas.filter(hj => (hj.filas[hj.enc] || []).map(norm).join('|') !== enc.map(norm).join('|'));
  const opciones = sel => `<option value="">— ninguna —</option>` + enc.map((x, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${h(x || ('Columna ' + (i + 1)))}</option>`).join('');
  const faltaNombre = m.nc == null && m.n == null && m.ap == null;
  const prep = faltaNombre || !hojas.length ? { filas: [], errores: [] } : prepararImportacion(hojas, m, st.incluirDups, st.esc);
  st.prep = prep;
  const porGrupo = new Map();
  prep.filas.forEach(r => { if (!porGrupo.has(r.g.id)) porGrupo.set(r.g.id, { g: r.g, filas: [] }); porGrupo.get(r.g.id).filas.push(r); });
  const cuenta = (l, a) => l.filter(r => r.accion === a).length;
  const avisos = prep.filas.filter(r => r.aviso || r.accion === 'omitir');
  v.innerHTML = `
  <div class="card"><h2>1. Escuela y hojas</h2>
    <p class="tenue">Archivo: <b>${h(st.archivo)}</b></p>
    <label class="campo"><span>¿De qué escuela son estos alumnos?</span><select id="imp-esc">${escuelas().map(e => `<option value="${h(e.id)}" ${st.esc === e.id ? 'selected' : ''}>${h(e.nombre)}</option>`).join('')}</select></label>
    ${st.todas.length > 1 ? `<p style="margin:.4rem 0 .2rem">Hojas a importar:</p><div class="fila">${st.todas.map((x, i) => `<label class="chk"><input type="checkbox" data-hoja="${i}" ${st.sel.has(x.nombre) ? 'checked' : ''}> ${h(x.nombre.replace(/[^\p{L}\p{N} ]/gu, '°'))}</label>`).join('')}</div>` : ''}
  </div>
  <div class="card"><h2>2. Columnas del archivo</h2>
    ${difieren.length ? `<div class="aviso">Algunas hojas tienen encabezados distintos a la primera: ${difieren.map(x => h(x.nombre)).join(', ')}. Revisa la vista previa.</div>` : ''}
    ${CAMPOS.filter(c => c[0] !== 'grado' && c[0] !== 'grupo').map(([c, et]) => `<label class="campo"><span>${h(et)}</span><select data-campo="${c}">${opciones(m[c])}</select></label>`).join('')}
    <label class="campo"><span>¿De dónde sale el grupo?</span><select data-campo="fuenteGrupo">
      <option value="cols" ${m.fuenteGrupo === 'cols' ? 'selected' : ''}>De las columnas Grado y Grupo</option>
      <option value="hoja" ${m.fuenteGrupo === 'hoja' ? 'selected' : ''}>Del nombre de cada hoja</option></select></label>
    ${m.fuenteGrupo === 'cols' ? CAMPOS.filter(c => c[0] === 'grado' || c[0] === 'grupo').map(([c, et]) => `<label class="campo"><span>${h(et)}</span><select data-campo="${c}">${opciones(m[c])}</select></label>`).join('') : ''}
  </div>
  <div class="card"><h2>3. Vista previa</h2>
    ${faltaNombre ? '<div class="error">Selecciona al menos la columna del nombre.</div>' : ''}
    ${prep.errores.length ? `<div class="error">${prep.errores.slice(0, 10).map(h).join('<br>')}${prep.errores.length > 10 ? `<br>…y ${prep.errores.length - 10} más` : ''}</div>` : ''}
    <div class="scroll"><table class="t"><thead><tr><th>Grupo</th><th>Alumnos</th><th>Nuevos</th><th>Ya existentes</th><th>Omitidos</th></tr></thead><tbody>
    ${[...porGrupo.values()].map(x => `<tr><td><b>${h(x.g.nombre)}</b> <span class="tenue">${h(escuela(x.g.esc || '202').corto)}</span>${grupo(x.g.id) ? '' : ' <span class="tenue">(grupo nuevo)</span>'}</td><td>${x.filas.length}</td><td>${cuenta(x.filas, 'nuevo')}</td><td>${cuenta(x.filas, 'actualizar')}</td><td>${cuenta(x.filas, 'omitir')}</td></tr>`).join('')}
    </tbody></table></div>
    ${avisos.length ? `<div class="aviso"><b>Posibles duplicados u omisiones (${avisos.length}):</b><br>${avisos.slice(0, 30).map(r => `${h(r.g.nombre)} · ${h(r.nombre)}: ${h(r.nota && r.accion === 'omitir' ? r.nota : r.aviso)}`).join('<br>')}</div>
      <label class="fila"><input type="checkbox" id="incluir-dups" ${st.incluirDups ? 'checked' : ''}> Importar también los que coinciden por nombre con alumnos ya registrados</label>` : ''}
    ${[...porGrupo.values()].map(x => `<details><summary>${h(x.g.nombre)} — ver ${x.filas.length} alumnos en el orden del reporte</summary>
      <ol>${x.filas.map(r => `<li>${h(r.nombre)}${r.id ? ` <span class="tenue">(ID ${h(r.id)})</span>` : ''}${r.accion === 'omitir' ? ' <b>— omitido</b>' : r.accion === 'actualizar' ? ' <span class="tenue">— ya existe</span>' : ''}</li>`).join('')}</ol></details>`).join('')}
  </div>
  <div class="fila"><button class="btn primary" id="confirmar-imp" ${!prep.filas.length || faltaNombre ? 'disabled' : ''}>Confirmar importación</button><button class="btn" id="cancelar-imp">Cancelar</button></div>`;
  $$('select[data-campo]', v).forEach(s => s.onchange = () => {
    const c = s.dataset.campo; if (c === 'fuenteGrupo') m[c] = s.value; else m[c] = s.value === '' ? null : Number(s.value);
    render();
  });
  const cb = $('#incluir-dups'); if (cb) cb.onchange = () => { st.incluirDups = cb.checked; render(); };
  $('#imp-esc').onchange = e => { st.esc = e.target.value; render(); };
  $$('[data-hoja]', v).forEach(c => c.onchange = () => { const n = st.todas[Number(c.dataset.hoja)].nombre; if (c.checked) st.sel.add(n); else st.sel.delete(n); render(); });
  $('#cancelar-imp').onclick = () => { S.importacion = null; render(); };
  $('#confirmar-imp').onclick = async () => {
    const n = prep.filas.filter(r => r.accion !== 'omitir').length;
    const c = await aplicarImportacion(prep);
    S.importacion = null;
    toast(`Importación lista: ${n} alumnos procesados (${c.filter(x => x.t === 'g').length} grupos nuevos).`, { ms: 6000 });
    await setMeta('escuela', st.esc); location.hash = '#/e/' + st.esc;
  };
}

/* ---------------- Trabajos y avances por actividad ---------------- */
const TRAB_TXT = { T: 'Terminó', A: 'Avance', N: 'No hizo nada', '': 'Sin registrar' };
const TRAB_MARCA = { T: 'T', A: 'AV', N: 'N' };
function actividad(id) { const it = S.items.get('a:' + id); return it && !it.del ? it.d : null; }
function actividadesDe(g, m = null) {
  return vivos('a').map(i => i.d).filter(a => a.g === g && (!m || matDe(a) === m))
    .sort((x, y) => (y.entrega || '').localeCompare(x.entrega || '') || (y.creada || '').localeCompare(x.creada || ''));
}
function trabajo(aid, sid) { const it = S.items.get('w:' + aid + '|' + sid); return it && !it.del ? it.d : null; }
function estTrab(aid, sid) { const w = trabajo(aid, sid); return w ? w.e || '' : ''; }
/* Estado efectivo: lo marcado manda; si no hay marca y el alumno tiene falta ese día en esa materia,
   la actividad diaria cuenta como «No hizo nada» (faltó). */
function faltoActividad(a, sid) { return !!(a && a.diaria) && estado(sid, a.entrega, matDe(a)) === 'F'; }
function estTrabEf(a, sid) { const e = estTrab(a.id, sid); if (e) return { e, auto: false }; return faltoActividad(a, sid) ? { e: 'N', auto: true } : { e: '', auto: false }; }
function fechaRefActividad(a) { const f = hoy(); return a.entrega && a.entrega < f ? a.entrega : f; }
function alumnosDeActividad(a) {
  const ref = fechaRefActividad(a);
  return ordenar(alumnosDe(a.g).filter(s => activoEn(s, ref) || estTrab(a.id, s.id)), S.meta.orden || 'reporte');
}
function contarTrab(a, lista) {
  const c = { T: 0, A: 0, N: 0, p: 0, faltas: 0 };
  lista.forEach(s => { const x = estTrabEf(a, s.id); if (x.e) c[x.e]++; else c.p++; if (x.auto) c.faltas++; });
  return c;
}
function tabsGrupo(gid, activo) {
  const g = encodeURIComponent(gid), m = S.mat && materiasDe(gid).includes(S.mat) ? '/' + S.mat : '';
  return `<div class="tabs" role="tablist"><a role="tab" href="#/lista/${g}${m}" class="${activo === 'l' ? 'activo' : ''}" aria-selected="${activo === 'l'}">✓ Asistencia</a><a role="tab" href="#/trabajos/${g}${m}" class="${activo === 't' ? 'activo' : ''}" aria-selected="${activo === 't'}">📝 Trabajos</a></div>`;
}
async function dialogoActividad(gid, a) {
  const mats = materiasDe(gid); const mSel = a ? matDe(a) : (mats.includes(S.mat) ? S.mat : (materiaDeHoy(gid) || mats[0] || 'TEC'));
  const r = await dialogo({
    titulo: a ? 'Editar actividad' : 'Nueva actividad', ok: a ? 'Guardar' : 'Crear',
    html: `<label class="campo"><span>Nombre de la actividad</span><input type="text" name="nombre" maxlength="120" required value="${h(a ? a.nombre : '')}" placeholder="Ej. Práctica 3 de Word"></label>
      ${mats.length > 1 ? `<label class="campo"><span>Materia</span><select name="m">${mats.map(x => `<option value="${x}" ${x === mSel ? 'selected' : ''}>${h(nombreMateria(x, gid))}</option>`).join('')}</select></label>` : ''}
      <label class="campo"><span>Fecha de entrega</span><input type="date" name="entrega" required value="${h(a ? a.entrega : hoy())}"></label>`
  });
  if (!r) return null;
  const nombre = r.querySelector('[name=nombre]').value.trim();
  const entrega = r.querySelector('[name=entrega]').value;
  const selM = r.querySelector('[name=m]'); const m = selM ? selM.value : (mats[0] || 'TEC');
  if (!nombre || !entrega) { toast('Escribe el nombre y la fecha de entrega.'); return null; }
  const id = a ? a.id : 'a' + aleatorio(8);
  const d = { ...(a || {}), id, g: gid, m, nombre, entrega, creada: a ? a.creada : hoy() };
  await guardar([{ t: 'a', id, d }]);
  return d;
}
function idDiaria(gid, m, f) { return 'd-' + gid + '-' + m + '-' + f; }
function proyectoActual(gid, m) { const it = S.items.get('c:proy-' + gid + '-' + m); return it && !it.del ? (it.d.nombre || '') : ''; }
function nombreAct(a) { return a.nombre || (a.diaria ? 'Actividad del día' : 'Actividad'); }
function actDiariaPseudo(gid, m, f) { return actividad(idDiaria(gid, m, f)) || { id: idDiaria(gid, m, f), g: gid, m, nombre: '', entrega: f, creada: f, diaria: true }; }
function vistaTrabajos(v, gid, mArg) {
  const g = grupo(gid);
  if (!g) { v.innerHTML = '<div class="error">Ese grupo no existe.</div>'; return; }
  if (S.meta['ultimoGrupo_' + escDe(gid)] !== gid) setMeta('ultimoGrupo_' + escDe(gid), gid);
  $('#titulo').textContent = 'Trabajos · ' + g.nombre;
  const f = S.fechaTrab || (S.fechaTrab = hoy());
  const mats = materiasDe(gid), mh = materiaDeHoy(gid, f);
  const m = mats.includes(mArg) ? mArg : (mh && mats.includes(mh) ? mh : (mats[0] || 'TEC'));
  S.mat = m;
  const a = actDiariaPseudo(gid, m, f), proy = proyectoActual(gid, m);
  const clase = esDiaDeClase(gid, f, sinClaseSet(), m), motivo = sinClaseSet().get(f);
  const modo = S.meta.orden || 'reporte';
  const otras = actividadesDe(gid).filter(x => !x.diaria), hoyS = hoy();
  v.innerHTML = `${tabsGrupo(gid, 't')}
  ${mats.length > 1 ? `<div class="mats" role="tablist">${mats.map(x => `<a role="tab" href="#/trabajos/${encodeURIComponent(gid)}/${x}" class="mat-${x} ${x === m ? 'activo' : ''}" aria-selected="${x === m}">${h(nombreMateria(x, gid))}</a>`).join('')}</div>` : ''}
  <div class="cab-lista">
    <h2>${h(g.nombre)} <span class="sub-mat mat-${m}">${h(nombreMateria(m, gid))}</span></h2>
    <div class="fecha-sel">
      <button class="btn" data-acc="dia-ant" aria-label="Día de clase anterior">◀</button>
      <input type="date" id="fecha-trab" value="${f}" aria-label="Fecha de la actividad">
      <button class="btn" data-acc="dia-sig" aria-label="Día de clase siguiente">▶</button>
    </div>
  </div>
  <div class="tenue">${h(fmtLargo(f))}${f === hoyS ? ' (hoy)' : ''}${clase ? '' : ` · <b>${motivo ? h(motivo) : 'No hay clase de esta materia este día'}</b>; puedes registrar igualmente.`}</div>
  <div class="card ev-dia">
    <h3 style="margin-top:0">Evaluación continua · actividad del día</h3>
    <div class="fila">
      <label class="campo" style="flex:1;min-width:200px"><span>Proyecto en curso (opcional)</span><input type="text" id="proy" maxlength="120" value="${h(proy)}" placeholder="Ej. Revista EcoGeovillas"></label>
      <label class="campo" style="flex:1;min-width:200px"><span>Actividad de este día (opcional)</span><input type="text" id="act-nombre" maxlength="120" value="${h(a.nombre)}" placeholder="Ej. Portada de la revista"></label>
    </div>
  </div>
  ${htmlPendGrupo(gid, m)}
  <div class="contadores c4" id="contadores"></div>
  <div class="herr">
    <input type="search" id="buscar" placeholder="Buscar alumno…" value="${h(S.busqueda)}" aria-label="Buscar por nombre">
    <button class="btn" data-acc="orden">${modo === 'az' ? 'Orden: A–Z' : 'Orden: reporte'}</button>
    <button class="btn todos" data-acc="todosT">Marcar «Avance» a los pendientes</button>
  </div>
  <ul class="alumnos" id="alumnos"></ul>
  <div class="card" style="margin-top:1rem"><div class="cab-lista" style="margin:0"><h3 style="margin:0">Actividades con fecha de entrega</h3><button class="btn" data-acc="nueva">+ Nueva actividad</button></div>
    <p class="tenue" style="margin:.3rem 0 .5rem">Para tareas o entregas de varios días (por ejemplo, el producto final del proyecto).</p>
    ${otras.length ? `<ul class="lista-act">${otras.map(x => {
      const c = contarTrab(x, alumnosDeActividad(x));
      const venc = x.entrega < hoyS;
      return `<li><a class="act" href="#/trabajo/${encodeURIComponent(gid)}/${encodeURIComponent(x.id)}">
        <b>${h(nombreAct(x))}${mats.length > 1 ? ` <span class="sub-mat mat-${matDe(x)}">${h(nombreMateria(matDe(x), gid))}</span>` : ''}</b>
        <span class="tenue">Entrega: ${h(fmtLargo(x.entrega))}${x.entrega === hoyS ? ' (hoy)' : venc ? ' · vencida' : ''}</span>
        <span class="mini"><span class="m-T">✓ ${c.T} terminaron</span><span class="m-A">◐ ${c.A} avance</span><span class="m-N">✗ ${c.N} nada</span><span class="m-p">${c.p} sin registrar</span></span></a></li>`;
    }).join('')}</ul>` : '<p class="tenue">No hay actividades con fecha de entrega.</p>'}
  </div>`;
  pintarTrabDia(gid, m, f);
  $('#fecha-trab').onchange = e => { if (e.target.value) { S.fechaTrab = e.target.value; render(); } };
  $('#buscar').oninput = e => { S.busqueda = e.target.value; pintarTrabDia(gid, m, f); };
  $('#proy').onchange = async e => {
    const nombre = e.target.value.trim();
    const cambios = [{ t: 'c', id: 'proy-' + gid + '-' + m, d: { nombre } }];
    const act = actividad(idDiaria(gid, m, f)); if (act) cambios.push({ t: 'a', id: act.id, d: { ...act, p: nombre } });
    await guardar(cambios); toast('Proyecto guardado.');
  };
  $('#act-nombre').onchange = async e => {
    const nombre = e.target.value.trim(), act = actividad(idDiaria(gid, m, f));
    if (!act && !nombre) return;
    await guardar([{ t: 'a', id: idDiaria(gid, m, f), d: { ...actDiariaPseudo(gid, m, f), nombre, p: act ? act.p || '' : proyectoActual(gid, m) } }]);
    toast('Actividad guardada.');
  };
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    const acc = b.dataset.acc;
    if (acc === 'foto') { abrirFoto(b.dataset.s); return; }
    if (acc === 'filtro') { tocarFiltro(b.dataset.fil); return; }
    if (acc === 'perfil') { S.vistaPrevPerfil = location.hash; location.hash = '#/alumno/' + encodeURIComponent(b.dataset.s); return; }
    if (await manejarPendiente(acc, b)) return;
    if (acc === 'dia-ant' || acc === 'dia-sig') { S.fechaTrab = diaDeClaseVecino(gid, S.fechaTrab, acc === 'dia-sig' ? 1 : -1, m); render(); }
    else if (acc === 'orden') { await setMeta('orden', modo === 'az' ? 'reporte' : 'az'); render(); }
    else if (acc === 'wT' || acc === 'wA' || acc === 'wN') marcarTrabDia(gid, m, f, [b.dataset.s], acc.slice(1));
    else if (acc === 'todosT') {
      const act = actDiariaPseudo(gid, m, f);
      const pend = alumnosDeLista(gid, f).filter(s => !estTrabEf(act, s.id).e).map(s => s.id);
      if (!pend.length) { toast('No hay alumnos pendientes.'); return; }
      await marcarTrabDia(gid, m, f, pend, 'A', true);
      toast(`Se marcó «Avance» a ${pend.length} alumno(s).`, { accion: 'Deshacer', ms: 10000, alPulsar: async () => { await guardar(pend.map(sid => ({ t: 'w', id: act.id + '|' + sid, d: { a: act.id, s: sid, g: gid, e: '', f } }))); render(); } });
    }
    else if (acc === 'nueva') {
      const nueva = await dialogoActividad(gid);
      if (nueva) location.hash = `#/trabajo/${encodeURIComponent(gid)}/${encodeURIComponent(nueva.id)}`;
    }
  };
}
function pintarTrabDia(gid, m, f) {
  const a = actDiariaPseudo(gid, m, f), q = claveNombre(S.busqueda), lista = alumnosDeLista(gid, f);
  const ul = $('#alumnos'); if (!ul) return;
  ul.innerHTML = lista.map((s, i) => q && !claveNombre(nombreCompleto(s)).includes(q) ? '' : filaTrab(s, i + 1, a)).join('')
    || `<li class="tenue">${lista.length ? 'Ningún alumno coincide con la búsqueda.' : 'No hay alumnos activos.'}</li>`;
  const c = contarTrab(a, lista), el = $('#contadores');
  if (el) { el.innerHTML = contadoresHtml([['a', 'wT', c.T, 'Terminó'], ['av', 'wA', c.A, 'Avance'], ['f', 'wN', c.N, 'No hizo nada', c.faltas ? `<small>${c.faltas} faltó</small>` : ''], ['p', 'N0', c.p, 'Sin registrar']]); aplicarFiltro(); mikeRevisarPendientes('T|' + gid + '|' + f + '|' + m, c.p, lista.length); }
}
async function marcarTrabDia(gid, m, f, sids, e, forzar = false) {
  const existe = actividad(idDiaria(gid, m, f)), a = actDiariaPseudo(gid, m, f);
  const cambios = [];
  if (!existe) { const nom = $('#act-nombre') ? $('#act-nombre').value.trim() : ''; cambios.push({ t: 'a', id: a.id, d: { ...a, nombre: nom, p: proyectoActual(gid, m) } }); }
  sids.forEach(sid => {
    const nuevo = !forzar && estTrab(a.id, sid) === e ? '' : e;   // la marca automática por falta no cuenta como marcada
    cambios.push({ t: 'w', id: a.id + '|' + sid, d: { a: a.id, s: sid, g: gid, e: nuevo, f } });
  });
  await guardar(cambios);
  if (sids.length === 1) {
    const s = alumno(sids[0]), li = document.getElementById('al-' + sids[0]);
    if (s && li) { const n = li.querySelector('.num').textContent.replace('.', ''); li.outerHTML = filaTrab(s, n, actDiariaPseudo(gid, m, f)); }
    const lista = alumnosDeLista(gid, f), c = contarTrab(actDiariaPseudo(gid, m, f), lista), el = $('#contadores');
    if (el) { el.innerHTML = contadoresHtml([['a', 'wT', c.T, 'Terminó'], ['av', 'wA', c.A, 'Avance'], ['f', 'wN', c.N, 'No hizo nada', c.faltas ? `<small>${c.faltas} faltó</small>` : ''], ['p', 'N0', c.p, 'Sin registrar']]); aplicarFiltro(); mikeRevisarPendientes('T|' + gid + '|' + f + '|' + m, c.p, lista.length); }
  } else pintarTrabDia(gid, m, f);
}
function vistaTrabajo(v, gid, aid) {
  const g = grupo(gid), a = actividad(aid);
  if (!g || !a) { v.innerHTML = `<div class="error">Esa actividad no existe o fue eliminada.</div><p><a href="#/trabajos/${encodeURIComponent(gid || '')}">← Volver a las actividades</a></p>`; return; }
  $('#titulo').textContent = 'Trabajos · ' + g.nombre;
  const modo = S.meta.orden || 'reporte';
  const venc = a.entrega < hoy();
  v.innerHTML = `${tabsGrupo(gid, 't')}
  <p style="margin:.2rem 0 .5rem"><a href="#/trabajos/${encodeURIComponent(gid)}">← Todas las actividades de ${h(g.nombre)}</a></p>
  <div class="card"><h2 style="margin-bottom:.2rem">${h(nombreAct(a))}${materiasDe(gid).length > 1 ? ` <span class="sub-mat mat-${matDe(a)}">${h(nombreMateria(matDe(a), gid))}</span>` : ''}</h2>
    <p style="margin:.2rem 0 .6rem">Entrega: <b>${h(fmtLargo(a.entrega))}</b>${venc ? ' · <b>fecha vencida</b>' : ''}</p>
    <div class="fila"><button class="btn small" data-acc="editar">Editar nombre o fecha</button><button class="btn small danger" data-acc="borrar">Eliminar actividad</button></div></div>
  ${htmlPendGrupo(gid, a.m || 'TEC')}
  <div class="contadores c4" id="contadores"></div>
  <div class="herr">
    <input type="search" id="buscar" placeholder="Buscar alumno…" value="${h(S.busqueda)}" aria-label="Buscar por nombre">
    <button class="btn" data-acc="orden">${modo === 'az' ? 'Orden: A–Z' : 'Orden: reporte'}</button>
  </div>
  <ul class="alumnos" id="alumnos"></ul>
  <p class="tenue">Toca de nuevo el mismo botón para regresar a «Sin registrar». Si marcas «Terminó» después de la fecha de entrega, se anota como entrega tardía.</p>`;
  pintarTrabajos(a);
  $('#buscar').oninput = e => { S.busqueda = e.target.value; pintarTrabajos(a); };
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    const acc = b.dataset.acc;
    if (acc === 'foto') { abrirFoto(b.dataset.s); return; }
    if (acc === 'filtro') { tocarFiltro(b.dataset.fil); return; }
    if (acc === 'perfil') { S.vistaPrevPerfil = location.hash; location.hash = '#/alumno/' + encodeURIComponent(b.dataset.s); return; }
    if (await manejarPendiente(acc, b)) return;
    if (acc === 'wT' || acc === 'wA' || acc === 'wN') marcarTrab(aid, b.dataset.s, acc.slice(1));
    else if (acc === 'orden') { await setMeta('orden', modo === 'az' ? 'reporte' : 'az'); render(); }
    else if (acc === 'editar') { if (await dialogoActividad(gid, actividad(aid))) render(); }
    else if (acc === 'borrar') {
      const ws = vivos('w').filter(w => w.d.a === aid);
      if (!await confirmar('Eliminar actividad', `Se eliminará «${a.nombre}» y sus ${ws.filter(w => w.d.e).length} registro(s) de trabajo. ¿Eliminar?`, 'Eliminar')) return;
      await guardar([{ t: 'a', id: aid, d: a, del: true }, ...ws.map(w => ({ t: 'w', id: w.id, d: w.d, del: true }))]);
      toast('Actividad eliminada.'); location.hash = '#/trabajos/' + encodeURIComponent(gid);
    }
  };
}
function filaTrab(s, i, a) {
  const w = trabajo(a.id, s.id), ef = estTrabEf(a, s.id), e = ef.e;
  const tarde = !a.diaria && e === 'T' && w && w.f && w.f > a.entrega;
  const cls = e ? 'w' + e : 'N0';
  const btn = (k, txt) => `<button class="b-est w${k}${ef.auto && k === 'N' ? ' auto' : ''}" data-acc="w${k}" data-s="${h(s.id)}" aria-pressed="${e === k}">${e === k ? '● ' : ''}${txt}</button>`;
  return `<li class="alumno st-${cls}${ef.auto ? ' falto' : ''}" id="al-${h(s.id)}">
    <div class="nom">${avatar(s)}<span class="nom-t" data-acc="perfil" data-s="${h(s.id)}" role="button" tabindex="0" title="Ver perfil"><span class="num">${i}.</span><b>${h(nombreCompleto(s))}</b></span><span class="estado-txt ${e ? 'w' + e : 'N'}">${TRAB_TXT[e]}${ef.auto ? ' · faltó' : ''}${e && w && w.f && !a.diaria ? ' · ' + fmtF(w.f).slice(0, 5) : ''}${tarde ? ' · tarde' : ''}</span></div>
    <div class="botones">${btn('T', 'Terminó')}${btn('A', 'Avance')}${btn('N', 'Nada')}</div></li>`;
}
function pintarTrabajos(a) {
  const q = claveNombre(S.busqueda), lista = alumnosDeActividad(a);
  const ul = $('#alumnos'); if (!ul) return;
  ul.innerHTML = lista.map((s, i) => q && !claveNombre(nombreCompleto(s)).includes(q) ? '' : filaTrab(s, i + 1, a)).join('')
    || `<li class="tenue">${lista.length ? 'Ningún alumno coincide con la búsqueda.' : 'No hay alumnos activos.'}</li>`;
  pintarContTrab(a);
}
function pintarContTrab(a) {
  const c = contarTrab(a, alumnosDeActividad(a)), el = $('#contadores'); if (!el) return;
  el.innerHTML = contadoresHtml([['a', 'wT', c.T, 'Terminó'], ['av', 'wA', c.A, 'Avance'], ['f', 'wN', c.N, 'No hizo nada'], ['p', 'N0', c.p, 'Sin registrar']]);
  aplicarFiltro();
}
async function marcarTrab(aid, sid, e) {
  const a = actividad(aid), s = alumno(sid); if (!a || !s) return;
  const nuevo = estTrab(aid, sid) === e ? '' : e;
  await guardar([{ t: 'w', id: aid + '|' + sid, d: { a: aid, s: sid, g: a.g, e: nuevo, f: hoy() } }]);
  const li = document.getElementById('al-' + sid);
  if (li) { const n = li.querySelector('.num').textContent.replace('.', ''); li.outerHTML = filaTrab(s, n, a); }
  pintarContTrab(a);
}
function datosTrabajos(gid, ini, fin, m = 'TEC', periodo = '') {
  const g = grupo(gid);
  const acts = actividadesDe(gid, m).filter(a => a.entrega >= ini && a.entrega <= fin)
    .sort((x, y) => x.entrega.localeCompare(y.entrega) || (y.diaria ? 1 : 0) - (x.diaria ? 1 : 0) || nombreAct(x).localeCompare(nombreAct(y)));
  const alumnos = ordenar(alumnosDe(gid), S.meta.orden || 'reporte').filter(s => {
    const b = bajaVigente(s);
    return !(b && b.desde < ini && !acts.some(a => estTrab(a.id, s.id)));
  });
  const filas = alumnos.map(s => {
    const t = { T: 0, A: 0, N: 0 };
    let cuenta = 0;
    const celdas = acts.map(a => {
      const w = trabajo(a.id, s.id), e = w ? w.e || '' : '';
      if (!e && faltoActividad(a, s.id)) { t.N++; cuenta++; return { m: 'F', c: 'wN' }; }
      if (e) { t[e]++; cuenta++; const tarde = !a.diaria && e === 'T' && w.f && w.f > a.entrega; return { m: TRAB_MARCA[e] + (tarde ? '*' : ''), c: 'w' + e }; }
      if (bajaEn(s, a.entrega)) return { m: 'B', c: 'b' };
      cuenta++;
      return { m: '–', c: 'sr' };
    });
    const pct = cuenta ? Math.round((t.T + t.A * 0.5) / cuenta * 100) : null;
    return { s, celdas, t, pct, n: cuenta, baja: bajaVigente(s) };
  });
  const proyectos = [...new Set(acts.map(a => a.p).filter(Boolean))];
  return { g, m, acts, filas, proyectos, omitidos: alumnosDe(gid).length - alumnos.length, periodo };
}
function htmlTrabajos(dat) {
  const c = config();
  const { g, acts, filas, periodo } = dat;
  const n = acts.length, esc = g.esc || '202', mat = nombreMateria(dat.m || 'TEC', g.id), cct = escuela(esc).cct;
  const etiq = a => { const d = aFecha(a.entrega); return `${DIA_LETRA[d.getDay()]} ${d.getDate()}`; };
  return `<section class="rep-pagina rep">
    <div class="rep-cab"><div><p>${h(nombreEscuelaReporte(esc))}${cct ? ' · C.C.T. ' + h(cct) : ''}</p><h2 class="rep-titulo">EVALUACIÓN CONTINUA</h2><h3>${h(g.nombre)} · ${h(mat)}</h3>${dat.proyectos.length ? `<p><b>Proyecto:</b> ${h(dat.proyectos.join(' · '))}</p>` : ''}</div><p><b>Periodo:</b> ${h(periodo)}</p></div>
    <table class="rep-t"><thead><tr><th colspan="${n + 6}" class="tcab">Evaluación continua · ${h(g.nombre)} · ${h(mat)} · ${h(periodo)}</th></tr>
      <tr><th>No.</th><th style="text-align:left">Alumno</th>${acts.map((a, i) => `<th class="dia" title="${h(nombreAct(a))}">${i + 1}<br><small>${etiq(a)}${a.diaria ? '' : '<br>entrega'}</small></th>`).join('')}<th>Termin.</th><th>Avance</th><th>Nada</th><th>Cumpli&shy;miento</th></tr></thead>
    <tbody>${filas.length ? filas.map((r, i) => `<tr><td>${i + 1}</td><td class="n">${h(nombreCompleto(r.s))}${r.baja ? `<small>Ya no viene desde ${fmtF(r.baja.desde)}</small>` : ''}</td>${r.celdas.map(x => `<td class="${x.c || ''}">${x.m}</td>`).join('')}<td class="tot">${r.t.T}</td><td class="tot">${r.t.A}</td><td class="tot">${r.t.N}</td><td class="tot">${r.pct == null ? '—' : r.pct + ' %'}</td></tr>`).join('') : `<tr><td colspan="${n + 6}">Sin alumnos</td></tr>`}</tbody></table>
    ${n ? `<p class="rep-ley"><b>Actividades:</b> ${acts.map((a, i) => `<b>${i + 1}</b> (${fmtF(a.entrega).slice(0, 5)}) = ${h(nombreAct(a))}${a.diaria ? '' : ' · entrega'}`).join(' · ')}</p>` : '<p class="rep-ley"><b>No hay actividades registradas en este periodo.</b></p>'}
    <p class="rep-ley">T = terminó · T* = terminó después de la fecha de entrega · AV = avance · N = no hizo nada · F = faltó ese día (cuenta como no hizo nada) · – = sin registrar (cuenta como no entregada) · B = ya no viene (no cuenta). Cumplimiento = (T + ½ AV) ÷ actividades del periodo.${dat.omitidos ? ` No se listan ${dat.omitidos} alumno(s) dados de baja antes de este periodo.` : ''}</p>
    <div class="rep-firma"><div>Nombre del docente${c.docente ? `: <b>${h(c.docente)}</b>` : ''}</div><div>Firma</div></div>
  </section>`;
}
function rangoSemana(f) { const d = aFecha(f), dw = d.getDay() || 7; const lun = sumarDias(f, 1 - dw); return [lun, sumarDias(lun, 6)]; }
function etiquetaSemana(ini) { const a = aFecha(ini), b = aFecha(sumarDias(ini, 4)); return `Semana del ${a.getDate()}${a.getMonth() !== b.getMonth() ? ' de ' + MESES[a.getMonth()].toLowerCase() : ''} al ${b.getDate()} de ${MESES[b.getMonth()].toLowerCase()} de ${b.getFullYear()}`; }
/* ---------------- Horario ---------------- */
const MATERIAS = { TEC: 'Tecnología', ART: 'Artes', TUT: 'Tutoría' };
const ROMANO = { 1: 'I', 2: 'II', 3: 'III' };
function horarioPrecargado() {
  const mod = [['1', '07:30', '08:20'], ['2', '08:20', '09:10'], ['3', '09:10', '10:00'], ['4', '10:00', '10:50'], ['R', '10:50', '11:10'], ['5', '11:10', '12:00'], ['6', '12:00', '12:50'], ['7', '12:50', '13:40']]
    .map(([n, ini, fin]) => ({ n, ini, fin }));
  const c = {};
  const p = (d, n, m, g) => { c[d + '-' + n] = { m, g }; };
  p(1, 1, 'TEC', '1B'); p(1, 2, 'TEC', '1A'); p(1, 3, 'TEC', '2A'); p(1, 4, 'TEC', '3A'); p(1, 5, 'ART', '3B'); p(1, 6, 'TEC', '2B'); p(1, 7, 'ART', '3A');
  p(2, 1, 'TEC', '3A'); p(2, 2, 'TEC', '1A'); p(2, 3, 'TEC', '3B'); p(2, 4, 'TEC', '1B');
  p(3, 1, 'TEC', '2A'); p(3, 2, 'TEC', '1A'); p(3, 3, 'ART', '3B'); p(3, 4, 'TEC', '2B'); p(3, 5, 'TEC', '1B'); p(3, 6, 'ART', '3B'); p(3, 7, 'TUT', '3B');
  p(4, 4, 'TEC', '3A'); p(4, 5, 'TEC', '3B'); p(4, 6, 'ART', '3A'); p(4, 7, 'TEC', '2B');
  p(5, 5, 'TEC', '3B'); p(5, 6, 'TEC', '2A'); p(5, 7, 'ART', '3A');
  return { modulos: mod, clases: c };
}
function horario() { const it = S.items.get('c:horario'); return it && !it.del ? it.d : horarioPrecargado(); }
function horarioPrecargado184() {
  const mod = [['1', '08:00', '08:50'], ['2', '08:50', '09:40'], ['3', '09:40', '10:30'], ['4', '10:30', '11:20'], ['R', '11:20', '11:40'], ['5', '11:40', '12:30'], ['6', '12:30', '13:20'], ['7', '13:20', '14:10']]
    .map(([n, ini, fin]) => ({ n, ini, fin }));
  return { modulos: mod, clases: { '2-5': { m: 'TUT', g: '184-2A' }, '2-6': { m: 'ART', g: '184-2A' }, '5-1': { m: 'ART', g: '184-2A' }, '5-3': { m: 'ART', g: '184-2A' } } };
}
function precargadoDe(esc) { return esc === '202' ? horarioPrecargado() : esc === '184' ? horarioPrecargado184() : { modulos: [], clases: {} }; }
function horarioEsc(esc) {
  if (!esc || esc === '202') return horario();
  const it = S.items.get('c:horario-' + esc); return it && !it.del ? it.d : precargadoDe(esc);
}
function guardarHorario(esc, d) { return guardar([{ t: 'c', id: esc === '202' ? 'horario' : 'horario-' + esc, d }]); }
function nombreGrupoH(g) { const gr = grupo(g); if (gr) return gr.nombre; const x = grupoDesde(String(g).split('-').pop()); return x ? x.nombre : g; }
function nombreMateria(m, g) { const gr = (String(g).split('-').pop().match(/\d/) || [''])[0]; if (m === 'TUT') return 'Tutoría'; return (MATERIAS[m] || m) + (ROMANO[gr] ? ' ' + ROMANO[gr] : ''); }
const aMin = t => { const [a, b] = String(t).split(':').map(Number); return a * 60 + b; };
function sesionesDelDia(d) {   // todas las clases del día, de todas las escuelas, en orden de hora
  const l = [];
  escuelas().forEach(e => { const hz = horarioEsc(e.id); (hz.modulos || []).forEach(x => { const c = x.n !== 'R' && hz.clases[d + '-' + x.n]; if (c) l.push({ esc: e.id, n: x.n, ini: x.ini, fin: x.fin, c }); }); });
  return l.sort((a, b) => aMin(a.ini) - aMin(b.ini));
}
function tarjetaAhora(_hz, ahora) {
  const d = ahora.getDay(), m = ahora.getHours() * 60 + ahora.getMinutes();
  const escA = escActual() || '202';
  const txt = o => `${h(nombreMateria(o.c.m, o.c.g))} · ${h(nombreGrupoH(o.c.g))}`;
  if (d < 1 || d > 5) return `<div class="h-et">Hoy</div><div class="h-cl">Sin clases</div><div class="h-hr">Es fin de semana.</div>`;
  const motivo = sinClaseSet().get(ymd(ahora));
  let html = motivo ? `<div class="aviso" style="margin:0 0 .5rem">Hoy: <b>${h(motivo)}</b> (según tu calendario escolar).</div>` : '';
  const todas = sesionesDelDia(d), ses = todas.filter(o => o.esc === escA);
  const otraAct = todas.find(o => o.esc !== escA && m >= aMin(o.ini) && m < aMin(o.fin));
  const otraProx = todas.find(o => o.esc !== escA && aMin(o.ini) > m);
  const aviso = o => `<div class="h-otra">📍 ${o === otraAct ? 'Ahora' : 'A las ' + o.ini} tienes ${h(nombreMateria(o.c.m, o.c.g))} · ${h(nombreGrupoH(o.c.g))} en <b>${h(escuela(o.esc).corto)}</b>. <a href="#/" >Cambiar escuela</a></div>`;
  if (!ses.length) return html + `<div class="h-et">Hoy</div><div class="h-cl">Sin clases en ${h(escuela(escA).corto)}</div>` + (otraAct ? aviso(otraAct) : otraProx ? aviso(otraProx) : '');
  const act = ses.find(o => m >= aMin(o.ini) && m < aMin(o.fin));
  const prox = ses.find(o => aMin(o.ini) > m && o !== act);
  if (act) html += `<div class="h-et">Ahora · ${act.n}° módulo</div><div class="h-cl">${txt(act)}</div><div class="h-hr">${act.ini} – ${act.fin} · termina en ${aMin(act.fin) - m} min</div>`;
  else if (m < aMin(ses[0].ini)) html += `<div class="h-et">Hoy</div><div class="h-cl">Aún no empiezan tus clases</div>`;
  else if (m >= aMin(ses[ses.length - 1].fin)) html += `<div class="h-et">Hoy</div><div class="h-cl">Terminaron tus clases</div>`;
  else html += `<div class="h-et">Ahora</div><div class="h-cl">Hora libre</div>`;
  if (prox) html += `<div class="h-sig"><b>Siguiente:</b> ${txt(prox)} a las ${prox.ini}</div>`;
  else if (act || m < aMin(ses[ses.length - 1].fin)) html += `<div class="h-sig">No tienes más clases aquí hoy.</div>`;
  if (otraAct && !act) html += aviso(otraAct);
  else if (otraProx && (!prox || aMin(otraProx.ini) < aMin(prox.ini))) html += aviso(otraProx);
  if (act && grupo(act.c.g)) html += `<a class="btn primary" style="margin-top:.6rem;display:inline-flex;align-items:center" href="#/lista/${encodeURIComponent(act.c.g)}/${act.c.m}">Pasar lista de ${h(nombreGrupoH(act.c.g))} · ${h(nombreMateria(act.c.m, act.c.g))}</a>`;
  return html;
}
function vistaHorario(v) {
  $('#titulo').textContent = 'Mi horario';
  const ahora = new Date(), d = ahora.getDay(), m = ahora.getHours() * 60 + ahora.getMinutes();
  if (!S.diaHorario) S.diaHorario = d >= 1 && d <= 5 ? d : 1;
  const ds = S.diaHorario, editar = !!S.editarHorario;
  const escs = [escuela(escActual() || '202')];
  const bloque = e => {
    const hz = horarioEsc(e.id), hay = (hz.modulos || []).some(x => hz.clases[ds + '-' + x.n]);
    const cab = escs.length > 1 ? `<h3 class="h-esc">${h(e.corto)}${hz.modulos && hz.modulos.length ? ` <span class="tenue">${hz.modulos[0].ini}–${hz.modulos[hz.modulos.length - 1].fin}</span>` : ''}</h3>` : '';
    if (!hay && !editar) return cab + `<p class="tenue" style="margin:.2rem 0 .8rem">Sin clases este día.</p>`;
    return cab + `<ol class="h-lista">${(hz.modulos || []).map(mod => {
      if (mod.n === 'R') return `<li class="h-receso"><span class="h-t">${mod.ini}</span><span>Receso</span></li>`;
      const c = hz.clases[ds + '-' + mod.n];
      const est = ds === d ? (m >= aMin(mod.ini) && m < aMin(mod.fin) ? ' actual' : m >= aMin(mod.fin) ? ' pasada' : '') : '';
      const t = `<span class="h-t"><b>${mod.n}° mód.</b>${mod.ini}–${mod.fin}</span>`;
      const lleva = !editar && c && grupo(c.g);
      const tag = editar ? 'button' : lleva ? 'a' : 'div';
      const attr = editar ? `type="button" data-mod="${mod.n}" data-esc="${h(e.id)}"` : lleva ? `href="#/lista/${encodeURIComponent(c.g)}/${c.m}"` : '';
      const cont = c ? `<span class="h-c">${h(nombreGrupoH(c.g))}<small>${h(nombreMateria(c.m, c.g))}${lleva ? ' · tocar para pasar lista ›' : ''}</small></span>` : `<span class="h-c libre">Libre</span>`;
      return `<li class="${c ? 'h-' + c.m : 'h-libre'}${est}"><${tag} class="h-fila" ${attr}>${t}${cont}</${tag}></li>`;
    }).join('')}</ol>`;
  };
  v.innerHTML = `
  <section class="h-ahora" id="h-ahora" aria-live="polite">${tarjetaAhora(null, ahora)}</section>
  <div class="h-dias" role="tablist">${[1, 2, 3, 4, 5].map(x => `<button role="tab" data-d="${x}" class="${x === ds ? 'sel' : ''} ${x === d ? 'hoy' : ''}" aria-selected="${x === ds}">${DIAS[x].slice(0, 3)}</button>`).join('')}</div>
  ${editar ? '<div class="aviso">Modo modificar: toca un módulo para cambiar la clase. Los cambios se guardan y se sincronizan con tus otros dispositivos.</div>' : ''}
  ${escs.map(bloque).join('')}
  <div class="h-ley"><span class="h-TEC">Tecnología</span><span class="h-ART">Artes</span><span class="h-TUT">Tutoría</span></div>
  <div class="fila" style="margin-top:.9rem">
    <button class="btn ${editar ? 'primary' : ''}" data-acc="editar">${editar ? '✓ Terminar de modificar' : '✏️ Modificar horario'}</button>
    ${editar ? escs.map(e => `<button class="btn danger" data-acc="restaurar" data-esc="${h(e.id)}">Restaurar horario original${escs.length > 1 ? ' ' + h(e.corto) : ''}</button>`).join('') : ''}
  </div>`;
  v.onclick = async ev => {
    const dia = ev.target.closest('[data-d]');
    if (dia) { S.diaHorario = Number(dia.dataset.d); render(); return; }
    const b = ev.target.closest('[data-acc],[data-mod]'); if (!b) return;
    if (b.dataset.acc === 'editar') { S.editarHorario = !editar; render(); }
    else if (b.dataset.acc === 'restaurar') {
      const esc = b.dataset.esc;
      if (!await confirmar('Restaurar horario', `Se reemplazará tu horario de ${escuela(esc).corto} por el original de 2026-2027. ¿Continuar?`, 'Restaurar')) return;
      await guardarHorario(esc, precargadoDe(esc)); toast('Horario restaurado.'); render();
    } else if (b.dataset.mod) editarModulo(ds, b.dataset.mod, b.dataset.esc || '202');
  };
}
async function editarModulo(dia, n, esc = '202') {
  const hz = horarioEsc(esc), k = dia + '-' + n, c = hz.clases[k] || null, mod = hz.modulos.find(x => x.n === n);
  const gs = grupos().filter(g => (g.esc || '202') === esc);
  const ids = gs.length ? gs.map(g => g.id) : [...new Set(Object.values(hz.clases).map(x => x.g))];
  const r = await dialogo({
    titulo: `${escuelasEnUso().length > 1 ? escuela(esc).corto + ' · ' : ''}${DIAS[dia]} · ${n}° módulo (${mod.ini}–${mod.fin})`, ok: 'Guardar',
    html: `<label class="campo"><span>Materia</span><select name="m"><option value="">Libre (sin clase)</option>${Object.entries(MATERIAS).map(([k2, t]) => `<option value="${k2}" ${c && c.m === k2 ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="campo"><span>Grupo</span><select name="g">${ids.map(g => `<option value="${h(g)}" ${c && c.g === g ? 'selected' : ''}>${h(nombreGrupoH(g))}</option>`).join('')}</select></label>`
  });
  if (!r) return;
  const m = r.querySelector('[name=m]').value, g = r.querySelector('[name=g]').value;
  const clases = { ...hz.clases };
  if (m && g) clases[k] = { m, g }; else delete clases[k];
  await guardarHorario(esc, { ...hz, clases });
  toast('Horario guardado.'); render();
}
/* ---------------- Concentrado mensual ---------------- */
function fechasDelMes(gid, anio, mes, m = 'TEC') {
  const sc = sinClaseSet(), r = new Set();
  const ult = new Date(anio, mes + 1, 0).getDate();
  for (let d = 1; d <= ult; d++) { const f = ymd(new Date(anio, mes, d)); if (esDiaDeClase(gid, f, sc, m)) r.add(f); }
  const pref = `${anio}-${String(mes + 1).padStart(2, '0')}-`;
  vivos('r').forEach(x => { if (x.d.g === gid && matDe(x.d) === m && x.d.e && x.d.f.startsWith(pref)) r.add(x.d.f); });
  return [...r].sort();
}
function datosConcentrado(gid, anio, mes, m = 'TEC') {
  const g = grupo(gid);
  const fechas = fechasDelMes(gid, anio, mes, m);
  const ini = ymd(new Date(anio, mes, 1)), fin = ymd(new Date(anio, mes + 1, 0));
  const alumnos = ordenar(alumnosDe(gid), S.meta.orden || 'reporte').filter(s => {
    const b = bajaVigente(s);
    return !(b && b.desde < ini && !fechas.some(f => estado(s.id, f, m)));   // se omite si ya no venía desde antes del periodo
  });
  const filas = alumnos.map(s => {
    let a = 0, fa = 0;
    const celdas = fechas.map(f => {
      const bj = bajaEn(s, f);
      if (bj) return { m: 'B', c: 'b' };
      const e = estado(s.id, f, m);
      if (e === 'A') { a++; return { m: 'A' }; }
      if (e === 'F') { fa++; return { m: 'F' }; }
      return { m: '–', c: 'sr' };
    });
    const bajasPer = (s.bajas || []).filter(b => b.desde <= fin && (!b.hasta || b.hasta > ini));
    return { s, celdas, a, fa, bajas: bajasPer };
  });
  const omitidos = alumnosDe(gid).length - alumnos.length;
  return { g, m, fechas, filas, omitidos, periodo: `${MESES[mes]} ${anio}` };
}
function htmlConcentrado(dat) {
  const c = config();
  const { g, fechas, filas, periodo } = dat;
  const esc = g.esc || '202', mat = nombreMateria(dat.m || 'TEC', g.id), cct = escuela(esc).cct;
  return `<section class="rep-pagina rep">
    <div class="rep-cab"><div><p>${h(nombreEscuelaReporte(esc))}${cct ? ' · C.C.T. ' + h(cct) : ''}</p><h3>Concentrado de asistencia · ${h(g.nombre)} · ${h(mat)}</h3></div><p><b>Periodo:</b> ${h(periodo)}</p></div>
    <table class="rep-t"><thead><tr><th colspan="${fechas.length + 4}" class="tcab">${h(g.nombre)} · ${h(mat)} · ${h(periodo)}</th></tr><tr><th>No.</th><th style="text-align:left">Alumno</th>${fechas.map(f => { const d = aFecha(f); return `<th class="dia">${DIA_LETRA[d.getDay()]}<br>${d.getDate()}</th>`; }).join('')}<th>Total A</th><th>Total F</th></tr></thead>
    <tbody>${filas.length ? filas.map((r, i) => `<tr><td>${i + 1}</td><td class="n">${h(nombreCompleto(r.s))}${r.bajas.map(b => `<small>Ya no viene desde ${fmtF(b.desde)}${b.hasta ? ` · regresó ${fmtF(b.hasta)}` : ''}</small>`).join('')}</td>${r.celdas.map(x => `<td class="${x.c || ''}">${x.m}</td>`).join('')}<td class="tot">${r.a}</td><td class="tot">${r.fa}</td></tr>`).join('') : `<tr><td colspan="${fechas.length + 4}">Sin alumnos</td></tr>`}</tbody></table>
    ${fechas.length ? '' : '<p class="rep-ley"><b>No hay días de clase configurados en este periodo.</b></p>'}
    <p class="rep-ley">A = asistencia · F = falta · – = sin registrar (no cuenta como falta) · B = ya no viene (después de su fecha de baja; no cuenta como falta).${dat.omitidos ? ` No se listan ${dat.omitidos} alumno(s) dados de baja antes de este periodo.` : ''}</p>
    <div class="rep-firma"><div>Nombre del docente${c.docente ? `: <b>${h(c.docente)}</b>` : ''}</div><div>Firma</div></div>
  </section>`;
}
function vistaReporte(v) {
  $('#titulo').textContent = 'Reporte · ' + escuela(escActual() || '202').corto;
  const gs = gruposEsc();
  if (!gs.length) { v.innerHTML = '<div class="card">Primero importa los grupos de esta escuela.</div>'; return; }
  const d = new Date();
  if (S.selReporte && S.selReporte.esc !== (escActual() || '202')) S.selReporte = null;
  const sel = S.selReporte || (S.selReporte = { esc: escActual() || '202', tipo: 'asis', g: gs[0].id, anio: d.getFullYear(), mes: d.getMonth() });
  const anios = []; for (let a = d.getFullYear() - 2; a <= d.getFullYear() + 1; a++) anios.push(a);
  const pend = S.outbox.size, conf = S.conflicts.size;
  const ultima = S.meta.ultimaSync ? new Date(S.meta.ultimaSync) : null;
  let aviso = '';
  if (pend || conf) aviso = `<div class="aviso">Hay ${pend ? `${pend} cambio(s) pendiente(s) de sincronizar` : ''}${pend && conf ? ' y ' : ''}${conf ? `${conf} conflicto(s) sin resolver` : ''}. Si también capturaste en otro dispositivo, este reporte podría estar incompleto. ${conf ? '<a href="#/conflictos">Resolver conflictos</a>' : ''}</div>`;
  else if (syncConfigurado() && ultima && Date.now() - ultima > 6 * 3600e3) aviso = `<div class="aviso">Última sincronización: ${fmtHora(ultima)}. Si capturaste en otro dispositivo después, sincroniza antes de imprimir.</div>`;
  v.innerHTML = `
  <div class="card"><h2>Concentrado mensual</h2>
    <div class="tabs" id="r-tipo"><a href="javascript:void 0" data-t="asis" class="${sel.tipo === 'asis' ? 'activo' : ''}">✓ Asistencia</a><a href="javascript:void 0" data-t="trab" class="${sel.tipo === 'trab' ? 'activo' : ''}">📝 Trabajos</a></div>
    <div class="fila">
      <label class="campo" style="flex:1;min-width:150px"><span>Grupo</span><select id="r-g"><option value="*" ${sel.g === '*' ? 'selected' : ''}>Todos los grupos</option>${gs.map(g => `<option value="${h(g.id)}" ${sel.g === g.id ? 'selected' : ''}>${h(g.nombre)}</option>`).join('')}</select></label>
      <label class="campo" style="flex:1;min-width:140px"><span>Materia</span><select id="r-mat"><option value="*">Todas</option>${(sel.g.startsWith('esc:') || sel.g === '*' ? ORDEN_MAT.filter(m => gs.some(g => materiasDe(g.id).includes(m))) : materiasDe(sel.g)).map(m => `<option value="${m}" ${sel.mat === m ? 'selected' : ''}>${h(sel.g !== '*' && !sel.g.startsWith('esc:') ? nombreMateria(m, sel.g) : MATERIAS[m] || m)}</option>`).join('')}</select></label>
      ${sel.tipo === 'trab' ? `<label class="campo" style="width:130px"><span>Periodo</span><select id="r-per"><option value="sem" ${sel.per !== 'mes' ? 'selected' : ''}>Semana</option><option value="mes" ${sel.per === 'mes' ? 'selected' : ''}>Mes</option></select></label>` : ''}
      ${sel.tipo === 'trab' && sel.per !== 'mes' ? `<label class="campo" style="width:180px"><span>Semana del día</span><input type="date" id="r-sem" value="${h(sel.sem || hoy())}"></label>` : `<label class="campo" style="flex:1;min-width:140px"><span>Mes</span><select id="r-m">${MESES.map((m, i) => `<option value="${i}" ${sel.mes === i ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label class="campo" style="width:110px"><span>Año</span><select id="r-a">${anios.map(a => `<option ${sel.anio === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>`}
    </div>
    ${aviso}
    <div class="fila"><button class="btn primary" id="r-imprimir">Imprimir / Guardar PDF</button><button class="btn" id="r-csv">Descargar CSV</button></div>
    <p class="tenue">En la ventana de impresión elige <b>«Guardar como PDF»</b> como destino para descargarlo. Tamaño carta; la orientación se ajusta sola.</p>
  </div>
  <div class="card scroll" id="r-prev"></div>`;
  if (!sel.mat) sel.mat = '*';
  const ids = () => sel.g === '*' ? gs.map(g => g.id) : [sel.g];
  const combos = () => ids().flatMap(id => materiasDe(id).filter(m => sel.mat === '*' || m === sel.mat).map(m => [id, m]));
  const esTrab = () => sel.tipo === 'trab';
  const datos = () => {
    const rango = () => {
      if (sel.per !== 'mes') { const [i, f] = rangoSemana(sel.sem || hoy()); return [i, f, etiquetaSemana(i)]; }
      return [ymd(new Date(sel.anio, sel.mes, 1)), ymd(new Date(sel.anio, sel.mes + 1, 0)), `${MESES[sel.mes]} ${sel.anio}`];
    };
    const l = combos().map(([id, m]) => esTrab() ? datosTrabajos(id, ...rango().slice(0, 2), m, rango()[2]) : datosConcentrado(id, sel.anio, sel.mes, m));
    const conAlgo = esTrab() ? l.filter(x => x.acts.length) : l;
    return conAlgo.length ? conAlgo : l.slice(0, 1);
  };
  const pintar = () => { $('#r-prev').innerHTML = datos().map(esTrab() ? htmlTrabajos : htmlConcentrado).join('<hr>'); };
  $$('#r-tipo a').forEach(a => a.onclick = e => { e.preventDefault(); sel.tipo = a.dataset.t; render(); });
  pintar();
  $('#r-g').onchange = e => { sel.g = e.target.value; if (sel.mat !== '*' && !sel.g.startsWith('esc:') && sel.g !== '*' && !materiasDe(sel.g).includes(sel.mat)) sel.mat = '*'; render(); };
  $('#r-mat').onchange = e => { sel.mat = e.target.value; pintar(); };
  const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
  on('#r-m', 'onchange', e => { sel.mes = Number(e.target.value); pintar(); });
  on('#r-a', 'onchange', e => { sel.anio = Number(e.target.value); pintar(); });
  on('#r-per', 'onchange', e => { sel.per = e.target.value; render(); });
  on('#r-sem', 'onchange', e => { if (e.target.value) { sel.sem = e.target.value; pintar(); } });
  $('#r-imprimir').onclick = () => imprimir(datos(), esTrab() ? htmlTrabajos : htmlConcentrado, esTrab() ? 'acts' : 'fechas');
  $('#r-csv').onclick = () => {
    const filas = [];
    if (esTrab()) {
      datos().forEach(dat => {
        filas.push(['EVALUACIÓN CONTINUA']);
        filas.push([`${nombreEscuelaReporte(dat.g.esc || '202')} · ${dat.g.nombre} · ${nombreMateria(dat.m, dat.g.id)} · ${dat.periodo}${dat.proyectos.length ? ' · Proyecto: ' + dat.proyectos.join(' / ') : ''}`]);
        filas.push(['No.', 'ID', 'Alumno', ...dat.acts.map(a => `${fmtF(a.entrega)} ${nombreAct(a)}`), 'Terminó', 'Avance', 'No hizo nada', 'Cumplimiento %', 'Ya no viene desde']);
        dat.filas.forEach((r, i) => filas.push([i + 1, r.s.id, nombreCompleto(r.s), ...r.celdas.map(x => x.m === '–' ? 'SR' : x.m), r.t.T, r.t.A, r.t.N, r.pct == null ? '' : r.pct, r.baja ? fmtF(r.baja.desde) : '']));
        filas.push([]);
      });
      filas.push(['T = terminó; T* = terminó después de la fecha de entrega; AV = avance; N = no hizo nada; F = faltó (cuenta como no hizo nada); SR = sin registrar; B = ya no viene; Cumplimiento = (T + ½ AV) / actividades del periodo']);
      descargar(`evaluacion_continua_${escuela(sel.esc).corto.replace(/\s/g, '')}_${sel.g === '*' ? 'todos' : sel.g}${sel.mat === '*' ? '' : '_' + sel.mat}_${sel.per !== 'mes' ? 'semana_' + rangoSemana(sel.sem || hoy())[0] : MESES[sel.mes] + '_' + sel.anio}.csv`, aCSV(filas), 'text/csv;charset=utf-8');
      return;
    }
    datos().forEach(dat => {
      filas.push([`${nombreGrupoL(dat.g.id)} · ${nombreMateria(dat.m, dat.g.id)} — ${dat.periodo}`]);
      filas.push(['No.', 'ID', 'Alumno', ...dat.fechas.map(fmtF), 'Total asistencias', 'Total faltas', 'Ya no viene desde']);
      dat.filas.forEach((r, i) => filas.push([i + 1, r.s.id, nombreCompleto(r.s), ...r.celdas.map(x => x.m === '–' ? 'SR' : x.m), r.a, r.fa, r.bajas.map(b => fmtF(b.desde)).join(' ')]));
      filas.push([]);
    });
    filas.push(['A = asistencia; F = falta; SR = sin registrar; B = ya no viene']);
    descargar(`concentrado_${escuela(sel.esc).corto.replace(/\s/g, '')}_${sel.g === '*' ? 'todos' : sel.g}${sel.mat === '*' ? '' : '_' + sel.mat}_${MESES[sel.mes]}_${sel.anio}.csv`, aCSV(filas), 'text/csv;charset=utf-8');
  };
}
function imprimir(lista, plantilla = htmlConcentrado, campo = 'fechas') {
  const maxCols = Math.max(0, ...lista.map(d => d[campo].length));
  const horizontal = maxCols > 8;
  let st = $('#estilo-pagina');
  if (!st) { st = document.createElement('style'); st.id = 'estilo-pagina'; document.head.appendChild(st); }
  st.textContent = `@page{size:letter ${horizontal ? 'landscape' : 'portrait'};margin:10mm}`;
  $('#impresion').innerHTML = lista.map(plantilla).join('');
  setTimeout(() => window.print(), 50);
}

/* ---------------- Bitácora de incidencias ---------------- */
const LOGO_DGEST = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAALQAAAC0CAMAAAAKE/YAAAAAwFBMVEUAAACNKzX39/iaUFmdWWCUOUScX2fSoqieX2ORN0Svo6XTmqB0Gx6zi5F9LTR2c3JRkHO1e4betMKv5eHq19vJkpthLjTCeIL8fX20eoS3iY93Mzb/AACFLDqpGxt1JW2sa5/ft8qmIF17SEx0VFbFeooA//+GLzp6PUS1eYOag3v/AP+xzbjWy7t4//+ROki7g4vBc317OUHDhZBzPEXJdIr/f////38A/wB/cTiRhXv/AH/Ca3l+R0d1qaSzusdCG2ftAAAAQHRSTlMA/BHko/RfVh2hHycEXOQHFWNUFU6TT3ECnpSjAVQEBRMjC5dUmwGnl9JaARwmAmjkbdXcYR8CAgEEKgKi0g8eOJrbwAAAFyFJREFUeNrtXQl329bRfSsAYy0l0iZpVZslubZjx2mWJmna/v9/9d0774ErQAKUWvM7JzhpKVMUcTGYN2/mzgKl/tuHMeqcj0ZlD693jp8ekrMGbZSxtbVWW1t7xxfN/9lCzc8btLYm0RODF6edsfyXvsUtONsjV5nV3jg/uxTsCa4B2PVEZecLulQ/WQvQ+pGSfr0CbY26OmPQ7qsVSW+BtvZOmfO1HcbOPCWdXHprfmpBf7U/qy9nbPBsJaD/eum1Wun0jzY5X6XOVGKnHaCXzkJzzha0c2YftHeJNee7EJ9s0gFauxzbS3GuW0tuv+8Erc5XqXNV9UhaWXeuSg0r7XtAwwCep6UWx6MXdHGe7sc/DoHWqbo5z62l0n2grZ6ZM1Xp5ABod46gTVZiG+kHjZWYNf+7HcaUt8cB06Bd2gM6badyN5pfjilZWb6IqipVmAMxq5Gz5Fnl7Nd+62HtMsn4NeX8sK1XL2DRS5W7Qh22VyZ7cJCyT10LOiFoCbd8AM3fWesSiXGbzPQKyLjqBXa5HPo4Mao0nb+FpPOEoaxLNWEmITgkaIRbLWheCf5VeQLP+U03XV93rdQEZ0vV3DyHdQAqIEKAPQ13bkf9IJiK0TaApQCmWklzY0SM6AU0XhQ+8sBL0FOnvU2obntbJNTMOInkK5U/AzRDEQsYqd0XdgbIFWmCGRC91QtImiI2tS7wcudFmac1YTqIf0q5I+ittHUeemK4KlvnMKoGBAAtSh0tzcmYCyUKWfuLj5BPKhexsWB+d9SLi3cey4z/eRETVWDjX+sXH36HS+Q7NsVXrXW7ETHL5cvN2r+vw50JfI+7rH2a8TSQznV4m+fK5BzOL+0sfZPiuEjvsyxLL275Y5bKfxneTOXI0vg6s1Priwm1ZGqCl23MjYh5pl+ZVzrJPa36/HTMS5E0QL8yskTMHc9h1C3u8SwQMsEC93/L7hs2tTpNtF1QedW14aH+42qdXgbQBSU0PcnBAuaFxZdH0O+5q9klNLugXcKdTp9wDhgyZxyPxJjr7MpU+NGYu8Il+AELgW+kxhSJvJG4mQFagnaRW8BGKWK2evKXVtKeS+kEvaacazFUK0nTEEACxkxkwUzyADq5BGOHA3LLyMwINzPx4Yf2jUr+zR8VLUQEnYrOqbt3NRXtzQo07+AJqE2DL/eboCHpLKUm5g42UL31qRLQHsZOew9QvlITIRzxN/CduOyI+cNCM0q0vsbH9ML81IJ+5Yspr/UjVycCiGotaUXLOHY14vIfbPpqB3SR4hTckLnKW9CQpofjmcMvpSG2U3kPK/fuNivM33FNNHMmv8PHlia7AzeyknSeeiiLx8ZESW+Axu9m0LtR0Q7sfFV/wBn3QPNU00ZvSNoqosEfQTgwyzCMkCpBh1WnuSvT8ipskrP4Xgs6u+D+oy+qfUn76taPQU2bBh0M29kW6Iyn8lz6a9DuiaC/ZJCnX9aWyxQmmNYhSSpciXbJZ1rIOUAn5T3k4bZBO19Ufl89HnPeuvnT4M1bNmfZwLpAX2yCxotI+kbhJAsuOQsrkWda11yAORcpRZZT0gn8r4yKvwZNU5p2gf4BL2AeBhu+uboV0H4AaIbZBF0S9AdhpWttLzIuRDgdyswI25mbqxVo3MVt0J2SfsM9ZgyxLV88BvTiS0ODgRV6V4mTCp2eFsVdUSXKFDQxah5Bf4FS+wGgfxD1yEYsxTLkHvQR0O5SlvhqIV5orDuDBXwRF2LFTYK/AtwImozfENDLnKZ6DJmWwQQMAw0clHR+u/TB5BnzMUi6yPPc4CqwS0Nt1XULGgGwHaQe8KnmozxU7G10bI6BLix0Lm4u+BhUBL53LXZaM8Ti5uKcx4ZXtjqtbiGQ5DhoeKhqJCs1h+Z9OA4aHG4phpcb9Gy1jVfY8PmDz+MbBfxDfEwYvSuCro6CtvijbHTMMrFHTR7ciCLLzIIO09IgbC8N3AlSHLk4UVT4lA6TygpckEtvMx7GuoujoH0ijvBohvwY6Np+SDr/9mbjjnUdiT0iaXEFyvEhV3N11ORBf5fpclkl2PuW/B9/rKoyl2isvCkb+PKmqh7kVx/x//z0cpku7FH1gO+en5hBuWNUegj0RkilY2TlNpOGIYfbfkQ+Ji/LI5KGjjXmJGYJfwqJKN2r0yEMb18Yys6Mf78H+jE6BLShlbxcTA6CtsnJfPac/tpB0OJ74BzqbzptdKRntnwzE4wG+GmCfqvn1LejOyLCRVOcWqZhFv6g9bACGi/v9Aygn7AlmG3SP4IWn2QBeiEyOEdA62ckDppwxnqIpAFayCRnHzeJlisEXLgMUjf42/dhiz3ue0zVL0o9gycfAVq2BBjlq20ppeSozANpp4Ggn5NWaswoSesKaAz5RXWTbbFdM+urSg8GjRDo9LQjjJ4fCjr9TmvZC7O5uAxXW1uNkHSJGqoe9Uk7S1SO3wdZDywbSBrZ5IKOVkOE23ztVcZ9XUvefJCkwSyo+9OMR3PUTq8k/Y7KLFYyC/4T9CTfYURTsgjCoR4HvYT5aE5M/GBHHKQeVSBdsuDT6ujYzXdIVvJSCAeHmDzZEU9Sjku4pkt/VNJU5oVRd034qzxySYvdwoM8qrZI+siOSG/+FLqXUfMx15T798wJ5V5+imR+EjDX+/vDHHaMWQxKujoGGuc9haM2R/3pWsgaYZrXquAiaYff75ktwDYh8J0c9acRoY1me2+g0UcjFyizpzIXm3toHVEnXYll6sjC+0ngqrKp7Y9c3Oit/EqRkj0mafnmq+sdVyMe3duayVrVNmQ0+yX91RZNM950gGTsBY3fLV1IaXzaDi3jOqzxh/c9CTxSC5LFKNJDge3YzZwS6+XyRNJ/YxbKqB0yZb5Sj/rASmK6MKVqHwSNIi5UNoyyd7eHQeM0C7OfXDUrSevAF/SaJuiI91Whe0FPcr8YJ2parj7QOs2Cm9GZoWx1utY/HLJZ3Do+t6rdAxoadPNpDOrLfgISmUFR5qwLcxk3RFA3RxJUTKlDtbWA1l0ME61mNmZjEV6/BzSDIRJFfVtSTK6Y49SKqDap3m7QQsaOKaHqk3Qq4bbqYzOfVEgbMSWQDRAOrbamo9hN9Y5KBVx289NNjQzxZ7Lu/avBTCKfPuR8MH+goGKiaLInaTCF2RgjPesGzZxKeZBFKbPECubLgSG/YqjRCdp+cOqfw22HoyPdpR56CCuYuhGtCxB21iNpcatH7CxvVA/oI2wVEgIubQtyhjNZPaDT4TlylkGnD12gq2OgM7Fi4vfdDgfdK2nk0c1Apb7Hpf/8ugt0egQ0mTTu4p47vBpIxh0EPbgy7gZe2N1JoMsQAtS1EOv9hnEwaFaLD/mOeUkrbU4B3YRNPG7koiTmeaDfciUezn9eNcGDDa0Tp4BOJGdIva5DGmNAq8gh0O+YW6UZbbqdEHMbVL6oWGVwCuhGfQeNxmlUC5ubZ/Ms0Kwxmcrtus7mu/xoLpt88zGxsZTqBNAhK+RMnrWwa1RTZM/SaWwwdCk/hjrE27W2NeF78wQi9o9IO6qTJB3YA9TKzOUbBfYQO3sYNAlAVkthuzNhw11LOjoAAeZJOg1C6p1EhldrF25WDFiJh0F/H7x69RVbvUvW584nUg1jW7d/cZKkmU+vyXbcrkPBZ9tpp18z5/EglZUzJFntIs9FKriGRWS9W5jjQcc4fLaB1VyXzbNB/zUIEnWgHq46sr8+hHE1ay7tRk3oKaAbpIDqk+rpBoMOjKt+LaA1FeeZoBmGD/T8nwX6i1+BTp4NGrlmEfSN+u+CVi8Iumm+s1KGkP0/Ah14R8myZiiQP3oUZwA67isU9KehXOG3Bs1ySfJgyLJeqcoNOOCffPrGoBvWaXFfmTcqX7Gmh47NGoNvBDq7pEYvmEwny3P8qPWGI/VtQEtBnI75KGaDtg/xUnfeWmywIt8GdGOCuZvHks+dY4rfomx2+9hwpL4JaGk0O1DubOxhYu9bgJYNXNJCl3JsC/RTYQJokzfrY4tv/Ragm5DPsp0HaYsoaXNGkm6znXWfaXtZ0E8t6Po5oM1By+xfArQEAfuuqctZYeIF5sNI9cikdaLzqOsXAk1JS0UR6PEIWhqD/CQ2XjGAGbuNdx/JS6iHxIjO/4D4tpLyuD+ywEqYIk1cqJY7JUbMevoe3UuAfh102rIdw7p0legJp/yt+MGFoj93KsO0JfzsZSSNiDY0g7k05h+ihEDVXJdB5JQ4Y/NCDTd5JkkmyeYxSYpIRj5Xp9+JKXVJGvFm8x0q1twH4Hn6iGLdtaTNqner03rcXLo9m0EJ37wEaGsf01Q0orzu65k1RRZ33tmaVP8Vp76X3q1uO910eXGLFwF9EZvZsiOcMZTxn+R6N1kQP52EzGoH6LILNCXdnALarYtXCVraKW+HdYEyCyKg9ZS1utKPdRB0jSL/rQMhzPV40HksDJZyUIIeM6wiUwXISko692rmFo9uafvUA6BrMnh7MeD4hVgldrlwM5yslfSosSBIncTkp4tw3AFJb4MuMzaAnmA9pMIjnMy2GdtiRHGNnDDoNBopsuy+SSxcjLwXtF3GiHVRmc3vGAV6ZtHfSqNmW9CjKoJCOW8EzWjk6hKJyAOgN8ydixTkeNChkQduo27TzOPIn0+q9fmEzJDE86GF2Lqmdb0qbRsPGlWTDdPFE21j6cS4MkjGqiuTV4Z0itY/C+jbgybPV7F0cQToJEoaGJ/YJhtBo47xZmy5tzP/EldF2Ft2EfpbtKteZHNzub8Q00nFY1LdqdE63URJO3bwhM4HLsub0eXqkkuUzk8G0sxGTH3UaXVnDpq81g0zg0CzwEaqEN55zmqCR5u3tsSOrcsjVZSKUwheRTp72KEZi5c2NS2C/nK9RzIOknRbpUc3Q1Zd3irL7ITZTRljAwHtVD4PCXOAtrMwFuEfRzYXHsdBN/dwETHPJpXcPWUB99D9GDqKTmhmQCtgqDW1pIP+Il5UMvWhhomVKmbLTnexjPaIPx1Kr9CpjWoxfNoUNBaQ+0zHWtPxDP1V27tFOwKmn6IPfUCo42VReimubbaqPe7i7CDp63/XXSW+kv1i+Tq+cIKeYhRzQZ1lKlKhQ+/W9egODHNlYjU8V3NlbkGYx5ENdxwu0tY0CIVQ1z08IyRdBklfmb3OdIwtCI7YFF+4mDZ5g848rzMpRe4qCh7UO+4kAEa0/oEYC0omDjKwKUs6pIW+Mb3RuPWo/G6oAtV20stQmQEwSWPNnMO0gs9UjQXMRij6Hl69tL0UocWh4WzKoSjM8HLZaNPEXfcijM0xedFzxKiu6JCZKHOWhxvJQQ8weNSJ1z6Rev3BJTV7abakHZWBxca5FjJwwrsqaCJ+ulMDzFK58yFQedKLEeYUONG0OzAOUJZV75Y7dWoNN6fYnJOwvwlWhGRBYcMAhzfofeMJy3w+z7qOeRaj0FV3gIkdDUGZ3/ppHia0cJQMuaLnDyUREiaCbuQ2CkKc8w1HZfg3v9e02pXMQhu8aZWiYkno8FtaWRnfsTODNi4OJfH6YnjdVseNrbYmqdAYFFkcSlLFngCXq6FNmrzlBe13EWi5cKMgByk5rf696t0yt8+ZRJmvOz/Ru+bsG2wAdOMu5G6GkRZ2cYlFerzux9zDBKEieBoMkJPRXbJJJTDkr1a1pre4e89oOCu3Gs589lmLilBgsm6kBJyDRRJzXNqsAJlIVcm/PCv8+Ef38lW0/+rVxiQVPT19JCD48s2GM57KWpnyQpXjFBVYgUrKK7mc+mN9jOchu57BMosy+yrYjIJXwulLsp1MXqKJkt75j9sFsnLGCZU97MKct8PeLap2sZ2I3SFTojKrqMy8SFjxMpQiT/R+w1l5snIsqq6ib6oIa1BYs63/mMYuOdrWnlPdhXgEny7EmaFmlCJM8UvzvY6imc1PG3oVtvH9Fmw944yg3Ky7saQfkezmrHNwWjBzXB3vCTq2LYr5Rufx9F1HlxxHcFw/naLQ+d+7p07QYVqKLyI6YkNj8FT7hdz1bN/Pn+A2fAwt2KGf4FoiCeN6GhlEw0+YKmDKy77erbQKWyFZQVSlxLr+XCbk7Q/HuYpDwx70H0bFTq8m/CF93f5ZCOn4DWYVuXT0uTywiRPsT2lWARMqrrT+lUO7YF2a7VJOK9PEEv+IiH4Ry2axSQNbOj00dcKUo+3exxgj9nYUoWxLXF767ne4/9LsDi1xm2WxcHBXfeOW0y/agXPQcnh5VT9ozGEauRabew528Yd6t7S4YsEluuG2EScTbiuITDCSfEgi6/R6HuoOcXNgS7KmvzknrWwxboZDptyxQTu6wqnSCJCxv0xV7AbN0j/7I969N8GapFyB73SW9YPGnMBxvh6ijfoI6Pegk4OTnUWHEP0LHPDSKWm/UU19o1R0AQ5KmlyeGxFyRUf6yHwPEsgzQrxu7TrtyLIDdJxDaEKOhus2iZNUgqTTnt4tyiQfM92vGjiHiRwyR2c+mdaOvN80sAH0ugfJiGHXxWTAdCBe7GAfhD5HUfaDXs8WC6RK0ub2xGi7xZakG2Xb3SQ0ksCfsUPGdLWNDAOnGnFUXnfLSLibd9mmpFMnQa9ZEQO7vh44mDIW3UiEYjf7xqXHdtoHejp82LZpm2D3dsScoaKWwPYtYzDpG7+UtGG7EWSdJeytqqRt33icl4cpbugttt1dcp777tV8+Ii/1O+N6fKkeoEvCYGtle0szEKQSDFvJ3rsBvVGuud4AxLrZuuhJK8Q2MIALQq7GwTIbDFssY9jbJ4R13xn4hVpQckwmEXIWjfrAQ40a4f3LzB1Rng2vwE6Z/CFG5sETml34tVs3EBF3Mncbvke7yWwRRqIw245i0FvTJ2QAQ7wRa4OlWnKRM2NqRPtCBOuTvpcmxnbluY04/mlXZ3m1xShzz5hL2Vt16My4H0mvXEi2qOM+E1xZo30elY+zMYyYXysUAg2UAgSCk3V+BkfOTmVNx8D6AeuwLWRoCu9jJnVKOnSSNDb2a/F+JCOIIKAz0k7CwEVhdNVW5q0knM9xmGsl6dhDpN6oxFJMyFA11pryidGd8zTpYWAlg1MJkB2rRDo2kJ281iHhHDhEZRa+cvGlIQLLHDXBrbOmJtTZ3zPwiQV9i+b/RndmEUjg6fjzBrc/kj4beVfIOZJ3U4HKuIYairG9vf9jAFK0MfvPRmmR3Myh4AVjxUipS2z/ZhVphqE/hj2WMXl40xw5dR6EgRVw2O8yYcwBRz0YlpsDHLeWKscAaeRIp+dPhVZBFXYmIXoMGiNDEkW3JjoKeGWuAurMd7YHcUMTWWE9mJKD9XOmB0ri06ThWuq7crhPZ0YM3ZjBe6xwXIpn6WISLPQggVnk5WKcEtPvDxm6UIqe1zoZc2a3pbsxJ9g6jpQVya/OaRD18LGzFwIAmR+hpGdux04HugZO5Ox5OWhARgwfoV5gUe/ZOrohee/BbEu5IkM5H/Fe57f8DalVaSJ5UvujxX2ZOpFnuwxHxDJf2qy8nrjgR2Yr0L+PbHarx7YQXMxpBH0Vqlv82gUST4yJbh6uMHUFOf6EJoWdJXS5wTLoeNzAs71ITTQ/rR9cs6C7lX0bjmu8Hwf90P9iKAxVVGni9WzLwwmBZ/p06Bw2DanwWdfLFaPkSjA3M7P/mFhk0sfns8QnFHkX6/V2YKe2JCN33k0ivvwa3bOD8CbdYD+YNMzfqojxux87XgIjR1VFPgNLHV4EuUm6ER7d74P7SPoidX7oPXj+a7D1dNV4+N+Vurh02f49P+bndyibmP2HwH9PUk04SjP+JGw6jcpZEz4PAyr4uN+Pmpn1Dk/M5hNlMjMMVuPugh5QYC4VOV5P50ZFdf2rbRwWPdeXvF8hnN+9u66Diw+EihUeBh19sdGxVLZ98ifP48/jz+P3eP/ANNObSOYQBj/AAAAAElFTkSuQmCC';
const DATOS_BIT = {
  '202': { nombre: 'Escuela Secundaria Técnica No. 202 “Gustavo Baz Prada”', ubic: 'Geovillas del Nevado, San Fco. Tlalcilalcalpan, Almoloya de Juárez, Méx.', cct: '15DST0211O', turno: 'Matutino', zona: 'VI', sector: '1', director: 'Cuauhtémoc Rojo Domínguez' },
  '184': { nombre: 'Escuela Secundaria Técnica No. 184 “Carlos Hank González”', ubic: 'Calle Monterrey S/N, Rancho Carbajal, San Fco. Tlalcilalcalpan, C.P. 50940, Almoloya de Juárez, Méx.', cct: '15DST0194O', turno: 'Matutino', zona: 'VI', sector: '1', director: 'Margarita Sánchez Viveros' },
};
const DOCENTE_BIT = 'Profr. Miguel Ángel Morales Eb';
const TIPOS_INC = [['fis', 'Agresión física'], ['ver', 'Agresión verbal'], ['aco', 'Acoso escolar'], ['dan', 'Daño a material'], ['cel', 'Uso de celular'], ['acc', 'Accidente'], ['sal', 'Situación de salud'], ['otr', 'Otra']];
const LUGARES = ['Aula de Tecnología (Informática)', 'Aula de Artes', 'Salón de clases', 'Patio', 'Pasillo', 'Cancha', 'Sanitarios', 'Entrada / salida', 'Laboratorio'];
// Puntos clave: [clave, texto, tipos relacionados]. El texto continúa la frase «se observó que [alumno]: …»
const HECHOS = [
  ['g1', 'interrumpió la clase en repetidas ocasiones', 'gen'],
  ['g2', 'no atendió las indicaciones del docente después de varios llamados', 'gen'],
  ['g3', 'se negó a realizar la actividad de la clase', 'gen'],
  ['g4', 'salió del aula sin autorización', 'gen'],
  ['g5', 'se presentó a la clase sin el material solicitado', 'gen'],
  ['f1', 'empujó a un(a) compañero(a)', 'fis'],
  ['f2', 'golpeó a un(a) compañero(a)', 'fis'],
  ['f3', 'participó en un intercambio de golpes con un(a) compañero(a)', 'fis'],
  ['f4', 'realizó juegos bruscos con sus compañeros(as)', 'fis'],
  ['v1', 'se dirigió con palabras altisonantes a un(a) compañero(a)', 'ver'],
  ['v2', 'insultó a un(a) compañero(a)', 'ver'],
  ['v3', 'respondió de manera irrespetuosa al docente', 'ver'],
  ['v4', 'hizo burlas o comentarios ofensivos hacia sus compañeros(as)', 'ver'],
  ['a1', 'molestó de forma reiterada a un(a) compañero(a)', 'aco'],
  ['a2', 'puso apodos ofensivos a un(a) compañero(a)', 'aco'],
  ['a3', 'excluyó a un(a) compañero(a) de las actividades del grupo', 'aco'],
  ['a4', 'fue señalado(a) por un(a) compañero(a) que manifestó sentirse molestado(a) de forma constante', 'aco'],
  ['d1', 'dañó equipo de cómputo del aula', 'dan'],
  ['d2', 'rayó o maltrató el mobiliario escolar', 'dan'],
  ['d3', 'dañó material de un(a) compañero(a)', 'dan'],
  ['d4', 'manipuló el equipo o la instalación eléctrica sin autorización', 'dan'],
  ['c1', 'utilizó el teléfono celular durante la clase sin autorización', 'cel'],
  ['c2', 'tomó fotografías o grabó video sin autorización', 'cel'],
  ['c3', 'continuó usando el celular después de la indicación de guardarlo', 'cel'],
  ['x1', 'sufrió una caída dentro del aula', 'acc'],
  ['x2', 'se lesionó durante la actividad', 'acc'],
  ['x3', 'resultó lesionado(a) de forma accidental por un(a) compañero(a)', 'acc'],
  ['s1', 'manifestó sentirse mal (dolor de cabeza, de estómago u otro malestar)', 'sal'],
  ['s2', 'presentó mareo o desvanecimiento', 'sal'],
  ['s3', 'se mostró decaído(a) y sin ánimo durante la clase', 'sal'],
];
const TESTIGOS = [['t1', 'Compañeros(as) del grupo'], ['t2', 'Prefecto(a) de turno'], ['t3', 'Otro(a) docente'], ['t4', 'No hubo testigos']];
const MEDIDAS = [
  ['m1', 'se dialogó con el (la) estudiante sobre lo ocurrido y las normas de convivencia'],
  ['m2', 'se hizo un llamado de atención verbal'],
  ['m3', 'se reubicó al (a la) estudiante dentro del aula'],
  ['m4', 'se retuvo el teléfono celular y se entregó a Dirección / Prefectura'],
  ['m5', 'se canalizó a Orientación / Trabajo Social'],
  ['m6', 'se informó a la Dirección de la escuela'],
  ['m7', 'se comunicó por teléfono con la madre, el padre o la persona tutora'],
  ['m8', 'se citó a la madre, el padre o la persona tutora'],
  ['m9', 'se brindó atención inmediata y se canalizó para su valoración'],
  ['m10', 'se separó a los (las) estudiantes involucrados(as)'],
];
const ACUERDOS = [
  ['k1', 'respetar el reglamento escolar y las normas de convivencia'],
  ['k2', 'ofrecer una disculpa a la persona afectada'],
  ['k3', 'reparar o reponer el material dañado'],
  ['k4', 'no utilizar el teléfono celular durante las clases'],
  ['k5', 'cumplir con las actividades de la clase'],
  ['k6', 'dar seguimiento al caso desde Orientación'],
  ['k7', 'que la familia dé seguimiento en casa'],
];
const EVIDENCIAS = [['e1', 'Fotografía'], ['e2', 'Reporte de prefectura'], ['e3', 'Objeto retenido'], ['e4', 'Declaración escrita de testigos'], ['e5', 'Constancia médica']];

function datosBit(esc) { const base = DATOS_BIT[esc] || { nombre: nombreEscuelaReporte(esc), cct: escuela(esc).cct || '' }; return { ...base, ...((config().bitacora || {})[esc] || {}) }; }
function docenteBit() { return (config().bitacora || {}).docente || DOCENTE_BIT; }
function incidencia(id) { const it = S.items.get('o:' + id); return it && !it.del ? it.d : null; }
function incidencias(esc) { return vivos('o').map(i => i.d).filter(d => !esc || d.esc === esc).sort((a, b) => (a.folio || 0) - (b.folio || 0) || (a.f + a.hora).localeCompare(b.f + b.hora)); }
function incDe(sid, f) { return vivos('o').map(i => i.d).filter(d => d.s === sid && (!f || d.f === f)); }
function cicloEsc() { const c = config(); return [c.inicio || '2026-08-01', c.fin || '2027-07-31']; }
function sigFolio(esc) { const [a, b] = cicloEsc(); return Math.max(0, ...incidencias(esc).filter(d => d.f >= a && d.f <= b).map(d => Number(d.folio) || 0)) + 1; }
function folioTxt(n) { return String(n || '').padStart(3, '0'); }
function horaAhora() { const n = new Date(); return String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0'); }
function lugarDefecto(m) { return m === 'ART' ? 'Aula de Artes' : m === 'TUT' ? 'Salón de clases' : 'Aula de Tecnología (Informática)'; }
function tiposTxt(d) { return TIPOS_INC.filter(([k]) => (d.tipos || []).includes(k)).map(([k, t]) => k === 'otr' && d.otra ? 'Otra: ' + d.otra : t).join(', '); }
function chips(nombre, lista, sel, extra = '') { return `<div class="chips">${lista.map(([k, t]) => `<label class="chip${extra}"><input type="checkbox" name="${nombre}" value="${k}"${(sel || []).includes(k) ? ' checked' : ''}><span>${h(t)}</span></label>`).join('')}</div>`; }
function leerChips(raiz, nombre) { return $$(`input[name="${nombre}"]:checked`, raiz).map(i => i.value); }
function listaFrase(xs) {
  if (xs.length <= 1) return xs[0] || '';
  const compuesto = xs.some(x => / y |,/.test(x));
  return xs.slice(0, -1).join(compuesto ? '; ' : ', ') + (compuesto ? (xs.length > 2 ? '; y ' : ', y ') : ' y ') + xs[xs.length - 1];
}
function enLugar(l) {
  const t = String(l || '').trim(); if (!t) return '';
  const low = t.charAt(0).toLowerCase() + t.slice(1), w = norm(t.split(/[\s/]/)[0]);
  const art = { aula: 'el', salon: 'el', patio: 'el', pasillo: 'el', laboratorio: 'el', taller: 'el', cancha: 'la', entrada: 'la', salida: 'la', biblioteca: 'la', direccion: 'la', sanitarios: 'los', banos: 'los' }[w];
  return art ? `${art} ${low}` : t;
}
function frase(t) { t = String(t || '').trim(); return t ? (t.charAt(0).toUpperCase() + t.slice(1)).replace(/([^.!?])$/, '$1.') : ''; }
function sujeto(d) { return d.sx === 'H' ? 'el alumno' : d.sx === 'M' ? 'la alumna' : 'el (la) estudiante'; }
function ajustarGenero(t, d) {
  if (!d.sx) return t;
  const H = d.sx === 'H';
  return t.replace(/el \(la\) estudiante/g, H ? 'el alumno' : 'la alumna').replace(/al \(a la\) estudiante/g, H ? 'al alumno' : 'a la alumna')
    .replace(/(señalad|lesionad|decaíd)o\(a\)/g, (m, r) => r + (H ? 'o' : 'a'));
}
function inicialesNom(s) { return s ? nombreCompleto(s).split(/\s+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + '.').join('') : ''; }
function sinNombre(t, s) { const nom = s ? nombreCompleto(s) : ''; return nom && t ? t.split(nom).join(inicialesNom(s)) : (t || ''); }
function redactarDescripcion(d) {
  const s = alumno(d.s), nom = inicialesNom(s);
  const hechos = (d.hechos || []).map(k => HECHOS.find(x => x[0] === k)).filter(Boolean).map(([, t]) => ajustarGenero(t, d));
  const cuando = `Siendo las ${d.hora || '__:__'} horas del ${d.f ? fmtLargo(d.f).replace(/^(\S+)/, x => x.toLowerCase()) : '___'}`;
  const donde = d.lugar ? `, en ${enLugar(d.lugar)}` : '';
  const clase = d.g ? `, durante la clase de ${nombreMateria(d.m || 'TEC', d.g)} del grupo ${nombreGrupoH(d.g)}` : '';
  let t = `${cuando}${donde}${clase}, se observó que ${sujeto(d)} ${nom}`;
  t += hechos.length ? ` ${listaFrase(hechos)}.` : (d.nota ? ':' : (t.endsWith('.') ? '' : '.'));
  if (d.nota) t += ` ${frase(d.nota)}`;
  return t;
}
function redactarMedidas(d) {
  const med = MEDIDAS.filter(([k]) => (d.medidas || []).includes(k)).map(([, t]) => t);
  const acu = ACUERDOS.filter(([k]) => (d.acuerdos || []).includes(k)).map(([, t]) => t);
  const seg = x => /^(dar seguimiento|que la familia)/.test(x), propios = acu.filter(x => !seg(x)), otros = acu.filter(seg);
  const p = [];
  if (med.length) p.push(`Medidas aplicadas: ${listaFrase(med)}.`);
  if (propios.length) p.push(`Acuerdos: ${sujeto(d)} se compromete a ${listaFrase(propios)}.`);
  if (otros.length) p.push(`${propios.length ? 'Además, se' : 'Acuerdos: se'} acuerda ${listaFrase(otros)}.`);
  if (d.acuerdosLibre) p.push(frase(d.acuerdosLibre));
  return ajustarGenero(p.join(' '), d);
}
function testigosTxt(d) { const l = TESTIGOS.filter(([k]) => (d.testigos || []).includes(k)).map(([, t]) => t); if (d.testigosLibre) l.push(d.testigosLibre.trim()); return l.join(', '); }
function evidenciasTxt(d) { const l = EVIDENCIAS.filter(([k]) => (d.evid || []).includes(k)).map(([, t]) => t); if (d.evidLibre) l.push(d.evidLibre.trim()); return l.join(', '); }
function incCompleta(d) { return !!((d.desc || '').trim() && (d.medTxt || '').trim()); }

/* -- Recuadro rápido desde la lista -- */
async function abrirIncidencia(sid, f, m) {
  const s = alumno(sid); if (!s) return;
  const prev = incDe(sid, f);
  const esc = escDe(s.g);
  const r = await dialogo({
    titulo: '📝 Incidencia · ' + nombreCompleto(s), ok: 'Guardar incidencia',
    html: `${prev.length ? `<div class="inc-prev"><b>Ya registradas hoy:</b>${prev.map(d => `<div class="fila"><span>Folio ${folioTxt(d.folio)} · ${h(d.hora || '')} · ${h(tiposTxt(d) || 'sin tipo')}</span><a class="btn small" href="#/inc/${encodeURIComponent(d.id)}">Abrir</a></div>`).join('')}</div>` : ''}
      <div class="fila"><label class="campo" style="width:120px"><span>Hora</span><input type="time" name="hora" value="${f === hoy() ? horaAhora() : ''}"></label>
      <label class="campo" style="flex:1;min-width:170px"><span>Lugar</span><input type="text" name="lugar" list="lugares" value="${h(lugarDefecto(m))}"></label></div>
      <datalist id="lugares">${LUGARES.map(l => `<option value="${h(l)}">`).join('')}</datalist>
      <p class="mini-tit">Tipo de incidencia</p>${chips('tipo', TIPOS_INC, [])}
      <label class="campo"><span>Si es «Otra», ¿cuál?</span><input type="text" name="otra"></label>
      <label class="campo"><span>¿Qué pasó? (nota rápida, con tus palabras)</span><textarea name="nota" rows="3" placeholder="Ej. empujó a un compañero al entrar al aula"></textarea></label>
      <p class="tenue">En la tarde la completas y redactas en <b>Bitácora</b>.</p>`,
  });
  if (!r) return;
  const tipos = leerChips(r, 'tipo'), nota = r.querySelector('[name=nota]').value.trim();
  if (!tipos.length && !nota) { toast('No se guardó: marca un tipo o escribe una nota.'); return; }
  const id = 'i' + Date.now().toString(36) + aleatorio(4);
  const d = { id, esc, g: s.g, s: sid, m, f, hora: r.querySelector('[name=hora]').value, lugar: r.querySelector('[name=lugar]').value.trim(), tipos, otra: r.querySelector('[name=otra]').value.trim(), nota, folio: sigFolio(esc), creada: new Date().toISOString() };
  await guardar([{ t: 'o', id, d }]);
  toast(`Incidencia guardada · folio ${folioTxt(d.folio)}.`, { accion: 'Completar ahora', alPulsar: () => { location.hash = '#/inc/' + encodeURIComponent(id); } });
  const li = document.getElementById('al-' + sid);
  if (li) { const n = li.querySelector('.num').textContent.replace('.', ''); li.outerHTML = filaAlumno(s, n, S.fechaLista, S.mat || 'TEC'); }
}

/* -- Vista: lista de la bitácora -- */
function vistaBitacora(v) {
  const esc = escActual() || '202', e = escuela(esc);
  $('#titulo').textContent = 'Bitácora · ' + e.corto;
  const f = S.fechaBit || (S.fechaBit = hoy());
  const todas = incidencias(esc), delDia = todas.filter(d => d.f === f);
  const pendientes = todas.filter(d => !incCompleta(d));
  const fila = d => { const s = alumno(d.s); return `<li class="inc ${incCompleta(d) ? 'ok' : 'pend'}"><a href="#/inc/${encodeURIComponent(d.id)}">
      <span class="folio">${folioTxt(d.folio)}</span><span class="inc-t"><b>${h(s ? nombreCompleto(s) : '(alumno eliminado)')}</b><small>${h(nombreGrupoH(d.g))} · ${fmtF(d.f)} ${h(d.hora || '')} · ${h(tiposTxt(d) || 'sin tipo')}</small></span>
      <span class="inc-est">${incCompleta(d) ? '✅ Lista' : '✍️ Por redactar'}</span></a></li>`; };
  v.innerHTML = `<div class="card"><div class="cab-lista"><h2>Bitácora de incidencias</h2>
    <div class="fecha-sel"><button class="btn" data-acc="ant" aria-label="Día anterior">◀</button><input type="date" id="b-fecha" value="${f}"><button class="btn" data-acc="sig" aria-label="Día siguiente">▶</button></div></div>
    <p class="tenue">${h(fmtLargo(f))}${f === hoy() ? ' (hoy)' : ''} · ${h(e.corto)}</p>
    <ul class="incs">${delDia.map(fila).join('') || '<li class="tenue">No hay incidencias registradas este día. Se anotan desde <b>Pasar lista</b> tocando el nombre del alumno o el botón 📝.</li>'}</ul>
    <div class="fila"><button class="btn primary" data-acc="imp-dia"${delDia.length ? '' : ' disabled'}>🖨️ Imprimir hojas de este día</button></div></div>
    ${pendientes.filter(d => d.f !== f).length ? `<div class="card"><h3>Pendientes de redactar de otros días</h3><ul class="incs">${pendientes.filter(d => d.f !== f).map(fila).join('')}</ul></div>` : ''}
    <div class="card"><h3>Bitácora completa del ciclo</h3>
      <p class="tenue">${todas.length} folio(s) registrados en ${h(e.corto)}. Incluye portada, índice de folios y una hoja por folio. En la ventana de impresión elige <b>«Guardar como PDF»</b>.</p>
      <div class="fila"><button class="btn" data-acc="imp-todo"${todas.length ? '' : ' disabled'}>🖨️ Imprimir bitácora completa</button><button class="btn" data-acc="imp-portada">Portada e índice</button><button class="btn" data-acc="datos">⚙️ Datos de la portada</button></div>
      <p class="tenue">🔒 Información confidencial de menores: se guarda solo en tus dispositivos, tu respaldo y tu Hoja de Google privada.</p></div>`;
  $('#b-fecha').onchange = ev => { if (ev.target.value) { S.fechaBit = ev.target.value; render(); } };
  v.onclick = async ev => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    const acc = b.dataset.acc;
    if (acc === 'ant' || acc === 'sig') { S.fechaBit = sumarDias(f, acc === 'sig' ? 1 : -1); render(); }
    else if (acc === 'imp-dia') imprimirBitacora(esc, delDia, false);
    else if (acc === 'imp-todo') imprimirBitacora(esc, todas, true);
    else if (acc === 'imp-portada') imprimirBitacora(esc, [], true);
    else if (acc === 'datos') editarDatosBit(esc);
  };
}
async function editarDatosBit(esc) {
  const d = datosBit(esc);
  const campos = [['nombre', 'Escuela'], ['ubic', 'Ubicación'], ['cct', 'CCT'], ['turno', 'Turno'], ['zona', 'Zona escolar'], ['sector', 'Sector'], ['director', 'Director(a)'], ['grados', 'Grado (vacío = automático)'], ['grupos', 'Grupos (vacío = automático)']];
  const r = await dialogo({ titulo: 'Datos de la portada · ' + escuela(esc).corto, ok: 'Guardar',
    html: campos.map(([k, t]) => `<label class="campo"><span>${t}</span><input type="text" name="${k}" value="${h(d[k] || '')}"></label>`).join('') + `<label class="campo"><span>Docente / responsable (ambas escuelas)</span><input type="text" name="docente" value="${h(docenteBit())}"></label>` });
  if (!r) return;
  const c = config(), bit = { ...(c.bitacora || {}) };
  const nuevo = {}; campos.forEach(([k]) => { nuevo[k] = r.querySelector(`[name=${k}]`).value.trim(); });
  bit[esc] = nuevo; bit.docente = r.querySelector('[name=docente]').value.trim() || DOCENTE_BIT;
  await guardar([{ t: 'c', id: 'general', d: { ...c, bitacora: bit } }]);
  toast('Datos de la portada guardados.'); render();
}

/* -- Vista: completar y redactar una incidencia -- */
function vistaIncidencia(v, id) {
  const d0 = incidencia(id);
  if (!d0) { v.innerHTML = '<div class="error">Esa incidencia no existe.</div><p><a class="btn" href="#/bitacora">Volver a la bitácora</a></p>'; return; }
  const d = { ...d0 }, s = alumno(d.s);
  if (d.esc) fijarEscuela(d.esc);
  $('#titulo').textContent = 'Incidencia · folio ' + folioTxt(d.folio);
  const relevantes = new Set(['gen', ...(d.tipos || [])]);
  const hechosPrim = HECHOS.filter(x => relevantes.has(x[2])), hechosOtros = HECHOS.filter(x => !relevantes.has(x[2]));
  v.innerHTML = `<p><a href="#/bitacora">◀ Bitácora</a></p>
  <div class="card inc-ed">
    <h2>${h(s ? nombreCompleto(s) : '(alumno eliminado)')} <small class="tenue">${h(nombreGrupoH(d.g))} · ${h(nombreMateria(d.m || 'TEC', d.g))}</small></h2>
    <h3 class="sec">1. Encabezado del reporte</h3>
    <div class="fila"><label class="campo" style="width:90px"><span>Folio</span><input type="number" min="1" id="i-folio" value="${h(d.folio || '')}"></label>
      <label class="campo" style="width:160px"><span>Fecha</span><input type="date" id="i-f" value="${h(d.f)}"></label>
      <label class="campo" style="width:120px"><span>Hora</span><input type="time" id="i-hora" value="${h(d.hora || '')}"></label>
      <label class="campo" style="flex:1;min-width:170px"><span>Lugar</span><input type="text" id="i-lugar" list="lugares2" value="${h(d.lugar || '')}"></label></div>
    <datalist id="lugares2">${LUGARES.map(l => `<option value="${h(l)}">`).join('')}</datalist>
    <p class="mini-tit">Tipo de incidencia</p>${chips('tipo', TIPOS_INC, d.tipos)}
    <label class="campo"><span>Si es «Otra», ¿cuál?</span><input type="text" id="i-otra" value="${h(d.otra || '')}"></label>
    <p class="mini-tit">Para redactar se usará</p>
    <div class="chips"><label class="chip"><input type="radio" name="sx" value=""${!d.sx ? ' checked' : ''}><span>«el (la) estudiante»</span></label><label class="chip"><input type="radio" name="sx" value="H"${d.sx === 'H' ? ' checked' : ''}><span>«el alumno»</span></label><label class="chip"><input type="radio" name="sx" value="M"${d.sx === 'M' ? ' checked' : ''}><span>«la alumna»</span></label></div>
    <p class="tenue">El nombre del padre, madre o tutor queda en blanco para escribirlo a mano.</p>

    <h3 class="sec">2. Descripción de los hechos</h3>
    <label class="campo"><span>Tu nota de la mañana</span><textarea id="i-nota" rows="2">${h(d.nota || '')}</textarea></label>
    <p class="mini-tit">Puntos clave: toca los que ocurrieron, en orden</p>${chips('hecho', hechosPrim, d.hechos, ' ord')}
    ${hechosOtros.length ? `<details><summary>Más puntos (otros tipos)</summary>${chips('hecho', hechosOtros, d.hechos, ' ord')}</details>` : ''}
    <p class="mini-tit">Testigos</p>${chips('testigo', TESTIGOS, d.testigos)}
    <label class="campo"><span>Otros testigos (opcional)</span><input type="text" id="i-testl" value="${h(d.testigosLibre || '')}"></label>

    <h3 class="sec">3. Acciones, compromisos y cierre</h3>
    <p class="mini-tit">Medidas aplicadas</p>${chips('medida', MEDIDAS, d.medidas)}
    <p class="mini-tit">Acuerdos</p>${chips('acuerdo', ACUERDOS, d.acuerdos)}
    <label class="campo"><span>Otro acuerdo (opcional)</span><input type="text" id="i-acul" value="${h(d.acuerdosLibre || '')}"></label>
    <p class="mini-tit">Evidencias</p>${chips('evid', EVIDENCIAS, d.evid)}
    <label class="campo"><span>Otra evidencia (opcional)</span><input type="text" id="i-evl" value="${h(d.evidLibre || '')}"></label>

    <div class="redactar"><button class="btn primary" id="i-redactar">✍️ Redactar con los puntos seleccionados</button></div>
    <label class="campo"><span><b>Descripción objetiva y cronológica</b> (puedes corregirla)</span><textarea id="i-desc" rows="6">${h(d.desc || '')}</textarea></label>
    <label class="campo"><span><b>Medidas aplicadas y acuerdos</b> (puedes corregirlo)</span><textarea id="i-med" rows="4">${h(d.medTxt || '')}</textarea></label>
    <p class="tenue">¿Quieres un texto más pulido? Toca «Copiar para Claude» y pégalo en el chat; se copia sin el nombre del alumno.</p>
  </div>
  <div class="barra-guardar"><button class="btn primary" id="i-guardar">💾 Guardar</button><button class="btn" id="i-imp">🖨️ Guardar e imprimir</button><button class="btn" id="i-copiar">📋 Copiar para Claude</button><button class="btn danger" id="i-borrar">Eliminar</button></div>`;
  // El orden de los puntos clave sigue el orden en que se tocan
  const orden = (d.hechos || []).slice();
  $$('input[name=hecho]', v).forEach(i => i.onchange = () => { const k = i.value; const p = orden.indexOf(k); if (i.checked && p < 0) orden.push(k); if (!i.checked && p >= 0) orden.splice(p, 1); pintarOrden(); });
  const pintarOrden = () => $$('input[name=hecho]', v).forEach(i => { const p = orden.indexOf(i.value); i.parentElement.dataset.n = p >= 0 ? p + 1 : ''; });
  pintarOrden();
  const leer = () => {
    const x = { ...incidencia(id) || d };
    x.folio = Number($('#i-folio').value) || x.folio; x.f = $('#i-f').value || x.f; x.hora = $('#i-hora').value; x.lugar = $('#i-lugar').value.trim();
    x.tipos = leerChips(v, 'tipo'); x.otra = $('#i-otra').value.trim(); x.sx = (v.querySelector('input[name=sx]:checked') || {}).value || '';
    x.nota = $('#i-nota').value.trim(); x.hechos = orden.filter(k => leerChips(v, 'hecho').includes(k));
    x.testigos = leerChips(v, 'testigo'); x.testigosLibre = $('#i-testl').value.trim();
    x.medidas = leerChips(v, 'medida'); x.acuerdos = leerChips(v, 'acuerdo'); x.acuerdosLibre = $('#i-acul').value.trim();
    x.evid = leerChips(v, 'evid'); x.evidLibre = $('#i-evl').value.trim();
    x.desc = $('#i-desc').value.trim(); x.medTxt = $('#i-med').value.trim();
    return x;
  };
  const guardarInc = async () => {
    const x = leer();
    const dup = incidencias(x.esc).find(o => o.id !== x.id && Number(o.folio) === Number(x.folio));
    if (dup && !await confirmar('Folio repetido', `El folio ${folioTxt(x.folio)} ya lo tiene otra incidencia. ¿Guardar de todos modos?`, 'Guardar', false)) return null;
    await guardar([{ t: 'o', id, d: x }]); return x;
  };
  $('#i-redactar').onclick = async () => {
    const x = leer();
    const cambio = (x.desc && x.desc !== (d0.desc || '')) || (x.medTxt && x.medTxt !== (d0.medTxt || ''));
    if ((x.desc || x.medTxt) && cambio && !await confirmar('Volver a redactar', 'Se reemplazará el texto que ya escribiste o corregiste. ¿Continuar?', 'Sí, redactar', false)) return;
    $('#i-desc').value = redactarDescripcion(x); $('#i-med').value = redactarMedidas(x);
    toast('Texto redactado. Revísalo y corrige lo que necesites.');
  };
  $('#i-guardar').onclick = async () => { const x = await guardarInc(); if (x) { toast('Incidencia guardada.'); location.hash = '#/bitacora'; } };
  $('#i-imp').onclick = async () => { const x = await guardarInc(); if (x) imprimirBitacora(x.esc, [x], false); };
  $('#i-copiar').onclick = async () => {
    const x = leer(), nom = s ? nombreCompleto(s) : '';
    const quitar = t => nom ? t.split(nom).join('[ALUMNO]') : t;
    const txt = `Ayúdame a redactar de forma objetiva, cronológica y sin juicios la descripción de una incidencia escolar para mi bitácora (secundaria). Usa [ALUMNO] en lugar del nombre.\n\nFecha y hora: ${fmtF(x.f)} ${x.hora || ''}\nLugar: ${x.lugar || ''}\nTipo: ${tiposTxt(x)}\nGrupo: ${nombreGrupoH(x.g)}\nNota del docente: ${quitar(x.nota || '')}\nPuntos: ${HECHOS.filter(([k]) => (x.hechos || []).includes(k)).map(([, t]) => t).join('; ')}\nTestigos: ${testigosTxt(x)}\nMedidas: ${MEDIDAS.filter(([k]) => (x.medidas || []).includes(k)).map(([, t]) => t).join('; ')}\nAcuerdos: ${ACUERDOS.filter(([k]) => (x.acuerdos || []).includes(k)).map(([, t]) => t).join('; ')} ${x.acuerdosLibre || ''}\n\nBorrador actual:\n${quitar(x.desc || redactarDescripcion(x))}\n${quitar(x.medTxt || redactarMedidas(x))}`;
    try { await navigator.clipboard.writeText(txt); toast('Copiado. Pégalo en el chat con Claude.'); }
    catch { dialogo({ titulo: 'Copia este texto', ok: 'Cerrar', cancelar: null, html: `<textarea rows="12" style="width:100%">${h(txt)}</textarea>` }); }
  };
  $('#i-borrar').onclick = async () => {
    if (!await confirmar('Eliminar incidencia', `¿Eliminar el folio ${folioTxt(d.folio)}? El número de folio no se reutiliza automáticamente.`, 'Eliminar')) return;
    await guardar([{ t: 'o', id, d: incidencia(id) || d, del: true }]); toast('Incidencia eliminada.'); location.hash = '#/bitacora';
  };
}

/* -- Impresión con el formato de la bitácora -- */
function gradosGrupos(esc) {
  const db = datosBit(esc), gs = gruposEsc(esc).map(g => grupoDesde(String(g.id).split('-').pop()) || {});
  const gr = [...new Set(gs.map(x => x.grado).filter(Boolean))].sort(), le = [...new Set(gs.map(x => x.letra).filter(Boolean))].sort();
  const yl = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' y ' + l[l.length - 1] : (l[0] || '');
  return [db.grados || yl(gr.map(x => x + '°')), db.grupos || yl(le)];
}
function htmlPortadaBit(esc, lista) {
  const db = datosBit(esc), [gr, gp] = gradosGrupos(esc), [ini, fin] = cicloEsc();
  const fols = lista.map(d => Number(d.folio) || 0).filter(Boolean);
  const ciclo = `${ini.slice(0, 4)} - ${fin.slice(0, 4)}`;
  const u = t => `<span class="u">${h(t || '')}</span>`;
  const filasIdx = lista.slice();
  while (filasIdx.length < 20) filasIdx.push(null);
  return `<section class="bit-pag bit-portada"><div class="marco">
      <img class="logo" src="${LOGO_DGEST}" alt="">
      <h1>BITÁCORA DE<br>INCIDENCIAS ESCOLARES</h1>
      <div class="datos">
        <p><b>Escuela:</b> ${u(db.nombre)}</p>
        <p><b>Ubicación:</b> ${u(db.ubic)}</p>
        <p><b>CCT:</b> ${u(db.cct)} &nbsp; <b>Turno:</b> ${u(db.turno)}</p>
        <p><b>Zona Escolar:</b> ${u(db.zona)} &nbsp; <b>Sector:</b> ${u(db.sector)} &nbsp; <b>Ciclo Escolar:</b> ${u(ciclo)}</p>
        <p><b>Grado:</b> ${u(gr)} &nbsp; <b>Grupos:</b> ${u(gp)}</p>
        <p><b>Nombre del Docente / Responsable:</b> ${u(docenteBit())}</p>
        <p><b>Fecha de apertura:</b> ${u(lista.length ? fmtF(lista.map(d => d.f).sort()[0]) : '')} &nbsp; <b>Fecha de cierre:</b> <span class="u largo"></span></p>
        <p><b>Folios:</b> del No. ${u(folioTxt(fols.length ? Math.min(...fols) : 1))} al No. ${u(folioTxt(Math.max(20, ...fols)))}</p>
      </div>
      <p class="conf">Documento de uso interno y confidencial. Los datos personales aquí asentados se resguardan conforme a la normatividad vigente en materia de protección de datos personales.</p>
    </div></section>
    <section class="bit-pag">${cabBit(esc)}
      <h2 class="bit-tit">ÍNDICE / CONTROL DE FOLIOS</h2>
      <p class="bit-ayuda">Registre cada reporte al momento de abrirlo para localizarlo rápidamente.</p>
      <table class="bit-idx"><thead><tr><th>Folio</th><th>Fecha</th><th>Nombre del Alumno</th><th>Tipo de Incidencia</th><th>Pág.</th></tr></thead>
      <tbody>${filasIdx.map((d, i) => { const s = d && alumno(d.s); return d ? `<tr><td><b>${folioTxt(d.folio)}</b></td><td>${fmtF(d.f)}</td><td>${h(s ? nombreCompleto(s) : '')}</td><td>${h(tiposTxt(d))}</td><td>${i + 3}</td></tr>` : `<tr><td><b>${folioTxt(i + 1)}</b></td><td>___/___/___</td><td></td><td></td><td>${i + 3}</td></tr>`; }).join('')}</tbody></table>
    </section>`;
}
function cabBit(esc) { const db = datosBit(esc); return `<div class="bit-cab"><span>${h(db.nombre)}</span><span>Bitácora de Incidencias Escolares · CCT ${h(db.cct)}</span></div>`; }
function htmlHojaBit(d) {
  const s = alumno(d.s), esc = d.esc || escDe(d.g), db = datosBit(esc);
  const caja = (t, n) => `<div class="caja" style="min-height:${n * 7.2}mm">${h(t || '')}</div>`;
  const ev = evidenciasTxt(d);
  return `<section class="bit-pag">${cabBit(esc)}
    <h2 class="bit-tit">REGISTRO DE INCIDENCIA</h2>
    <div class="bit-sec">1. ENCABEZADO DEL REPORTE</div>
    <p><b>Folio No.</b> <span class="u">${folioTxt(d.folio)}</span> &nbsp; <b>Fecha del Suceso:</b> <span class="u">${fmtF(d.f)}</span> &nbsp; <b>Hora:</b> <span class="u">${h(d.hora || '')}</span></p>
    <p><b>Lugar del Hecho:</b> <span class="u">${h(d.lugar || '')}</span></p>
    <p><b>Tipo de Incidencia:</b> <i>(marque con una X)</i></p>
    <table class="bit-tipos"><tr>${TIPOS_INC.map(([k, t], i) => `${i === 4 ? '</tr><tr>' : ''}<td>${(d.tipos || []).includes(k) ? '☒' : '☐'} ${h(t)}${k === 'otr' ? ': ' + h(d.otra || '') : ''}</td>`).join('')}</tr></table>
    <p><b>Nombre del Alumno:</b> <span class="u">${h(s ? nombreCompleto(s) : '')}</span> &nbsp; <b>Grado y Grupo:</b> <span class="u">${h(nombreGrupoH(d.g))}</span></p>
    <p><b>Nombre del Padre/Madre o Tutor:</b> <span class="u largo"></span></p>
    <div class="bit-sec">2. DESCRIPCIÓN NARRATIVA DE LOS HECHOS</div>
    <p><b>Descripción Objetiva y Cronológica del Suceso:</b> <i>(hechos observables, en orden; sin juicios)</i></p>
    ${caja(sinNombre(d.desc, s) || redactarDescripcion(d), 7)}
    <p><b>Testigos presenciales (si aplica):</b> <span class="u">${h(testigosTxt(d))}</span></p>
    <div class="bit-sec">3. ACCIONES, COMPROMISOS Y CIERRE</div>
    <p><b>Medidas Aplicadas y Acuerdos Establecidos:</b></p>
    ${caja(d.medTxt || redactarMedidas(d), 4)}
    <p><b>Documentos o evidencias adjuntas:</b> [${ev ? 'X' : ' '}] Sí [${ev ? ' ' : 'X'}] No &nbsp; <b>¿Cuáles?:</b> <span class="u">${h(ev)}</span></p>
    <div class="bit-sec">4. FIRMAS DE CONFORMIDAD</div>
    <table class="bit-firmas"><tr><td><b>Firma del Docente</b><div class="linea"></div>${h(docenteBit())}</td><td><b>Firma del Director(a)</b><div class="linea"></div>${h(db.director || '')}</td></tr>
    <tr><td><b>Firma del Alumno</b><div class="linea"></div>Nombre y firma</td><td><b>Firma del Padre o Tutor</b><div class="linea"></div>Nombre y firma</td></tr></table>
  </section>`;
}
function imprimirBitacora(esc, lista, completa) {
  let st = $('#estilo-pagina');
  if (!st) { st = document.createElement('style'); st.id = 'estilo-pagina'; document.head.appendChild(st); }
  st.textContent = '@page{size:letter portrait;margin:15mm 18mm}';
  $('#impresion').innerHTML = `<div class="bit">${completa ? htmlPortadaBit(esc, lista) : ''}${lista.map(htmlHojaBit).join('')}</div>`;
  setTimeout(() => window.print(), 80);
}

/* ---------------- Conflictos ---------------- */
function describir(k, val) {
  if (!val) return '—';
  if (val.del) return 'Eliminado';
  const d = val.d || {};
  if (k.startsWith('r:')) return ESTADO_TXT[d.e || ''];
  if (k.startsWith('s:')) { const b = (d.bajas || []).find(x => !x.hasta); return `${nombreCompleto(d)} · ${b ? 'Ya no viene desde ' + fmtF(b.desde) : 'Activo'}`; }
  if (k.startsWith('g:')) return `${d.nombre} · días: ${(d.dias || []).map(x => DIAS[x].slice(0, 3)).join(', ') || 'ninguno'}`;
  if (k.startsWith('w:')) return TRAB_TXT[d.e || ''];
  if (k.startsWith('a:')) return `${d.nombre} · entrega ${fmtF(d.entrega)}`;
  if (k.startsWith('n:')) return `${d.txt || ''}${d.hecho ? ' · hecho' : ''} · ${fmtF(d.f)}`;
  if (k.startsWith('o:')) return `Folio ${folioTxt(d.folio)} · ${tiposTxt(d) || 'sin tipo'}${incCompleta(d) ? ' · redactada' : ''}`;
  if (k.startsWith('p:')) return val.del || !(val.d && val.d.img) ? 'Sin foto' : 'Con foto';
  if (/^c:horario/.test(k)) return `${Object.keys(d.clases || {}).length} clases por semana`;
  return 'Configuración general';
}
function tituloConflicto(c) {
  const d = (c.local && c.local.d) || (c.remote && c.remote.d) || {};
  if (c.k.startsWith('r:')) { const s = alumno(d.s); const g = grupo(d.g); return `${g ? nombreGrupoL(d.g) + ' · ' : ''}${nombreMateria(matDe(d), d.g)} · ${s ? nombreCompleto(s) : d.s} · ${fmtLargo(d.f)}`; }
  if (/^c:horario/.test(c.k)) return 'Horario de clases';
  if (c.k.startsWith('n:')) return `Pendiente: ${d.txt || ''}`;
  if (c.k.startsWith('o:')) { const s = alumno(d.s); return `Incidencia folio ${folioTxt(d.folio)} · ${s ? nombreCompleto(s) : ''} · ${fmtF(d.f)}`; }
  if (c.k.startsWith('p:')) { const s = alumno(c.k.slice(2)); return 'Foto de ' + (s ? nombreCompleto(s) : 'alumno'); }
  if (c.k.startsWith('s:')) return 'Datos del alumno ' + nombreCompleto(d);
  if (c.k.startsWith('g:')) return 'Datos del grupo ' + (d.nombre || '');
  if (c.k.startsWith('w:')) { const s = alumno(d.s), a = actividad(d.a); return `Trabajo «${a ? a.nombre : ''}» · ${s ? nombreCompleto(s) : d.s}`; }
  if (c.k.startsWith('a:')) return 'Actividad ' + (d.nombre || '');
  if (c.k === 'c:horario') return 'Horario de clases';
  return 'Configuración general';
}
function vistaConflictos(v) {
  $('#titulo').textContent = 'Conflictos';
  const l = [...S.conflicts.values()];
  v.innerHTML = `<p>Estos datos se modificaron en dos dispositivos con valores distintos. Elige cuál es el correcto; nada se descarta sin tu decisión.</p>` +
    (l.length ? l.map(c => `<div class="conf"><b>${h(tituloConflicto(c))}</b>
      <div class="opc"><div><div class="tenue">Este dispositivo · ${h(fmtHora(horaDeVer(c.local.ver)))}</div><b>${h(describir(c.k, c.local))}</b><br><button class="btn small primary" data-k="${h(c.k)}" data-u="local">Usar este</button></div>
      <div><div class="tenue">Otro dispositivo · ${h(fmtHora(horaDeVer(c.remote.ver)))}</div><b>${h(describir(c.k, c.remote))}</b><br><button class="btn small primary" data-k="${h(c.k)}" data-u="remote">Usar este</button></div></div></div>`).join('')
      : '<div class="ok-box">No hay conflictos pendientes.</div>');
  v.onclick = async e => {
    const b = e.target.closest('[data-u]'); if (!b) return;
    await resolverConflicto(b.dataset.k, b.dataset.u); render();
  };
}
async function resolverConflicto(k, usar) {
  const c = S.conflicts.get(k); if (!c) return;
  const it = S.items.get(k) || { k, t: k.split(':')[0], id: k.slice(k.indexOf(':') + 1) };
  let nuevo;
  if (usar === 'remote') { nuevo = { ...it, d: c.remote.d, del: !!c.remote.del, ver: c.remote.ver, sv: c.remote.ver }; S.outbox.delete(k); }
  else { nuevo = { ...it, d: c.local.d, del: !!c.local.del, ver: nuevaVer(), sv: c.remote.ver }; S.outbox.add(k); }
  S.items.set(k, nuevo); S.conflicts.delete(k);
  await transaccion(['items', 'outbox', 'conflicts'], t => {
    t.objectStore('items').put(nuevo); t.objectStore('conflicts').delete(k);
    if (usar === 'remote') t.objectStore('outbox').delete(k); else t.objectStore('outbox').put({ k });
  });
  programarSync(500);
}

/* ---------------- Sincronización con Hoja de Google (Apps Script) ---------------- */
function syncConfigurado() { return !!(S.meta.syncUrl && S.meta.syncClave); }
let temporizadorSync = null;
function programarSync(ms = 3000) {
  if (!syncConfigurado()) return;
  clearTimeout(temporizadorSync);
  temporizadorSync = setTimeout(() => sincronizar(false), ms);
}
async function llamar(cuerpo) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 90000);
  try {
    const r = await fetch(S.meta.syncUrl, { method: 'POST', body: JSON.stringify({ ...cuerpo, key: S.meta.syncClave, device: S.meta.deviceId }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', signal: ctl.signal, cache: 'no-store' });
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('Respuesta inesperada del servicio. Revisa que la dirección sea la de la implementación (termina en /exec) y que el acceso sea «Cualquier usuario».'); }
    if (j.error) throw new Error(j.error === 'clave' ? 'La clave no coincide con la configurada en la Hoja de Google.' : j.error === 'sin_clave' ? 'Falta definir la CLAVE en el Apps Script (ejecuta la función configurarClave).' : j.error);
    return j;
  } finally { clearTimeout(to); }
}
async function sincronizar(manual) {
  if (!syncConfigurado()) { if (manual) toast('Primero configura la sincronización.'); return; }
  if (S.sincronizando) return;
  if (!navigator.onLine) { if (manual) toast('Sin conexión. Los cambios quedan guardados en este dispositivo.'); pintarEstado(); return; }
  S.sincronizando = true; pintarEstado();
  let cambiosRemotos = 0;
  try {
    let pendientes = [...S.outbox];
    let vueltas = 0, mas = true;
    while ((pendientes.length || mas) && vueltas++ < 500) {
      const lote = pendientes.splice(0, 400).map(k => { const it = S.items.get(k); return it ? { k, t: it.t, id: it.id, d: it.d, del: !!it.del, ver: it.ver, base: it.sv || '' } : null; }).filter(Boolean);
      const resp = await llamar({ action: 'sync', since: S.meta.since || 0, push: lote });
      await aplicarResultados(lote, resp.results || []);
      cambiosRemotos += await aplicarRemotos(resp.rows || []);
      await setMeta('since', resp.next);
      mas = !!resp.more;
    }
    S.errorSync = '';
    await setMeta('ultimaSync', Date.now());
    if (manual) toast(S.conflicts.size ? `Sincronizado, con ${S.conflicts.size} conflicto(s) por resolver.` : 'Sincronizado.');
  } catch (e) {
    S.errorSync = e.name === 'AbortError' ? 'Tiempo de espera agotado' : (e.message || String(e));
    if (manual) toast('No se pudo sincronizar: ' + S.errorSync, { ms: 8000 });
  } finally {
    S.sincronizando = false;
    pintarEstado();
    if (cambiosRemotos || S.conflicts.size) refrescarSiConviene();
    if (S.outbox.size && !S.errorSync) programarSync(2000);
  }
}
async function aplicarResultados(lote, res) {
  const enviados = new Map(lote.map(x => [x.k, x]));
  const cambiados = [], confl = [], quitarOutbox = [];
  res.forEach(r => {
    const env = enviados.get(r.k); const it = S.items.get(r.k); if (!env || !it) return;
    if (r.ok) {
      if (it.ver === env.ver) { it.ver = r.ver; it.sv = r.ver; S.outbox.delete(r.k); quitarOutbox.push(r.k); }
      else it.sv = r.ver; // hubo otro cambio local mientras se enviaba; se enviará después
      cambiados.push(it);
    } else if (r.conflict) {
      if (it.ver === env.ver) {
        const c = { k: r.k, local: { d: env.d, del: env.del, ver: env.ver }, remote: r.remote };
        S.conflicts.set(r.k, c); confl.push(c); S.outbox.delete(r.k); quitarOutbox.push(r.k);
      }
    }
  });
  if (!cambiados.length && !confl.length) return;
  await transaccion(['items', 'outbox', 'conflicts'], t => {
    cambiados.forEach(i => t.objectStore('items').put(i));
    confl.forEach(c => t.objectStore('conflicts').put(c));
    quitarOutbox.forEach(k => t.objectStore('outbox').delete(k));
  });
}
async function aplicarRemotos(rows) {
  const cambiados = [], quitarOutbox = [], confl = [], borrarConfl = [];
  let n = 0;
  rows.forEach(r => {
    const loc = S.items.get(r.k);
    if (loc && loc.ver === r.ver) { if (loc.sv !== r.ver) { loc.sv = r.ver; cambiados.push(loc); } return; }
    const mismo = loc && canon(loc.d) === canon(r.d) && !!loc.del === !!r.del;
    if (S.conflicts.has(r.k)) {
      const c = S.conflicts.get(r.k);
      if (canon(c.local.d) === canon(r.d) && !!c.local.del === !!r.del) { borrarConfl.push(r.k); S.conflicts.delete(r.k); const it = { ...(loc || { k: r.k, t: r.t, id: r.id }), d: r.d, del: !!r.del, ver: r.ver, sv: r.ver }; S.items.set(r.k, it); cambiados.push(it); }
      else { c.remote = { d: r.d, del: !!r.del, ver: r.ver }; confl.push(c); }
      return;
    }
    if (S.outbox.has(r.k)) {
      if (mismo) { loc.ver = r.ver; loc.sv = r.ver; S.outbox.delete(r.k); quitarOutbox.push(r.k); cambiados.push(loc); }
      return; // el cambio local pendiente se enviará y el servicio detectará si hay conflicto
    }
    const it = { k: r.k, t: r.t, id: r.id, d: r.d, del: !!r.del, ver: r.ver, sv: r.ver };
    S.items.set(r.k, it); cambiados.push(it); n++;
  });
  if (cambiados.length || quitarOutbox.length || confl.length || borrarConfl.length) {
    await transaccion(['items', 'outbox', 'conflicts'], t => {
      cambiados.forEach(i => t.objectStore('items').put(i));
      quitarOutbox.forEach(k => t.objectStore('outbox').delete(k));
      confl.forEach(c => t.objectStore('conflicts').put(c));
      borrarConfl.forEach(k => t.objectStore('conflicts').delete(k));
    });
  }
  return n;
}
function refrescarSiConviene() {
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA') || $('#dlg').open) { S.pendienteRender = true; return; }
  if (['', 'grupos', 'lista', 'conflictos', 'reporte'].includes(S.vistaActual)) {
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }
}
function codigoVinculacion() { return 'ASIS1.' + btoa(unescape(encodeURIComponent(JSON.stringify({ u: S.meta.syncUrl, k: S.meta.syncClave })))); }
function leerCodigo(c) {
  c = String(c || '').trim();
  if (!c.startsWith('ASIS1.')) throw new Error('El código no tiene el formato correcto.');
  const o = JSON.parse(decodeURIComponent(escape(atob(c.slice(6)))));
  if (!o.u || !o.k) throw new Error('Código incompleto.');
  return o;
}
async function vincular(url, clave) {
  url = String(url || '').trim(); clave = String(clave || '').trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) throw new Error('La dirección debe ser la de tu implementación de Apps Script (https://script.google.com/macros/s/…/exec).');
  if (clave.length < 8) throw new Error('La clave debe tener al menos 8 caracteres.');
  const prevU = S.meta.syncUrl, prevK = S.meta.syncClave;
  S.meta.syncUrl = url; S.meta.syncClave = clave;
  try { await llamar({ action: 'ping' }); }
  catch (e) { S.meta.syncUrl = prevU; S.meta.syncClave = prevK; throw e; }
  await setMeta('syncUrl', url); await setMeta('syncClave', clave); await setMeta('since', 0);
  // Al vincular se envían todos los datos locales; el servicio detecta los que ya tiene y los conflictos.
  const ks = [...S.items.keys()];
  ks.forEach(k => S.outbox.add(k));
  await transaccion(['outbox'], t => ks.forEach(k => t.objectStore('outbox').put({ k })));
}

/* ---------------- Respaldo ---------------- */
function crearRespaldo() {
  const meta = { ...S.meta }; delete meta.syncClave; delete meta.syncUrl; delete meta.deviceId;
  const datos = { app: 'asistencia', formato: 1, version: APP_VERSION, creado: new Date().toISOString(), items: [...S.items.values()], outbox: [...S.outbox], conflicts: [...S.conflicts.values()], meta };
  const f = new Date();
  descargar(`respaldo_asistencia_${ymd(f)}_${String(f.getHours()).padStart(2, '0')}${String(f.getMinutes()).padStart(2, '0')}.json`, JSON.stringify(datos), 'application/json');
  setMeta('ultimoRespaldo', Date.now());
}
async function restaurarRespaldo(file) {
  let datos;
  try { datos = JSON.parse(await file.text()); } catch (e) { throw new Error('El archivo no es un respaldo válido.'); }
  if (!datos || datos.app !== 'asistencia' || !Array.isArray(datos.items)) throw new Error('El archivo no es un respaldo de esta aplicación.');
  const nG = datos.items.filter(i => i.t === 'g' && !i.del).length, nS = datos.items.filter(i => i.t === 's' && !i.del).length, nR = datos.items.filter(i => i.t === 'r' && !i.del && i.d.e).length;
  if (!await confirmar('Restaurar respaldo', `Respaldo del ${new Date(datos.creado).toLocaleString('es-MX')}: ${nG} grupos, ${nS} alumnos y ${nR} registros. Reemplazará los datos de ESTE dispositivo. Si tienes sincronización, los datos más recientes de la Hoja de Google se volverán a descargar después. ¿Continuar?`, 'Restaurar')) return false;
  await transaccion(['items', 'outbox', 'conflicts'], t => {
    ['items', 'outbox', 'conflicts'].forEach(s => t.objectStore(s).clear());
    datos.items.forEach(i => t.objectStore('items').put(i));
    (datos.outbox || []).forEach(k => t.objectStore('outbox').put({ k }));
    (datos.conflicts || []).forEach(c => t.objectStore('conflicts').put(c));
  });
  S.items = new Map(datos.items.map(i => [i.k, i])); S.outbox = new Set(datos.outbox || []); S.conflicts = new Map((datos.conflicts || []).map(c => [c.k, c]));
  await setMeta('since', 0);
  programarSync(500);
  return true;
}
function exportarTrabajosCSV() {
  const filas = [['Escuela', 'Grupo', 'Materia', 'Actividad', 'Fecha de entrega', 'ID alumno', 'Alumno', 'Estado', 'Fecha en que se marcó', 'Entrega tardía']];
  vivos('w').filter(w => w.d.e).map(w => w.d).sort((a, b) => (a.g + a.a).localeCompare(b.g + b.a)).forEach(w => {
    const a = actividad(w.a), s = alumno(w.s), g = grupo(w.g); if (!a) return;
    filas.push([escuela(escDe(w.g)).corto, g ? g.nombre : w.g, nombreMateria(matDe(a), w.g), nombreAct(a) + (a.diaria ? ' (diaria)' : ''), a.entrega, w.s, s ? nombreCompleto(s) : '(eliminado)', TRAB_TXT[w.e], w.f || '', w.e === 'T' && w.f > a.entrega ? 'Sí' : '']);
  });
  descargar(`trabajos_${hoy()}.csv`, aCSV(filas), 'text/csv;charset=utf-8');
}
function exportarRegistrosCSV() {
  const filas = [['Escuela', 'Grupo', 'Materia', 'ID alumno', 'Alumno', 'Fecha', 'Estado', 'Ya no viene desde']];
  const regs = vivos('r').filter(r => r.d.e).sort((a, b) => (a.d.g + matDe(a.d) + a.d.f).localeCompare(b.d.g + matDe(b.d) + b.d.f));
  regs.forEach(r => { const s = alumno(r.d.s), g = grupo(r.d.g); filas.push([escuela(escDe(r.d.g)).corto, g ? g.nombre : r.d.g, nombreMateria(matDe(r.d), r.d.g), r.d.s, s ? nombreCompleto(s) : '(eliminado)', r.d.f, ESTADO_TXT[r.d.e], s && bajaVigente(s) ? bajaVigente(s).desde : '']); });
  descargar(`registros_asistencia_${hoy()}.csv`, aCSV(filas), 'text/csv;charset=utf-8');
}
/* ---------------- Vista: Configuración ---------------- */
function vistaConfig(v) {
  vistaConfigBase(v);
  const ba = $('#btn-buscar-act'), br = $('#btn-reparar');
  if (ba) ba.onclick = async () => {
    if (!('serviceWorker' in navigator)) { toast('Este navegador no permite actualizar así.'); return; }
    ba.disabled = true; ba.textContent = '🔄 Buscando…';
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) { location.reload(); return; }
      await reg.update();
      const espera = w => new Promise(r => { if (!w || w.state === 'installed') return r(); w.addEventListener('statechange', () => { if (w.state === 'installed' || w.state === 'redundant') r(); }); setTimeout(r, 20000); });
      await espera(reg.installing);
      if (reg.waiting) { toast('Hay una versión nueva. Actualizando…'); reg.waiting.postMessage('activar'); setTimeout(() => location.reload(), 2500); }
      else { toast(`Ya tienes la versión más reciente (${APP_VERSION}).`); ba.disabled = false; ba.textContent = '🔄 Buscar actualización'; }
    } catch (e) { toast('No se pudo revisar (¿hay internet?).'); ba.disabled = false; ba.textContent = '🔄 Buscar actualización'; }
  };
  if (br) br.onclick = async () => {
    if (!await confirmar('Reparar app', 'Se volverá a descargar la aplicación. Tus datos NO se borran. Necesitas internet. ¿Continuar?', 'Reparar', false)) return;
    try {
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      for (const k of await caches.keys()) await caches.delete(k);
    } catch { }
    location.reload();
  };
  v.insertAdjacentHTML('afterbegin', `<div class="card" id="cfg-mike"><h2>🐶 Tu mascota</h2>
    <div class="masc-ops">${Object.entries(MASCOTAS).map(([k, t]) => `<button type="button" class="masc-op${mascotaTipo() === k ? ' on' : ''}" data-masc="${k}">${svgMascota(k, mascotaNombre())}<span>${t}</span></button>`).join('')}</div>
    <label class="campo"><span>Nombre de tu mascota (sale en su placa)</span><input type="text" id="mk-nombre" maxlength="10" value="${h(mascotaNombre())}"></label>
    <label class="interruptor"><input type="checkbox" id="mk-ver"${S.meta.mikeOculto ? '' : ' checked'}> Mostrar a tu mascota en la app</label>
    <label class="interruptor"><input type="checkbox" id="mk-son"${S.meta.mikeMudo ? '' : ' checked'}> Sonidos (ladrido y festejo)</label>
    <p class="tenue">Puedes arrastrarlo a otra parte de la pantalla. <button type="button" class="btn small" id="mk-pos">Regresarlo a su lugar</button></p></div>`);
  $$('.masc-op', v).forEach(b => b.onclick = async () => { await setMeta('mascota', b.dataset.masc); const el = $('#mike'); if (el) el.remove(); montarMike(); render(); toast(`Ahora te acompaña tu ${MASCOTAS[b.dataset.masc].toLowerCase()}.`); });
  $('#mk-nombre').onchange = async e => { await setMeta('mascotaNombre', e.target.value.trim() || 'Mike'); const el = $('#mike'); if (el) el.remove(); montarMike(); render(); toast('Nombre guardado.'); };
  $('#mk-ver').onchange = async e => { await setMeta('mikeOculto', !e.target.checked); montarMike(); };
  $('#mk-son').onchange = async e => { await setMeta('mikeMudo', !e.target.checked); };
  $('#mk-pos').onclick = async () => { await setMeta('mikePos', null); const el = $('#mike'); if (el) el.remove(); montarMike(); toast(`${mascotaNombre()} regresó a su lugar.`); };
}
function vistaConfigBase(v) {
  $('#titulo').textContent = 'Configuración y respaldo';
  const c = config();
  const gs = gruposEsc();
  const ultR = S.meta.ultimoRespaldo ? new Date(S.meta.ultimoRespaldo) : null;
  const sc = (c.sinClase || []).slice().sort((a, b) => a.f.localeCompare(b.f));
  v.innerHTML = `
  <div class="card" id="sync"><h2>Sincronización</h2>
    <p>Estado: <b>${h(infoEstado().txt)}</b>${S.meta.ultimaSync ? ` · última: ${h(fmtHora(new Date(S.meta.ultimaSync)))}` : ''}</p>
    ${S.errorSync ? `<div class="error">${h(S.errorSync)}</div>` : ''}
    ${S.conflicts.size ? `<p><a class="btn danger" href="#/conflictos">Resolver ${S.conflicts.size} conflicto(s)</a></p>` : ''}
    ${syncConfigurado() ? `
      <div class="fila"><button class="btn primary" id="sync-ya">Sincronizar ahora</button><button class="btn" id="ver-codigo">Mostrar código para vincular otro dispositivo</button><button class="btn danger" id="desvincular">Desvincular</button></div>
      <div id="codigo"></div>` : `
      <p class="tenue">Para compartir grupos y registros entre tu computadora y tu celular, conecta una Hoja de Google privada (ver instrucciones, paso «Sincronización»).</p>
      <label class="campo"><span>Código de vinculación (si ya lo generaste en otro dispositivo)</span><input type="text" id="codigo-in" placeholder="ASIS1.…" autocomplete="off"></label>
      <details><summary>O escribir dirección y clave</summary>
        <label class="campo"><span>Dirección de la implementación (termina en /exec)</span><input type="url" id="url-in" placeholder="https://script.google.com/macros/s/…/exec"></label>
        <label class="campo"><span>Clave secreta</span><input type="password" id="clave-in" autocomplete="off"></label>
      </details>
      <button class="btn primary" id="vincular">Vincular este dispositivo</button>`}
  </div>
  <div class="card"><h2>Alumnos y grupos · ${h(escuela(escActual() || '202').corto)}</h2>
    <p><a class="btn primary" href="#/importar">Importar o actualizar desde el archivo «reporte»</a></p>
    ${gs.length ? `<ul class="lista-simple">${gs.map(g => `<li><span><b>${h(nombreGrupoL(g.id))}</b> · ${alumnosDe(g.id).filter(s => !bajaVigente(s)).length} activos · ${materiasDe(g.id).map(m => `${h(nombreMateria(m, g.id))}: ${diasDe(g.id, m).map(d => DIAS[d].slice(0, 3)).join(', ') || 'sin días'}`).join(' · ') || '<b>sin materias en el horario</b>'}</span><a class="btn small" href="#/grupo/${encodeURIComponent(g.id)}">Administrar</a></li>`).join('')}</ul>` : '<p class="tenue">Sin grupos todavía.</p>'}
  </div>
  <div class="card"><h2>Calendario escolar</h2>
    <div class="fila"><label class="campo" style="flex:1"><span>Inicio de clases</span><input type="date" id="c-ini" value="${h(c.inicio || '')}"></label><label class="campo" style="flex:1"><span>Fin de clases</span><input type="date" id="c-fin" value="${h(c.fin || '')}"></label></div>
    <details><summary>Días sin clase (${sc.length})</summary>
      <ul class="lista-simple">${sc.map(x => `<li><span>${h(fmtLargo(x.f))} · <span class="tenue">${h(x.m || '')}</span></span><button class="btn small danger" data-quitar="${h(x.f)}">Quitar</button></li>`).join('')}</ul>
    </details>
    <div class="fila" style="margin-top:.5rem"><input type="date" id="sc-f" style="width:auto"><input type="text" id="sc-m" placeholder="Motivo (opcional)" style="flex:1;min-width:150px"><button class="btn" id="sc-add">Agregar día sin clase</button></div>
    <p class="tenue">Precargado con el calendario SEP 2026-2027 (suspensiones, CTE y vacaciones). Revísalo y ajústalo si tu escuela tiene otros días.</p>
  </div>
  <div class="card"><h2>Datos del concentrado</h2>
    <label class="campo"><span>Nombre de la EST 202 en el concentrado</span><input type="text" id="c-esc" value="${h(c.escuela || '')}"></label>
    <label class="campo"><span>Nombre del docente (aparece junto a la firma)</span><input type="text" id="c-doc" value="${h(c.docente || '')}"></label>
    <button class="btn" id="c-guardar">Guardar datos</button>
  </div>
  <div class="card"><h2>Respaldo</h2>
    <p class="tenue">${ultR ? 'Último respaldo en este dispositivo: ' + h(fmtHora(ultR)) : 'Aún no has creado un respaldo en este dispositivo.'} Guarda el archivo en una memoria USB, tu correo o Google Drive.</p>
    <div class="fila"><button class="btn primary" id="resp-crear">Crear respaldo completo</button>
    <label class="btn" style="display:inline-flex;align-items:center">Restaurar respaldo<input type="file" id="resp-rest" accept=".json,application/json" hidden></label>
    <button class="btn" id="csv-todo">Exportar todos los registros (CSV)</button>
    <button class="btn" id="csv-trab">Exportar todos los trabajos (CSV)</button></div>
  </div>
  <div class="card"><h2>Fotos de alumnos</h2>
    <label class="fila"><input type="checkbox" id="ver-fotos" ${verFotos() ? 'checked' : ''} style="width:22px;height:22px"> Mostrar fotos en las listas (en este dispositivo)</label>
    <p class="tenue">Toca el círculo junto al nombre de un alumno para tomarle foto o elegirla de tu galería. Las fotos se guardan pequeñas, solo en tus dispositivos, tu respaldo y tu Hoja de Google privada, y no aparecen en reportes. ${vivos('p').filter(x => x.d && x.d.img).length} alumno(s) con foto.</p>
  </div>
  <div class="card"><h2>Este dispositivo</h2>
    <p class="tenue">Versión ${APP_VERSION} · ID del dispositivo: ${h(S.meta.deviceId)} · <span id="almac"></span></p>
    <div class="fila"><button type="button" class="btn" id="btn-buscar-act">🔄 Buscar actualización</button><button type="button" class="btn" id="btn-reparar">🛠️ Reparar app</button></div>
    <p class="tenue">«Reparar app» borra solo la copia guardada de la aplicación y la vuelve a descargar. <b>No borra</b> tus alumnos, listas, trabajos, bitácora, pendientes ni fotos.</p>
  </div>`;
  if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => { const p = $('#almac'); if (p) p.textContent = `espacio usado: ${(e.usage / 1048576).toFixed(1)} MB`; }).catch(() => {});
  if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(p => { const el = $('#almac'); if (el) el.textContent += p ? ' · almacenamiento persistente' : ''; }).catch(() => {});
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('sync-ya', () => sincronizar(true));
  on('ver-codigo', () => { $('#codigo').innerHTML = `<p>Escribe o pega este código en el otro dispositivo (Configuración → Sincronización). <b>No lo publiques</b>: quien lo tenga puede ver y modificar tus listas.</p><code class="blk" id="cod-txt">${h(codigoVinculacion())}</code><button class="btn small" id="copiar">Copiar código</button>`; on('copiar', () => { navigator.clipboard.writeText(codigoVinculacion()).then(() => toast('Código copiado.'), () => toast('No se pudo copiar; selecciónalo manualmente.')); }); });
  on('desvincular', async () => {
    if (!await confirmar('Desvincular', 'Este dispositivo dejará de sincronizar. Tus datos locales se conservan. ¿Continuar?', 'Desvincular')) return;
    await setMeta('syncUrl', ''); await setMeta('syncClave', ''); S.errorSync = ''; render();
  });
  on('vincular', async () => {
    const b = $('#vincular'); b.disabled = true; b.textContent = 'Comprobando…';
    try {
      let u = $('#url-in').value, k = $('#clave-in').value;
      const cod = $('#codigo-in').value.trim();
      if (cod) { const o = leerCodigo(cod); u = o.u; k = o.k; }
      await vincular(u, k);
      toast('Dispositivo vinculado. Sincronizando…'); render(); await sincronizar(true); render();
    } catch (e) { toast('No se pudo vincular: ' + e.message, { ms: 9000 }); b.disabled = false; b.textContent = 'Vincular este dispositivo'; }
  });
  const guardarCfg = async (cambio, msg) => { await guardar([{ t: 'c', id: 'general', d: { ...config(), ...cambio } }]); if (msg) toast(msg); };
  $('#c-ini').onchange = e => guardarCfg({ inicio: e.target.value }, 'Inicio de clases guardado.');
  $('#c-fin').onchange = e => guardarCfg({ fin: e.target.value }, 'Fin de clases guardado.');
  on('c-guardar', () => guardarCfg({ escuela: $('#c-esc').value.trim(), docente: $('#c-doc').value.trim() }, 'Datos guardados.'));
  on('sc-add', async () => {
    const f = $('#sc-f').value; if (!f) { toast('Elige una fecha.'); return; }
    const l = (config().sinClase || []).filter(x => x.f !== f); l.push({ f, m: $('#sc-m').value.trim() });
    await guardarCfg({ sinClase: l }, 'Día sin clase agregado.'); render();
  });
  $$('[data-quitar]', v).forEach(b => b.onclick = async () => { await guardarCfg({ sinClase: (config().sinClase || []).filter(x => x.f !== b.dataset.quitar) }, 'Día quitado.'); render(); });
  on('resp-crear', () => { crearRespaldo(); toast('Respaldo descargado.'); setTimeout(render, 300); });
  $('#resp-rest').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { if (await restaurarRespaldo(f)) { toast('Respaldo restaurado.'); render(); } } catch (err) { toast(err.message, { ms: 8000 }); }
  };
  on('csv-todo', exportarRegistrosCSV);
  const vf = $('#ver-fotos'); if (vf) vf.onchange = async () => { await setMeta('verFotos', vf.checked); toast(vf.checked ? 'Fotos visibles.' : 'Fotos ocultas.'); };
  on('csv-trab', exportarTrabajosCSV);
}

/* ---------------- Arranque ---------------- */
async function iniciar() {
  try { await cargar(); }
  catch (e) {
    $('#vista').innerHTML = `<div class="error">No se pudo abrir el almacenamiento local de este navegador (${h(e.message)}). Si estás en modo privado/incógnito, ábrela en una ventana normal.</div>`;
    return;
  }
  window.addEventListener('hashchange', alCambiarRuta);
  window.addEventListener('online', () => { pintarEstado(); sincronizar(false); });
  window.addEventListener('offline', pintarEstado);
  let ocultaDesde = 0;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') ocultaDesde = Date.now(); else if (ocultaDesde && Date.now() - ocultaDesde > 30 * 60000) { ocultaDesde = 0; S.alertaVista = false; S.alertaSono = false; mostrarBienvenida(); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (S.fechaLista < hoy() && S.vistaActual !== 'lista') S.fechaLista = hoy(); if (S.fechaTrab && S.fechaTrab < hoy() && S.vistaActual !== 'trabajos') S.fechaTrab = hoy(); sincronizar(false); } });
  document.addEventListener('focusout', () => { setTimeout(() => { if (S.pendienteRender && !(document.activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName))) { S.pendienteRender = false; refrescarSiConviene(); } }, 200); });
  setInterval(() => { if (document.visibilityState === 'visible') sincronizar(false); }, 90000);
  setInterval(() => {
    if (S.vistaActual !== 'lista' || $('#dlg').open) return;
    const r = ruta(), g = r.args[0]; if (!g || !grupo(g)) return;
    const f = S.fechaLista, m = S.mat || 'TEC', est = g + '|' + f + '|' + m + '|' + listaBloqueada(g, f, m) + '|' + bloqueoNatural(f, escDe(g));
    if (est !== S.estadoBloqueo) { const a = document.activeElement; if (a && a.id === 'buscar') return; const y = window.scrollY; render(); window.scrollTo(0, y); if (listaBloqueada(g, f, m)) toast('La lista se bloqueó.'); }
  }, 15000);
  setInterval(() => { if (S.vistaActual === 'horario' && document.visibilityState === 'visible' && !$('#dlg').open) { const x = $('#h-ahora'); if (x) x.innerHTML = tarjetaAhora(null, new Date()); } }, 30000);
  alCambiarRuta();
  mostrarBienvenida();
  montarMike();
  addEventListener('pointerdown', () => audioCtx(true), { capture: true, passive: true });
  sincronizar(false);
  registrarSW();
}
function registrarSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  // Solo hay «actualización» si esta página ya estaba controlada por una versión anterior
  const habiaControlador = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const avisar = w => {
      if (!habiaControlador) { w.postMessage('activar'); return; } $('#aviso-actualizacion').hidden = false; $('#btn-actualizar').onclick = () => w.postMessage('activar'); };
    if (reg.waiting && navigator.serviceWorker.controller) avisar(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) avisar(w); });
    });
    setInterval(() => reg.update().catch(() => {}), 6 * 3600e3);
    // El iPhone deja la app «dormida»: al regresar a ella también se busca versión nueva
    let ultimaRev = Date.now();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - ultimaRev > 60000) { ultimaRev = Date.now(); reg.update().catch(() => {}); } });
  }).catch(e => console.warn('SW', e));
  // Solo recarga cuando el usuario aceptó una actualización (no en la primera instalación)
  let recargando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habiaControlador && !recargando) { recargando = true; location.reload(); } });
}
iniciar();
