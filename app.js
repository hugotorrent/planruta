// ============================================================
//  RUTA-APP  –  Aplicación de Anotación de Rutas
//  app.js  –  Motor principal
// ============================================================
'use strict';

const uid = () => '_' + Math.random().toString(36).slice(2, 10);
function dist(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); }
function pointToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(px, py, ax, ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return dist(px, py, ax + t * dx, ay + t * dy);
}
function mid(x1, y1, x2, y2) { return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function deepClone(o) { return JSON.parse(JSON.stringify(o)); }

class RouteApp {
  constructor() {
    this.canvas = document.getElementById('mainCanvas');
    this.ctx = this.canvas.getContext('2d');

    this.cities = [];
    this.routes = [];
    this.labels = [];
    this.annotations = [];
    this.symbols = [];
    this.boundaries = [];
    this.legend = { visible: true, items: [] };

    this.icons = { north: new Image(), airport: new Image(), shield: new Image() };
    this.icons.north.src = 'assets/icon_north.png';
    this.icons.airport.src = 'assets/icon_airport.png';
    this.icons.shield.src = 'assets/icon_shield.png';
    
    const redraw = () => this.render();
    this.icons.north.onload = redraw;
    this.icons.airport.onload = redraw;
    this.icons.shield.onload = redraw;

    this.bgImage = null;
    this.bgImageLoaded = false;
    
    this.camera = { x: 0, y: 0, zoom: 1 };
    this.gridSize = 30;
    this.currentTool = 'select';
    this.selectedId = null;
    this.selectedType = null;

    this.isDragging = false;
    this.isPanning = false;
    this.dragOffset = { x: 0, y: 0 };
    this.panStart = { x: 0, y: 0 };
    this.cameraPanStart = { x: 0, y: 0 };

    this.tempRoute = null; // Para dibujar rutas arrastrando

    this.history = [];
    this.historyIndex = -1;
    this.maxHistory = 60;

    this._resizeCanvas();
    this._bindCanvasEvents();
    this._bindToolbar();
    this._bindHeaderButtons();
    this._bindKeyboard();
    this._bindZoomButtons();
    this._bindContextMenu();
    this._bindPropertiesPanel();

    this._loadDemoData();
    this._pushHistory();
    this.render();
    this._updateElementCount();
  }

  // ── Coords ──
  s2w(sx, sy) { return { x: (sx - this.camera.x) / this.camera.zoom, y: (sy - this.camera.y) / this.camera.zoom }; }
  w2s(wx, wy) { return { x: wx * this.camera.zoom + this.camera.x, y: wy * this.camera.zoom + this.camera.y }; }

  // ── Resize ──
  _resizeCanvas() {
    const c = this.canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = c.clientWidth * dpr;
    this.canvas.height = c.clientHeight * dpr;
    this.canvas.style.width = c.clientWidth + 'px';
    this.canvas.style.height = c.clientHeight + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.W = c.clientWidth;
    this.H = c.clientHeight;
    this.render();
  }

  // ══════════════════════════════════════════════
  //  CANVAS EVENTS
  // ══════════════════════════════════════════════
  _bindCanvasEvents() {
    window.addEventListener('resize', () => this._resizeCanvas());
    this.canvas.addEventListener('mousedown', e => this._onDown(e));
    this.canvas.addEventListener('mousemove', e => this._onMove(e));
    this.canvas.addEventListener('mouseup', () => this._onUp());
    this.canvas.addEventListener('wheel', e => this._onWheel(e), { passive: false });
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    this.canvas.addEventListener('dblclick', e => this._onDbl(e));
  }

  _onDown(e) {
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const w = this.s2w(sx, sy);
    this._hideContextMenu();
    if (e.button === 2) { this._showContextMenu(e.clientX, e.clientY, w); return; }
    if (e.button === 1 || (e.button === 0 && e.ctrlKey)) {
      this.isPanning = true;
      this.panStart = { x: sx, y: sy };
      this.cameraPanStart = { x: this.camera.x, y: this.camera.y };
      this.canvas.style.cursor = 'grabbing';
      e.preventDefault();
      return;
    }
    switch (this.currentTool) {
      case 'select': this._toolSelect(w); break;
      case 'city': this._toolCity(w); break;
      case 'route': 
        this.tempRoute = { x1: w.x, y1: w.y, x2: w.x, y2: w.y }; 
        this.canvas.style.cursor = 'crosshair';
        break;
      case 'label': this._toolLabel(w); break;
      case 'annotation': this._toolAnnot(w); break;
      case 'connection': this._toolConn(w); break;
      case 'symbol': this._toolSymbol(w); break;
      case 'erase': { const h = this._hit(w.x, w.y); if (h) this._del(h.id, h.type); break; }
    }
  }

  _onMove(e) {
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const w = this.s2w(sx, sy);

    const cd = document.getElementById('coordDisplay');
    if (cd) cd.textContent = `X: ${Math.round(w.x)}  |  Y: ${Math.round(w.y)}`;
    const zl = document.getElementById('zoomLevel');
    if (zl) zl.textContent = `${Math.round(this.camera.zoom * 100)}%`;

    if (this.isPanning) {
      this.camera.x = this.cameraPanStart.x + (sx - this.panStart.x);
      this.camera.y = this.cameraPanStart.y + (sy - this.panStart.y);
      this.render(); return;
    }
    
    if (this.currentTool === 'route' && this.tempRoute) {
      this.tempRoute.x2 = w.x;
      this.tempRoute.y2 = w.y;
      this.render();
      return;
    }

    if (this.isDragging && this.selectedId) {
      const el = this._byId(this.selectedId, this.selectedType);
      if (el) { 
        if (this.selectedType === 'route') {
          el.x1 += w.x + this.dragOffset.x - el.x1;
          el.y1 += w.y + this.dragOffset.y - el.y1;
          el.x2 += w.x + this.dragOffset.x - el.x1;
          el.y2 += w.y + this.dragOffset.y - el.y1;
        } else {
          el.x = w.x + this.dragOffset.x; 
          el.y = w.y + this.dragOffset.y; 
        }
        this.render(); 
      }
      return;
    }
    const hit = this._hit(w.x, w.y);
    this.canvas.style.cursor = hit ? (this.currentTool === 'select' ? 'pointer' : 'crosshair') :
                                     (this.currentTool === 'select' ? 'default' : 'crosshair');
  }

  _onUp() {
    if (this.isPanning) { this.isPanning = false; this.canvas.style.cursor = 'default'; return; }
    if (this.currentTool === 'route' && this.tempRoute) {
      if (dist(this.tempRoute.x1, this.tempRoute.y1, this.tempRoute.x2, this.tempRoute.y2) > 10) {
        const num = prompt('Número de ruta (ej: 20) o deje en blanco:', '20');
        if (num !== null) {
          const route = { 
            id: uid(), 
            x1: this.tempRoute.x1, y1: this.tempRoute.y1, 
            x2: this.tempRoute.x2, y2: this.tempRoute.y2, 
            routeNumber: num || '', 
            color: '#1a365d', lineWidth: 4, lineStyle: 'solid', arrow: 'none' 
          };
          this.routes.push(route);
          this._pushHistory(); 
          this._sel(route.id, 'route');
          this._toast(`Ruta creada`, 'success');
          this._updateElementCount();
        }
      }
      this.tempRoute = null;
      this.render();
      return;
    }
    if (this.isDragging) { this.isDragging = false; this._pushHistory(); }
  }

  _onWheel(e) {
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const oz = this.camera.zoom;
    this.camera.zoom = clamp(oz * (e.deltaY < 0 ? 1.1 : 0.9), 0.1, 5);
    this.camera.x = sx - (sx - this.camera.x) * (this.camera.zoom / oz);
    this.camera.y = sy - (sy - this.camera.y) * (this.camera.zoom / oz);
    this.render();
  }

  _onDbl(e) {
    const r = this.canvas.getBoundingClientRect();
    const w = this.s2w(e.clientX - r.left, e.clientY - r.top);
    const h = this._hit(w.x, w.y);
    if (h) this._sel(h.id, h.type);
  }

  // ── Tool handlers ──
  _toolSelect(w) {
    const h = this._hit(w.x, w.y);
    if (h) {
      this._sel(h.id, h.type);
      const el = this._byId(h.id, h.type);
      if (el) { 
        this.isDragging = true; 
        if (h.type === 'route') {
          this.dragOffset = { x: el.x1 - w.x, y: el.y1 - w.y };
        } else {
          this.dragOffset = { x: el.x - w.x, y: el.y - w.y }; 
        }
      }
    } else this._desel();
  }

  _toolCity(w) {
    const name = prompt('Nombre de la ciudad:', 'Nueva Ciudad');
    if (!name) return;
    const c = { id: uid(), x: w.x, y: w.y, name, fontSize: 13, color: '#1a365d', radius: 8, isCapital: false };
    this.cities.push(c);
    this._pushHistory(); this._sel(c.id, 'city');
    this._toast(`Ciudad "${name}" agregada`, 'success');
    this._updateElementCount(); this.render();
  }

  _toolLabel(w) {
    const text = prompt('Texto de la etiqueta:', 'PROVINCIA');
    if (!text) return;
    const l = { id: uid(), x: w.x, y: w.y, text, fontSize: 16, fontWeight: 'bold', color: '#546e7a', rotation: 0, type: 'province' };
    this.labels.push(l);
    this._pushHistory(); this._sel(l.id, 'label');
    this._toast(`Etiqueta agregada`, 'success');
    this._updateElementCount(); this.render();
  }

  _toolAnnot(w) {
    const title = prompt('Título:', 'Información');
    if (!title) return;
    const desc = prompt('Descripción:', '') || '';
    const a = { id: uid(), x: w.x, y: w.y, width: 280, height: 90, title, description: desc, bgColor: '#ffffff', borderColor: '#1a365d', textColor: '#1a365d' };
    this.annotations.push(a);
    this._pushHistory(); this._sel(a.id, 'annotation');
    this._toast(`Anotación agregada`, 'success');
    this._updateElementCount(); this.render();
  }

  _toolConn(w) {
    const text = prompt('Texto de conexión:', 'CONEXIÓN CON RN ');
    if (!text) return;
    const l = { id: uid(), x: w.x, y: w.y, text, fontSize: 10, fontWeight: 'bold', color: '#1a365d', rotation: 0, type: 'connection' };
    this.labels.push(l);
    this._pushHistory(); this._sel(l.id, 'label');
    this._toast(`Conexión agregada`, 'success');
    this._updateElementCount(); this.render();
  }

  _toolSymbol(w) {
    const s = { id: uid(), x: w.x, y: w.y, type: 'shield', text: 'RN 40', color: '#1a365d', scale: 20 };
    this.symbols.push(s);
    this._pushHistory(); this._sel(s.id, 'symbol');
    this._toast(`Símbolo agregado`, 'success');
    this._updateElementCount(); this.render();
  }

  // ── Selection ──
  _sel(id, type) { this.selectedId = id; this.selectedType = type; this._showProps(); this.render(); }
  _desel() { this.selectedId = null; this.selectedType = null; this._hideProps(); document.getElementById('noSelection').style.display = 'flex'; this.render(); }
  _byId(id, type) {
    if (!id) return null;
    switch (type) {
      case 'city': return this.cities.find(c => c.id === id);
      case 'route': return this.routes.find(r => r.id === id);
      case 'label': return this.labels.find(l => l.id === id);
      case 'annotation': return this.annotations.find(a => a.id === id);
      case 'symbol': return this.symbols.find(s => s.id === id);
    }
    return null;
  }

  // ── Hit test ──
  _hit(wx, wy) {
    for (let i = this.annotations.length - 1; i >= 0; i--) {
      const a = this.annotations[i];
      if (wx >= a.x && wx <= a.x + a.width && wy >= a.y && wy <= a.y + a.height) return { id: a.id, type: 'annotation' };
    }
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const l = this.labels[i];
      const tw = l.text.length * l.fontSize * 0.5, th = l.fontSize * 1.4;
      if (wx >= l.x - tw / 2 && wx <= l.x + tw / 2 && wy >= l.y - th / 2 && wy <= l.y + th / 2) return { id: l.id, type: 'label' };
    }
    for (let i = this.symbols.length - 1; i >= 0; i--) {
      const s = this.symbols[i];
      if (dist(wx, wy, s.x, s.y) <= s.scale) return { id: s.id, type: 'symbol' };
    }
    const ch = this._hitCities(wx, wy);
    if (ch) return { id: ch.id, type: 'city' };
    const rh = this._hitRoutes(wx, wy);
    if (rh) return { id: rh.id, type: 'route' };
    return null;
  }
  _hitCities(wx, wy) { for (let i = this.cities.length - 1; i >= 0; i--) { const c = this.cities[i]; if (dist(wx, wy, c.x, c.y) <= Math.max(c.radius, 12) + 4) return c; } return null; }
  _hitRoutes(wx, wy) {
    for (let i = this.routes.length - 1; i >= 0; i--) {
      const r = this.routes[i];
      if (pointToSeg(wx, wy, r.x1, r.y1, r.x2, r.y2) <= Math.max(r.lineWidth, 6) + 4) return r;
    }
    return null;
  }

  // ── Delete / Duplicate ──
  _del(id, type) {
    switch (type) {
      case 'city': this.cities = this.cities.filter(c => c.id !== id); break;
      case 'route': this.routes = this.routes.filter(r => r.id !== id); break;
      case 'label': this.labels = this.labels.filter(l => l.id !== id); break;
      case 'annotation': this.annotations = this.annotations.filter(a => a.id !== id); break;
      case 'symbol': this.symbols = this.symbols.filter(s => s.id !== id); break;
    }
    if (this.selectedId === id) this._desel();
    this._pushHistory(); this._toast(`Elemento eliminado`, 'info'); this._updateElementCount(); this.render();
  }

  _dup(id, type) {
    const el = this._byId(id, type);
    if (!el) return;
    const d = deepClone(el); d.id = uid(); 
    if (type === 'route') { d.x1 += 30; d.y1 += 30; d.x2 += 30; d.y2 += 30; } 
    else { d.x += 30; d.y += 30; }
    switch (type) { case 'city': this.cities.push(d); break; case 'route': this.routes.push(d); break; case 'label': this.labels.push(d); break; case 'annotation': this.annotations.push(d); break; case 'symbol': this.symbols.push(d); break; }
    this._pushHistory(); this._sel(d.id, type); this._toast('Duplicado', 'success'); this._updateElementCount(); this.render();
  }

  // ── History ──
  _getState() { return deepClone({ cities: this.cities, routes: this.routes, labels: this.labels, annotations: this.annotations, symbols: this.symbols, boundaries: this.boundaries, legend: this.legend }); }
  _setState(s) { this.cities = s.cities; this.routes = s.routes; this.labels = s.labels; this.annotations = s.annotations; this.symbols = s.symbols || []; this.boundaries = s.boundaries || []; this.legend = s.legend; }
  _pushHistory() {
    this.historyIndex++;
    this.history.length = this.historyIndex;
    this.history.push(this._getState());
    if (this.history.length > this.maxHistory) { this.history.shift(); this.historyIndex--; }
  }
  undo() { if (this.historyIndex <= 0) return; this.historyIndex--; this._setState(deepClone(this.history[this.historyIndex])); this._desel(); this._updateElementCount(); this.render(); }
  redo() { if (this.historyIndex >= this.history.length - 1) return; this.historyIndex++; this._setState(deepClone(this.history[this.historyIndex])); this._desel(); this._updateElementCount(); this.render(); }

  // ── Toolbar ──
  _bindToolbar() {
    document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.currentTool = btn.dataset.tool;
        this.tempRoute = null;
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this._setStatus(({ select: 'Seleccionar', city: 'Ciudad — Clic para colocar', route: 'Ruta — Arrastrá para dibujar línea', label: 'Etiqueta — Clic para colocar', annotation: 'Anotación — Clic para colocar', connection: 'Conexión — Clic para colocar', symbol: 'Símbolo — Clic para colocar', erase: 'Borrar — Clic en un elemento' })[this.currentTool] || '');
      });
    });
  }

  // ── Header buttons ──
  _bindHeaderButtons() {
    const $ = id => document.getElementById(id);
    $('btnLoadBg')?.addEventListener('click', () => $('bgImageInput')?.click());
    $('bgImageInput')?.addEventListener('change', e => this._loadBgImage(e));
    
    $('btnNew')?.addEventListener('click', () => { if (confirm('¿Crear proyecto nuevo?')) { this.cities = []; this.routes = []; this.labels = []; this.annotations = []; this.symbols = []; this.boundaries = []; this.legend = { visible: true, items: [] }; this.camera = { x: 0, y: 0, zoom: 1 }; this.bgImage = null; this.bgImageLoaded = false; this._desel(); this.history = []; this.historyIndex = -1; this._pushHistory(); this._updateElementCount(); this.render(); this._toast('Proyecto nuevo', 'success'); } });
    $('btnSave')?.addEventListener('click', () => { const d = this._getState(); d.camera = deepClone(this.camera); localStorage.setItem('rutaAppProject', JSON.stringify(d)); this._toast('Guardado', 'success'); });
    $('btnLoad')?.addEventListener('click', () => { const raw = localStorage.getItem('rutaAppProject'); if (!raw) { this._toast('No hay proyecto guardado', 'info'); return; } try { const d = JSON.parse(raw); this._setState(d); if (d.camera) this.camera = d.camera; this._desel(); this.history = []; this.historyIndex = -1; this._pushHistory(); this._updateElementCount(); this.render(); this._toast('Cargado', 'success'); } catch { this._toast('Error', 'error'); } });
    $('btnExportPng')?.addEventListener('click', () => this._exportPNG());
    $('btnExportJson')?.addEventListener('click', () => { const d = this._getState(); d.camera = deepClone(this.camera); const b = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }); const a = document.createElement('a'); a.download = 'ruta-proyecto.json'; a.href = URL.createObjectURL(b); a.click(); this._toast('JSON exportado', 'success'); });
    $('btnImportJson')?.addEventListener('click', () => $('importJsonInput')?.click());
    $('importJsonInput')?.addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = ev => { try { const d = JSON.parse(ev.target.result); this._setState(d); if (d.camera) this.camera = d.camera; this._desel(); this.history = []; this.historyIndex = -1; this._pushHistory(); this._updateElementCount(); this.render(); this._toast('Importado', 'success'); } catch { this._toast('Error JSON', 'error'); } }; r.readAsText(f); e.target.value = ''; });
    $('btnEditLegend')?.addEventListener('click', () => this._openLegendModal());
    $('btnUndo')?.addEventListener('click', () => this.undo());
    $('btnRedo')?.addEventListener('click', () => this.redo());
    $('btnCloseLegendModal')?.addEventListener('click', () => this._closeLM());
    $('btnCancelLegend')?.addEventListener('click', () => this._closeLM());
    $('btnSaveLegend')?.addEventListener('click', () => this._saveLegend());
    $('btnAddLegendItem')?.addEventListener('click', () => { this.legend.items.push({ symbol: 'RN', label: 'Nueva referencia', color: '#1a365d', lineStyle: 'solid' }); this._rebuildLE(); });
    $('btnCloseConfirm')?.addEventListener('click', () => { $('confirmModal').style.display = 'none'; });
    $('btnConfirmCancel')?.addEventListener('click', () => { $('confirmModal').style.display = 'none'; });
  }

  _exportPNG() {
    const s1 = this.selectedId, s2 = this.selectedType;
    this.selectedId = null; this.selectedType = null; this.render();
    const a = document.createElement('a'); a.download = 'ruta-mapa.png'; a.href = this.canvas.toDataURL('image/png'); a.click();
    this.selectedId = s1; this.selectedType = s2; this.render();
    this._toast('PNG exportado', 'success');
  }

  _loadBgImage(e) {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = ev => {
      const img = new Image();
      img.onload = () => {
        this.bgImage = img;
        this.bgImageLoaded = true;
        this.render();
        this._toast('Mapa de fondo cargado', 'success');
      };
      img.src = ev.target.result;
    };
    r.readAsDataURL(f);
    e.target.value = '';
  }

  // ── Zoom buttons ──
  _bindZoomButtons() {
    document.getElementById('btnZoomIn')?.addEventListener('click', () => { this.camera.zoom = clamp(this.camera.zoom * 1.2, 0.1, 5); this.render(); });
    document.getElementById('btnZoomOut')?.addEventListener('click', () => { this.camera.zoom = clamp(this.camera.zoom / 1.2, 0.1, 5); this.render(); });
    document.getElementById('btnZoomFit')?.addEventListener('click', () => { this.camera = { x: 0, y: 0, zoom: 1 }; this.render(); });
  }

  // ── Legend modal ──
  _openLegendModal() { const m = document.getElementById('legendModal'); if (m) { m.style.display = 'flex'; document.getElementById('legendVisible').checked = this.legend.visible; this._rebuildLE(); } }
  _closeLM() { const m = document.getElementById('legendModal'); if (m) m.style.display = 'none'; }
  _rebuildLE() {
    const c = document.getElementById('legendEditor'); if (!c) return; c.innerHTML = '';
    this.legend.items.forEach((item, idx) => {
      const d = document.createElement('div'); d.className = 'legend-item';
      d.innerHTML = `<input type="text" value="${(item.symbol||'').replace(/"/g,'&quot;')}" placeholder="Símbolo" data-field="symbol" style="width:60px;flex:none"><input type="text" value="${(item.label||'').replace(/"/g,'&quot;')}" placeholder="Etiqueta" data-field="label"><input type="color" value="${item.color||'#1a365d'}" data-field="color"><select data-field="lineStyle"><option value="solid" ${item.lineStyle==='solid'?'selected':''}>Línea</option><option value="dashed" ${item.lineStyle==='dashed'?'selected':''}>Guiones</option><option value="circle" ${item.lineStyle==='circle'?'selected':''}>Círculo</option></select><button class="legend-delete-btn" data-idx="${idx}">✕</button>`;
      c.appendChild(d);
      d.querySelector('.legend-delete-btn').addEventListener('click', () => { this.legend.items.splice(idx, 1); this._rebuildLE(); });
    });
  }
  _saveLegend() {
    const items = document.querySelectorAll('#legendEditor .legend-item');
    this.legend.items = Array.from(items).map(d => ({ symbol: d.querySelector('[data-field="symbol"]').value, label: d.querySelector('[data-field="label"]').value, color: d.querySelector('[data-field="color"]').value, lineStyle: d.querySelector('[data-field="lineStyle"]').value }));
    this.legend.visible = document.getElementById('legendVisible').checked;
    this._pushHistory(); this._closeLM(); this._toast('Leyenda actualizada', 'success'); this.render();
  }

  // ── Context Menu ──
  _bindContextMenu() { document.addEventListener('click', e => { const cm = document.getElementById('contextMenu'); if (cm && !cm.contains(e.target)) this._hideContextMenu(); }); }
  _showContextMenu(cx, cy, world) {
    const cm = document.getElementById('contextMenu'); if (!cm) return;
    const hit = this._hit(world.x, world.y);
    const eis = cm.querySelectorAll('[data-action="edit"],[data-action="duplicate"],[data-action="delete"]');
    if (hit) {
      this._sel(hit.id, hit.type);
      eis.forEach(e => e.style.display = 'flex');
      document.getElementById('ctxCanvasDivider').style.display = 'none';
      document.getElementById('ctxAddCity').style.display = 'none';
      document.getElementById('ctxAddLabel').style.display = 'none';
    } else {
      eis.forEach(e => e.style.display = 'none');
      cm.querySelector('.context-menu-divider').style.display = 'none';
      document.getElementById('ctxCanvasDivider').style.display = 'block';
      document.getElementById('ctxAddCity').style.display = 'flex';
      document.getElementById('ctxAddLabel').style.display = 'flex';
    }
    cm.style.display = 'block'; cm.style.left = cx + 'px'; cm.style.top = cy + 'px';
    const rect = cm.getBoundingClientRect();
    if (rect.right > window.innerWidth) cm.style.left = (cx - rect.width) + 'px';
    if (rect.bottom > window.innerHeight) cm.style.top = (cy - rect.height) + 'px';
    this._ctxW = world;
    cm.querySelectorAll('.context-menu-item').forEach(item => {
      const ni = item.cloneNode(true); item.parentNode.replaceChild(ni, item);
      ni.addEventListener('click', () => { this._hideContextMenu(); const a = ni.dataset.action; if (a === 'duplicate' && this.selectedId) this._dup(this.selectedId, this.selectedType); else if (a === 'delete' && this.selectedId) this._del(this.selectedId, this.selectedType); else if (a === 'addCityHere') this._toolCity(this._ctxW); else if (a === 'addLabelHere') this._toolLabel(this._ctxW); });
    });
  }
  _hideContextMenu() { const cm = document.getElementById('contextMenu'); if (cm) cm.style.display = 'none'; }

  // ── Keyboard ──
  _bindKeyboard() {
    document.addEventListener('keydown', e => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedId) { this._del(this.selectedId, this.selectedType); e.preventDefault(); }
      if (e.ctrlKey && e.key === 'z') { this.undo(); e.preventDefault(); }
      if (e.ctrlKey && e.key === 'y') { this.redo(); e.preventDefault(); }
      if (e.ctrlKey && e.key === 's') { document.getElementById('btnSave')?.click(); e.preventDefault(); }
      if (e.ctrlKey && e.key === 'e') { this._exportPNG(); e.preventDefault(); }
      if (e.key === 'Escape') { this._desel(); this.tempRoute = null; this._hideContextMenu(); this._closeLM(); }
      if (e.key === '+' || e.key === '=') { this.camera.zoom = clamp(this.camera.zoom * 1.15, 0.1, 5); this.render(); }
      if (e.key === '-') { this.camera.zoom = clamp(this.camera.zoom / 1.15, 0.1, 5); this.render(); }
    });
  }

  // ── Properties Panel ──
  _bindPropertiesPanel() {
    const bind = (id, type, prop, vt) => {
      const el = document.getElementById(id); if (!el) return;
      const ev = (el.type === 'color' || el.type === 'range') ? 'input' : 'change';
      el.addEventListener(ev, () => { if (this.selectedType !== type) return; const o = this._byId(this.selectedId, this.selectedType); if (!o) return; o[prop] = vt === 'n' ? parseFloat(el.value) : el.value; this.render(); });
      el.addEventListener('change', () => { if (this.selectedType === type) this._pushHistory(); });
    };
    const bindCb = (id, type, prop) => {
      const el = document.getElementById(id); if (!el) return;
      el.addEventListener('change', () => { if (this.selectedType !== type) return; const o = this._byId(this.selectedId, this.selectedType); if (!o) return; o[prop] = el.checked; this._pushHistory(); this.render(); });
    };
    bind('cityName','city','name'); bind('cityRadius','city','radius','n'); bind('cityFontSize','city','fontSize','n'); bind('cityColor','city','color'); bindCb('cityIsCapital','city','isCapital');
    bind('routeNumber','route','routeNumber'); bind('routeLineWidth','route','lineWidth','n'); bind('routeLineStyle','route','lineStyle'); bind('routeColor','route','color'); bind('routeArrow','route','arrow');
    bind('labelText','label','text'); bind('labelFontSize','label','fontSize','n'); bind('labelFontWeight','label','fontWeight'); bind('labelType','label','type'); bind('labelColor','label','color'); bind('labelRotation','label','rotation','n');
    bind('annotTitle','annotation','title'); bind('annotDesc','annotation','description'); bind('annotWidth','annotation','width','n'); bind('annotHeight','annotation','height','n'); bind('annotBgColor','annotation','bgColor'); bind('annotBorderColor','annotation','borderColor');
    bind('connText','label','text'); bind('connFontSize','label','fontSize','n'); bind('connTextColor','label','color');
    bind('symbolType','symbol','type'); bind('symbolText','symbol','text'); bind('symbolScale','symbol','scale','n'); bind('symbolColor','symbol','color');
  }

  _hideProps() { ['cityProps','routeProps','labelProps','annotationProps','connectionProps','symbolProps'].forEach(id => { const e = document.getElementById(id); if (e) e.style.display = 'none'; }); }

  _showProps() {
    this._hideProps();
    document.getElementById('noSelection').style.display = 'none';
    const el = this._byId(this.selectedId, this.selectedType); if (!el) { document.getElementById('noSelection').style.display = 'flex'; return; }
    const $ = id => document.getElementById(id);
    switch (this.selectedType) {
      case 'city': $('cityProps').style.display = 'block'; $('cityName').value = el.name; $('cityRadius').value = el.radius; $('cityFontSize').value = el.fontSize; $('cityColor').value = el.color; $('cityIsCapital').checked = el.isCapital; break;
      case 'route': $('routeProps').style.display = 'block'; $('routeNumber').value = el.routeNumber; $('routeLineWidth').value = el.lineWidth; $('routeLineStyle').value = el.lineStyle; $('routeColor').value = el.color; $('routeArrow').value = el.arrow || 'none'; break;
      case 'label':
        if (el.type === 'connection') { $('connectionProps').style.display = 'block'; $('connText').value = el.text; $('connFontSize').value = el.fontSize; $('connTextColor').value = el.color; }
        else { $('labelProps').style.display = 'block'; $('labelText').value = el.text; $('labelFontSize').value = el.fontSize; $('labelFontWeight').value = el.fontWeight; $('labelType').value = el.type; $('labelColor').value = el.color; $('labelRotation').value = el.rotation; }
        break;
      case 'annotation': $('annotationProps').style.display = 'block'; $('annotTitle').value = el.title; $('annotDesc').value = el.description; $('annotWidth').value = el.width; $('annotHeight').value = el.height; $('annotBgColor').value = el.bgColor; $('annotBorderColor').value = el.borderColor; break;
      case 'symbol': $('symbolProps').style.display = 'block'; $('symbolType').value = el.type; $('symbolText').value = el.text || ''; $('symbolScale').value = el.scale; $('symbolColor').value = el.color; break;
    }
  }

  // ── Status / Toast ──
  _setStatus(m) { const e = document.getElementById('statusMessage'); if (e) e.textContent = m; }
  _updateElementCount() { const t = this.cities.length + this.routes.length + this.labels.length + this.annotations.length + this.symbols.length; const e = document.getElementById('elementCount'); if (e) e.textContent = `${t} elementos`; const c = document.getElementById('canvasSize'); if (c) c.textContent = `${this.W||0} × ${this.H||0}`; }
  _toast(msg, type = 'info') { const c = document.getElementById('toastContainer'); if (!c) return; const t = document.createElement('div'); t.className = `toast ${type}`; t.textContent = msg; c.appendChild(t); setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateX(20px)'; t.style.transition = 'all 300ms'; setTimeout(() => t.remove(), 300); }, 2500); }

  // ══════════════════════════════════════════════════════
  //  R E N D E R I N G
  // ══════════════════════════════════════════════════════
  render() {
    const ctx = this.ctx;
    const W = this.W, H = this.H;
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // ── 1. TERRAIN BACKGROUND ──
    this._drawBackground(ctx, W, H);

    // ── 2. GRID (subtle) ──
    this._drawGrid(ctx, W, H);

    ctx.save();
    ctx.translate(this.camera.x, this.camera.y);
    ctx.scale(this.camera.zoom, this.camera.zoom);

    // ── 2.5 MAP IMAGE ──
    if (this.bgImageLoaded && this.bgImage) {
      ctx.globalAlpha = 0.5; // Semi-transparent so you can see the grid
      ctx.drawImage(this.bgImage, 0, 0);
      ctx.globalAlpha = 1.0;
    }

    // ── 3. Province boundaries ──
    this._drawBoundaries(ctx);
    // ── 4. Routes ──
    this._drawRoutes(ctx);
    // ── 5. Route shields ──
    this._drawShields(ctx);
    // ── 6. Connection labels ──
    this._drawConnLabels(ctx);
    // ── 7. Cities ──
    this._drawCities(ctx);
    // ── 8. City names ──
    this._drawCityNames(ctx);
    // ── 9. Symbols ──
    this._drawSymbols(ctx);
    // ── 10. Labels ──
    this._drawLabels(ctx);
    // ── 11. Annotations ──
    this._drawAnnotations(ctx);
    // ── 12. Route preview ──
    if (this.tempRoute) this._drawRoutePreview(ctx);
    // ── 13. Selection ──
    this._drawSelection(ctx);

    ctx.restore();

    // ── 14. Legend (screen-space) ──
    if (this.legend.visible) this._drawLegend(ctx, W, H);

    ctx.restore();
  }

  // ── Terrain-like background ──
  _drawBackground(ctx, W, H) {
    const bg = ctx.createLinearGradient(0, 0, W, 0);
    bg.addColorStop(0, '#c8d6c3');    
    bg.addColorStop(0.15, '#d4dccf'); 
    bg.addColorStop(0.35, '#dce3d8'); 
    bg.addColorStop(0.55, '#e5e8e0'); 
    bg.addColorStop(0.8, '#eaece5');  
    bg.addColorStop(1, '#eff1eb');    
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const vg = ctx.createLinearGradient(0, 0, 0, H);
    vg.addColorStop(0, 'rgba(200,210,220,0.15)');
    vg.addColorStop(0.5, 'rgba(180,190,170,0.05)');
    vg.addColorStop(1, 'rgba(200,200,190,0.12)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalAlpha = 0.06;
    for (let i = 0; i < 15; i++) {
      const x = 20 + i * 18;
      const h = 120 + Math.sin(i * 0.7) * 60;
      ctx.fillStyle = '#5a6b4a';
      ctx.beginPath();
      ctx.moveTo(x, H * 0.6);
      ctx.lineTo(x + 12, H * 0.6 - h);
      ctx.lineTo(x + 24, H * 0.6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  _drawGrid(ctx, W, H) {
    const gs = this.gridSize * this.camera.zoom;
    if (gs < 8) return;
    ctx.fillStyle = 'rgba(0,0,0,0.025)';
    const ox = this.camera.x % gs, oy = this.camera.y % gs;
    for (let x = ox; x < W; x += gs)
      for (let y = oy; y < H; y += gs) { ctx.beginPath(); ctx.arc(x, y, 0.5, 0, Math.PI * 2); ctx.fill(); }
  }

  // ── Province Boundaries ──
  _drawBoundaries(ctx) {
    for (const b of this.boundaries) {
      if (b.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = b.color || '#90a4ae';
      ctx.lineWidth = b.width || 1.5;
      ctx.setLineDash(b.dash || [8, 5]);
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(b.points[0][0], b.points[0][1]);
      for (let i = 1; i < b.points.length; i++) ctx.lineTo(b.points[i][0], b.points[i][1]);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ── Routes ──
  _drawRoutePath(ctx, r) {
    ctx.beginPath(); 
    ctx.moveTo(r.x1, r.y1); 
    ctx.lineTo(r.x2, r.y2); 
    ctx.stroke();
  }

  _drawArrowhead(ctx, x, y, ang, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-12, -6);
    ctx.lineTo(-12, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawRoutes(ctx) {
    for (const r of this.routes) {
      // Shadow/glow
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = r.lineWidth + 3;
      ctx.lineCap = 'round';
      ctx.setLineDash([]);
      this._drawRoutePath(ctx, r);
      ctx.restore();
      // Line
      ctx.save();
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth;
      ctx.lineCap = 'round';
      if (r.lineStyle === 'dashed') ctx.setLineDash([10, 6]);
      else if (r.lineStyle === 'dotted') ctx.setLineDash([3, 3]);
      else ctx.setLineDash([]);
      this._drawRoutePath(ctx, r);
      ctx.restore();

      // Arrowheads
      if (r.arrow && r.arrow !== 'none') {
        const ang = Math.atan2(r.y2 - r.y1, r.x2 - r.x1);
        if (r.arrow === 'end' || r.arrow === 'both') {
          this._drawArrowhead(ctx, r.x2, r.y2, ang, r.color);
        }
        if (r.arrow === 'start' || r.arrow === 'both') {
          this._drawArrowhead(ctx, r.x1, r.y1, ang + Math.PI, r.color);
        }
      }
    }
  }

  // ── Route shields (number badges) ──
  _drawShields(ctx) {
    for (const r of this.routes) {
      if (!r.routeNumber) continue;
      
      const d = dist(r.x1, r.y1, r.x2, r.y2);
      const positions = d > 200 ? [0.35, 0.65] : [0.5];

      for (const p of positions) {
        const mx = r.x1 + (r.x2 - r.x1) * p;
        const my = r.y1 + (r.y2 - r.y1) * p;
        const text = r.routeNumber;

        if (this.icons.shield && this.icons.shield.complete && this.icons.shield.naturalWidth > 0) {
          const scl = 12; // Base size for route shields
          this._drawTintedIcon(ctx, this.icons.shield, mx, my, scl*2, scl*2.2, r.color || '#1a365d');
          
          ctx.fillStyle = '#ffffff';
          let fs = scl * 0.8;
          ctx.font = `bold ${fs}px Inter, sans-serif`;
          let tw = ctx.measureText(text).width;
          if (tw > scl * 1.6) {
            fs = fs * (scl * 1.6 / tw);
            ctx.font = `bold ${fs}px Inter, sans-serif`;
          }
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, mx, my - scl*0.15); // Shift up slightly from the tip
        } else {
          // Fallback to vector
          const fs = 11;
          ctx.font = `bold ${fs}px Inter, sans-serif`;
          const tw = ctx.measureText(text).width;
          const pw = tw + 16, ph = fs + 10;
          const px = mx - pw / 2, py = my - ph / 2;

          ctx.save();
          ctx.shadowColor = 'rgba(0,0,0,0.25)';
          ctx.shadowBlur = 4;
          ctx.shadowOffsetY = 1;
          ctx.fillStyle = r.color || '#1a365d';
          this._rr(ctx, px, py, pw, ph, 4);
          ctx.fill();
          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = 'rgba(255,255,255,0.3)';
          ctx.lineWidth = 1;
          this._rr(ctx, px, py, pw, ph, 4);
          ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, mx, my);
          ctx.restore();
        }
      }
    }
  }

  // ── Connection labels ──
  _drawConnLabels(ctx) {
    for (const l of this.labels) {
      if (l.type !== 'connection') continue;
      ctx.save();
      const fs = l.fontSize || 10;
      ctx.font = `bold ${fs}px Inter, sans-serif`;
      const tw = ctx.measureText(l.text).width;
      const pw = tw + 14, ph = fs + 10;
      const px = l.x - pw / 2, py = l.y - ph / 2;

      // Background
      ctx.shadowColor = 'rgba(0,0,0,0.15)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = '#f0f4f8';
      this._rr(ctx, px, py, pw, ph, 4);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#1a365d';
      ctx.lineWidth = 1;
      this._rr(ctx, px, py, pw, ph, 4);
      ctx.stroke();

      ctx.fillStyle = '#1a365d';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(l.text, l.x, l.y);
      ctx.restore();
    }
  }

  // ── Cities ──
  _drawCities(ctx) {
    for (const c of this.cities) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.2)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 2;

      ctx.beginPath();
      ctx.arc(c.x, c.y, c.radius, 0, Math.PI * 2);
      ctx.fillStyle = c.isCapital ? '#1a365d' : c.color;
      ctx.fill();

      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(c.x, c.y, c.radius + 3, 0, Math.PI * 2);
      ctx.strokeStyle = c.isCapital ? '#1a365d' : 'rgba(26,54,93,0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.restore();
    }
  }

  // ── City names ──
  _drawCityNames(ctx) {
    for (const c of this.cities) {
      ctx.save();
      const fs = c.fontSize || 13;
      ctx.font = `bold ${fs}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const nm = c.name.toUpperCase();
      const tw = ctx.measureText(nm).width;
      const bgX = c.x - tw / 2 - 4;
      const bgY = c.y + c.radius + 6;

      // Background
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      this._rr(ctx, bgX, bgY - 2, tw + 8, fs + 6, 3);
      ctx.fill();

      // Text
      ctx.fillStyle = '#1a365d';
      ctx.fillText(nm, c.x, bgY);
      ctx.restore();
    }
  }

  // ── Labels ──
  _drawLabels(ctx) {
    for (const l of this.labels) {
      if (l.type === 'connection') continue;
      ctx.save();
      ctx.translate(l.x, l.y);
      if (l.rotation) ctx.rotate(l.rotation * Math.PI / 180);
      const fs = l.fontSize || 16;
      ctx.font = `${l.fontWeight || 'normal'} ${fs}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (l.type === 'direction') {
        ctx.fillStyle = l.color || '#37474f';
        ctx.globalAlpha = 0.7;
        ctx.fillText(l.text, 0, 0);
        ctx.strokeStyle = l.color || '#37474f';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(0, fs * 0.7);
        ctx.lineTo(0, fs * 0.7 + 12);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (l.type === 'province') {
        ctx.fillStyle = l.color || '#546e7a';
        ctx.globalAlpha = 0.35;
        ctx.letterSpacing = '3px';
        ctx.fillText(l.text, 0, 0);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = l.color || '#546e7a';
        ctx.fillText(l.text, 0, 0);
      }
      ctx.restore();
    }
  }

  // ── Annotations ──
  _drawAnnotations(ctx) {
    for (const a of this.annotations) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.15)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;

      ctx.fillStyle = a.bgColor || '#ffffff';
      this._rr(ctx, a.x, a.y, a.width, a.height, 6);
      ctx.fill();
      ctx.shadowColor = 'transparent';

      ctx.fillStyle = a.borderColor || '#1a365d';
      this._rr(ctx, a.x, a.y, 5, a.height, 6);
      ctx.fill();
      ctx.fillRect(a.x + 3, a.y, 3, a.height);

      ctx.strokeStyle = a.borderColor || '#1a365d';
      ctx.lineWidth = 1.5;
      this._rr(ctx, a.x, a.y, a.width, a.height, 6);
      ctx.stroke();

      ctx.fillStyle = a.borderColor || '#1a365d';
      ctx.font = 'bold 14px Inter, sans-serif';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(a.title, a.x + 14, a.y + 10);

      ctx.fillStyle = a.textColor || '#1a365d';
      ctx.font = '11px Inter, sans-serif';
      ctx.globalAlpha = 0.8;
      const lines = this._wrap(ctx, a.description || '', a.width - 24);
      let ty = a.y + 30;
      for (const line of lines) { if (ty > a.y + a.height - 10) break; ctx.fillText(line, a.x + 14, ty); ty += 15; }
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  // ── Symbols ──
  _drawTintedIcon(ctx, img, cx, cy, w, h, color) {
    if (!img.complete || img.naturalWidth === 0) return;
    ctx.save();
    ctx.translate(cx, cy);
    const oc = document.createElement('canvas');
    oc.width = w; oc.height = h;
    const octx = oc.getContext('2d');
    octx.drawImage(img, 0, 0, w, h);
    octx.globalCompositeOperation = 'source-in';
    octx.fillStyle = color;
    octx.fillRect(0, 0, w, h);
    ctx.drawImage(oc, -w/2, -h/2, w, h);
    ctx.restore();
  }

  _drawSymbols(ctx) {
    for (const s of this.symbols) {
      ctx.save();
      const scl = s.scale || 20;
      const color = s.color || '#1a365d';

      switch(s.type) {
        case 'shield':
          this._drawTintedIcon(ctx, this.icons.shield, s.x, s.y, scl*2, scl*2.2, color);
          if (s.text) {
            ctx.fillStyle = '#ffffff'; // White text inside colored shield
            let fs = scl * 0.8;
            ctx.font = `bold ${fs}px Inter, sans-serif`;
            let tw = ctx.measureText(s.text).width;
            if (tw > scl * 1.6) {
               fs = fs * (scl * 1.6 / tw); // Scale down font if text is too wide
               ctx.font = `bold ${fs}px Inter, sans-serif`;
            }
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            // Shift Y offset up to center within the bulbous part of the shield, avoiding the tip
            ctx.fillText(s.text, s.x, s.y - scl*0.15);
          }
          break;
        case 'port':
          ctx.translate(s.x, s.y);
          ctx.strokeStyle = color;
          ctx.lineWidth = scl * 0.15;
          ctx.beginPath(); ctx.arc(0, scl*0.2, scl*0.5, 0, Math.PI); ctx.stroke(); 
          ctx.beginPath(); ctx.moveTo(0, -scl*0.6); ctx.lineTo(0, scl*0.6); ctx.stroke(); 
          ctx.beginPath(); ctx.moveTo(-scl*0.4, -scl*0.2); ctx.lineTo(scl*0.4, -scl*0.2); ctx.stroke(); 
          ctx.beginPath(); ctx.arc(0, -scl*0.8, scl*0.2, 0, Math.PI*2); ctx.stroke(); 
          break;
        case 'airport':
          this._drawTintedIcon(ctx, this.icons.airport, s.x, s.y, scl*2, scl*2, color);
          break;
        case 'north':
          this._drawTintedIcon(ctx, this.icons.north, s.x, s.y, scl*2.5, scl*2.5, color);
          break;
      }
      ctx.restore();
    }
  }

  _drawRoutePreview(ctx) {
    ctx.save(); 
    ctx.strokeStyle = 'rgba(59,130,246,0.8)'; 
    ctx.lineWidth = 4; 
    ctx.setLineDash([6, 4]);
    ctx.beginPath(); 
    ctx.moveTo(this.tempRoute.x1, this.tempRoute.y1);
    ctx.lineTo(this.tempRoute.x2, this.tempRoute.y2);
    ctx.stroke(); 
    ctx.restore();
  }

  _drawSelection(ctx) {
    const el = this._byId(this.selectedId, this.selectedType); if (!el) return;
    ctx.save(); ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
    switch (this.selectedType) {
      case 'city': ctx.beginPath(); ctx.arc(el.x, el.y, el.radius + 8, 0, Math.PI * 2); ctx.stroke(); break;
      case 'route': ctx.lineWidth = el.lineWidth + 6; ctx.beginPath(); ctx.moveTo(el.x1, el.y1); ctx.lineTo(el.x2, el.y2); ctx.stroke(); break;
      case 'label': { ctx.font = `${el.fontWeight||'normal'} ${el.fontSize||16}px Inter, sans-serif`; const tw = ctx.measureText(el.text).width, th = (el.fontSize||16)*1.4; ctx.save(); ctx.translate(el.x,el.y); if(el.rotation) ctx.rotate(el.rotation*Math.PI/180); ctx.strokeRect(-tw/2-5,-th/2-2,tw+10,th+4); ctx.restore(); break; }
      case 'annotation': this._rr(ctx, el.x-3, el.y-3, el.width+6, el.height+6, 8); ctx.stroke(); break;
      case 'symbol': this._rr(ctx, el.x-el.scale-5, el.y-el.scale-5, el.scale*2+10, el.scale*2+10, 4); ctx.stroke(); break;
    }
    ctx.restore();
  }

  // ── Legend ──
  _drawLegend(ctx, W, H) {
    const items = this.legend.items; if (items.length === 0) return;
    const pad = 14, lineH = 22;
    const lx = 16, legendW = 240;
    const legendH = items.length * lineH + 42;
    const ly = H - legendH - 16;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.12)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    this._rr(ctx, lx, ly, legendW, legendH, 6); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#b0bec5'; ctx.lineWidth = 1;
    this._rr(ctx, lx, ly, legendW, legendH, 6); ctx.stroke();

    ctx.fillStyle = '#1a365d'; ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('REFERENCIAS', lx + pad, ly + 16);
    ctx.strokeStyle = '#e0e0e0'; ctx.beginPath();
    ctx.moveTo(lx + 10, ly + 28); ctx.lineTo(lx + legendW - 10, ly + 28); ctx.stroke();

    let iy = ly + 42;
    for (const item of items) {
      const sx = lx + pad;
      if (item.lineStyle === 'circle') {
        ctx.beginPath(); ctx.arc(sx + 10, iy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = item.color; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.8; ctx.stroke();
      } else {
        ctx.strokeStyle = item.color; ctx.lineWidth = item.lineStyle === 'dashed' ? 2 : 3;
        if (item.lineStyle === 'dashed') ctx.setLineDash([6, 4]); else ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(sx, iy); ctx.lineTo(sx + 24, iy); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = '#37474f'; ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const txt = item.symbol ? `${item.symbol} — ${item.label}` : item.label;
      ctx.fillText(txt, sx + 32, iy);
      iy += lineH;
    }
    ctx.restore();
  }

  // ── Utils ──
  _rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x+r,y); ctx.lineTo(x+w-r,y); ctx.quadraticCurveTo(x+w,y,x+w,y+r); ctx.lineTo(x+w,y+h-r); ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h); ctx.lineTo(x+r,y+h); ctx.quadraticCurveTo(x,y+h,x,y+h-r); ctx.lineTo(x,y+r); ctx.quadraticCurveTo(x,y,x+r,y); ctx.closePath(); }
  _wrap(ctx, text, mw) { if (!text) return []; const w = text.split(' '), l = []; let ln = ''; for (const wd of w) { const t = ln ? ln + ' ' + wd : wd; if (ctx.measureText(t).width > mw && ln) { l.push(ln); ln = wd; } else ln = t; } if (ln) l.push(ln); return l; }

  // ══════════════════════════════════════════════════════
  //  D E M O   D A T A
  // ══════════════════════════════════════════════════════
  _loadDemoData() {
    const sanJuan      = { id: uid(), x: 200,  y: 280, name: 'San Juan',       fontSize: 12, color: '#1a365d', radius: 10, isCapital: false };
    const villaMercedes= { id: uid(), x: 460,  y: 340, name: 'Villa Mercedes', fontSize: 11, color: '#1a365d', radius: 8,  isCapital: false };
    const cordoba      = { id: uid(), x: 680,  y: 250, name: 'Córdoba',        fontSize: 12, color: '#1a365d', radius: 10, isCapital: false };
    const buenosAires  = { id: uid(), x: 920,  y: 310, name: 'Buenos Aires',   fontSize: 13, color: '#1a365d', radius: 12, isCapital: true  };

    this.cities = [sanJuan, villaMercedes, cordoba, buenosAires];

    // Ahora las rutas son libres, usamos las coordenadas de las ciudades solo de referencia
    this.routes = [
      { id: uid(), x1: sanJuan.x, y1: sanJuan.y, x2: villaMercedes.x, y2: villaMercedes.y, routeNumber: '20', color: '#1a365d', lineWidth: 6, lineStyle: 'solid', arrow: 'none' },
      { id: uid(), x1: villaMercedes.x, y1: villaMercedes.y, x2: cordoba.x, y2: cordoba.y, routeNumber: '20', color: '#1a365d', lineWidth: 6, lineStyle: 'solid', arrow: 'none' },
      { id: uid(), x1: cordoba.x, y1: cordoba.y, x2: buenosAires.x, y2: buenosAires.y, routeNumber: '20', color: '#1a365d', lineWidth: 6, lineStyle: 'solid', arrow: 'none' },
    ];

    this.boundaries = [
      { id: uid(), points: [[350, 40], [380, 200], [360, 400], [340, 520]], color: '#90a4ae', width: 1.5, dash: [8, 5] },
      { id: uid(), points: [[560, 40], [540, 200], [530, 350], [550, 520]], color: '#90a4ae', width: 1.5, dash: [8, 5] },
      { id: uid(), points: [[790, 40], [780, 250], [800, 400], [790, 520]], color: '#90a4ae', width: 1.5, dash: [8, 5] },
    ];

    this.labels = [
      { id: uid(), x: 180,  y: 150, text: 'SAN JUAN',     fontSize: 22, fontWeight: 'bold', color: '#607d8b', rotation: 0, type: 'province' },
      { id: uid(), x: 450,  y: 230, text: 'SAN LUIS',      fontSize: 22, fontWeight: 'bold', color: '#607d8b', rotation: 0, type: 'province' },
      { id: uid(), x: 660,  y: 150, text: 'CÓRDOBA',       fontSize: 22, fontWeight: 'bold', color: '#607d8b', rotation: 0, type: 'province' },
      { id: uid(), x: 860,  y: 180, text: 'BUENOS AIRES',  fontSize: 20, fontWeight: 'bold', color: '#607d8b', rotation: 0, type: 'province' },

      { id: uid(), x: 100,  y: 400, text: 'A MENDOZA Y CHILE',        fontSize: 11, fontWeight: 'bold', color: '#546e7a', rotation: 0, type: 'direction' },
      { id: uid(), x: 320,  y: 60,  text: 'A LA RIOJA Y CATAMARCA',   fontSize: 11, fontWeight: 'bold', color: '#546e7a', rotation: 0, type: 'direction' },
      { id: uid(), x: 860,  y: 60,  text: 'A SANTA FE Y ENTRE RÍOS',  fontSize: 11, fontWeight: 'bold', color: '#546e7a', rotation: 0, type: 'direction' },
      { id: uid(), x: 930,  y: 100, text: 'RN 3',                      fontSize: 10, fontWeight: 'bold', color: '#546e7a', rotation: 0, type: 'direction' },
      { id: uid(), x: 600,  y: 470, text: 'A LA PAMPA',               fontSize: 11, fontWeight: 'bold', color: '#546e7a', rotation: 0, type: 'direction' },

      { id: uid(), x: 250,  y: 350, text: 'CONEXIÓN CON RN 40',  fontSize: 9,  fontWeight: 'bold', color: '#1a365d', rotation: 0, type: 'connection' },
      { id: uid(), x: 500,  y: 400, text: 'CONEXIÓN CON RN 7',   fontSize: 9,  fontWeight: 'bold', color: '#1a365d', rotation: 0, type: 'connection' },
      { id: uid(), x: 750,  y: 310, text: 'CONEXIÓN CON RN 9',   fontSize: 9,  fontWeight: 'bold', color: '#1a365d', rotation: 0, type: 'connection' },
    ];

    this.annotations = [
      { id: uid(), x: 20, y: 20, width: 260, height: 75, title: 'RUTA NACIONAL 20', description: 'CONEXIÓN ESTRATÉGICA REGIONAL', bgColor: '#ffffff', borderColor: '#1a365d', textColor: '#1a365d' },
      { id: uid(), x: 420, y: 130, width: 220, height: 65, title: 'RN 20', description: 'EJE ESTRATÉGICO DE CONEXIÓN', bgColor: '#ffffff', borderColor: '#1a365d', textColor: '#1a365d' },
      { id: uid(), x: 20, y: 110, width: 230, height: 80, title: '', description: 'La Ruta Nacional 20 conecta San Juan con San Luis, Córdoba y Buenos Aires.', bgColor: '#f8fafc', borderColor: '#1a365d', textColor: '#37474f' },
    ];

    this.symbols = [
      { id: uid(), x: 950, y: 280, type: 'port', text: '', color: '#1a365d', scale: 16 },
      { id: uid(), x: 650, y: 230, type: 'airport', text: '', color: '#1a365d', scale: 14 }
    ];

    this.legend = {
      visible: true,
      items: [
        { symbol: 'RN 20', label: 'Traza principal',            color: '#1a365d', lineStyle: 'solid' },
        { symbol: '',       label: 'Rutas nacionales principales', color: '#78909c', lineStyle: 'solid' },
        { symbol: '',       label: 'Límites provinciales',       color: '#90a4ae', lineStyle: 'dashed' },
        { symbol: '',       label: 'Ciudades principales',       color: '#1a365d', lineStyle: 'circle' },
      ]
    };

    this.camera = { x: 0, y: 0, zoom: 1 };
  }
}

document.addEventListener('DOMContentLoaded', () => { window.app = new RouteApp(); });
