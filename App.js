// app.js
const Database = require('better-sqlite3');
const prompt = require('prompt-sync')({ sigint: true });
const path = require('path');

// Base de datos
const DB_PATH = path.join(process.cwd(), 'biblioteca.db');
const db = new Database(DB_PATH);
db.pragma('foreign_keys = ON');

// --- Esquema (si no existen, se crean) ---
db.exec(`
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  matricula TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS libros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL,
  autor TEXT NOT NULL,
  anio INTEGER CHECK (anio >= 0)
);

CREATE TABLE IF NOT EXISTS prestamos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL,
  libro_id INTEGER NOT NULL,
  fecha_prestamo TEXT NOT NULL,
  fecha_devolucion TEXT,
  devuelto INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  FOREIGN KEY(libro_id) REFERENCES libros(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_prestamos_activos ON prestamos(libro_id, devuelto);
`);

// --- Utilidades ---
function hoyISO() {
  const d = new Date();
  // YYYY-MM-DD
  return d.toISOString().slice(0, 10);
}

function pedirInt(msg) {
  while (true) {
    const v = prompt(msg).trim();
    const n = Number(v);
    if (Number.isInteger(n)) return n;
    console.log('Ingresa un número válido.');
  }
}

function printTabla(headers, rows) {
  if (!rows || rows.length === 0) {
    console.log('(sin registros)\n');
    return;
  }
  // calcular anchos
  const anchos = headers.map(h => h.length);
  for (const row of rows) {
    row.forEach((col, i) => {
      const s = (col ?? '').toString();
      anchos[i] = Math.max(anchos[i], s.length);
    });
  }
  const linea = headers.map((h, i) => h.padEnd(anchos[i])).join(' | ');
  console.log(linea);
  console.log('-'.repeat(linea.length));
  for (const row of rows) {
    console.log(row.map((c, i) => (c ?? '').toString().padEnd(anchos[i])).join(' | '));
  }
  console.log();
}

// --- Repositorio: Usuarios ---
function crearUsuario(nombre, matricula) {
  const stmt = db.prepare(`INSERT INTO usuarios(nombre, matricula) VALUES(?, ?)`);
  const info = stmt.run(nombre.trim(), matricula.trim());
  return info.lastInsertRowid;
}
function listarUsuarios() {
  return db.prepare(`SELECT id, nombre, matricula FROM usuarios ORDER BY id`).all();
}
function buscarUsuarioPorMatricula(matricula) {
  return db.prepare(`SELECT id, nombre, matricula FROM usuarios WHERE matricula = ?`).get(matricula.trim());
}

// --- Repositorio: Libros ---
function crearLibro(titulo, autor, anio) {
  const stmt = db.prepare(`INSERT INTO libros(titulo, autor, anio) VALUES(?, ?, ?)`);
  const info = stmt.run(titulo.trim(), autor.trim(), Number(anio));
  return info.lastInsertRowid;
}
function listarLibros() {
  return db.prepare(`SELECT id, titulo, autor, anio FROM libros ORDER BY id`).all();
}
function existePrestamoActivoParaLibro(libroId) {
  const row = db.prepare(`
    SELECT 1 FROM prestamos WHERE libro_id = ? AND devuelto = 0 LIMIT 1
  `).get(libroId);
  return !!row;
}

// --- Repositorio: Préstamos ---
function crearPrestamo(usuarioId, libroId) {
  if (existePrestamoActivoParaLibro(libroId)) {
    throw new Error('El libro ya está prestado actualmente.');
  }
  const stmt = db.prepare(`
    INSERT INTO prestamos(usuario_id, libro_id, fecha_prestamo, devuelto)
    VALUES(?, ?, ?, 0)
  `);
  const info = stmt.run(usuarioId, libroId, hoyISO());
  return info.lastInsertRowid;
}

function devolverLibro(prestamoId) {
  const stmt = db.prepare(`
    UPDATE prestamos
    SET devuelto = 1, fecha_devolucion = ?
    WHERE id = ? AND devuelto = 0
  `);
  const info = stmt.run(hoyISO(), prestamoId);
  if (info.changes === 0) {
    throw new Error('No se encontró un préstamo activo con ese ID.');
  }
}

function listarPrestamos(activos = null) {
  let sql = `
    SELECT p.id, u.nombre, u.matricula, l.titulo, l.autor,
           p.fecha_prestamo, p.fecha_devolucion, p.devuelto
    FROM prestamos p
    JOIN usuarios u ON u.id = p.usuario_id
    JOIN libros l   ON l.id = p.libro_id
  `;
  if (activos === true) sql += ` WHERE p.devuelto = 0`;
  if (activos === false) sql += ` WHERE p.devuelto = 1`;
  sql += ` ORDER BY p.id`;
  return db.prepare(sql).all();
}

// --- Menú ---
function menu() {
  console.log(`
=============================
  Sistema de Biblioteca (CLI)
=============================
1) Registrar LIBRO
2) Registrar USUARIO
3) Hacer PRÉSTAMO
4) Registrar DEVOLUCIÓN
5) Listar LIBROS
6) Listar USUARIOS
7) Listar PRÉSTAMOS (activos)
8) Listar PRÉSTAMOS (histórico)
0) Salir
`);
}

function main() {
  while (true) {
    menu();
    const op = prompt('Elige una opción: ').trim();

    try {
      if (op === '1') {
        const titulo = prompt('Título: ').trim();
        const autor = prompt('Autor: ').trim();
        const anio = pedirInt('Año: ');
        const id = crearLibro(titulo, autor, anio);
        console.log(`✔ Libro creado con ID ${id}\n`);

      } else if (op === '2') {
        const nombre = prompt('Nombre: ').trim();
        const matricula = prompt('Matrícula: ').trim();
        try {
          const id = crearUsuario(nombre, matricula);
          console.log(`✔ Usuario creado con ID ${id}\n`);
        } catch (e) {
          if (String(e).includes('UNIQUE constraint failed')) {
            console.log('✖ Ya existe un usuario con esa matrícula.\n');
          } else {
            throw e;
          }
        }

      } else if (op === '3') {
        const libros = listarLibros();
        printTabla(['ID', 'Título', 'Autor', 'Año'], libros.map(l => [l.id, l.titulo, l.autor, l.anio]));
        const libroId = pedirInt('ID del libro a prestar: ');
        const mat = prompt('Matrícula del usuario: ').trim();
        const usuario = buscarUsuarioPorMatricula(mat);
        if (!usuario) {
          console.log('✖ No existe un usuario con esa matrícula.\n');
        } else {
          const prestamoId = crearPrestamo(usuario.id, libroId);
          console.log(`✔ Préstamo creado con ID ${prestamoId}\n`);
        }

      } else if (op === '4') {
        const activos = listarPrestamos(true);
        printTabla(
          ['ID', 'Nombre', 'Matrícula', 'Título', 'Autor', 'Fecha préstamo', 'Fecha devolución', 'Devuelto'],
          activos.map(p => [p.id, p.nombre, p.matricula, p.titulo, p.autor, p.fecha_prestamo, p.fecha_devolucion, p.devuelto])
        );
        const prestamoId = pedirInt('ID del préstamo a devolver: ');
        devolverLibro(prestamoId);
        console.log('✔ Devolución registrada.\n');

      } else if (op === '5') {
        const rows = listarLibros();
        printTabla(['ID', 'Título', 'Autor', 'Año'], rows.map(l => [l.id, l.titulo, l.autor, l.anio]));

      } else if (op === '6') {
        const rows = listarUsuarios();
        printTabla(['ID', 'Nombre', 'Matrícula'], rows.map(u => [u.id, u.nombre, u.matricula]));

      } else if (op === '7') {
        const rows = listarPrestamos(true);
        printTabla(
          ['ID', 'Nombre', 'Matrícula', 'Título', 'Autor', 'Fecha préstamo', 'Fecha devolución', 'Devuelto'],
          rows.map(p => [p.id, p.nombre, p.matricula, p.titulo, p.autor, p.fecha_prestamo, p.fecha_devolucion, p.devuelto])
        );

      } else if (op === '8') {
        const rows = listarPrestamos(false);
        printTabla(
          ['ID', 'Nombre', 'Matrícula', 'Título', 'Autor', 'Fecha préstamo', 'Fecha devolución', 'Devuelto'],
          rows.map(p => [p.id, p.nombre, p.matricula, p.titulo, p.autor, p.fecha_prestamo, p.fecha_devolucion, p.devuelto])
        );

      } else if (op === '0') {
        console.log('¡Hasta luego!');
        process.exit(0);

      } else {
        console.log('Opción no válida.\n');
      }
    } catch (err) {
      console.error('✖ Error:', err.message || err);
      console.log();
    }
  }
}

main();
