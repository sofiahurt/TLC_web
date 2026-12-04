// Control de Sistema: todo este router va detrás de requireSuper (app.js).
const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../config/db');
const { browseQuery } = require('../config/browse');
const { construirWorkbookReporte } = require('./reportes');

const trim = v => (v == null ? '' : String(v).trim());
const esc = v => trim(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fecha = v => (v ? new Date(v).toISOString().slice(0, 10) : '');
const entero = v => (/^\d{1,7}$/.test(trim(v)) ? Number(trim(v)) : null);
const celda = (campo, valor, html) => `<td data-field="${campo}" data-value="${esc(valor)}">${html === undefined ? esc(valor) : html}</td>`;

router.get('/timbres', (req, res) => res.render('timbres', { usuario: req.session.usuario, modulo: 'timbres' }));

router.get('/timbres/data', async (req, res) => {
  try {
    const columnas = ['ID_TIMBRES', 'FECHA', 'NOTIMBRES', 'TIMBRESUTIL', 'TIMBRESDISP', 'AVISOTIMBRES', 'FECHAVIGENCIA', 'VIGENTE'];
    const conteo = '(SELECT COUNT(*) FROM Empresa2.ParamTimbreDeta d WHERE d.Id_Timbres=ParamTimbre.ID_TIMBRES) AS REGISTROS';
    const data = await browseQuery({ table: 'Empresa2.ParamTimbre', columns: [...columnas, conteo], searchableCols: [...columnas, 'REGISTROS'], req });
    const rows = data.rows.map(r => {
      const bajo = r.VIGENTE && Number(r.TIMBRESDISP) <= Number(r.AVISOTIMBRES || 0);
      return `<tr data-id="${r.ID_TIMBRES}">
        ${celda('ID_TIMBRES', r.ID_TIMBRES)}
        ${celda('FECHA', fecha(r.FECHA))}
        ${celda('NOTIMBRES', r.NOTIMBRES)}
        ${celda('TIMBRESUTIL', r.TIMBRESUTIL)}
        ${celda('REGISTROS', r.REGISTROS, Number(r.REGISTROS) !== Number(r.TIMBRESUTIL || 0) ? `<span class="badge bg-danger" title="No cuadra con Utilizados">${r.REGISTROS}</span>` : undefined)}
        ${celda('TIMBRESDISP', r.TIMBRESDISP, bajo ? `<span class="badge bg-warning text-dark">${r.TIMBRESDISP}</span>` : undefined)}
        ${celda('AVISOTIMBRES', r.AVISOTIMBRES)}
        ${celda('FECHAVIGENCIA', fecha(r.FECHAVIGENCIA))}
        ${celda('VIGENTE', r.VIGENTE || 0, r.VIGENTE ? '<span class="badge bg-success">Vigente</span>' : '')}
      </tr>`;
    }).join('');
    res.json({ rows, page: data.page, totalPages: data.totalPages, total: data.total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Detalle (solo lectura): bitácora que escribe el sistema al timbrar.
router.get('/timbres/:id/detalle', async (req, res) => {
  const id = entero(req.params.id);
  if (id === null) return res.status(400).json({ error: 'Lote no válido.' });
  const q = trim(req.query.q);
  const where = `WHERE Id_Timbres=@id` + (q ? ` AND (Tipo LIKE @q OR Serie LIKE @q OR Id_FacVen LIKE @q OR UUID LIKE @q OR DesError LIKE @q)` : '');
  try {
    const pool = await getPool();
    const pedido = () => {
      const r = pool.request().input('id', sql.Decimal(7), id);
      if (q) r.input('q', sql.VarChar(260), `%${q}%`);
      return r;
    };
    const total = (await pedido().query(`SELECT COUNT(*) AS n FROM Empresa2.ParamTimbreDeta ${where}`)).recordset[0].n;
    const totalPages = Math.max(1, Math.ceil(total / 20));
    const page = Math.min(Math.max(1, parseInt(req.query.page) || 1), totalPages);
    const r = await pedido().query(`SELECT Id_NoTimbre, Tipo, Serie, Id_FacVen, UUID, CodigoError, DesError
      FROM Empresa2.ParamTimbreDeta ${where} ORDER BY Id_NoTimbre DESC
      OFFSET ${(page - 1) * 20} ROWS FETCH NEXT 20 ROWS ONLY`);
    const rows = r.recordset.map(d => `<tr><td>${d.Id_NoTimbre}</td><td>${esc(d.Tipo)}</td><td>${esc(d.Serie)}</td><td>${esc(d.Id_FacVen)}</td><td class="small">${esc(d.UUID)}</td><td>${esc(d.CodigoError)}</td><td>${esc(d.DesError)}</td></tr>`).join('');
    res.json({ rows, page, totalPages, total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Alta/edición del lote. TIMBRESUTIL no se captura: lo lleva el timbrado.
router.post('/timbres/guardar', async (req, res) => {
  const b = req.body;
  const alta = b._mode === 'add';
  const id = entero(b.ID_TIMBRES);
  const numero = entero(b.NOTIMBRES);
  const aviso = entero(b.AVISOTIMBRES || '0');
  const vigente = b.VIGENTE ? 1 : 0;
  if (!alta && id === null) return res.status(400).json({ error: 'Falta el lote a editar.' });
  if (!numero) return res.status(400).json({ error: 'El número de timbres es requerido.' });
  if (aviso === null || aviso > 99999) return res.status(400).json({ error: 'El aviso no es válido.' });
  if (!trim(b.FECHA)) return res.status(400).json({ error: 'La fecha es requerida.' });

  let tx;
  try {
    const pool = await getPool();
    tx = new sql.Transaction(pool);
    await tx.begin();
    const pedido = () => new sql.Request(tx);

    let idLote = id;
    if (alta) {
      idLote = (await pedido().query(`SELECT ISNULL(MAX(ID_TIMBRES),0)+1 AS next FROM Empresa2.ParamTimbre WITH (UPDLOCK, HOLDLOCK)`)).recordset[0].next;
    }
    // Solo puede haber un lote vigente.
    if (vigente) {
      await pedido().input('id', sql.Decimal(7), idLote)
        .query(`UPDATE Empresa2.ParamTimbre SET VIGENTE=0 WHERE ID_TIMBRES<>@id AND VIGENTE=1`);
    }
    const r = await pedido()
      .input('id', sql.Decimal(7), idLote)
      .input('fecha', sql.VarChar(10), trim(b.FECHA))
      .input('numero', sql.Decimal(7), numero)
      .input('aviso', sql.Decimal(5), aviso)
      .input('vigencia', sql.VarChar(10), trim(b.FECHAVIGENCIA) || null)
      .input('vigente', sql.TinyInt, vigente)
      .query(alta
        ? `INSERT INTO Empresa2.ParamTimbre(ID_TIMBRES, FECHA, NOTIMBRES, TIMBRESUTIL, AVISOTIMBRES, ULTIMAFACTIM, FECHAVIGENCIA, VIGENTE)
           VALUES(@id, @fecha, @numero, 0, @aviso, 0, @vigencia, @vigente)`
        : `UPDATE Empresa2.ParamTimbre SET FECHA=@fecha, NOTIMBRES=@numero,
             AVISOTIMBRES=@aviso, FECHAVIGENCIA=@vigencia, VIGENTE=@vigente
           WHERE ID_TIMBRES=@id AND ISNULL(TIMBRESUTIL,0)<=@numero`);
    if (!r.rowsAffected[0]) {
      throw Object.assign(new Error('No se guardó: el número de timbres no puede ser menor que los ya utilizados.'), { status: 400 });
    }
    await tx.commit();
    res.json({ ok: true, id: idLote });
  } catch (err) {
    if (tx) await tx.rollback().catch(() => {});
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Eliminar: solo lotes sin detalle.
router.post('/timbres/eliminar', async (req, res) => {
  const id = entero(req.body.ID_TIMBRES);
  if (id === null) return res.status(400).json({ error: 'Lote no válido.' });
  try {
    const pool = await getPool();
    const r = await pool.request().input('id', sql.Decimal(7), id).query(`
      DELETE FROM Empresa2.ParamTimbre WHERE ID_TIMBRES=@id
        AND NOT EXISTS (SELECT 1 FROM Empresa2.ParamTimbreDeta WITH (UPDLOCK, HOLDLOCK) WHERE Id_Timbres=@id)`);
    if (!r.rowsAffected[0]) return res.status(400).json({ error: 'No se puede eliminar: el lote tiene timbres registrados en el detalle.' });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Reporte de timbres: uno o varios lotes (periodos), totales y detalle ──

const SQL_LOTES = `SELECT p.ID_TIMBRES, CONVERT(varchar(10), p.FECHA, 103) AS FECHA,
    CONVERT(varchar(10), p.FECHAVIGENCIA, 103) AS FECHAVIGENCIA, p.NOTIMBRES, ISNULL(p.TIMBRESUTIL,0) AS TIMBRESUTIL,
    (SELECT COUNT(*) FROM Empresa2.ParamTimbreDeta d WHERE d.Id_Timbres=p.ID_TIMBRES) AS REGISTROS,
    p.TIMBRESDISP, p.AVISOTIMBRES, CASE WHEN p.VIGENTE=1 THEN 'Vigente' ELSE 'Cerrado' END AS ESTADO
  FROM Empresa2.ParamTimbre p`;

const COLUMNAS_LOTES = [
  { header: 'Lote',        campo: 'ID_TIMBRES',    tipo: 'texto',  ancho: 10 },
  { header: 'Fecha',       campo: 'FECHA',         tipo: 'fecha' },
  { header: 'Vigencia',    campo: 'FECHAVIGENCIA', tipo: 'fecha' },
  { header: 'No. Timbres', campo: 'NOTIMBRES',     tipo: 'entero' },
  { header: 'Utilizados',  campo: 'TIMBRESUTIL',   tipo: 'entero' },
  { header: 'En Detalle',  campo: 'REGISTROS',     tipo: 'entero' },
  { header: 'Disponibles', campo: 'TIMBRESDISP',   tipo: 'entero' },
  { header: 'Aviso',       campo: 'AVISOTIMBRES',  tipo: 'entero' },
  { header: 'Estado',      campo: 'ESTADO',        tipo: 'texto' },
];
const COLUMNAS_DETALLE = [
  { header: 'Lote',        campo: 'Id_Timbres',  tipo: 'texto', ancho: 10 },
  { header: 'No.',         campo: 'Id_NoTimbre', tipo: 'entero', ancho: 10 },
  { header: 'Tipo',        campo: 'Tipo',        tipo: 'texto', ancho: 18 },
  { header: 'Serie',       campo: 'Serie',       tipo: 'texto', ancho: 12 },
  { header: 'Documento',   campo: 'Id_FacVen',   tipo: 'texto' },
  { header: 'UUID',        campo: 'UUID',        tipo: 'texto', ancho: 40 },
  { header: 'Código Error', campo: 'CodigoError', tipo: 'texto' },
  { header: 'Error',       campo: 'DesError',    tipo: 'texto', ancho: 30 },
];

// ids = "1,2,15"
async function datosReporte(query) {
  const ids = [...new Set(trim(query.ids).split(',').map(entero).filter(v => v !== null))].slice(0, 500);
  if (!ids.length) throw Object.assign(new Error('Selecciona al menos un lote.'), { status: 400 });
  const pool = await getPool();
  const pedido = () => {
    const r = pool.request();
    ids.forEach((id, i) => r.input('id' + i, sql.Decimal(7), id));
    return r;
  };
  const lista = ids.map((_, i) => '@id' + i).join(',');
  const lotes = (await pedido().query(`${SQL_LOTES} WHERE p.ID_TIMBRES IN (${lista}) ORDER BY p.ID_TIMBRES`)).recordset;
  const detalle = query.detalle === '1'
    ? (await pedido().query(`SELECT Id_Timbres, Id_NoTimbre, Tipo, Serie, Id_FacVen, UUID, CodigoError, DesError
        FROM Empresa2.ParamTimbreDeta WHERE Id_Timbres IN (${lista}) ORDER BY Id_Timbres, Id_NoTimbre`)).recordset
    : null;
  return { lotes, detalle };
}

router.get('/timbres/reporte', (req, res) => res.render('timbres-reporte', { usuario: req.session.usuario, modulo: 'timbres-reporte' }));

router.get('/timbres/reporte/lotes', async (req, res) => {
  try {
    const pool = await getPool();
    res.json({ lotes: (await pool.request().query(`${SQL_LOTES} ORDER BY p.ID_TIMBRES DESC`)).recordset });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/timbres/reporte/data', async (req, res) => {
  try { res.json(await datosReporte(req.query)); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.get('/timbres/reporte/excel', async (req, res) => {
  try {
    const { lotes, detalle } = await datosReporte(req.query);
    const subtitulo = `Lotes: ${lotes.map(l => l.ID_TIMBRES).join(', ')}`;
    const workbook = construirWorkbookReporte({
      nombreHoja: 'Totales', titulo: 'Reporte de Timbres', subtitulo, columnas: COLUMNAS_LOTES, filas: lotes,
      columnasTotales: ['No. Timbres', 'Utilizados', 'En Detalle', 'Disponibles'],
    });
    if (detalle) {
      construirWorkbookReporte({ workbook, nombreHoja: 'Detalle', titulo: 'Detalle de Timbres', subtitulo, columnas: COLUMNAS_DETALLE, filas: detalle });
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Timbres_${new Date().toLocaleDateString('en-CA')}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) { res.status(err.status || 500).send(err.message); }
});

module.exports = router;
