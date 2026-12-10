const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../config/db');
const { browseQuery } = require('../config/browse');
const { requierePermiso } = require('../middleware/permisos');
const catalogos = require('../config/catalogos-camiones');

const trim = v => (v == null ? '' : String(v).trim());
const TIPOS = ['Tracto', 'Remolque'];

router.get('/', (req, res) => res.render('camiones', { usuario: req.session.usuario, modulo: 'camiones' }));

router.get('/data', async (req, res) => {
  try {
    const data = await browseQuery({
      table: 'Empresa2.Camiones',
      columns: ['ID_CAMION','TIPO','MARCA','PLACA','OPERADOR','DESCRIPCION'],
      searchableCols: ['ID_CAMION','MARCA','PLACA','TIPO','OPERADOR','DESCRIPCION'],
      req
    });
    const rows = data.rows.map(r =>
      `<tr data-id="${(r.ID_CAMION||'').trim()}">
        <td data-field="ID_CAMION" data-value="${(r.ID_CAMION||'').trim()}">${(r.ID_CAMION||'').trim()}</td>
        <td data-field="MARCA" data-value="${(r.MARCA||'').trim()}">${(r.MARCA||'').trim()}</td>
        <td data-field="PLACA" data-value="${(r.PLACA||'').trim()}">${(r.PLACA||'').trim()}</td>
        <td data-field="TIPO" data-value="${(r.TIPO||'').trim()}">${(r.TIPO||'').trim()}</td>
        <td data-field="OPERADOR" data-value="${(r.OPERADOR||'').trim()}">${(r.OPERADOR||'').trim()}</td>
        <td data-field="DESCRIPCION" data-value="${(r.DESCRIPCION||'').trim()}">${(r.DESCRIPCION||'').trim()}</td>
      </tr>`).join('');
    res.json({ rows, page: data.page, totalPages: data.totalPages, total: data.total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Configuraciones vehiculares: catálogo SAT más las que ya tienen los camiones
// (claves capturadas antes que no estén en la lista; se aceptan para no
// bloquear la edición de esos camiones).
async function configuraciones(pool) {
  const mapa = new Map(catalogos.config);
  const r = await pool.request().query(`SELECT DISTINCT RTRIM(CONFIGVEHICULAR) AS c FROM Empresa2.Camiones WHERE ISNULL(RTRIM(CONFIGVEHICULAR),'')<>''`);
  r.recordset.forEach(x => { if (!mapa.has(x.c)) mapa.set(x.c, '(usada en camiones; no está en el catálogo del sistema)'); });
  return mapa;
}

// Búsqueda en un catálogo en memoria: ?q= (contiene) o ?exacto=1&q= (clave exacta)
function buscarEnMapa(mapa, req) {
  const q = trim(req.query.q).toUpperCase();
  const page = Math.max(1, parseInt(req.query.page) || 1);
  let filas = [...mapa].map(([clave, descripcion]) => ({ clave, descripcion }));
  if (req.query.exacto === '1') filas = filas.filter(f => f.clave.toUpperCase() === q);
  else if (q) filas = filas.filter(f => f.clave.toUpperCase().includes(q) || f.descripcion.toUpperCase().includes(q));
  const totalPages = Math.max(1, Math.ceil(filas.length / 10));
  return { rows: filas.slice((page - 1) * 10, page * 10), total: filas.length, totalPages, page };
}

router.get('/lookup/subtipo', (req, res) => res.json(buscarEnMapa(catalogos.subtipo, req)));
router.get('/lookup/permiso', (req, res) => res.json(buscarEnMapa(catalogos.permiso, req)));
router.get('/lookup/config', async (req, res) => {
  try { res.json(buscarEnMapa(await configuraciones(await getPool()), req)); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// Cajas: remolques dados de alta en la propia tabla Camiones.
router.get('/lookup/cajas', async (req, res) => {
  try {
    const q = trim(req.query.q);
    const exacto = req.query.exacto === '1';
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    const where = exacto ? `WHERE ID_CAMION=@q`
      : `WHERE RTRIM(TIPO)='Remolque'` + (q ? ` AND (ID_CAMION LIKE @like OR PLACA LIKE @like OR DESCRIPCION LIKE @like)` : '');
    const pedido = () => pool.request().input('q', sql.VarChar(10), q).input('like', sql.VarChar(20), `%${q}%`);
    const total = (await pedido().query(`SELECT COUNT(*) AS n FROM Empresa2.Camiones ${where}`)).recordset[0].n;
    const r = await pedido().query(`SELECT RTRIM(ID_CAMION) AS clave, RTRIM(ISNULL(DESCRIPCION,'')) + CASE WHEN ISNULL(RTRIM(PLACA),'')<>'' THEN ' — Placa ' + RTRIM(PLACA) ELSE '' END AS descripcion
      FROM Empresa2.Camiones ${where} ORDER BY ID_CAMION OFFSET ${(page - 1) * 10} ROWS FETCH NEXT 10 ROWS ONLY`);
    res.json({ rows: r.recordset, total, totalPages: Math.max(1, Math.ceil(total / 10)), page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/operadores', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    // ?id= : número de operador tecleado a mano
    const porId = /^\d{1,9}$/.test(trim(req.query.id));
    const where = porId ? `WHERE ID_OPERADOR=@id` : q ? `WHERE OPERADOR LIKE @q` : `WHERE STATUS IS NULL OR STATUS <> 'BAJA'`;
    const pedido = () => pool.request().input('q', `%${q}%`).input('id', sql.Int, porId ? Number(req.query.id) : 0);
    const count = await pedido().query(`SELECT COUNT(*) AS total FROM Empresa2.Operadores ${where}`);
    const total = count.recordset[0].total;
    const offset = (page - 1) * 10;
    const result = await pedido()
      .query(`SELECT ID_OPERADOR,OPERADOR,RFC FROM Empresa2.Operadores ${where} ORDER BY OPERADOR OFFSET ${offset} ROWS FETCH NEXT 10 ROWS ONLY`);
    res.json({ rows: result.recordset, total, totalPages: Math.ceil(total/10) || 1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Registro completo para editar (el browse solo trae algunas columnas).
router.get('/registro/:id', async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request().input('id', sql.VarChar(10), trim(req.params.id))
      .query(`SELECT * FROM Empresa2.Camiones WHERE ID_CAMION=@id`);
    const cam = r.recordset[0];
    if (!cam) return res.status(404).json({ error: 'El camión ya no existe.' });
    for (const k of Object.keys(cam)) if (typeof cam[k] === 'string') cam[k] = cam[k].trim();
    cam.DESC_CONFIG = (await configuraciones(pool)).get(cam.CONFIGVEHICULAR) || '';
    res.json(cam);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

function numero(valor, etiqueta, maximo, errores) {
  const s = trim(valor);
  if (!s) return null;
  const n = Number(s);
  if (isNaN(n) || n < 0 || n > maximo) { errores.push(`${etiqueta} debe estar entre 0 y ${maximo}.`); return null; }
  return Math.round(n * 100) / 100;
}

// NOCAJA2 y SUBTIPOREM no se capturan en la forma: no se tocan al actualizar.
router.post('/guardar', requierePermiso('camiones.editar'), async (req, res) => {
  const b = req.body;
  const alta = b._mode === 'add';
  const id = trim(b.ID_CAMION).toUpperCase();
  const tipo = TIPOS.includes(trim(b.TIPO)) ? trim(b.TIPO) : null;
  const errores = [];
  if (!id) errores.push('El ECO es requerido.');
  if (id.length > 10) errores.push('El ECO admite máximo 10 caracteres.');
  if (!tipo) errores.push('El tipo debe ser Tracto o Remolque.');

  const cSubtipo = trim(b.C_SUBTIPO).toUpperCase();
  const config = trim(b.CONFIGVEHICULAR).toUpperCase();
  const permSct = trim(b.PERMSCT).toUpperCase();
  const noCaja = tipo === 'Remolque' ? '' : trim(b.NOCAJA).toUpperCase();
  const idOpe = trim(b.ID_OPERADOR);
  if (cSubtipo && !catalogos.subtipo.has(cSubtipo)) errores.push(`El subtipo de remolque "${cSubtipo}" no existe en el catálogo del SAT.`);
  if (permSct && !catalogos.permiso.has(permSct)) errores.push(`El permiso SCT "${permSct}" no existe en el catálogo del SAT.`);
  if (idOpe && !/^\d{1,9}$/.test(idOpe)) errores.push('El número de operador no es válido.');
  const rend = numero(b.RENDIMIENTO, 'Rendimiento', 999.99, errores);
  const pagoKm = numero(b.PAGOKILOMETRO, 'Pago por kilómetro', 99999.99, errores);
  const pagoViaje = numero(b.PAGOVIAJE, 'Pago por viaje', 99999.99, errores);
  const peso = numero(b.PESOBRUTOVEHICULAR, 'Peso bruto', 99999.99, errores);

  try {
    const pool = await getPool();
    if (config && !(await configuraciones(pool)).has(config)) errores.push(`La configuración vehicular "${config}" no existe en el catálogo del SAT.`);

    let nombreOpe = '';
    if (idOpe && /^\d{1,9}$/.test(idOpe)) {
      const o = (await pool.request().input('id', sql.Int, Number(idOpe)).query(`SELECT OPERADOR FROM Empresa2.Operadores WHERE ID_OPERADOR=@id`)).recordset[0];
      if (!o) errores.push(`El operador ${idOpe} no existe.`);
      else nombreOpe = trim(o.OPERADOR);
    }
    if (noCaja) {
      if (noCaja === id) errores.push('La caja no puede ser el mismo camión.');
      else if (!(await pool.request().input('id', sql.VarChar(10), noCaja).query(`SELECT 1 AS x FROM Empresa2.Camiones WHERE ID_CAMION=@id`)).recordset[0]) {
        errores.push(`La caja "${noCaja}" no está dada de alta en Camiones.`);
      }
    }
    if (alta && id && (await pool.request().input('id', sql.VarChar(10), id).query(`SELECT 1 AS x FROM Empresa2.Camiones WHERE ID_CAMION=@id`)).recordset[0]) {
      errores.push(`Ya existe un camión con el ECO "${id}".`);
    }
    if (errores.length) return res.status(400).json({ error: errores.join(' ') });

    const r = pool.request()
      .input('id', sql.Char(10), id)
      .input('tipo', sql.Char(20), tipo)
      .input('csubtipo', sql.Char(7), cSubtipo)
      .input('subtipo', sql.Char(100), cSubtipo ? catalogos.subtipo.get(cSubtipo) : '')
      .input('marca', sql.Char(20), trim(b.MARCA))
      .input('placa', sql.Char(8), trim(b.PLACA).toUpperCase())
      .input('anio', sql.Char(10), trim(b.ANIOMODELO))
      .input('nomaseg', sql.Char(100), trim(b.NOMASEG))
      .input('poliza', sql.Char(40), trim(b.NUMPOLIZA))
      .input('desc', sql.Char(40), trim(b.DESCRIPCION))
      .input('idope', sql.Int, idOpe ? Number(idOpe) : null)
      .input('ope', sql.Char(45), nombreOpe)
      .input('nocaja', sql.Char(8), noCaja)
      .input('rend', sql.Decimal(5,2), rend)
      .input('pagokm', sql.Decimal(7,2), pagoKm)
      .input('pagovj', sql.Decimal(7,2), pagoViaje)
      .input('renta', sql.TinyInt, b.FLAGRENTA ? 1 : 0)
      .input('config', sql.Char(10), config)
      .input('permsct', sql.Char(10), permSct)
      .input('npermsct', sql.Char(50), trim(b.NUMPERMISOSCT))
      .input('peso', sql.Decimal(7,2), peso);
    if (alta) {
      await r.query(`INSERT INTO Empresa2.Camiones(ID_CAMION,TIPO,C_SUBTIPO,SUBTIPO,MARCA,PLACA,ANIOMODELO,NOMASEG,NUMPOLIZA,DESCRIPCION,ID_OPERADOR,OPERADOR,NOCAJA,RENDIMIENTO,PAGOKILOMETRO,PAGOVIAJE,FLAGRENTA,CONFIGVEHICULAR,PERMSCT,NUMPERMISOSCT,PESOBRUTOVEHICULAR)
        VALUES(@id,@tipo,@csubtipo,@subtipo,@marca,@placa,@anio,@nomaseg,@poliza,@desc,@idope,@ope,@nocaja,@rend,@pagokm,@pagovj,@renta,@config,@permsct,@npermsct,@peso)`);
    } else {
      const u = await r.query(`UPDATE Empresa2.Camiones SET TIPO=@tipo,C_SUBTIPO=@csubtipo,SUBTIPO=@subtipo,MARCA=@marca,PLACA=@placa,ANIOMODELO=@anio,NOMASEG=@nomaseg,NUMPOLIZA=@poliza,DESCRIPCION=@desc,ID_OPERADOR=@idope,OPERADOR=@ope,NOCAJA=@nocaja,RENDIMIENTO=@rend,PAGOKILOMETRO=@pagokm,PAGOVIAJE=@pagovj,FLAGRENTA=@renta,CONFIGVEHICULAR=@config,PERMSCT=@permsct,NUMPERMISOSCT=@npermsct,PESOBRUTOVEHICULAR=@peso WHERE ID_CAMION=@id`);
      if (!u.rowsAffected[0]) return res.status(404).json({ error: 'El camión ya no existe.' });
    }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/eliminar', requierePermiso('camiones.editar'), async (req, res) => {
  try {
    const pool = await getPool();
    await pool.request().input('id', sql.Char(10), req.body.ID_CAMION)
      .query(`DELETE FROM Empresa2.Camiones WHERE ID_CAMION=@id`);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
