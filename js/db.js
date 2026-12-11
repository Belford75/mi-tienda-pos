let db = null;
let sqlModule = null;
let carrito = [];

function mostrarNotificacion(mensaje, tipo = "info") {
  const contenedor = document.getElementById("toast-container");
  if (!contenedor) return;

  const toast = document.createElement("div");
  toast.className = `toast ${tipo}`;
  toast.textContent = mensaje;
  contenedor.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-6px)";
    toast.style.transition = "all 0.2s ease";
    setTimeout(() => toast.remove(), 220);
  }, 3600);
}

function pedirConfirmacion({ titulo = "Confirmar", mensaje, textoAceptar = "Aceptar", estiloAceptar = "btn-primary" }) {
  return new Promise((resolve) => {
    const backdrop = document.getElementById("modal-confirm");
    const titleEl = document.getElementById("modal-confirm-title");
    const textEl = document.getElementById("modal-confirm-text");
    const btnAccept = document.getElementById("modal-accept-btn");
    const btnCancel = document.getElementById("modal-cancel-btn");

    if (!backdrop || !btnAccept || !btnCancel) {
      resolve(window.confirm(mensaje));
      return;
    }

    titleEl.textContent = titulo;
    textEl.textContent = mensaje;
    btnAccept.textContent = textoAceptar;
    btnAccept.className = `btn ${estiloAceptar}`;

    const limpiarYResolver = (resultado) => {
      backdrop.classList.remove("active");
      btnAccept.removeEventListener("click", onAccept);
      btnCancel.removeEventListener("click", onCancel);
      backdrop.removeEventListener("click", onBackdropClick);
      resolve(resultado);
    };

    const onAccept = () => limpiarYResolver(true);
    const onCancel = () => limpiarYResolver(false);
    const onBackdropClick = (e) => {
      if (e.target === backdrop) limpiarYResolver(false);
    };

    btnAccept.addEventListener("click", onAccept);
    btnCancel.addEventListener("click", onCancel);
    backdrop.addEventListener("click", onBackdropClick);
    backdrop.classList.add("active");
  });
}

async function obtenerSql() {
  if (!sqlModule) {
    sqlModule = await initSqlJs({
      locateFile: (file) =>
        `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/${file}`,
    });
  }
  return sqlModule;
}

async function iniciarBaseDeDatos() {
  const SQL = await obtenerSql();
  const datosGuardados = await localforage.getItem("mi_tienda_db");

  if (datosGuardados) {
    db = new SQL.Database(new Uint8Array(datosGuardados));
  } else {
    db = new SQL.Database();
    crearTablas();
    await guardarEnDispositivo();
  }
}

function crearTablas() {
  db.run(`
    CREATE TABLE IF NOT EXISTS productos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo_barras TEXT,
      nombre TEXT NOT NULL,
      precio_compra REAL NOT NULL,
      precio_venta REAL NOT NULL,
      stock_actual REAL NOT NULL,
      stock_minimo REAL DEFAULT 5
    );

    CREATE TABLE IF NOT EXISTS clientes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL,
      telefono TEXT,
      apodo_nota TEXT,
      saldo_deuda REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ventas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER,
      fecha TEXT NOT NULL,
      total REAL NOT NULL,
      tipo_pago TEXT NOT NULL,
      estado TEXT NOT NULL,
      FOREIGN KEY (cliente_id) REFERENCES clientes(id)
    );

    CREATE TABLE IF NOT EXISTS detalle_ventas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      venta_id INTEGER NOT NULL,
      producto_id INTEGER NOT NULL,
      cantidad REAL NOT NULL,
      precio_unit REAL NOT NULL,
      costo_unit REAL NOT NULL,
      FOREIGN KEY (venta_id) REFERENCES ventas(id),
      FOREIGN KEY (producto_id) REFERENCES productos(id)
    );

    CREATE TABLE IF NOT EXISTS pagos_deudas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL,
      fecha TEXT NOT NULL,
      monto_abonado REAL NOT NULL,
      metodo_pago TEXT NOT NULL,
      FOREIGN KEY (cliente_id) REFERENCES clientes(id)
    );
  `);
}

async function guardarEnDispositivo() {
  if (!db) return;
  const binario = db.export();
  await localforage.setItem("mi_tienda_db", binario);
}

function descargarRespaldo() {
  if (!db) {
    mostrarNotificacion("La base de datos aún no está lista.", "error");
    return;
  }

  const nombreArchivo = `respaldo_tienda_${new Date().toISOString().slice(0, 10)}.sqlite`;
  const binario = db.export();
  const blob = new Blob([binario], { type: "application/x-sqlite3" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  mostrarNotificacion(`Respaldo "${nombreArchivo}" guardado en tu carpeta de Descargas.`, "success");
}

function abrirSelectorRespaldo() {
  mostrarNotificacion("Busca tu archivo .sqlite en Descargas (o en tu carpeta Respaldos_Tienda).", "info");
  document.getElementById("input-respaldo").click();
}

function esCabeceraSqliteValida(bytes) {
  const firma = "SQLite format 3\0";
  if (bytes.length < firma.length) return false;
  for (let i = 0; i < firma.length; i++) {
    if (bytes[i] !== firma.charCodeAt(i)) return false;
  }
  return true;
}

async function importarRespaldo(event) {
  const input = event.target;
  const file = input && input.files ? input.files[0] : null;
  if (!file) return;

  const confirmado = await pedirConfirmacion({
    titulo: "Restaurar copia de seguridad",
    mensaje: `Se reemplazarán los datos actuales por los del archivo "${file.name}". Esta acción no se puede deshacer.`,
    textoAceptar: "Sí, restaurar",
    estiloAceptar: "btn-success",
  });

  if (!confirmado) {
    input.value = "";
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (!esCabeceraSqliteValida(bytes)) {
      mostrarNotificacion("El archivo seleccionado no es una base de datos SQLite válida.", "error");
      return;
    }

    const SQL = await obtenerSql();
    const nuevaDb = new SQL.Database(bytes);

    const chequeo = nuevaDb.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='productos'"
    );
    if (!chequeo.length || !chequeo[0].values.length) {
      nuevaDb.close();
      mostrarNotificacion("El archivo SQLite no contiene las tablas de la tienda.", "error");
      return;
    }

    if (db) db.close();
    db = nuevaDb;
    carrito = [];

    await guardarEnDispositivo();
    if (typeof refrescarTodo === "function") {
      refrescarTodo();
    }
    mostrarNotificacion("Respaldo restaurado correctamente.", "success");
  } catch (error) {
    console.error("Error al restaurar respaldo:", error);
    mostrarNotificacion("No se pudo restaurar el respaldo.", "error");
  } finally {
    input.value = "";
  }
}