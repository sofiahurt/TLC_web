const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../config/db');
const { getSatDb } = require('../config/sat-db');
const { requierePermiso } = require('../middleware/permisos');
const { badgeStatus } = require('../services/status-badge');
const bloqueos = require('../services/bloqueos');

const SEARCH_COLS = new Set(['CartaPorte','NombreComunCli','Status','DesFlete','RealizoPedido']);
// El driver mssql trabaja en UTC: toISOString() del servidor (hora de México) da el día/hora
// equivocados por la tarde-noche. Estos helpers usan la hora local del servidor y la guardan
// "tal cual" (los componentes UTC del Date son la hora de pared), como la lee el timbrado.
const p2 = n => String(n).padStart(2, '0');
const fechaLocalISO = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const ahoraComoHoraLocal = () => { const d = new Date(); return new Date(Date.UTC(1900, 0, 1, d.getHours(), d.getMinutes(), d.getSeconds())); };
const hhmmUTC = v => v ? `${p2(new Date(v).getUTCHours())}:${p2(new Date(v).getUTCMinutes())}` : '';

const SORT_COLS   = new Set(['CartaPorte','FechaPedido','FehcaCarga','NombreComunCli','DesFlete','Status','RealizoPedido']);

router.get('/', (req, res) => res.render('cartaporte', { usuario: req.session.usuario, modulo: 'cartaporte' }));

// ── BROWSE ──────────────────────────────────────────────────────────────────
router.get('/data', async (req, res) => {
  try {
    const pool   = await getPool();
    const page   = Math.max(1, parseInt(req.query.page) || 1);
    const q      = (req.query.q || '').trim();
    const col    = req.query.col || '';
    const sort    = SORT_COLS.has(req.query.sort) ? req.query.sort : 'CartaPorte';
    const dir     = req.query.dir === 'asc' ? 'ASC' : 'DESC';
    const orderBy = `${sort} ${dir}`;
    const serie  = req.session.central;
    const anio   = req.session.anio;

    let where = 'WHERE Serie = @serie AND (YEAR(FechaPedido) = @anio OR FechaPedido IS NULL)';
    const r = pool.request().input('serie', sql.VarChar(3), serie).input('anio', sql.Int, parseInt(anio));
    if (q && SEARCH_COLS.has(col)) {
      where += ` AND ${col} LIKE @q COLLATE Modern_Spanish_CI_AS`;
      r.input('q', `%${q}%`);
    }

    const cr = pool.request().input('serie', sql.VarChar(3), serie).input('anio', sql.Int, parseInt(anio));
    if (q && SEARCH_COLS.has(col)) cr.input('q', `%${q}%`);
    const cntRes = await cr.query(`SELECT COUNT(*) AS total FROM Empresa2.CartaPorte ${where}`);
    const total = cntRes.recordset[0].total;
    const totalPages = Math.max(1, Math.ceil(total / 20));
    const safePage   = Math.min(page, totalPages);
    const offset     = (safePage - 1) * 20;

    const dr = pool.request().input('serie', sql.VarChar(3), serie).input('anio', sql.Int, parseInt(anio));
    if (q && SEARCH_COLS.has(col)) dr.input('q', `%${q}%`);
    const dataRes = await dr.query(
      `SELECT Serie,CartaPorte,Id_Pedido,FechaPedido,FehcaCarga,NombreComunCli,DesFlete,Status,RealizoPedido,UUID
       FROM Empresa2.CartaPorte ${where}
       ORDER BY ${orderBy}
       OFFSET ${offset} ROWS FETCH NEXT 20 ROWS ONLY`
    );

    const fmt = v => v ? (v instanceof Date ? v.toISOString().slice(0,10) : String(v).trim()) : '';
    const fmtDate = v => { if (!v) return ''; const iso = v instanceof Date ? v.toISOString().slice(0,10) : String(v).trim().slice(0,10); return iso.length >= 10 ? `${iso.slice(8,10)}/${iso.slice(5,7)}/${iso.slice(0,4)}` : iso; };
    const rows = dataRes.recordset.map(r => {
      const timbrada = !!fmt(r.UUID);
      const statusUp = fmt(r.Status).toUpperCase();
      const canceladaConAcuse = (statusUp === 'CANCELADO' || statusUp === 'CANCELAD0') && !!fmt(r.UUID);
      const qs = `serie=${encodeURIComponent(fmt(r.Serie))}&cartaporte=${encodeURIComponent(fmt(r.CartaPorte))}`;
      return `<tr data-id="${fmt(r.CartaPorte)}">
        <td data-field="Serie"         data-value="${fmt(r.Serie)}">${fmt(r.Serie)}</td>
        <td data-field="CartaPorte"    data-value="${fmt(r.CartaPorte)}">${fmt(r.CartaPorte)}</td>
        <td data-field="FechaPedido"   data-value="${fmt(r.FechaPedido)}">${fmtDate(r.FechaPedido)}</td>
        <td data-field="FehcaCarga"    data-value="${fmt(r.FehcaCarga)}">${fmtDate(r.FehcaCarga)}</td>
        <td data-field="NombreComunCli" data-value="${fmt(r.NombreComunCli)}">${fmt(r.NombreComunCli)}</td>
        <td data-field="DesFlete"      data-value="${fmt(r.DesFlete)}">${fmt(r.DesFlete)}</td>
        <td data-field="Status"        data-value="${fmt(r.Status)}">${badgeStatus(r.Status)}</td>
        <td data-field="RealizoPedido" data-value="${fmt(r.RealizoPedido)}">${fmt(r.RealizoPedido)}</td>
        <td class="text-center">${timbrada
          ? `<a href="/cfdi/xml?${qs}" class="btn btn-sm btn-primary py-0 px-1" title="Descargar XML" onclick="event.stopPropagation()"><i class="bi bi-file-earmark-code"></i></a>`
          : `<button class="btn btn-sm btn-outline-secondary py-0 px-1" disabled title="Solo disponible una vez timbrada"><i class="bi bi-file-earmark-code"></i></button>`}</td>
        <td class="text-center"><a href="/cfdi/pdf?${qs}" target="_blank" class="btn btn-sm btn-success py-0 px-1" title="Ver/descargar PDF" onclick="event.stopPropagation()"><i class="bi bi-file-earmark-pdf"></i></a></td>
        <td class="text-center">${canceladaConAcuse
          ? `<a href="/cfdi/acuse-cartaporte?${qs}" target="_blank" class="btn btn-sm btn-danger py-0 px-1" title="Ver/descargar Acuse de Cancelación" onclick="event.stopPropagation()"><i class="bi bi-file-earmark-x"></i></a>`
          : `<button class="btn btn-sm btn-outline-secondary py-0 px-1" disabled title="Solo disponible si se canceló ante el SAT"><i class="bi bi-file-earmark-x"></i></button>`}</td>
        <td data-field="Id_Pedido"     data-value="${r.Id_Pedido||''}" style="display:none"></td>
        <td data-field="UUID"          data-value="${fmt(r.UUID)}" style="display:none"></td>
      </tr>`;
    }).join('');
    res.json({ rows, page: safePage, totalPages, total });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── SCROLL TARGET al cargar la pantalla ───────────────────────────────────────
router.get('/scroll-target', async (req, res) => {
  try {
    const pool  = await getPool();
    const serie = req.session.central;
    const anio  = req.session.anio;

    // Primer registro lleno (mayor folio con Status no vacío)
    const refRes = await pool.request()
      .input('serie', sql.VarChar(3), serie)
      .input('anio',  sql.Int, parseInt(anio))
      .query(`SELECT TOP 1 LTRIM(RTRIM(CartaPorte)) AS CartaPorte
              FROM Empresa2.CartaPorte
              WHERE Serie = @serie AND (YEAR(FechaPedido) = @anio OR FechaPedido IS NULL)
                AND Status IS NOT NULL AND LTRIM(RTRIM(Status)) <> ''
              ORDER BY CartaPorte DESC`);

    if (!refRes.recordset[0]) return res.json({ found: false });
    const refCP = refRes.recordset[0].CartaPorte;

    // Registro inmediatamente arriba (folio mayor siguiente = primer vacío sobre el lleno)
    const aboveRes = await pool.request()
      .input('serie', sql.VarChar(3), serie)
      .input('anio',  sql.Int, parseInt(anio))
      .input('refCP', sql.VarChar(30), refCP)
      .query(`SELECT TOP 1 LTRIM(RTRIM(CartaPorte)) AS CartaPorte
              FROM Empresa2.CartaPorte
              WHERE Serie = @serie AND (YEAR(FechaPedido) = @anio OR FechaPedido IS NULL)
                AND LTRIM(RTRIM(CartaPorte)) > @refCP
              ORDER BY CartaPorte ASC`);

    const targetCP = aboveRes.recordset[0]
      ? aboveRes.recordset[0].CartaPorte
      : refCP;

    // Página donde cae el destino en sort CartaPorte DESC
    const cntRes = await pool.request()
      .input('serie',    sql.VarChar(3), serie)
      .input('anio',     sql.Int, parseInt(anio))
      .input('targetCP', sql.VarChar(30), targetCP)
      .query(`SELECT COUNT(*) AS cnt FROM Empresa2.CartaPorte
              WHERE Serie = @serie AND (YEAR(FechaPedido) = @anio OR FechaPedido IS NULL)
                AND LTRIM(RTRIM(CartaPorte)) > @targetCP`);

    const position = cntRes.recordset[0].cnt + 1;
    const page = Math.ceil(position / 20);

    res.json({ found: true, CartaPorte: targetCP, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── SIGUIENTE CAPTURADA: salta a la siguiente Carta Porte con Status (llena), saltando las vacías ──
// cp = folio de referencia; dir = sentido de la lista (desc: folios menores; asc: mayores).
router.get('/next-filled', async (req, res) => {
  try {
    const pool  = await getPool();
    const serie = req.session.central;
    const anio  = parseInt(req.session.anio);
    const ref   = (req.query.cp || '').trim();
    const asc   = req.query.dir === 'asc';
    const base  = `Serie = @serie AND (YEAR(FechaPedido) = @anio OR FechaPedido IS NULL)`;
    const mk = () => pool.request().input('serie', sql.VarChar(3), serie).input('anio', sql.Int, anio).input('ref', sql.VarChar(30), ref);
    const sig = await mk().query(`SELECT TOP 1 LTRIM(RTRIM(CartaPorte)) AS CartaPorte FROM Empresa2.CartaPorte
      WHERE ${base} AND Status IS NOT NULL AND LTRIM(RTRIM(Status)) <> '' AND LTRIM(RTRIM(CartaPorte)) ${asc ? '>' : '<'} @ref
      ORDER BY CartaPorte ${asc ? 'ASC' : 'DESC'}`);
    if (!sig.recordset[0]) return res.json({ found: false });
    const target = sig.recordset[0].CartaPorte;
    const cnt = await mk().input('t', sql.VarChar(30), target).query(`SELECT COUNT(*) AS cnt FROM Empresa2.CartaPorte
      WHERE ${base} AND LTRIM(RTRIM(CartaPorte)) ${asc ? '<' : '>'} @t`);
    res.json({ found: true, CartaPorte: target, page: Math.ceil((cnt.recordset[0].cnt + 1) / 20) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── SINGLE RECORD (for edit load) ────────────────────────────────────────────
router.get('/get', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request()
      .input('serie', sql.VarChar(3), req.query.serie)
      .input('cp', sql.VarChar(30), req.query.cartaporte)
      .query(`SELECT cp.*, cam.DESCRIPCION AS CamionDescripcion, cam.PLACA AS CamionPlaca
              FROM Empresa2.CartaPorte cp
              LEFT JOIN Empresa2.Camiones cam ON cam.ID_CAMION = cp.Id_Camion
              WHERE cp.Serie=@serie AND cp.CartaPorte=@cp`);
    if (!result.recordset[0]) return res.status(404).json({ error: 'No encontrado' });
    const r = result.recordset[0];
    const fmt = v => v instanceof Date ? v.toISOString().slice(0,10) : (v == null ? '' : String(v).trim());
    const fmtDT = v => { if (!v) return ''; const d = new Date(v); return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; };
    // Registros legados guardaron solo Id_Camion sin la descripción/placa; se completa desde el catálogo.
    const noCamion = fmt(r.NoCamion) || fmt(r.CamionDescripcion);
    const noPlacas = fmt(r.NoPlacas) || fmt(r.CamionPlaca);
    res.json({
      Serie: fmt(r.Serie), CartaPorte: fmt(r.CartaPorte), Id_Pedido: r.Id_Pedido||'',
      FechaPedido: fmt(r.FechaPedido), HoraPedido: hhmmUTC(r.HoraPedido), HoraServidor: hhmmUTC(ahoraComoHoraLocal()), FechaServidor: fechaLocalISO(), FehcaCarga: fmt(r.FehcaCarga),
      HoraCarga: fmtDT(r.HoraCarga), FechaDesCarta: fmt(r.FechaDesCarta),
      HorarioDesCarta: fmtDT(r.HorarioDesCarta),
      Id_Cliente: r.Id_Cliente||'', NombreComunCli: fmt(r.NombreComunCli),
      Id_ClienteEnt: r.Id_ClienteEnt||'', ClienteEnt: fmt(r.ClienteEnt),
      Id_ClienteCarga: r.Id_ClienteCarga||'', ClienteCarga: fmt(r.ClienteCarga),
      NoPedidoCliente: fmt(r.NoPedidoCliente), NoRainde: fmt(r.NoRainde), CP_Rela: fmt(r.CP_Rela),
      Id_Tarifa: r.Id_Tarifa||'', DesFlete: fmt(r.DesFlete),
      Id_Camion: fmt(r.Id_Camion), NoCamion: noCamion, NoPlacas: noPlacas,
      NoCaja: fmt(r.NoCaja), NoCaja2: fmt(r.NoCaja2),
      Id_Operador: r.Id_Operador||'', Operador: fmt(r.Operador),
      Id_DomCarga: r.Id_DomCarga||'', DomCarga: fmt(r.DomCarga),
      Id_DomDescarga1: r.Id_DomDescarga1||'', DomDescarga: fmt(r.DomDescarga),
      CostoFlete: r.CostoFlete||0, CostoManiobras: r.CostoManiobras||0,
      CostoRenta: r.CostoRenta||0, CostoAutopistas: r.CostoAutopistas||0,
      CostoDobOpe: r.CostoDobOpe||0, CostoDisel: r.CostoDisel||0,
      NoParadas: r.NoParadas||0, CostoParada: r.CostoParada||0,
      CostosOtros: r.CostosOtros||0, DesOtrosCostos: fmt(r.DesOtrosCostos),
      CargoExtraTrans: r.CargoExtraTrans||0, Kilometros: r.Kilometros||0,
      KilometrosTar: r.KilometrosTar||0, RetenKilo: r.RetenKilo||0,
      c_Moneda: fmt(r.c_Moneda), TipoCambio: r.TipoCambio||0,
      FlagCobMan: r.FlagCobMan||0, FlagCobDem: r.FlagCobDem||0,
      FlagCobAuto: r.FlagCobAuto||0, FlagCobDO: r.FlagCobDO||0,
      FlagConDis: r.FlagConDis||0, FlagCobParada: r.FlagCobParada||0,
      FlagCobOtros: r.FlagCobOtros||0, FlagCobCE: r.FlagCobCE||0,
      FlagIVA: r.FlagIVA||0, FlagRet: r.FlagRet||0,
      SubTotalMX: r.SubTotalMX||0, PorIVAMX: r.PorIVAMX||16,
      IVAMX: r.IVAMX||0, RetenMX: r.RetenMX||0, TOTALMX: r.TOTALMX||0,
      SubTotalUSD: r.SubTotalUSD||0, PorIVAUSD: r.PorIVAUSD||16,
      IVAUSD: r.IVAUSD||0, RetenUSD: r.RetenUSD||0, TOTALUSD: r.TOTALUSD||0,
      CostoPrestamo: r.CostoPrestamo||0, CostoTalacha: r.CostoTalacha||0,
      CostoCompllanta: r.CostoCompllanta||0, CostoDiesel: r.CostoDiesel||0,
      CostoCasetas: r.CostoCasetas||0, CostoComidas: r.CostoComidas||0,
      CostoManiobrasExt: r.CostoManiobrasExt||0, CostoBascula: r.CostoBascula||0,
      CostoPension: r.CostoPension||0, CostoRefacciones: r.CostoRefacciones||0,
      CostoOtros: r.CostoOtros||0,
      Status: fmt(r.Status), Observaciones: fmt(r.Observaciones),
      Booking: fmt(r.Booking) || fmt(r.NoPedidoCliente), Contenedor: fmt(r.Contenedor),
      RealizoPedido: fmt(r.RealizoPedido), MotCamPrecio: fmt(r.MotCamPrecio)
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── LOOKUPS ───────────────────────────────────────────────────────────────────
router.get('/lookup/clientes', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    const isNum = q && /^\d+$/.test(q);
    const where = q ? `WHERE NOMBRECOMUN LIKE @q OR NOMBRECOM LIKE @q${isNum ? ' OR CAST(ID_CLIENTE AS NVARCHAR) = @qexact' : ''}` : '';
    const crReq = pool.request(); if (q) crReq.input('q', `%${q}%`); if (isNum) crReq.input('qexact', q);
    const cr = await crReq.query(`SELECT COUNT(*) AS total FROM Empresa2.Clientes ${where}`);
    const total = cr.recordset[0].total;
    const offset = (page - 1) * 10;
    const drReq = pool.request(); if (q) drReq.input('q', `%${q}%`); if (isNum) drReq.input('qexact', q);
    const dr = await drReq.query(`SELECT ID_CLIENTE,NOMBRECOMUN,RFC FROM Empresa2.Clientes ${where} ORDER BY NOMBRECOMUN OFFSET ${offset} ROWS FETCH NEXT 10 ROWS ONLY`);
    res.json({ rows: dr.recordset, total, totalPages: Math.ceil(total/10)||1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/tarifas', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const idCliente = parseInt(req.query.idCliente) || 0;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    // Las tarifas marcadas como Ocultar no se ofrecen en la Carta Porte.
    let where = `WHERE ISNULL(FLAGOCULTAR,0) = 0` + (idCliente ? ` AND ID_CLIENTE = @idCli` : '');
    if (q) where += ` AND (DESFLETE LIKE @q OR CAST(ID_TARIFA AS NVARCHAR) LIKE @q)`;
    const cr = pool.request().input('idCli', sql.Decimal(7), idCliente || null);
    if (q) cr.input('q', `%${q}%`);
    const cntRes = await cr.query(`SELECT COUNT(*) AS total FROM Empresa2.Tarifas ${where}`);
    const total = cntRes.recordset[0].total;
    const offset = (page - 1) * 10;
    const dr = pool.request().input('idCli', sql.Decimal(7), idCliente || null);
    if (q) dr.input('q', `%${q}%`);
    const dataRes = await dr.query(
      `SELECT ID_TARIFA,DESFLETE,FLETE,VENTA,MONVENTA,TIPOCAMBIO,KILOMETROS,RENTA,COSTOKILOMTS,FLAGIVA,FLAGRET
       FROM Empresa2.Tarifas ${where} ORDER BY DESFLETE
       OFFSET ${offset} ROWS FETCH NEXT 10 ROWS ONLY`
    );
    res.json({ rows: dataRes.recordset, total, totalPages: Math.ceil(total/10)||1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/camiones', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    const where = `WHERE (TIPO IS NULL OR TIPO <> 'Remolque')` + (q ? ` AND (ID_CAMION LIKE @q OR DESCRIPCION LIKE @q OR PLACA LIKE @q)` : '');
    const cr = pool.request(); if (q) cr.input('q', `%${q}%`);
    const cnt = await cr.query(`SELECT COUNT(*) AS total FROM Empresa2.Camiones ${where}`);
    const total = cnt.recordset[0].total;
    const offset = (page - 1) * 10;
    const dr = pool.request(); if (q) dr.input('q', `%${q}%`);
    const data = await dr.query(
      `SELECT ID_CAMION,DESCRIPCION,PLACA,ID_OPERADOR,OPERADOR FROM Empresa2.Camiones ${where}
       ORDER BY ID_CAMION OFFSET ${offset} ROWS FETCH NEXT 10 ROWS ONLY`
    );
    res.json({ rows: data.recordset, total, totalPages: Math.ceil(total/10)||1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/remolques', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    const where = `WHERE TIPO = 'Remolque'` + (q ? ` AND (ID_CAMION LIKE @q OR DESCRIPCION LIKE @q)` : '');
    const cr = pool.request(); if (q) cr.input('q', `%${q}%`);
    const cnt = await cr.query(`SELECT COUNT(*) AS total FROM Empresa2.Camiones ${where}`);
    const total = cnt.recordset[0].total;
    const offset = (page - 1) * 10;
    const dr = pool.request(); if (q) dr.input('q', `%${q}%`);
    const data = await dr.query(
      `SELECT ID_CAMION,DESCRIPCION FROM Empresa2.Camiones ${where}
       ORDER BY ID_CAMION OFFSET ${offset} ROWS FETCH NEXT 10 ROWS ONLY`
    );
    res.json({ rows: data.recordset, total, totalPages: Math.ceil(total/10)||1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/operadores', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    const isNum = q && /^\d+$/.test(q);
    const where = q ? `WHERE OPERADOR LIKE @q OR RFC LIKE @q${isNum ? ' OR CAST(ID_OPERADOR AS NVARCHAR) = @qexact' : ''}` : '';
    const cr = pool.request(); if (q) cr.input('q', `%${q}%`); if (isNum) cr.input('qexact', q);
    const cnt = await cr.query(`SELECT COUNT(*) AS total FROM Empresa2.Operadores ${where}`);
    const total = cnt.recordset[0].total;
    const offset = (page - 1) * 10;
    const dr = pool.request(); if (q) dr.input('q', `%${q}%`); if (isNum) dr.input('qexact', q);
    const data = await dr.query(
      `SELECT ID_OPERADOR,OPERADOR,RFC,NOLICENCIA,STATUS FROM Empresa2.Operadores ${where}
       ORDER BY OPERADOR OFFSET ${offset} ROWS FETCH NEXT 10 ROWS ONLY`
    );
    res.json({ rows: data.recordset, total, totalPages: Math.ceil(total/10)||1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/domcarga', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const idCliente = parseInt(req.query.idCliente) || 0;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pool = await getPool();
    let where = `WHERE ID_CLIENTE = @idCli`;
    if (q) where += ` AND (DESCRIPCION LIKE @q OR CIUDAD LIKE @q)`;
    const cr = pool.request().input('idCli', sql.Decimal(7), idCliente);
    if (q) cr.input('q', `%${q}%`);
    const cnt = await cr.query(`SELECT COUNT(*) AS total FROM Empresa2.DomCarDes ${where}`);
    const total = cnt.recordset[0].total;
    const offset = (page - 1) * 10;
    const dr = pool.request().input('idCli', sql.Decimal(7), idCliente);
    if (q) dr.input('q', `%${q}%`);
    const data = await dr.query(
      `SELECT ID_DOMICILIO,DESCRIPCION,CIUDAD FROM Empresa2.DomCarDes ${where}
       ORDER BY DESCRIPCION OFFSET ${offset} ROWS FETCH NEXT 10 ROWS ONLY`
    );
    res.json({ rows: data.recordset, total, totalPages: Math.ceil(total/10)||1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/prodserv', (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const db = getSatDb();
    // exacto=1: clave tecleada a mano en el formulario de mercancía
    const like = req.query.exacto === '1' ? q : (q ? `%${q}%` : '%');
    const where = req.query.exacto === '1' ? 'WHERE c_claveprodserv = :like' : 'WHERE c_claveprodserv LIKE :like OR descripcion LIKE :like';
    const total = db.prepare(`SELECT COUNT(*) AS total FROM sat_ProdServ ${where}`).get({ like }).total;
    const offset = (page - 1) * 10;
    const rows = db.prepare(
      `SELECT c_claveprodserv AS c_ProdServ, descripcion AS Descripcion_SAT
       FROM sat_ProdServ ${where} ORDER BY c_claveprodserv LIMIT 10 OFFSET :offset`
    ).all({ like, offset });
    res.json({ rows, total, totalPages: Math.ceil(total / 10) || 1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/claveunidad', (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const db = getSatDb();
    const like = req.query.exacto === '1' ? q : (q ? `%${q}%` : '%');
    const where = req.query.exacto === '1' ? 'WHERE c_claveunidad = :like' : 'WHERE c_claveunidad LIKE :like OR nombre LIKE :like';
    const total = db.prepare(`SELECT COUNT(*) AS total FROM sat_Unidad ${where}`).get({ like }).total;
    const offset = (page - 1) * 10;
    const rows = db.prepare(
      `SELECT c_claveunidad AS c_Unidad, nombre AS Unidad
       FROM sat_Unidad ${where} ORDER BY c_claveunidad LIMIT 10 OFFSET :offset`
    ).all({ like, offset });
    res.json({ rows, total, totalPages: Math.ceil(total / 10) || 1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/matpeligroso', (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const db = getSatDb();
    const like = q ? `%${q}%` : '%';
    const where = `WHERE "clave material peligroso" LIKE :like OR descripcion LIKE :like`;
    const total = db.prepare(`SELECT COUNT(*) AS total FROM sat_materialpeligroso ${where}`).get({ like }).total;
    const offset = (page - 1) * 10;
    const rows = db.prepare(
      `SELECT "clave material peligroso" AS clave, descripcion, "clase o div" AS clasediv
       FROM sat_materialpeligroso ${where}
       ORDER BY "clave material peligroso" LIMIT 10 OFFSET :offset`
    ).all({ like, offset });
    res.json({ rows, total, totalPages: Math.ceil(total / 10) || 1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/lookup/embalaje', (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const db = getSatDb();
    const like = q ? `%${q}%` : '%';
    const where = `WHERE "clave de designacion" LIKE :like OR descripcion LIKE :like`;
    const total = db.prepare(`SELECT COUNT(*) AS total FROM sat_tiipoembalaje ${where}`).get({ like }).total;
    const offset = (page - 1) * 10;
    const rows = db.prepare(
      `SELECT "clave de designacion" AS clave, descripcion
       FROM sat_tiipoembalaje ${where}
       ORDER BY "clave de designacion" LIMIT 10 OFFSET :offset`
    ).all({ like, offset });
    res.json({ rows, total, totalPages: Math.ceil(total / 10) || 1, page });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── MERCANCIAS ────────────────────────────────────────────────────────────────
router.get('/mercancias', async (req, res) => {
  try {
    const pool = await getPool();
    const data = await pool.request()
      .input('serie', sql.VarChar(3), req.query.serie)
      .input('cp', sql.VarChar(30), req.query.cartaporte)
      .query(`SELECT * FROM Empresa2.PedMercancias WHERE Serie=@serie AND CartaPorte=@cp ORDER BY Id_Mercancia`);
    res.json(data.recordset);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/mercancias/guardar', requierePermiso('cartaporte.editar'), async (req, res) => {
  const f = req.body;
  try {
    const bl = bloqueos.conflicto(bloqueos.claveCP(f.Serie, f.CartaPorte), bloqueos.dueno(req));
    if (bl) return res.status(409).json({ error: bl });
    const pool = await getPool();
    if (f._mode === 'add') {
      const maxRes = await pool.request()
        .input('serie', sql.VarChar(3), f.Serie)
        .input('cp', sql.VarChar(30), f.CartaPorte)
        .query(`SELECT ISNULL(MAX(Id_Mercancia),0)+1 AS next FROM Empresa2.PedMercancias WHERE Serie=@serie AND CartaPorte=@cp`);
      const nextId = maxRes.recordset[0].next;
      await pool.request()
        .input('serie', sql.VarChar(3), f.Serie)
        .input('cp', sql.VarChar(30), f.CartaPorte)
        .input('id', sql.Decimal(3), nextId)
        .input('sku', sql.VarChar(25), f.SKU||null)
        .input('bt', sql.VarChar(20), f.BienesTransp||null)
        .input('desc', sql.VarChar(199), f.Descripcion||null)
        .input('desm', sql.VarChar(200), f.DesManual||null)
        .input('cant', sql.Decimal(14,6), f.Cantidad||null)
        .input('cu', sql.VarChar(20), f.ClaveUnidad||null)
        .input('uni', sql.VarChar(20), f.Unidad||null)
        .input('pu', sql.Decimal(12,6), f.PesoUnidad||null)
        .input('mp', sql.VarChar(3), f.MaterialPeligroso||'No')
        .input('cmp', sql.VarChar(20), f.CveMaterialPeligroso||null)
        .input('cem', sql.VarChar(10), f.cve_Embalaje||null)
        .input('dem', sql.VarChar(100), f.DescripEmbalaje||null)
        .input('pek', sql.Decimal(9,3), f.PesoEnKg||null)
        .input('vm', sql.Decimal(13,6), f.ValorMercancia||null)
        .input('mon', sql.VarChar(4), f.Moneda||null)
        .query(`INSERT INTO Empresa2.PedMercancias(Serie,CartaPorte,Id_Mercancia,SKU,BienesTransp,Descripcion,DesManual,Cantidad,ClaveUnidad,Unidad,PesoUnidad,MaterialPeligroso,CveMaterialPeligroso,cve_Embalaje,DescripEmbalaje,PesoEnKg,ValorMercancia,Moneda)
          VALUES(@serie,@cp,@id,@sku,@bt,@desc,@desm,@cant,@cu,@uni,@pu,@mp,@cmp,@cem,@dem,@pek,@vm,@mon)`);
    } else {
      await pool.request()
        .input('serie', sql.VarChar(3), f.Serie)
        .input('cp', sql.VarChar(30), f.CartaPorte)
        .input('id', sql.Decimal(3), f.Id_Mercancia)
        .input('sku', sql.VarChar(25), f.SKU||null)
        .input('bt', sql.VarChar(20), f.BienesTransp||null)
        .input('desc', sql.VarChar(199), f.Descripcion||null)
        .input('desm', sql.VarChar(200), f.DesManual||null)
        .input('cant', sql.Decimal(14,6), f.Cantidad||null)
        .input('cu', sql.VarChar(20), f.ClaveUnidad||null)
        .input('uni', sql.VarChar(20), f.Unidad||null)
        .input('pu', sql.Decimal(12,6), f.PesoUnidad||null)
        .input('mp', sql.VarChar(3), f.MaterialPeligroso||'No')
        .input('cmp', sql.VarChar(20), f.CveMaterialPeligroso||null)
        .input('cem', sql.VarChar(10), f.cve_Embalaje||null)
        .input('dem', sql.VarChar(100), f.DescripEmbalaje||null)
        .input('pek', sql.Decimal(9,3), f.PesoEnKg||null)
        .input('vm', sql.Decimal(13,6), f.ValorMercancia||null)
        .input('mon', sql.VarChar(4), f.Moneda||null)
        .query(`UPDATE Empresa2.PedMercancias SET SKU=@sku,BienesTransp=@bt,Descripcion=@desc,DesManual=@desm,Cantidad=@cant,ClaveUnidad=@cu,Unidad=@uni,PesoUnidad=@pu,MaterialPeligroso=@mp,CveMaterialPeligroso=@cmp,cve_Embalaje=@cem,DescripEmbalaje=@dem,PesoEnKg=@pek,ValorMercancia=@vm,Moneda=@mon
          WHERE Serie=@serie AND CartaPorte=@cp AND Id_Mercancia=@id`);
    }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/mercancias/eliminar', requierePermiso('cartaporte.editar'), async (req, res) => {
  try {
    const bl = bloqueos.conflicto(bloqueos.claveCP(req.body.Serie, req.body.CartaPorte), bloqueos.dueno(req));
    if (bl) return res.status(409).json({ error: bl });
    const pool = await getPool();
    await pool.request()
      .input('serie', sql.VarChar(3), req.body.Serie)
      .input('cp', sql.VarChar(30), req.body.CartaPorte)
      .input('id', sql.Decimal(3), req.body.Id_Mercancia)
      .query(`DELETE FROM Empresa2.PedMercancias WHERE Serie=@serie AND CartaPorte=@cp AND Id_Mercancia=@id`);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── DEPÓSITOS (Solicitud de Depósito por Viaje) ────────────────────────────────
const DEPO_TURNOS = new Set(['Mañana', 'Tarde']);
const DEPO_IMPORTES = ['Prestamo','Talachas','Llantas','Diesel','Comidas','Pension','Bascula','Casetas','Refacciones','Maniobra','Otros','Estadias','Demoras'];

router.get('/depositos', async (req, res) => {
  try {
    const pool = await getPool();
    const data = await pool.request()
      .input('serie', sql.VarChar(3), req.query.serie)
      .input('cp', sql.VarChar(30), req.query.cartaporte)
      .query(`SELECT * FROM Empresa2.DepoSolicitud WHERE Serie=@serie AND CartaPorte=@cp ORDER BY Id_DepoSol`);
    res.json(data.recordset);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/depositos/guardar', requierePermiso('cartaporte.editar'), async (req, res) => {
  const f = req.body;
  try {
    const bl = bloqueos.conflicto(bloqueos.claveCP(f.Serie, f.CartaPorte), bloqueos.dueno(req));
    if (bl) return res.status(409).json({ error: bl });
    const pool = await getPool();
    const hoy = fechaLocalISO();
    const num  = v => (v === '' || v == null) ? 0 : parseFloat(v);
    const flag = v => (v === true || v === 'true' || v === 1 || v === '1') ? 1 : 0;

    if (f._mode === 'add' && (!f.Serie || !f.CartaPorte)) {
      return res.status(400).json({ error: 'La solicitud debe generarse desde un Pedido/Viaje seleccionado.' });
    }
    const turno = (f.Turno || '').trim();
    if (!DEPO_TURNOS.has(turno)) {
      return res.status(400).json({ error: 'Turno debe ser "Mañana" o "Tarde".' });
    }
    for (const k of DEPO_IMPORTES) {
      const raw = f[k];
      if (raw !== '' && raw != null && (isNaN(parseFloat(raw)) || parseFloat(raw) < 0)) {
        return res.status(400).json({ error: `El importe "${k}" debe ser numérico y mayor o igual a 0.` });
      }
    }
    const monto = DEPO_IMPORTES.reduce((acc, k) => acc + num(f[k]), 0);
    const quien = [req.session.usuario.nombre, req.session.usuario.apellido].filter(Boolean).join(' ');
    const horaDT = (() => { const d = f.Fecha || hoy; const h = f.Hora || null; return h ? new Date(`${d}T${h}`) : new Date(); })();

    if (f._mode === 'add') {
      const maxRes = await pool.request()
        .query(`SELECT ISNULL(MAX(Id_DepoSol),0)+1 AS next FROM Empresa2.DepoSolicitud`);
      const nextId = maxRes.recordset[0].next;
      await pool.request()
        .input('id',      sql.Decimal(9),   nextId)
        .input('fecha',   sql.Date,          f.Fecha||hoy)
        .input('hora',    sql.DateTime,      horaDT)
        .input('turno',   sql.VarChar(20),   turno)
        .input('tc',      sql.VarChar(20),   f.TC ? String(f.TC).slice(0,20) : null)
        .input('idOp',    sql.Decimal(7),    f.ID_OPERADOR||null)
        .input('operador',sql.VarChar(45),   f.OPERADOR||null)
        .input('serie',   sql.VarChar(3),    f.Serie)
        .input('cp',      sql.VarChar(30),   f.CartaPorte)
        .input('grupo',   sql.VarChar(20),   f.Grupo ? String(f.Grupo).slice(0,20) : null)
        .input('origen',  sql.VarChar(50),   f.Origen||null)
        .input('destino', sql.VarChar(50),   f.Destino||null)
        .input('prestamo',sql.Decimal(8,2),  num(f.Prestamo))
        .input('tal',     sql.Decimal(8,2),  num(f.Talachas))
        .input('lla',     sql.Decimal(8,2),  num(f.Llantas))
        .input('die',     sql.Decimal(8,2),  num(f.Diesel))
        .input('cas',     sql.Decimal(8,2),  num(f.Casetas))
        .input('com',     sql.Decimal(8,2),  num(f.Comidas))
        .input('man',     sql.Decimal(8,2),  num(f.Maniobra))
        .input('bas',     sql.Decimal(8,2),  num(f.Bascula))
        .input('pen',     sql.Decimal(8,2),  num(f.Pension))
        .input('ref',     sql.Decimal(8,2),  num(f.Refacciones))
        .input('otros',   sql.Decimal(8,2),  num(f.Otros))
        .input('esta',    sql.Decimal(8,2),  num(f.Estadias))
        .input('dem',     sql.Decimal(8,2),  num(f.Demoras))
        .input('desOtros',sql.VarChar(255),  f.DesOtros||null)
        .input('monto',   sql.Decimal(10,2), monto)
        .input('obs',     sql.VarChar(499),  f.Observaciones||null)
        .input('who',     sql.VarChar(79),   quien)
        .input('fechaCap',sql.Date,          hoy)
        .input('aut',     sql.Int,           0)
        .input('fDep',    sql.Int,           0)
        .input('fEnDep',  sql.Int,           0)
        .input('fCobCas', sql.TinyInt,       flag(f.FlagCobCaseta))
        .input('fCobMan', sql.TinyInt,       flag(f.FlagCobMan))
        .input('fCobPen', sql.TinyInt,       flag(f.FlagCobPen))
        .input('fCobEst', sql.TinyInt,       flag(f.FlagCobEsta))
        .input('fCobOtr', sql.TinyInt,       flag(f.FlagCobOtros))
        .input('fDem',    sql.TinyInt,       flag(f.FlagDemoras))
        .query(`INSERT INTO Empresa2.DepoSolicitud(
          Id_DepoSol,Fecha,Hora,Turno,TC,ID_OPERADOR,OPERADOR,Serie,CartaPorte,Grupo,Origen,Destino,
          Prestamo,Talachas,Llantas,Diesel,Casetas,Comidas,Maniobra,Bascula,Pension,Refacciones,Otros,Estadias,Demoras,
          DesOtros,Monto,Observaciones,WhoCaptura,FechaCaptura,Autorizado,FlagDeposito,FlagEnDeposito,
          FlagCobCaseta,FlagCobMan,FlagCobPen,FlagCobEsta,FlagCobOtros,FlagDemoras
        ) VALUES(
          @id,@fecha,@hora,@turno,@tc,@idOp,@operador,@serie,@cp,@grupo,@origen,@destino,
          @prestamo,@tal,@lla,@die,@cas,@com,@man,@bas,@pen,@ref,@otros,@esta,@dem,
          @desOtros,@monto,@obs,@who,@fechaCap,@aut,@fDep,@fEnDep,
          @fCobCas,@fCobMan,@fCobPen,@fCobEst,@fCobOtr,@fDem
        )`);
    } else {
      await pool.request()
        .input('id',      sql.Decimal(9),   f.Id_DepoSol)
        .input('fecha',   sql.Date,          f.Fecha||hoy)
        .input('hora',    sql.DateTime,      horaDT)
        .input('turno',   sql.VarChar(20),   turno)
        .input('tc',      sql.VarChar(20),   f.TC ? String(f.TC).slice(0,20) : null)
        .input('idOp',    sql.Decimal(7),    f.ID_OPERADOR||null)
        .input('operador',sql.VarChar(45),   f.OPERADOR||null)
        .input('grupo',   sql.VarChar(20),   f.Grupo ? String(f.Grupo).slice(0,20) : null)
        .input('origen',  sql.VarChar(50),   f.Origen||null)
        .input('destino', sql.VarChar(50),   f.Destino||null)
        .input('prestamo',sql.Decimal(8,2),  num(f.Prestamo))
        .input('tal',     sql.Decimal(8,2),  num(f.Talachas))
        .input('lla',     sql.Decimal(8,2),  num(f.Llantas))
        .input('die',     sql.Decimal(8,2),  num(f.Diesel))
        .input('cas',     sql.Decimal(8,2),  num(f.Casetas))
        .input('com',     sql.Decimal(8,2),  num(f.Comidas))
        .input('man',     sql.Decimal(8,2),  num(f.Maniobra))
        .input('bas',     sql.Decimal(8,2),  num(f.Bascula))
        .input('pen',     sql.Decimal(8,2),  num(f.Pension))
        .input('ref',     sql.Decimal(8,2),  num(f.Refacciones))
        .input('otros',   sql.Decimal(8,2),  num(f.Otros))
        .input('esta',    sql.Decimal(8,2),  num(f.Estadias))
        .input('dem',     sql.Decimal(8,2),  num(f.Demoras))
        .input('desOtros',sql.VarChar(255),  f.DesOtros||null)
        .input('monto',   sql.Decimal(10,2), monto)
        .input('obs',     sql.VarChar(499),  f.Observaciones||null)
        .input('whoMod',  sql.VarChar(79),   quien)
        .input('fechaMod',sql.Date,          hoy)
        .input('fCobCas', sql.TinyInt,       flag(f.FlagCobCaseta))
        .input('fCobMan', sql.TinyInt,       flag(f.FlagCobMan))
        .input('fCobPen', sql.TinyInt,       flag(f.FlagCobPen))
        .input('fCobEst', sql.TinyInt,       flag(f.FlagCobEsta))
        .input('fCobOtr', sql.TinyInt,       flag(f.FlagCobOtros))
        .input('fDem',    sql.TinyInt,       flag(f.FlagDemoras))
        .query(`UPDATE Empresa2.DepoSolicitud SET
          Fecha=@fecha,Hora=@hora,Turno=@turno,TC=@tc,ID_OPERADOR=@idOp,OPERADOR=@operador,
          Grupo=@grupo,Origen=@origen,Destino=@destino,
          Prestamo=@prestamo,Talachas=@tal,Llantas=@lla,Diesel=@die,Casetas=@cas,Comidas=@com,
          Maniobra=@man,Bascula=@bas,Pension=@pen,Refacciones=@ref,Otros=@otros,Estadias=@esta,Demoras=@dem,
          DesOtros=@desOtros,Monto=@monto,Observaciones=@obs,WhoModifica=@whoMod,FechaUltMod=@fechaMod,
          FlagCobCaseta=@fCobCas,FlagCobMan=@fCobMan,FlagCobPen=@fCobPen,FlagCobEsta=@fCobEst,FlagCobOtros=@fCobOtr,FlagDemoras=@fDem
          WHERE Id_DepoSol=@id`);
    }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/depositos/eliminar', requierePermiso('cartaporte.editar'), async (req, res) => {
  try {
    const pool = await getPool();
    const dep = (await pool.request().input('id', sql.Decimal(9), req.body.Id_DepoSol)
      .query(`SELECT Serie, CartaPorte FROM Empresa2.DepoSolicitud WHERE Id_DepoSol=@id`)).recordset[0];
    const bl = dep && bloqueos.conflicto(bloqueos.claveCP(dep.Serie, dep.CartaPorte), bloqueos.dueno(req));
    if (bl) return res.status(409).json({ error: bl });
    await pool.request()
      .input('id', sql.Decimal(9), req.body.Id_DepoSol)
      .query(`DELETE FROM Empresa2.DepoSolicitud WHERE Id_DepoSol=@id`);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── BLOQUEO de edición: una Carta Porte la edita un solo usuario a la vez ──────
const bloqueoCP = fn => (req, res) => {
  const serie = String(req.body.serie || '').trim(), cp = String(req.body.cartaporte || '').trim();
  if (!serie || !cp) return res.status(400).json({ error: 'Faltan parámetros.' });
  fn(bloqueos.claveCP(serie, cp), bloqueos.dueno(req), res);
};
router.post('/bloqueo/adquirir', requierePermiso('cartaporte.editar'), bloqueoCP((k, d, res) => {
  const r = bloqueos.adquirir(k, d);
  r.ok ? res.json({ ok: true }) : res.status(409).json({ error: r.error, quien: r.quien });
}));
router.post('/bloqueo/renovar', requierePermiso('cartaporte.editar'), bloqueoCP((k, d, res) => {
  const r = bloqueos.renovar(k, d);
  r.ok ? res.json({ ok: true }) : res.status(409).json({ error: r.error, quien: r.quien });
}));
router.post('/bloqueo/liberar', bloqueoCP((k, d, res) => { bloqueos.liberar(k, d); res.json({ ok: true }); }));

// ── GUARDAR CartaPorte ────────────────────────────────────────────────────────
router.post('/guardar', requierePermiso('cartaporte.editar'), async (req, res) => {
  const f = req.body;
  const hoy = fechaLocalISO();
  const num  = v => (v === '' || v == null) ? null : parseFloat(v);
  const flag = v => (v === true || v === 'true' || v === 1 || v === '1') ? 1 : 0;
  try {
    const pool = await getPool();
    const serie = req.session.central;
    if (f._mode !== 'add') {
      const bl = bloqueos.conflicto(bloqueos.claveCP(f.Serie, f.CartaPorte), bloqueos.dueno(req));
      if (bl) return res.status(409).json({ error: bl });
    }

    if (f._mode === 'add') {
      const maxRes = await pool.request()
        .input('serie', sql.VarChar(3), serie)
        .query(`SELECT ISNULL(MAX(Id_Pedido),0)+1 AS next FROM Empresa2.CartaPorte WHERE Serie=@serie`);
      const idPedido = maxRes.recordset[0].next;
      const cartaPorte = serie.trim() + String(idPedido).padStart(7, '0');

      await pool.request()
        .input('serie',    sql.VarChar(3),   serie)
        .input('idPed',    sql.Decimal(9),   idPedido)
        .input('cp',       sql.VarChar(30),  cartaPorte)
        .input('fechaPed', sql.Date,         f.FechaPedido || hoy)
        .input('fechaCap', sql.Date,         hoy)
        .input('horaPed',  sql.DateTime,     ahoraComoHoraLocal())
        .input('realizo',  sql.VarChar(60),  [req.session.usuario.nombre, req.session.usuario.apellido].filter(Boolean).join(' '))
        .input('anio',     sql.Decimal(4),   req.session.anio)
        .input('fehcaCar', sql.Date,         f.FehcaCarga||null)
        .input('horaCar',  sql.DateTime,     f.HoraCarga ? new Date(`${f.FehcaCarga}T${f.HoraCarga}`) : null)
        .input('fechaDes', sql.Date,         f.FechaDesCarta||null)
        .input('horaDes',  sql.DateTime,     f.FechaDesCarta && f.HorarioDesCarta ? new Date(`${f.FechaDesCarta}T${f.HorarioDesCarta}`) : null)
        .input('idCli',    sql.Decimal(7),   num(f.Id_Cliente))
        .input('nCli',     sql.VarChar(80),  f.NombreComunCli||null)
        .input('idCliEnt', sql.Decimal(7),   num(f.Id_ClienteEnt))
        .input('cliEnt',   sql.VarChar(80),  f.ClienteEnt||null)
        .input('idCliCar', sql.Decimal(7),   num(f.Id_ClienteCarga))
        .input('cliCar',   sql.VarChar(80),  f.ClienteCarga||null)
        .input('booking',  sql.VarChar(45),  f.Booking||null)
        .input('noRainde', sql.VarChar(50),  f.NoRainde||null)
        .input('cpRela',   sql.VarChar(30),  f.CP_Rela||null)
        .input('idTar',    sql.Decimal(7),   num(f.Id_Tarifa))
        .input('desFlete', sql.VarChar(80),  f.DesFlete||null)
        .input('idCam',    sql.VarChar(10),  f.Id_Camion||null)
        .input('noCam',    sql.VarChar(25),  f.NoCamion||null)
        .input('placa',    sql.VarChar(20),  f.NoPlacas||null)
        .input('noCaja',   sql.VarChar(10),  f.NoCaja||null)
        .input('noCaja2',  sql.VarChar(10),  f.NoCaja2||null)
        .input('idOp',     sql.Int,          num(f.Id_Operador))
        .input('oper',     sql.VarChar(80),  f.Operador||null)
        .input('idDomC',   sql.Decimal(3),   num(f.Id_DomCarga))
        .input('domC',     sql.VarChar(80),  f.DomCarga||null)
        .input('idDomD',   sql.Decimal(3),   num(f.Id_DomDescarga1))
        .input('domD',     sql.VarChar(80),  f.DomDescarga||null)
        .input('cFlete',   sql.Decimal(9,2), num(f.CostoFlete))
        .input('cMan',     sql.Decimal(9,2), num(f.CostoManiobras))
        .input('cRenta',   sql.Decimal(9,2), num(f.CostoRenta))
        .input('cAuto',    sql.Decimal(9,2), num(f.CostoAutopistas))
        .input('cDob',     sql.Decimal(9,2), num(f.CostoDobOpe))
        .input('cDis',     sql.Decimal(9,2), num(f.CostoDisel))
        .input('noPar',    sql.Decimal(3),   num(f.NoParadas))
        .input('cPar',     sql.Decimal(9,2), num(f.CostoParada))
        .input('cOtros',   sql.Decimal(9,2), num(f.CostosOtros))
        .input('desOtros', sql.VarChar(255), f.DesOtrosCostos||null)
        .input('cExtra',   sql.Decimal(9,2), num(f.CargoExtraTrans))
        .input('km',       sql.Decimal(10,2),num(f.Kilometros))
        .input('kmTar',    sql.Decimal(7),   num(f.KilometrosTar))
        .input('retenK',   sql.Decimal(7,2), num(f.RetenKilo))
        .input('moneda',   sql.VarChar(10),  f.c_Moneda||null)
        .input('tc',       sql.Decimal(7,2), num(f.TipoCambio))
        .input('fCobMan',  sql.TinyInt,      flag(f.FlagCobMan))
        .input('fCobDem',  sql.TinyInt,      flag(f.FlagCobDem))
        .input('fCobAut',  sql.TinyInt,      flag(f.FlagCobAuto))
        .input('fCobDO',   sql.TinyInt,      flag(f.FlagCobDO))
        .input('fConDis',  sql.TinyInt,      flag(f.FlagConDis))
        .input('fCobPar',  sql.TinyInt,      flag(f.FlagCobParada))
        .input('fCobOtr',  sql.TinyInt,      flag(f.FlagCobOtros))
        .input('fCobCE',   sql.TinyInt,      flag(f.FlagCobCE))
        .input('fIVA',     sql.TinyInt,      flag(f.FlagIVA))
        .input('fRet',     sql.TinyInt,      flag(f.FlagRet))
        .input('subMX',    sql.Decimal(9,2), num(f.SubTotalMX))
        .input('porIVA',   sql.Decimal(3),   num(f.PorIVAMX)||16)
        .input('ivaMX',    sql.Decimal(9,2), num(f.IVAMX))
        .input('retenMX',  sql.Decimal(9,2), num(f.RetenMX))
        .input('totMX',    sql.Decimal(9,2), num(f.TOTALMX))
        .input('subUSD',   sql.Decimal(9,2), num(f.SubTotalUSD))
        .input('porIVAU',  sql.Decimal(3),   num(f.PorIVAUSD)||16)
        .input('ivaUSD',   sql.Decimal(9,2), num(f.IVAUSD))
        .input('retenUSD', sql.Decimal(9,2), num(f.RetenUSD))
        .input('totUSD',   sql.Decimal(9,2), num(f.TOTALUSD))
        .input('cPrest',   sql.Decimal(9,2), num(f.CostoPrestamo))
        .input('cTal',     sql.Decimal(9,2), num(f.CostoTalacha))
        .input('cLla',     sql.Decimal(9,2), num(f.CostoCompllanta))
        .input('cDiesel',  sql.Decimal(9,2), num(f.CostoDiesel))
        .input('cCas',     sql.Decimal(9,2), num(f.CostoCasetas))
        .input('cCom',     sql.Decimal(9,2), num(f.CostoComidas))
        .input('cManExt',  sql.Decimal(9,2), num(f.CostoManiobrasExt))
        .input('cBas',     sql.Decimal(9,2), num(f.CostoBascula))
        .input('cPen',     sql.Decimal(9,2), num(f.CostoPension))
        .input('cRef',     sql.Decimal(9,2), num(f.CostoRefacciones))
        .input('cOtrosOp', sql.Decimal(9,2), num(f.CostoOtros))
        .input('status',   sql.VarChar(20),  f.Status||null)
        .input('obs',      sql.VarChar(255), f.Observaciones||null)
        .input('booking2', sql.VarChar(45),  f.Booking||null)
        .input('cont',     sql.VarChar(20),  f.Contenedor||null)
        .input('totMerc',  sql.Decimal(5,0), num(f.TotalMercancias))
        .input('pesoBruto',sql.Decimal(12,3),num(f.PesoBrutoTotal))
        .input('unidPeso', sql.VarChar(10),  f.UnidadPeso||null)
        .query(`INSERT INTO Empresa2.CartaPorte(
          Serie,Id_Pedido,CartaPorte,FechaPedido,HoraPedido,FechaCaptura,RealizoPedido,AnioFactura,
          FehcaCarga,HoraCarga,FechaDesCarta,HorarioDesCarta,
          Id_Cliente,NombreComunCli,Id_ClienteEnt,ClienteEnt,Id_ClienteCarga,ClienteCarga,
          NoPedidoCliente,NoRainde,CP_Rela,Id_Tarifa,DesFlete,
          Id_Camion,NoCamion,NoPlacas,NoCaja,NoCaja2,Id_Operador,Operador,
          Id_DomCarga,DomCarga,Id_DomDescarga1,DomDescarga,
          CostoFlete,CostoManiobras,CostoRenta,CostoAutopistas,CostoDobOpe,CostoDisel,
          NoParadas,CostoParada,CostosOtros,DesOtrosCostos,CargoExtraTrans,
          Kilometros,KilometrosTar,RetenKilo,c_Moneda,TipoCambio,
          FlagCobMan,FlagCobDem,FlagCobAuto,FlagCobDO,FlagConDis,FlagCobParada,FlagCobOtros,FlagCobCE,
          FlagIVA,FlagRet,SubTotalMX,PorIVAMX,IVAMX,RetenMX,TOTALMX,
          SubTotalUSD,PorIVAUSD,IVAUSD,RetenUSD,TOTALUSD,
          CostoPrestamo,CostoTalacha,CostoCompllanta,CostoDiesel,CostoCasetas,CostoComidas,
          CostoManiobrasExt,CostoBascula,CostoPension,CostoRefacciones,CostoOtros,
          Status,Observaciones,Booking,Contenedor,TotalMercancias,PesoBrutoTotal,UnidadPeso
        ) VALUES(
          @serie,@idPed,@cp,@fechaPed,@horaPed,@fechaCap,@realizo,@anio,
          @fehcaCar,@horaCar,@fechaDes,@horaDes,
          @idCli,@nCli,@idCliEnt,@cliEnt,@idCliCar,@cliCar,
          @booking,@noRainde,@cpRela,@idTar,@desFlete,
          @idCam,@noCam,@placa,@noCaja,@noCaja2,@idOp,@oper,
          @idDomC,@domC,@idDomD,@domD,
          @cFlete,@cMan,@cRenta,@cAuto,@cDob,@cDis,
          @noPar,@cPar,@cOtros,@desOtros,@cExtra,
          @km,@kmTar,@retenK,@moneda,@tc,
          @fCobMan,@fCobDem,@fCobAut,@fCobDO,@fConDis,@fCobPar,@fCobOtr,@fCobCE,
          @fIVA,@fRet,@subMX,@porIVA,@ivaMX,@retenMX,@totMX,
          @subUSD,@porIVAU,@ivaUSD,@retenUSD,@totUSD,
          @cPrest,@cTal,@cLla,@cDiesel,@cCas,@cCom,@cManExt,@cBas,@cPen,@cRef,@cOtrosOp,
          @status,@obs,@booking2,@cont,@totMerc,@pesoBruto,@unidPeso
        )`);
      res.json({ ok: true, CartaPorte: cartaPorte, Serie: serie });
    } else {
      await pool.request()
        .input('serie',    sql.VarChar(3),   f.Serie||serie)
        .input('cp',       sql.VarChar(30),  f.CartaPorte)
        .input('fechaPed', sql.Date,         f.FechaPedido || hoy)
        // Hora capturada/cambiada en pantalla (hora de pared, guardada como el sistema legado); si no, la del servidor
        .input('horaForzada', sql.Bit,       /^\d{2}:\d{2}$/.test(f.HoraPedido || '') ? 1 : 0)
        .input('horaPed',  sql.DateTime,     /^\d{2}:\d{2}$/.test(f.HoraPedido || '') ? new Date(`${f.FechaPedido || hoy}T${f.HoraPedido}:00.000Z`) : ahoraComoHoraLocal())
        .input('fehcaCar', sql.Date,         f.FehcaCarga||null)
        .input('horaCar',  sql.DateTime,     f.FehcaCarga && f.HoraCarga ? new Date(`${f.FehcaCarga}T${f.HoraCarga}`) : null)
        .input('fechaDes', sql.Date,         f.FechaDesCarta||null)
        .input('horaDes',  sql.DateTime,     f.FechaDesCarta && f.HorarioDesCarta ? new Date(`${f.FechaDesCarta}T${f.HorarioDesCarta}`) : null)
        .input('idCli',    sql.Decimal(7),   num(f.Id_Cliente))
        .input('nCli',     sql.VarChar(80),  f.NombreComunCli||null)
        .input('idCliEnt', sql.Decimal(7),   num(f.Id_ClienteEnt))
        .input('cliEnt',   sql.VarChar(80),  f.ClienteEnt||null)
        .input('idCliCar', sql.Decimal(7),   num(f.Id_ClienteCarga))
        .input('cliCar',   sql.VarChar(80),  f.ClienteCarga||null)
        .input('booking',  sql.VarChar(45),  f.Booking||null)
        .input('noRainde', sql.VarChar(50),  f.NoRainde||null)
        .input('cpRela',   sql.VarChar(30),  f.CP_Rela||null)
        .input('idTar',    sql.Decimal(7),   num(f.Id_Tarifa))
        .input('desFlete', sql.VarChar(80),  f.DesFlete||null)
        .input('idCam',    sql.VarChar(10),  f.Id_Camion||null)
        .input('noCam',    sql.VarChar(25),  f.NoCamion||null)
        .input('placa',    sql.VarChar(20),  f.NoPlacas||null)
        .input('noCaja',   sql.VarChar(10),  f.NoCaja||null)
        .input('noCaja2',  sql.VarChar(10),  f.NoCaja2||null)
        .input('idOp',     sql.Int,          num(f.Id_Operador))
        .input('oper',     sql.VarChar(80),  f.Operador||null)
        .input('idDomC',   sql.Decimal(3),   num(f.Id_DomCarga))
        .input('domC',     sql.VarChar(80),  f.DomCarga||null)
        .input('idDomD',   sql.Decimal(3),   num(f.Id_DomDescarga1))
        .input('domD',     sql.VarChar(80),  f.DomDescarga||null)
        .input('cFlete',   sql.Decimal(9,2), num(f.CostoFlete))
        .input('cMan',     sql.Decimal(9,2), num(f.CostoManiobras))
        .input('cRenta',   sql.Decimal(9,2), num(f.CostoRenta))
        .input('cAuto',    sql.Decimal(9,2), num(f.CostoAutopistas))
        .input('cDob',     sql.Decimal(9,2), num(f.CostoDobOpe))
        .input('cDis',     sql.Decimal(9,2), num(f.CostoDisel))
        .input('noPar',    sql.Decimal(3),   num(f.NoParadas))
        .input('cPar',     sql.Decimal(9,2), num(f.CostoParada))
        .input('cOtros',   sql.Decimal(9,2), num(f.CostosOtros))
        .input('desOtros', sql.VarChar(255), f.DesOtrosCostos||null)
        .input('cExtra',   sql.Decimal(9,2), num(f.CargoExtraTrans))
        .input('km',       sql.Decimal(10,2),num(f.Kilometros))
        .input('kmTar',    sql.Decimal(7),   num(f.KilometrosTar))
        .input('retenK',   sql.Decimal(7,2), num(f.RetenKilo))
        .input('moneda',   sql.VarChar(10),  f.c_Moneda||null)
        .input('tc',       sql.Decimal(7,2), num(f.TipoCambio))
        .input('fCobMan',  sql.TinyInt,      flag(f.FlagCobMan))
        .input('fCobDem',  sql.TinyInt,      flag(f.FlagCobDem))
        .input('fCobAut',  sql.TinyInt,      flag(f.FlagCobAuto))
        .input('fCobDO',   sql.TinyInt,      flag(f.FlagCobDO))
        .input('fConDis',  sql.TinyInt,      flag(f.FlagConDis))
        .input('fCobPar',  sql.TinyInt,      flag(f.FlagCobParada))
        .input('fCobOtr',  sql.TinyInt,      flag(f.FlagCobOtros))
        .input('fCobCE',   sql.TinyInt,      flag(f.FlagCobCE))
        .input('fIVA',     sql.TinyInt,      flag(f.FlagIVA))
        .input('fRet',     sql.TinyInt,      flag(f.FlagRet))
        .input('subMX',    sql.Decimal(9,2), num(f.SubTotalMX))
        .input('porIVA',   sql.Decimal(3),   num(f.PorIVAMX)||16)
        .input('ivaMX',    sql.Decimal(9,2), num(f.IVAMX))
        .input('retenMX',  sql.Decimal(9,2), num(f.RetenMX))
        .input('totMX',    sql.Decimal(9,2), num(f.TOTALMX))
        .input('subUSD',   sql.Decimal(9,2), num(f.SubTotalUSD))
        .input('porIVAU',  sql.Decimal(3),   num(f.PorIVAUSD)||16)
        .input('ivaUSD',   sql.Decimal(9,2), num(f.IVAUSD))
        .input('retenUSD', sql.Decimal(9,2), num(f.RetenUSD))
        .input('totUSD',   sql.Decimal(9,2), num(f.TOTALUSD))
        .input('cPrest',   sql.Decimal(9,2), num(f.CostoPrestamo))
        .input('cTal',     sql.Decimal(9,2), num(f.CostoTalacha))
        .input('cLla',     sql.Decimal(9,2), num(f.CostoCompllanta))
        .input('cDiesel',  sql.Decimal(9,2), num(f.CostoDiesel))
        .input('cCas',     sql.Decimal(9,2), num(f.CostoCasetas))
        .input('cCom',     sql.Decimal(9,2), num(f.CostoComidas))
        .input('cManExt',  sql.Decimal(9,2), num(f.CostoManiobrasExt))
        .input('cBas',     sql.Decimal(9,2), num(f.CostoBascula))
        .input('cPen',     sql.Decimal(9,2), num(f.CostoPension))
        .input('cRef',     sql.Decimal(9,2), num(f.CostoRefacciones))
        .input('cOtrosOp', sql.Decimal(9,2), num(f.CostoOtros))
        .input('status',   sql.VarChar(20),  f.Status||null)
        .input('obs',      sql.VarChar(255), f.Observaciones||null)
        .input('booking2', sql.VarChar(45),  f.Booking||null)
        .input('cont',     sql.VarChar(20),  f.Contenedor||null)
        .input('totMerc',  sql.Decimal(5,0), num(f.TotalMercancias))
        .input('pesoBruto',sql.Decimal(12,3),num(f.PesoBrutoTotal))
        .input('unidPeso', sql.VarChar(10),  f.UnidadPeso||null)
        .input('whoMod',   sql.VarChar(60),  [req.session.usuario.nombre, req.session.usuario.apellido].filter(Boolean).join(' '))
        .input('realizo',  sql.VarChar(60),  [req.session.usuario.nombre, req.session.usuario.apellido].filter(Boolean).join(' '))
        .input('motCam',   sql.VarChar(255), f.MotCamPrecio||null)
        .query(`UPDATE Empresa2.CartaPorte SET
          FechaPedido=@fechaPed,HoraPedido=CASE WHEN @horaForzada=1 THEN @horaPed ELSE ISNULL(HoraPedido,@horaPed) END,RealizoPedido=@realizo,
          FehcaCarga=@fehcaCar,HoraCarga=@horaCar,FechaDesCarta=@fechaDes,HorarioDesCarta=@horaDes,
          Id_Cliente=@idCli,NombreComunCli=@nCli,Id_ClienteEnt=@idCliEnt,ClienteEnt=@cliEnt,
          Id_ClienteCarga=@idCliCar,ClienteCarga=@cliCar,
          NoPedidoCliente=@booking,NoRainde=@noRainde,CP_Rela=@cpRela,Id_Tarifa=@idTar,DesFlete=@desFlete,
          Id_Camion=@idCam,NoCamion=@noCam,NoPlacas=@placa,NoCaja=@noCaja,NoCaja2=@noCaja2,
          Id_Operador=@idOp,Operador=@oper,Id_DomCarga=@idDomC,DomCarga=@domC,
          Id_DomDescarga1=@idDomD,DomDescarga=@domD,
          CostoFlete=@cFlete,CostoManiobras=@cMan,CostoRenta=@cRenta,CostoAutopistas=@cAuto,
          CostoDobOpe=@cDob,CostoDisel=@cDis,NoParadas=@noPar,CostoParada=@cPar,
          CostosOtros=@cOtros,DesOtrosCostos=@desOtros,CargoExtraTrans=@cExtra,
          Kilometros=@km,KilometrosTar=@kmTar,RetenKilo=@retenK,c_Moneda=@moneda,TipoCambio=@tc,
          FlagCobMan=@fCobMan,FlagCobDem=@fCobDem,FlagCobAuto=@fCobAut,FlagCobDO=@fCobDO,
          FlagConDis=@fConDis,FlagCobParada=@fCobPar,FlagCobOtros=@fCobOtr,FlagCobCE=@fCobCE,
          FlagIVA=@fIVA,FlagRet=@fRet,SubTotalMX=@subMX,PorIVAMX=@porIVA,IVAMX=@ivaMX,
          RetenMX=@retenMX,TOTALMX=@totMX,SubTotalUSD=@subUSD,PorIVAUSD=@porIVAU,IVAUSD=@ivaUSD,
          RetenUSD=@retenUSD,TOTALUSD=@totUSD,
          CostoPrestamo=@cPrest,CostoTalacha=@cTal,CostoCompllanta=@cLla,CostoDiesel=@cDiesel,
          CostoCasetas=@cCas,CostoComidas=@cCom,CostoManiobrasExt=@cManExt,CostoBascula=@cBas,
          CostoPension=@cPen,CostoRefacciones=@cRef,CostoOtros=@cOtrosOp,
          Status=@status,Observaciones=@obs,Booking=@booking2,Contenedor=@cont,
          TotalMercancias=@totMerc,PesoBrutoTotal=@pesoBruto,UnidadPeso=@unidPeso,
          WhoModifica=@whoMod,MotCamPrecio=@motCam
          WHERE Serie=@serie AND CartaPorte=@cp`);
      res.json({ ok: true });
    }
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── ELIMINAR CartaPorte ───────────────────────────────────────────────────────
router.post('/eliminar', requierePermiso('cartaporte.editar'), async (req, res) => {
  try {
    const bl = bloqueos.conflicto(bloqueos.claveCP(req.body.Serie, req.body.CartaPorte), bloqueos.dueno(req));
    if (bl) return res.status(409).json({ error: bl });
    const pool = await getPool();
    await pool.request()
      .input('serie', sql.VarChar(3), req.body.Serie)
      .input('cp',    sql.VarChar(30), req.body.CartaPorte)
      .query(`DELETE FROM Empresa2.CartaPorte WHERE Serie=@serie AND CartaPorte=@cp`);
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
