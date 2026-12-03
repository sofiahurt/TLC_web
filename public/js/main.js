// Row selection
document.addEventListener('click', function(e) {
  const row = e.target.closest('tr[data-id]');
  // [data-local-browse]: sub-browses embebidos dentro de otro formulario (ej.
  // Domicilios dentro de Clientes) manejan su propia selección/edición y no
  // deben pisar window._selectedRow/_selectedId del browse principal de la página.
  if (!row || e.target.closest('[data-local-browse]')) return;
  const table = row.closest('table');
  table.querySelectorAll('tr.selected').forEach(r => r.classList.remove('selected'));
  row.classList.add('selected');
  const id = row.dataset.id;
  // Track selected ID only for main browse tables, not lookup modals
  if (!e.target.closest('.modal-lookup')) window._selectedId = id;
  document.querySelectorAll('[data-requires-selection]').forEach(btn => btn.disabled = false);
  document.querySelectorAll('[data-selected-id]').forEach(el => el.value = id);
  // store all row data for edit
  window._selectedRow = {};
  row.querySelectorAll('td[data-field]').forEach(td => {
    window._selectedRow[td.dataset.field] = td.dataset.value ?? td.textContent.trim();
  });
});

// Double-click to edit
document.addEventListener('dblclick', function(e) {
  const row = e.target.closest('tr[data-id]');
  if (!row || e.target.closest('.modal-lookup, [data-local-browse]')) return;
  if (typeof openEdit === 'function') openEdit();
});

// Sidebar toggle (mobile)
const toggleBtn = document.getElementById('sidebarToggle');
if (toggleBtn) {
  toggleBtn.addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('show');
  });
}

// Sidebar accordion
(function () {
  const groups = document.querySelectorAll('.sidebar-group');

  // Restore saved state; always expand group that contains the active link
  groups.forEach(group => {
    const key = 'tlc_sidebar_' + group.dataset.group;
    const saved = localStorage.getItem(key);
    const hasActive = !!group.querySelector('.sidebar-link.active');
    if (hasActive || saved === '1') group.classList.add('open');
  });

  // Toggle on header click
  groups.forEach(group => {
    const toggle = group.querySelector('.sidebar-toggle');
    if (!toggle) return;
    toggle.addEventListener('click', () => {
      group.classList.toggle('open');
      localStorage.setItem(
        'tlc_sidebar_' + group.dataset.group,
        group.classList.contains('open') ? '1' : '0'
      );
    });
  });
})();

// Search debounce helper
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// Descarga genérica (via fetch+Blob) con barra de progreso indeterminada --
// usada por los formularios de /reportes. El archivo se arma en el servidor
// y se transmite en streaming (sin Content-Length previo), así que no hay un
// % real que mostrar: se usa una barra indeterminada + deshabilitar el botón,
// para que quede claro que sí está trabajando en vez de parecer que no pasó
// nada al hacer clic.
async function descargarReporte({ url, params, btnId, progresoId, errorId, nombrePorDefecto }) {
  const errorEl = document.getElementById(errorId);
  errorEl.classList.add('d-none');
  const btn = document.getElementById(btnId);
  btn.disabled = true;
  document.getElementById(progresoId).classList.remove('d-none');
  try {
    const resp = await fetch(url + '?' + params.toString());
    if (!resp.ok) {
      let msg = 'No se pudo generar el reporte.';
      try { const d = await resp.json(); if (d.error) msg = d.error; } catch (_) {}
      errorEl.textContent = msg; errorEl.classList.remove('d-none');
      return;
    }
    const blob = await resp.blob();
    const cd = resp.headers.get('content-disposition') || '';
    const match = cd.match(/filename="?([^"]+)"?/);
    const nombreArchivo = match ? match[1] : nombrePorDefecto;
    const urlBlob = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = urlBlob; a.download = nombreArchivo; document.body.appendChild(a); a.click();
    a.remove(); window.URL.revokeObjectURL(urlBlob);
  } catch (e) {
    errorEl.textContent = 'Error de conexión al generar el reporte.'; errorEl.classList.remove('d-none');
  } finally {
    btn.disabled = false;
    document.getElementById(progresoId).classList.add('d-none');
  }
}

// Botón "X" dentro de un campo de búsqueda: aparece cuando hay texto, lo borra y dispara 'input' para refrescar el browse
function agregarBotonLimpiar(input) {
  if (!input || input.dataset.conLimpiar) return;
  input.dataset.conLimpiar = '1';
  const wrap = document.createElement('div');
  wrap.className = 'position-relative';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  input.style.paddingRight = '1.75rem';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-limpiar-busqueda';
  btn.title = 'Borrar búsqueda';
  btn.setAttribute('aria-label', 'Borrar búsqueda');
  btn.innerHTML = '<i class="bi bi-x-lg"></i>';
  wrap.appendChild(btn);
  const sync = () => { btn.style.display = input.value ? '' : 'none'; };
  btn.addEventListener('click', () => {
    input.value = '';
    sync();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
  input.addEventListener('input', sync);
  sync();
}

// Generic browse search
function initBrowse(options) {
  const { searchInput, searchColumn, tableBody, paginationEl, infoEl, pageSize = 20, fetchUrl, onLoad, defaultSort = '', defaultDir = 'asc' } = options;
  let currentPage = 1;
  let currentSort = defaultSort;
  let currentDir = defaultDir;

  function load() {
    const q = searchInput ? searchInput.value : '';
    const col = searchColumn ? searchColumn.value : '';
    // fetchUrl puede ser un string fijo o una función () => string (para
    // módulos con filtro dinámico, ej. pestañas NC/ND en Notas de Crédito).
    const base = typeof fetchUrl === 'function' ? fetchUrl() : fetchUrl;
    const sep = base.includes('?') ? '&' : '?';
    const url = `${base}${sep}page=${currentPage}&q=${encodeURIComponent(q)}&col=${encodeURIComponent(col)}&sort=${currentSort}&dir=${currentDir}`;
    fetch(url)
      .then(r => r.json())
      .then(data => {
        const prevId = window._selectedId || null;
        tableBody.innerHTML = data.rows;
        if (infoEl) infoEl.textContent = `Página ${data.page} de ${data.totalPages} — ${data.total} registros`;
        if (paginationEl) {
          paginationEl.querySelector('[data-action=prev]').disabled = data.page <= 1;
          paginationEl.querySelector('[data-action=next]').disabled = data.page >= data.totalPages;
        }
        // Restore row highlight if the selected row is still visible on this page
        const restoredRow = prevId ? tableBody.querySelector(`tr[data-id="${prevId}"]`) : null;
        if (restoredRow) {
          restoredRow.classList.add('selected');
          window._selectedRow = {};
          restoredRow.querySelectorAll('td[data-field]').forEach(td => {
            window._selectedRow[td.dataset.field] = td.dataset.value ?? td.textContent.trim();
          });
        } else {
          window._selectedRow = null;
          window._selectedId = null;
          document.querySelectorAll('[data-requires-selection]').forEach(b => b.disabled = true);
        }
        if (onLoad) onLoad(tableBody);
      });
  }

  function goToPage(n) { currentPage = n; load(); }

  agregarBotonLimpiar(searchInput);
  if (searchInput) searchInput.addEventListener('input', debounce(() => { currentPage = 1; load(); }, 300));

  if (paginationEl) {
    paginationEl.querySelector('[data-action=prev]').addEventListener('click', () => { if (currentPage > 1) { currentPage--; load(); } });
    paginationEl.querySelector('[data-action=next]').addEventListener('click', () => { currentPage++; load(); });
  }

  document.querySelectorAll('th[data-sort]').forEach(th => {
    th.style.cursor = 'pointer';
    th.addEventListener('click', () => {
      if (currentSort === th.dataset.sort) currentDir = currentDir === 'asc' ? 'desc' : 'asc';
      else { currentSort = th.dataset.sort; currentDir = 'asc'; }
      document.querySelectorAll('th[data-sort]').forEach(h => h.querySelector('.sort-icon') && (h.querySelector('.sort-icon').textContent = ''));
      const icon = th.querySelector('.sort-icon');
      if (icon) icon.textContent = currentDir === 'asc' ? ' ▲' : ' ▼';
      currentPage = 1; load();
    });
  });

  load();
  return { load, goToPage, getSort: () => ({ sort: currentSort, dir: currentDir }) };
}

// Lookup helper
function openLookup(modalId, onSelect) {
  const modal = new bootstrap.Modal(document.getElementById(modalId));
  modal.show();
  document.getElementById(modalId).addEventListener('click', function handler(e) {
    const row = e.target.closest('tr[data-id]');
    if (!row) return;
    onSelect(row);
    modal.hide();
    document.getElementById(modalId).removeEventListener('click', handler);
  }, { once: false });
}

// Aviso de timbres disponibles al abrir cualquier ventana de timbrado o de
// cancelación fiscal (el bloqueo real lo hace el servidor).
const MODALES_TIMBRE = ['timbraModal', 'timbraFacModal', 'timbraNCModal', 'timbraPagoModal',
  'cancelarCPModal', 'cancelarFacModal', 'cancelarNCModal', 'cancelarPagoModal'];
document.addEventListener('show.bs.modal', function (e) {
  const modal = e.target;
  if (!MODALES_TIMBRE.includes(modal.id)) return;
  let caja = modal.querySelector('.aviso-timbres');
  if (!caja) {
    caja = document.createElement('div');
    modal.querySelector('.modal-header').after(caja);
  }
  caja.className = 'aviso-timbres d-none';
  fetch('/cfdi/timbres-estado').then(r => r.json()).then(d => {
    if (!d.mensaje) return;
    caja.className = `aviso-timbres alert ${d.bloqueado ? 'alert-danger' : 'alert-warning'} rounded-0 mb-0 py-2`;
    caja.textContent = d.mensaje;
  }).catch(() => {});
});
