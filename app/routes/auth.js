const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../config/db');
const { cargarPermisos } = require('../middleware/permisos');
const sesiones = require('../services/sesiones');
const superUsuario = require('../config/super-usuario');

// Login page
router.get('/login', (req, res) => {
  if (req.session.usuario) {
    return req.session.anio
      ? res.redirect('/dashboard')
      : res.redirect('/seleccionar-anio');
  }
  res.render('login', { error: null });
});

// Process login
router.post('/login', async (req, res) => {
  const { nombre, password } = req.body;
  try {
    // Super usuario: se valida contra el entorno, nunca contra la base.
    if (superUsuario.esNombreSuper(nombre)) {
      if (!superUsuario.passwordValido(password)) {
        return res.render('login', { error: 'Usuario o contraseña incorrectos' });
      }
      req.session.usuario = superUsuario.datosSesion();
      await sesiones.registrarEntrada(req, req.session.usuario);
      return res.redirect('/seleccionar-anio');
    }
    const pool = await getPool();
    const result = await pool.request()
      .input('nombre', sql.Char(80), nombre)
      .query(`SELECT * FROM dbo.UsuariosWeb WHERE LTRIM(RTRIM(NOMBRE)) = LTRIM(RTRIM(@nombre))`);
    const user = result.recordset[0];
    if (!user || user.PASSWORD.trim().toUpperCase() !== password.toUpperCase()) {
      return res.render('login', { error: 'Usuario o contraseña incorrectos' });
    }
    let permisos = { isAdmin: false, permisos: [] };
    try {
      permisos = await cargarPermisos(pool, user.ID_USUARIOWEB);
    } catch (permErr) {
      console.error('No se pudieron cargar permisos, se inicia sesión sin permisos:', permErr);
    }
    req.session.usuario = {
      id: user.ID_USUARIOWEB,
      nombre: user.NOMBRE.trim(),
      apellido: user.APELLIDO ? user.APELLIDO.trim() : '',
      serie: user.SERIE ? user.SERIE.trim() : '',
      isAdmin: permisos.isAdmin,
      permisos: permisos.permisos,
    };
    await sesiones.registrarEntrada(req, req.session.usuario);
    res.redirect('/seleccionar-anio');
  } catch (err) {
    console.error(err);
    res.render('login', { error: 'Error de conexión con la base de datos' });
  }
});

// Year selection page
router.get('/seleccionar-anio', async (req, res) => {
  if (!req.session.usuario) return res.redirect('/login');
  if (req.session.anio && req.session.central && !req.query.cambiar) return res.redirect('/dashboard');
  try {
    const pool = await getPool();
    const r = await pool.request().query(`SELECT Central, Descripcion FROM Empresa2.Centrales ORDER BY Descripcion`);
    res.render('seleccionar-anio', { usuario: req.session.usuario, centrales: r.recordset });
  } catch (err) {
    console.error(err);
    res.render('seleccionar-anio', { usuario: req.session.usuario, centrales: [] });
  }
});

// Process year selection
router.post('/seleccionar-anio', async (req, res) => {
  if (!req.session.usuario) return res.redirect('/login');
  const anio = parseInt(req.body.anio);
  const central = (req.body.central || '').trim().toUpperCase();
  if (isNaN(anio) || anio < 2000 || anio > 2099 || !central) {
    return res.redirect('/seleccionar-anio');
  }
  req.session.anio = anio;
  req.session.central = central;
  await sesiones.registrarAnioCentral(req);
  res.redirect('/dashboard');
});

module.exports = router;
