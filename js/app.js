let productosDisponibles = [];
let catalogoProductos = [];
let listaDeudores = [];
let deudorSeleccionadoId = null;
let modoImpresionActual = "reporte"; // "reporte" | "deudor"
let html5QrScanner = null;
let escaneandoActivo = false;
let modoEscanerActual = null; // "producto" | "venta" | "edicion" | null
let tabReporteActual = "ventas"; // "ventas" | "productos"

window.addEventListener("DOMContentLoaded", async () => {
  try {
    await iniciarBaseDeDatos();
    inicializarFechasReporte();
    refrescarTodo();
  } catch (err) {
    console.error("Error al iniciar la aplicación:", err);
    mostrarNotificacion("No se pudo iniciar la base de datos local.", "error");
  }
});

function cambiarVista(vistaId, btnElemento) {
  if (escaneandoActivo) {
    detenerEscaner();
  }

  document
    .querySelectorAll(".view")
    .forEach((v) => v.classList.remove("active"));
  document
    .querySelectorAll(".nav-btn")
    .forEach((b) => b.classList.remove("active"));

  const vista = document.getElementById(vistaId);
  if (vista) vista.classList.add("active");
  if (btnElemento) btnElemento.classList.add("active");

  if (vistaId === "vista-deudores") {
    mostrarDeudores();
  } else if (vistaId === "vista-reportes") {
    generarReportes();
  }
}

function refrescarTodo() {
  if (!db) return;
  actualizarDashboard();
  cargarSelectProductos();
  renderCarrito();
  mostrarProductos();
  cargarSelectorClientesFiado();
  mostrarDeudores();
  generarReportes();
}

function obtenerFechaLocalIso(fechaObj = new Date()) {
  const offsetMs = fechaObj.getTimezoneOffset() * 60000;
  return new Date(fechaObj.getTime() - offsetMs).toISOString().slice(0, 10);
}

function obtenerFechaHoraLocalInput(fechaObj = new Date()) {
  const offsetMs = fechaObj.getTimezoneOffset() * 60000;
  return new Date(fechaObj.getTime() - offsetMs).toISOString().slice(0, 16);
}

function formatearFechaLocalCorta(fechaIso) {
  if (!fechaIso) return "—";
  const fechaObj = new Date(fechaIso);
  if (Number.isNaN(fechaObj.getTime())) {
    return String(fechaIso).replace("T", " ").slice(0, 16);
  }
  const dia = String(fechaObj.getDate()).padStart(2, "0");
  const mes = String(fechaObj.getMonth() + 1).padStart(2, "0");
  const anio = fechaObj.getFullYear();
  const hora = String(fechaObj.getHours()).padStart(2, "0");
  const min = String(fechaObj.getMinutes()).padStart(2, "0");
  return `${dia}/${mes}/${anio} ${hora}:${min}`;
}

// --- DASHBOARD E INFORMES ---
function actualizarDashboard() {
  const hoy = obtenerFechaLocalIso();

  const resVentas = db.exec(
    "SELECT COALESCE(SUM(total), 0), COUNT(id) FROM ventas WHERE estado NOT IN ('ANULADA', 'SALDO_INICIAL') AND date(fecha, 'localtime') = ?",
    [hoy],
  );
  const totalHoy = resVentas.length ? resVentas[0].values[0][0] : 0;
  const cantVentasHoy = resVentas.length ? resVentas[0].values[0][1] : 0;

  // Ganancia cobrada hoy: solo ventas al contado (excluye FIADO por cobrar)
  const resGanancia = db.exec(
    `SELECT COALESCE(SUM((dv.precio_unit - dv.costo_unit) * dv.cantidad), 0)
     FROM detalle_ventas dv
     INNER JOIN ventas v ON v.id = dv.venta_id
     WHERE v.estado NOT IN ('ANULADA', 'SALDO_INICIAL')
       AND v.tipo_pago != 'FIADO'
       AND date(v.fecha, 'localtime') = ?`,
    [hoy],
  );
  const gananciaHoy = resGanancia.length ? resGanancia[0].values[0][0] : 0;

  document.getElementById("kpi-ventas-hoy").textContent =
    Number(totalHoy).toFixed(2);
  document.getElementById("kpi-ganancia-hoy").textContent =
    Number(gananciaHoy).toFixed(2);
  document.getElementById("kpi-tickets-hoy").textContent =
    `${cantVentasHoy} venta(s) hoy`;
}

// --- MÓDULO DE VENTAS (POS) ---
function cargarSelectProductos() {
  const resultado = db.exec(
    "SELECT id, codigo_barras, nombre, precio_venta, precio_compra, stock_actual FROM productos WHERE stock_actual > 0 ORDER BY nombre ASC",
  );

  productosDisponibles = resultado.length
    ? resultado[0].values.map(
        ([id, codigo, nombre, precioVenta, precioCompra, stock]) => ({
          id,
          codigo: codigo ? String(codigo) : "",
          nombre,
          precioVenta: Number(precioVenta),
          precioCompra: Number(precioCompra),
          stock: Number(stock),
        }),
      )
    : [];

  filtrarProductosVenta();
}

function alternarSelectorClienteVenta() {
  const tipoPago = document.getElementById("tipo-pago")?.value;
  const wrap = document.getElementById("wrap-cliente-fiado");
  if (!wrap) return;

  if (tipoPago === "FIADO") {
    wrap.style.display = "block";
    cargarSelectorClientesFiado();
  } else {
    wrap.style.display = "none";
  }
}

function cargarSelectorClientesFiado() {
  const select = document.getElementById("sel-cliente-fiado");
  if (!select || !db) return;

  const res = db.exec(
    "SELECT id, nombre, saldo_deuda FROM clientes ORDER BY nombre ASC",
  );

  select.innerHTML = "";
  if (!res.length || !res[0].values.length) {
    select.innerHTML =
      '<option value="">Crea un cliente en Deudores primero</option>';
    return;
  }

  select.innerHTML +=
    '<option value="">-- Selecciona cliente deudor --</option>';
  res[0].values.forEach(([id, nombre, saldo]) => {
    select.innerHTML += `<option value="${id}">${nombre} (Debe: ${Number(saldo).toFixed(2)})</option>`;
  });
}

function filtrarProductosVenta() {
  const inputBuscador = document.getElementById("buscar-producto");
  const texto = inputBuscador ? inputBuscador.value.trim().toLowerCase() : "";

  if (!texto) {
    renderOpcionesVenta(productosDisponibles.slice(0, 25));
    return;
  }

  const coincidenciaExactaCodigo = productosDisponibles.find(
    (p) => p.codigo && p.codigo.toLowerCase() === texto,
  );

  if (coincidenciaExactaCodigo) {
    renderOpcionesVenta([coincidenciaExactaCodigo]);
    const select = document.getElementById("sel-producto");
    if (select && select.options.length > 0) {
      select.selectedIndex = 0;
    }
    const cantInput = document.getElementById("cant-venta");
    if (cantInput) {
      if (!cantInput.value || parseFloat(cantInput.value) <= 0) {
        cantInput.value = "1";
      }
      cantInput.focus();
      cantInput.select();
    }
    return;
  }

  const filtrados = productosDisponibles
    .filter(
      (p) =>
        p.nombre.toLowerCase().includes(texto) ||
        p.codigo.toLowerCase().includes(texto),
    )
    .slice(0, 25);

  renderOpcionesVenta(filtrados);
}

function manejarEnterBuscadorVenta(event) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  filtrarProductosVenta();
  const select = document.getElementById("sel-producto");
  if (select && select.options.length > 0 && select.options[0].value) {
    select.selectedIndex = 0;
    const cantInput = document.getElementById("cant-venta");
    if (cantInput) {
      if (!cantInput.value || parseFloat(cantInput.value) <= 0) {
        cantInput.value = "1";
      }
      cantInput.focus();
      cantInput.select();
    }
  }
}

function renderOpcionesVenta(lista) {
  const select = document.getElementById("sel-producto");
  select.innerHTML = "";

  if (!lista.length) {
    select.innerHTML = '<option value="">Sin coincidencias</option>';
    return;
  }

  lista.forEach((p) => {
    const etiquetaCodigo = p.codigo ? ` [${p.codigo}]` : "";
    select.innerHTML += `
      <option value="${p.id}" data-nombre="${p.nombre}" data-venta="${p.precioVenta}" data-compra="${p.precioCompra}" data-stock="${p.stock}">
        ${p.nombre}${etiquetaCodigo} — ${p.precioVenta.toFixed(2)} (Disp: ${p.stock})
      </option>
    `;
  });

  if (select.options.length > 0 && select.options[0].value) {
    select.selectedIndex = 0;
  }
}

function agregarProductoObjetoAlCarrito(producto, cantidadSolicitada) {
  const cantidad = parseFloat(cantidadSolicitada);
  if (isNaN(cantidad) || cantidad <= 0) {
    mostrarNotificacion("Ingresa una cantidad válida mayor a 0.", "error");
    return false;
  }

  const existente = carrito.find((item) => item.productoId === producto.id);
  const totalSolicitado = (existente ? existente.cantidad : 0) + cantidad;

  if (totalSolicitado > producto.stock) {
    mostrarNotificacion(
      `Stock insuficiente. Solo quedan ${producto.stock} en inventario.`,
      "error",
    );
    return false;
  }

  if (existente) {
    existente.cantidad = totalSolicitado;
  } else {
    carrito.push({
      productoId: producto.id,
      nombre: producto.nombre,
      cantidad,
      precioUnit: producto.precioVenta,
      costoUnit: producto.precioCompra,
    });
  }

  const cantInput = document.getElementById("cant-venta");
  if (cantInput) cantInput.value = "1";

  const buscador = document.getElementById("buscar-producto");
  if (buscador && buscador.value) {
    buscador.value = "";
    filtrarProductosVenta();
  }

  renderCarrito();
  return true;
}

function agregarAlCarrito() {
  const select = document.getElementById("sel-producto");
  const cantInput = document.getElementById("cant-venta");
  const option = select.options[select.selectedIndex];

  if (!option || !option.value) {
    mostrarNotificacion("Selecciona un producto de la lista.", "error");
    return;
  }

  const productoId = parseInt(option.value, 10);
  const producto = {
    id: productoId,
    nombre: option.dataset.nombre,
    precioVenta: parseFloat(option.dataset.venta),
    precioCompra: parseFloat(option.dataset.compra),
    stock: parseFloat(option.dataset.stock),
  };

  agregarProductoObjetoAlCarrito(producto, cantInput.value);
}

async function iniciarEscanerVenta() {
  await arrancarEscaner(
    "venta",
    "lector-camara-venta-wrap",
    "lector-camara-venta",
    async (codigoLimpio) => {
      const producto = productosDisponibles.find(
        (p) =>
          p.codigo && p.codigo.toLowerCase() === codigoLimpio.toLowerCase(),
      );

      await detenerEscaner();

      if (!producto) {
        mostrarNotificacion(
          `No se encontró producto activo con código "${codigoLimpio}".`,
          "error",
        );
        return;
      }

      const cantInput = document.getElementById("cant-venta");
      const cantidadActual =
        cantInput && parseFloat(cantInput.value) > 0
          ? parseFloat(cantInput.value)
          : 1;
      const agregado = agregarProductoObjetoAlCarrito(producto, cantidadActual);

      if (agregado) {
        mostrarNotificacion(
          `Agregado al carrito: ${producto.nombre} (${cantidadActual})`,
          "success",
        );
      }
    },
  );
}

function quitarDelCarrito(index) {
  carrito.splice(index, 1);
  renderCarrito();
}

function renderCarrito() {
  const tbody = document.getElementById("tabla-carrito");
  tbody.innerHTML = "";

  let total = 0;
  let ganancia = 0;

  carrito.forEach((item, idx) => {
    const subtotal = item.cantidad * item.precioUnit;
    ganancia += (item.precioUnit - item.costoUnit) * item.cantidad;
    total += subtotal;

    tbody.innerHTML += `
      <tr>
        <td>${item.nombre}</td>
        <td>${item.cantidad}</td>
        <td>${subtotal.toFixed(2)}</td>
        <td><button type="button" class="btn btn-danger btn-sm" onclick="quitarDelCarrito(${idx})">Quitar</button></td>
      </tr>
    `;
  });

  document.getElementById("carrito-total").textContent = total.toFixed(2);
  document.getElementById("carrito-ganancia").textContent = ganancia.toFixed(2);
}

async function confirmarVenta() {
  if (!carrito.length) {
    mostrarNotificacion(
      "Agrega al menos un producto antes de cobrar.",
      "error",
    );
    return;
  }

  const tipoPago = document.getElementById("tipo-pago").value;
  let clienteId = null;
  let estadoVenta = "PAGADA";

  if (tipoPago === "FIADO") {
    const selCliente = document.getElementById("sel-cliente-fiado");
    clienteId =
      selCliente && selCliente.value ? parseInt(selCliente.value, 10) : null;
    if (!clienteId) {
      mostrarNotificacion(
        "Selecciona el cliente deudor para registrar el fiado.",
        "error",
      );
      return;
    }
    estadoVenta = "FIADO";
  }

  const fechaIso = new Date().toISOString();
  const totalVenta = carrito.reduce(
    (sum, i) => sum + i.cantidad * i.precioUnit,
    0,
  );

  db.run(
    "INSERT INTO ventas (cliente_id, fecha, total, tipo_pago, estado) VALUES (?, ?, ?, ?, ?)",
    [clienteId, fechaIso, totalVenta, tipoPago, estadoVenta],
  );

  const ventaId = db.exec("SELECT last_insert_rowid()")[0].values[0][0];

  for (const item of carrito) {
    db.run(
      "INSERT INTO detalle_ventas (venta_id, producto_id, cantidad, precio_unit, costo_unit) VALUES (?, ?, ?, ?, ?)",
      [
        ventaId,
        item.productoId,
        item.cantidad,
        item.precioUnit,
        item.costoUnit,
      ],
    );
    db.run(
      "UPDATE productos SET stock_actual = stock_actual - ? WHERE id = ?",
      [item.cantidad, item.productoId],
    );
  }

  if (clienteId && tipoPago === "FIADO") {
    db.run(
      "UPDATE clientes SET saldo_deuda = COALESCE(saldo_deuda, 0) + ? WHERE id = ?",
      [totalVenta, clienteId],
    );
  }

  await guardarEnDispositivo();
  carrito = [];
  document.getElementById("tipo-pago").value = "EFECTIVO";
  alternarSelectorClienteVenta();
  refrescarTodo();

  if (tipoPago === "FIADO") {
    mostrarNotificacion(
      `Fiado por ${totalVenta.toFixed(2)} sumado a la deuda del cliente.`,
      "success",
    );
  } else {
    mostrarNotificacion(
      `Venta por ${totalVenta.toFixed(2)} registrada correctamente.`,
      "success",
    );
  }
}

// --- ESCÁNER DE CÁMARA COMPARTIDO ---
async function arrancarEscaner(modo, wrapId, elementId, onDecodedCallback) {
  if (typeof Html5Qrcode === "undefined") {
    mostrarNotificacion(
      "No se cargó el lector de cámara. Verifica tu conexión o escribe el código.",
      "error",
    );
    return;
  }

  if (escaneandoActivo) {
    await detenerEscaner();
  }

  const wrap = document.getElementById(wrapId);
  if (wrap) wrap.style.display = "block";

  try {
    html5QrScanner = new Html5Qrcode(elementId);
    escaneandoActivo = true;
    modoEscanerActual = modo;

    await html5QrScanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 240, height: 140 } },
      async (decodedText) => {
        if (!escaneandoActivo) return;
        const codigoLimpio = String(decodedText || "").trim();
        if (!codigoLimpio) return;
        await onDecodedCallback(codigoLimpio);
      },
      () => {},
    );
  } catch (err) {
    console.error("Error al iniciar cámara:", err);
    escaneandoActivo = false;
    modoEscanerActual = null;
    if (wrap) wrap.style.display = "none";
    mostrarNotificacion(
      "No se pudo acceder a la cámara. Revisa permisos o escribe el código.",
      "error",
    );
  }
}

async function detenerEscaner() {
  const prodWrap = document.getElementById("lector-camara-wrap");
  const ventaWrap = document.getElementById("lector-camara-venta-wrap");
  const editWrap = document.getElementById("lector-camara-edit-wrap");

  if (html5QrScanner && escaneandoActivo) {
    try {
      await html5QrScanner.stop();
      await html5QrScanner.clear();
    } catch (err) {
      console.error("Error al detener cámara:", err);
    }
  }

  html5QrScanner = null;
  escaneandoActivo = false;
  modoEscanerActual = null;

  if (prodWrap) prodWrap.style.display = "none";
  if (ventaWrap) ventaWrap.style.display = "none";
  if (editWrap) editWrap.style.display = "none";
}

// --- MÓDULO DE PRODUCTOS / INVENTARIO ---
function construirCodigoInterno() {
  const aleatorio = Math.floor(1000 + Math.random() * 9000);
  const sufijo = Date.now().toString().slice(-3);
  return `INT-${aleatorio}${sufijo}`;
}

function generarCodigoInterno() {
  const inputCodigo = document.getElementById("prod-codigo");
  inputCodigo.value = construirCodigoInterno();
  mostrarNotificacion(
    "Código interno generado para producto sin etiqueta.",
    "info",
  );
}

function generarCodigoInternoEdicion() {
  const inputCodigo = document.getElementById("edit-prod-codigo");
  inputCodigo.value = construirCodigoInterno();
  mostrarNotificacion("Código interno generado.", "info");
}

async function iniciarEscanerProducto() {
  await arrancarEscaner(
    "producto",
    "lector-camara-wrap",
    "lector-camara-prod",
    async (codigoLimpio) => {
      document.getElementById("prod-codigo").value = codigoLimpio;
      await detenerEscaner();
      mostrarNotificacion(`Código escaneado: ${codigoLimpio}`, "success");
    },
  );
}

async function iniciarEscanerEdicion() {
  await arrancarEscaner(
    "edicion",
    "lector-camara-edit-wrap",
    "lector-camara-edit",
    async (codigoLimpio) => {
      document.getElementById("edit-prod-codigo").value = codigoLimpio;
      await detenerEscaner();
      mostrarNotificacion(`Código escaneado: ${codigoLimpio}`, "success");
    },
  );
}

async function guardarProducto(event) {
  event.preventDefault();

  const nombre = document.getElementById("prod-nombre").value.trim();
  const compra = parseFloat(document.getElementById("prod-compra").value);
  const venta = parseFloat(document.getElementById("prod-venta").value);
  const stock = parseFloat(document.getElementById("prod-stock").value);
  const codigoRaw = document.getElementById("prod-codigo").value.trim();
  const codigoBarras = codigoRaw ? codigoRaw : null;

  if (!nombre || isNaN(compra) || isNaN(venta) || isNaN(stock) || stock < 0) {
    mostrarNotificacion(
      "Revisa que los precios y el stock sean válidos.",
      "error",
    );
    return;
  }

  db.run(
    "INSERT INTO productos (codigo_barras, nombre, precio_compra, precio_venta, stock_actual) VALUES (?, ?, ?, ?, ?)",
    [codigoBarras, nombre, compra, venta, stock],
  );

  await guardarEnDispositivo();
  if (escaneandoActivo && modoEscanerActual === "producto") {
    await detenerEscaner();
  }
  refrescarTodo();
  event.target.reset();
  mostrarNotificacion(
    `Producto "${nombre}" guardado en el inventario.`,
    "success",
  );
}

function abrirModalEditarProducto(productoId) {
  const prod = catalogoProductos.find((p) => p.id === productoId);
  if (!prod) {
    mostrarNotificacion("No se encontró el producto para modificar.", "error");
    return;
  }

  document.getElementById("edit-prod-id").value = prod.id;
  document.getElementById("edit-prod-nombre").value = prod.nombre;
  document.getElementById("edit-prod-compra").value = prod.compra;
  document.getElementById("edit-prod-venta").value = prod.venta;
  document.getElementById("edit-prod-stock").value = prod.stock;
  document.getElementById("edit-prod-codigo").value = prod.codigo;

  document.getElementById("modal-editar-producto").classList.add("active");
}

async function cerrarModalEditarProducto() {
  if (escaneandoActivo && modoEscanerActual === "edicion") {
    await detenerEscaner();
  }
  const modal = document.getElementById("modal-editar-producto");
  if (modal) modal.classList.remove("active");
}

async function actualizarProducto(event) {
  event.preventDefault();

  const id = parseInt(document.getElementById("edit-prod-id").value, 10);
  const nombre = document.getElementById("edit-prod-nombre").value.trim();
  const compra = parseFloat(document.getElementById("edit-prod-compra").value);
  const venta = parseFloat(document.getElementById("edit-prod-venta").value);
  const stock = parseFloat(document.getElementById("edit-prod-stock").value);
  const codigoRaw = document.getElementById("edit-prod-codigo").value.trim();
  const codigoBarras = codigoRaw ? codigoRaw : null;

  if (
    isNaN(id) ||
    !nombre ||
    isNaN(compra) ||
    isNaN(venta) ||
    isNaN(stock) ||
    stock < 0
  ) {
    mostrarNotificacion(
      "Revisa que los datos y precios sean válidos.",
      "error",
    );
    return;
  }

  db.run(
    `UPDATE productos
     SET codigo_barras = ?, nombre = ?, precio_compra = ?, precio_venta = ?, stock_actual = ?
     WHERE id = ?`,
    [codigoBarras, nombre, compra, venta, stock, id],
  );

  carrito = carrito.map((item) =>
    item.productoId === id
      ? { ...item, nombre, precioUnit: venta, costoUnit: compra }
      : item,
  );

  await guardarEnDispositivo();
  await cerrarModalEditarProducto();
  refrescarTodo();
  mostrarNotificacion(`Producto "${nombre}" actualizado.`, "success");
}

async function eliminarProducto(productoId) {
  const prod = catalogoProductos.find((p) => p.id === productoId);
  if (!prod) return;

  const resUso = db.exec(
    "SELECT COUNT(id) FROM detalle_ventas WHERE producto_id = ?",
    [productoId],
  );
  const tieneVentas = resUso.length
    ? Number(resUso[0].values[0][0]) > 0
    : false;

  const mensaje = tieneVentas
    ? `"${prod.nombre}" ya forma parte de ventas registradas. Para conservar tu historial de ganancias y reportes, se pondrá su stock en 0 y se retirará de la venta. ¿Continuar?`
    : `¿Seguro que deseas eliminar "${prod.nombre}" del inventario? Esta acción no se puede deshacer.`;

  const confirmado = await pedirConfirmacion({
    titulo: tieneVentas ? "Retirar producto" : "Eliminar producto",
    mensaje,
    textoAceptar: tieneVentas ? "Retirar (stock 0)" : "Eliminar",
    estiloAceptar: "btn-danger",
  });

  if (!confirmado) return;

  if (tieneVentas) {
    db.run("UPDATE productos SET stock_actual = 0 WHERE id = ?", [productoId]);
    carrito = carrito.filter((item) => item.productoId !== productoId);
    await guardarEnDispositivo();
    refrescarTodo();
    mostrarNotificacion(
      `"${prod.nombre}" retirado del stock (stock en 0).`,
      "success",
    );
  } else {
    db.run("DELETE FROM productos WHERE id = ?", [productoId]);
    carrito = carrito.filter((item) => item.productoId !== productoId);
    await guardarEnDispositivo();
    refrescarTodo();
    mostrarNotificacion(
      `"${prod.nombre}" eliminado del inventario.`,
      "success",
    );
  }
}

function mostrarProductos() {
  const tbody = document.getElementById("tabla-productos");
  tbody.innerHTML = "";

  const resultado = db.exec(
    "SELECT id, codigo_barras, nombre, precio_compra, precio_venta, stock_actual, stock_minimo FROM productos ORDER BY nombre ASC",
  );

  catalogoProductos = resultado.length
    ? resultado[0].values.map(
        ([id, codigo, nombre, compra, venta, stock, minimo]) => ({
          id: Number(id),
          codigo: codigo ? String(codigo) : "",
          nombre,
          compra: Number(compra),
          venta: Number(venta),
          stock: Number(stock),
          minimo: Number(minimo || 0),
        }),
      )
    : [];

  catalogoProductos.forEach((p) => {
    const claseStock = p.stock <= p.minimo ? "stock-bajo" : "";
    const margen = (p.venta - p.compra).toFixed(2);
    const textoCodigo = p.codigo
      ? `<code>${p.codigo}</code>`
      : `<span style="color: var(--muted);">Sin código</span>`;

    tbody.innerHTML += `
      <tr>
        <td><strong>${p.nombre}</strong></td>
        <td>${textoCodigo}</td>
        <td>${p.compra.toFixed(2)}</td>
        <td>${p.venta.toFixed(2)}</td>
        <td>+${margen}</td>
        <td class="${claseStock}">${p.stock}</td>
        <td>
          <div class="action-buttons">
            <button type="button" class="btn-icon edit" title="Modificar producto" aria-label="Modificar producto" onclick="abrirModalEditarProducto(${p.id})">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
            </button>
            <button type="button" class="btn-icon delete" title="Eliminar o retirar producto" aria-label="Eliminar producto" onclick="eliminarProducto(${p.id})">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
                <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `;
  });
}

// --- MÓDULO DE DEUDORES Y FIADOS ---
async function guardarDeudor(event) {
  event.preventDefault();

  const nombre = document.getElementById("deudor-nombre").value.trim();
  const telefono =
    document.getElementById("deudor-telefono").value.trim() || null;
  const nota = document.getElementById("deudor-nota").value.trim() || null;
  const saldoInicial = parseFloat(
    document.getElementById("deudor-saldo-inicial").value || "0",
  );

  if (!nombre || isNaN(saldoInicial) || saldoInicial < 0) {
    mostrarNotificacion(
      "Ingresa un nombre de cliente y un saldo válido.",
      "error",
    );
    return;
  }

  db.run(
    "INSERT INTO clientes (nombre, telefono, apodo_nota, saldo_deuda) VALUES (?, ?, ?, ?)",
    [nombre, telefono, nota, saldoInicial],
  );

  if (saldoInicial > 0) {
    const clienteId = db.exec("SELECT last_insert_rowid()")[0].values[0][0];
    const fechaIso = new Date().toISOString();
    db.run(
      "INSERT INTO ventas (cliente_id, fecha, total, tipo_pago, estado) VALUES (?, ?, ?, 'FIADO', 'SALDO_INICIAL')",
      [clienteId, fechaIso, saldoInicial],
    );
  }

  await guardarEnDispositivo();
  event.target.reset();
  document.getElementById("deudor-saldo-inicial").value = "0";
  refrescarTodo();
  mostrarNotificacion(`Cliente "${nombre}" registrado en Deudores.`, "success");
}

function mostrarDeudores() {
  if (!db) return;
  const tbody = document.getElementById("tabla-deudores");
  if (!tbody) return;

  const res = db.exec(`
    SELECT
      c.id,
      c.nombre,
      c.telefono,
      c.apodo_nota,
      COALESCE(c.saldo_deuda, 0) AS saldo_actual,
      COALESCE((
        SELECT SUM(v.total)
        FROM ventas v
        WHERE v.cliente_id = c.id AND v.tipo_pago = 'FIADO' AND v.estado != 'ANULADA'
      ), 0) AS total_fiado,
      COALESCE((
        SELECT SUM(p.monto_abonado)
        FROM pagos_deudas p
        WHERE p.cliente_id = c.id
      ), 0) AS total_abonado
    FROM clientes c
    WHERE COALESCE(c.saldo_deuda, 0) > 0
       OR EXISTS (SELECT 1 FROM ventas v WHERE v.cliente_id = c.id AND v.tipo_pago = 'FIADO' AND v.estado != 'ANULADA')
       OR EXISTS (SELECT 1 FROM pagos_deudas p WHERE p.cliente_id = c.id)
    ORDER BY c.saldo_deuda DESC, c.nombre ASC
  `);

  listaDeudores = res.length
    ? res[0].values.map(
        ([id, nombre, telefono, nota, saldo, totalFiado, totalAbonado]) => ({
          id: Number(id),
          nombre,
          telefono: telefono ? String(telefono) : "",
          nota: nota ? String(nota) : "",
          saldo: Number(saldo),
          totalFiado: Number(totalFiado),
          totalAbonado: Number(totalAbonado),
        }),
      )
    : [];

  const totalPorCobrar = listaDeudores.reduce(
    (sum, d) => sum + Math.max(0, d.saldo),
    0,
  );
  const cantActivos = listaDeudores.filter((d) => d.saldo > 0).length;

  document.getElementById("kpi-total-deudas").textContent =
    totalPorCobrar.toFixed(2);
  document.getElementById("kpi-cant-deudores").textContent =
    String(cantActivos);

  tbody.innerHTML = "";
  if (!listaDeudores.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="color: var(--muted); text-align: center;">No hay clientes deudores registrados todavía.</td></tr>`;
    return;
  }

  listaDeudores.forEach((d) => {
    const claseSaldo = d.saldo > 0 ? "debt-value" : "paid-value";

    tbody.innerHTML += `
      <tr>
        <td>
          <strong>${d.nombre}</strong>
          ${d.nota ? `<div class="sub-text">${d.nota}</div>` : ""}
        </td>
        <td>${d.totalFiado.toFixed(2)}</td>
        <td style="color: var(--success); font-weight: 600;">${d.totalAbonado.toFixed(2)}</td>
        <td class="${claseSaldo}">${d.saldo.toFixed(2)}</td>
        <td>
          <div class="action-buttons">
            <button type="button" class="btn btn-success btn-sm" onclick="abrirModalAbono(${d.id})" ${d.saldo <= 0 ? "disabled" : ""}>Abonar</button>
            <button type="button" class="btn btn-outline btn-sm" onclick="verFichaDeudor(${d.id})">Detalle</button>
            <button type="button" class="btn-wa" title="Enviar detalle por WhatsApp" aria-label="Enviar detalle por WhatsApp" onclick="enviarDetalleDeudorWhatsApp(${d.id})">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <path d="M20.52 3.48A11.82 11.82 0 0 0 12.07 0C5.5 0 .16 5.34.16 11.91c0 2.1.55 4.15 1.6 5.96L0 24l6.3-1.65a11.86 11.86 0 0 0 5.77 1.47h.01c6.57 0 11.91-5.34 11.91-11.91 0-3.18-1.24-6.17-3.47-8.43zm-8.44 18.34h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.85 9.85 0 0 1-1.51-5.28C2.15 6.46 6.6 2 12.08 2c2.64 0 5.12 1.03 6.98 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.48-4.46 9.93-9.87 9.93zm5.41-7.43c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.05 1.02-1.05 2.5s1.08 2.9 1.23 3.1c.15.2 2.12 3.24 5.14 4.54.72.31 1.28.5 1.72.64.72.23 1.38.2 1.9.12.58-.09 1.76-.72 2.01-1.41.25-.69.25-1.28.17-1.41-.07-.13-.27-.2-.57-.35z"/>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `;
  });

  if (deudorSeleccionadoId !== null) {
    verFichaDeudor(deudorSeleccionadoId, false);
  }
}

function abrirModalAbono(clienteId) {
  const deudor = listaDeudores.find((d) => d.id === clienteId);
  if (!deudor) return;

  document.getElementById("abono-cliente-id").value = deudor.id;
  document.getElementById("abono-cliente-resumen").textContent =
    `Cliente: ${deudor.nombre} · Saldo actual: ${deudor.saldo.toFixed(2)}`;
  const fechaInput = document.getElementById("abono-fecha");
  if (fechaInput) {
    fechaInput.value = obtenerFechaHoraLocalInput();
  }
  const montoInput = document.getElementById("abono-monto");
  montoInput.max = deudor.saldo.toFixed(2);
  montoInput.value = "";
  document.getElementById("abono-metodo").value = "EFECTIVO";

  document.getElementById("modal-abono-deuda").classList.add("active");
}

function cerrarModalAbono() {
  const modal = document.getElementById("modal-abono-deuda");
  if (modal) modal.classList.remove("active");
}

async function registrarAbonoCliente(event) {
  event.preventDefault();

  const clienteId = parseInt(
    document.getElementById("abono-cliente-id").value,
    10,
  );
  const monto = parseFloat(document.getElementById("abono-monto").value);
  const metodo = document.getElementById("abono-metodo").value;

  const deudor = listaDeudores.find((d) => d.id === clienteId);
  if (!deudor || isNaN(monto) || monto <= 0) {
    mostrarNotificacion("Ingresa un monto de abono válido.", "error");
    return;
  }

  if (monto > deudor.saldo + 0.0001) {
    mostrarNotificacion(
      `El abono (${monto.toFixed(2)}) no puede superar la deuda (${deudor.saldo.toFixed(2)}).`,
      "error",
    );
    return;
  }

  const fechaInputVal = document.getElementById("abono-fecha")?.value;
  const fechaParseada = fechaInputVal ? new Date(fechaInputVal) : new Date();
  const fechaIso = Number.isNaN(fechaParseada.getTime())
    ? new Date().toISOString()
    : fechaParseada.toISOString();
  const nuevoSaldo = Math.max(0, Number((deudor.saldo - monto).toFixed(2)));

  db.run(
    "INSERT INTO pagos_deudas (cliente_id, fecha, monto_abonado, metodo_pago) VALUES (?, ?, ?, ?)",
    [clienteId, fechaIso, monto, metodo],
  );

  db.run("UPDATE clientes SET saldo_deuda = ? WHERE id = ?", [
    nuevoSaldo,
    clienteId,
  ]);

  await guardarEnDispositivo();
  cerrarModalAbono();
  refrescarTodo();
  mostrarNotificacion(
    `Abono de ${monto.toFixed(2)} registrado a ${deudor.nombre}.`,
    "success",
  );
}

function recalcularSaldoDeudorEnDb(clienteId) {
  const resSaldo = db.exec(
    `SELECT
       COALESCE((
         SELECT SUM(v.total)
         FROM ventas v
         WHERE v.cliente_id = ? AND v.tipo_pago = 'FIADO' AND v.estado != 'ANULADA'
       ), 0) -
       COALESCE((
         SELECT SUM(p.monto_abonado)
         FROM pagos_deudas p
         WHERE p.cliente_id = ?
       ), 0)`,
    [clienteId, clienteId],
  );
  const saldoCalculado = resSaldo.length
    ? Math.max(0, Number(Number(resSaldo[0].values[0][0]).toFixed(2)))
    : 0;

  db.run("UPDATE clientes SET saldo_deuda = ? WHERE id = ?", [
    saldoCalculado,
    clienteId,
  ]);
  return saldoCalculado;
}

async function corregirAbonoCliente(abonoId, clienteId) {
  const resAbono = db.exec(
    "SELECT id, cliente_id, fecha, monto_abonado, metodo_pago FROM pagos_deudas WHERE id = ? AND cliente_id = ?",
    [abonoId, clienteId],
  );
  if (!resAbono.length || !resAbono[0].values.length) {
    mostrarNotificacion("No se encontró el abono para corregir.", "error");
    return;
  }

  const [, , fechaIso, montoActualRaw, metodoActual] = resAbono[0].values[0];
  const montoActual = Number(montoActualRaw);

  const resSaldoSinAbono = db.exec(
    `SELECT
       COALESCE((
         SELECT SUM(v.total)
         FROM ventas v
         WHERE v.cliente_id = ? AND v.tipo_pago = 'FIADO' AND v.estado != 'ANULADA'
       ), 0) -
       COALESCE((
         SELECT SUM(p.monto_abonado)
         FROM pagos_deudas p
         WHERE p.cliente_id = ? AND p.id != ?
       ), 0)`,
    [clienteId, clienteId, abonoId],
  );
  const maxPermitido = resSaldoSinAbono.length
    ? Math.max(0, Number(Number(resSaldoSinAbono[0].values[0][0]).toFixed(2)))
    : 0;

  const respuestaMonto = window.prompt(
    `Nuevo monto para el abono del ${formatearFechaLocalCorta(fechaIso)} (máximo permitido: ${maxPermitido.toFixed(2)}):`,
    montoActual.toFixed(2),
  );
  if (respuestaMonto === null) return;

  const nuevoMonto = parseFloat(String(respuestaMonto).replace(",", "."));
  if (isNaN(nuevoMonto) || nuevoMonto <= 0) {
    mostrarNotificacion("Ingresa un monto válido mayor a 0.", "error");
    return;
  }

  if (nuevoMonto > maxPermitido + 0.0001) {
    mostrarNotificacion(
      `El nuevo monto (${nuevoMonto.toFixed(2)}) supera la deuda disponible (${maxPermitido.toFixed(2)}).`,
      "error",
    );
    return;
  }

  const respuestaMetodo = window.prompt(
    `Método de pago (escribe EFECTIVO o QR_TRANSFERENCIA):`,
    metodoActual || "EFECTIVO",
  );
  if (respuestaMetodo === null) return;

  const metodoNormalizado =
    String(respuestaMetodo).trim().toUpperCase() === "QR_TRANSFERENCIA" ||
    String(respuestaMetodo).trim().toUpperCase().includes("QR")
      ? "QR_TRANSFERENCIA"
      : "EFECTIVO";

  db.run(
    "UPDATE pagos_deudas SET monto_abonado = ?, metodo_pago = ? WHERE id = ? AND cliente_id = ?",
    [nuevoMonto, metodoNormalizado, abonoId, clienteId],
  );
  recalcularSaldoDeudorEnDb(clienteId);

  await guardarEnDispositivo();
  refrescarTodo();
  mostrarNotificacion("Abono actualizado y saldo recalculado.", "success");
}

async function eliminarAbonoCliente(abonoId, clienteId) {
  const resAbono = db.exec(
    "SELECT fecha, monto_abonado, metodo_pago FROM pagos_deudas WHERE id = ? AND cliente_id = ?",
    [abonoId, clienteId],
  );
  if (!resAbono.length || !resAbono[0].values.length) {
    mostrarNotificacion("No se encontró el abono para eliminar.", "error");
    return;
  }

  const [fechaIso, montoRaw] = resAbono[0].values[0];
  const monto = Number(montoRaw);

  const confirmado = await pedirConfirmacion({
    titulo: "Eliminar abono",
    mensaje: `¿Seguro que deseas eliminar el abono de ${monto.toFixed(2)} registrado el ${formatearFechaLocalCorta(fechaIso)}? El saldo pendiente del cliente aumentará nuevamente.`,
    textoAceptar: "Eliminar abono",
    estiloAceptar: "btn-danger",
  });

  if (!confirmado) return;

  db.run("DELETE FROM pagos_deudas WHERE id = ? AND cliente_id = ?", [
    abonoId,
    clienteId,
  ]);
  recalcularSaldoDeudorEnDb(clienteId);

  await guardarEnDispositivo();
  refrescarTodo();
  mostrarNotificacion("Abono eliminado y saldo actualizado.", "success");
}

function verFichaDeudor(clienteId, hacerScroll = true) {
  const deudor = listaDeudores.find((d) => d.id === clienteId);
  if (!deudor) return;

  deudorSeleccionadoId = clienteId;
  const ficha = document.getElementById("ficha-deudor-detalle");
  ficha.style.display = "block";

  document.getElementById("ficha-deudor-titulo").textContent =
    `Estado de Cuenta — ${deudor.nombre}`;
  document.getElementById("ficha-deudor-subtitulo").textContent = deudor.nota
    ? `Nota: ${deudor.nota}`
    : "Detalle de compras a crédito y abonos";
  document.getElementById("ficha-total-fiado").textContent =
    deudor.totalFiado.toFixed(2);
  document.getElementById("ficha-total-abonado").textContent =
    deudor.totalAbonado.toFixed(2);
  document.getElementById("ficha-saldo-pendiente").textContent =
    deudor.saldo.toFixed(2);
  document.getElementById("ficha-telefono").textContent =
    deudor.telefono || "No registrado";

  const btnWa = document.getElementById("btn-enviar-whatsapp");
  btnWa.onclick = () => enviarDetalleDeudorWhatsApp(deudor.id);

  const tbodyCompras = document.getElementById("tabla-ficha-compras");
  tbodyCompras.innerHTML = "";
  const resCompras = db.exec(
    `SELECT v.id, v.fecha, v.total,
            GROUP_CONCAT(p.nombre || ' (' || dv.cantidad || ')', ', ')
     FROM ventas v
     LEFT JOIN detalle_ventas dv ON dv.venta_id = v.id
     LEFT JOIN productos p ON p.id = dv.producto_id
     WHERE v.cliente_id = ? AND v.tipo_pago = 'FIADO' AND v.estado != 'ANULADA'
     GROUP BY v.id
     ORDER BY v.fecha DESC`,
    [clienteId],
  );

  if (!resCompras.length || !resCompras[0].values.length) {
    tbodyCompras.innerHTML = `<tr><td colspan="3" style="color: var(--muted); text-align: center;">Sin compras fiadas registradas.</td></tr>`;
  } else {
    resCompras[0].values.forEach(([, fechaIso, total, itemsTexto]) => {
      const fechaCorta = formatearFechaLocalCorta(fechaIso);
      tbodyCompras.innerHTML += `
        <tr>
          <td>${fechaCorta}</td>
          <td>${itemsTexto || "Saldo / Crédito inicial"}</td>
          <td><strong>${Number(total).toFixed(2)}</strong></td>
        </tr>
      `;
    });
  }

  const tbodyAbonos = document.getElementById("tabla-ficha-abonos");
  tbodyAbonos.innerHTML = "";
  const resAbonos = db.exec(
    `SELECT id, fecha, metodo_pago, monto_abonado
     FROM pagos_deudas
     WHERE cliente_id = ?
     ORDER BY fecha DESC`,
    [clienteId],
  );

  if (!resAbonos.length || !resAbonos[0].values.length) {
    tbodyAbonos.innerHTML = `<tr><td colspan="4" style="color: var(--muted); text-align: center;">Sin abonos registrados todavía.</td></tr>`;
  } else {
    resAbonos[0].values.forEach(([abonoId, fechaIso, metodo, monto]) => {
      const fechaLegible = formatearFechaLocalCorta(fechaIso);
      const metodoTexto =
        metodo === "QR_TRANSFERENCIA" ? "QR / Transf." : "Efectivo";
      tbodyAbonos.innerHTML += `
        <tr>
          <td>${fechaLegible}</td>
          <td>${metodoTexto}</td>
          <td style="color: var(--success); font-weight: 600;">+${Number(monto).toFixed(2)}</td>
          <td>
            <div class="action-buttons no-print">
              <button type="button" class="btn btn-outline btn-sm" onclick="corregirAbonoCliente(${Number(abonoId)}, ${clienteId})">Corregir</button>
              <button type="button" class="btn btn-danger btn-sm" onclick="eliminarAbonoCliente(${Number(abonoId)}, ${clienteId})">Eliminar</button>
            </div>
          </td>
        </tr>
      `;
    });
  }

  if (hacerScroll) {
    ficha.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function cerrarFichaDeudor() {
  deudorSeleccionadoId = null;
  const ficha = document.getElementById("ficha-deudor-detalle");
  if (ficha) ficha.style.display = "none";
}

function normalizarTelefonoWhatsApp(telefonoRaw) {
  let digitos = String(telefonoRaw || "").replace(/\D/g, "");
  if (!digitos) return "";

  digitos = digitos.replace(/^0+/, "");

  if (digitos.length === 8) {
    digitos = `591${digitos}`;
  }

  return digitos;
}

function construirMensajeWhatsAppDeudor(deudor) {
  const fechaHoy = formatearFechaLocalCorta(new Date().toISOString()).slice(0, 10);
  const lineas = [
    `*Mi Negocio — Detalle de Deuda*`,
    `Fecha: ${fechaHoy}`,
    `Cliente: ${deudor.nombre}`,
    `Total fiado: ${deudor.totalFiado.toFixed(2)}`,
    `Total abonado: ${deudor.totalAbonado.toFixed(2)}`,
    `*Saldo por pagar: ${deudor.saldo.toFixed(2)}*`,
  ];

  if (db) {
    const resAbonos = db.exec(
      `SELECT fecha, monto_abonado
       FROM pagos_deudas
       WHERE cliente_id = ?
       ORDER BY fecha DESC
       LIMIT 5`,
      [deudor.id],
    );
    if (resAbonos.length && resAbonos[0].values.length) {
      lineas.push(``, `*Últimos abonos:*`);
      resAbonos[0].values.forEach(([fechaIso, monto]) => {
        const fechaCorta = formatearFechaLocalCorta(fechaIso).slice(0, 10);
        lineas.push(`• ${fechaCorta}: ${Number(monto).toFixed(2)}`);
      });
    }
  }

  return lineas.join("\n");
}

function construirUrlWhatsAppDeudor(deudor) {
  const mensaje = construirMensajeWhatsAppDeudor(deudor);
  const telefonoLimpio = normalizarTelefonoWhatsApp(deudor.telefono);
  const textoCodificado = encodeURIComponent(mensaje);

  return telefonoLimpio
    ? `https://wa.me/${telefonoLimpio}?text=${textoCodificado}`
    : `https://wa.me/?text=${textoCodificado}`;
}

async function enviarDetalleDeudorWhatsApp(clienteId) {
  const deudor = listaDeudores.find((d) => d.id === clienteId);
  if (!deudor) return;

  const url = construirUrlWhatsAppDeudor(deudor);
  if (!normalizarTelefonoWhatsApp(deudor.telefono)) {
    mostrarNotificacion(
      `El cliente "${deudor.nombre}" no tiene teléfono válido; se abrirá WhatsApp para elegir contacto.`,
      "info",
    );
  }

  window.open(url, "_blank", "noopener,noreferrer");
}

function imprimirEstadoDeudor() {
  if (!deudorSeleccionadoId) return;
  modoImpresionActual = "deudor";
  document.body.classList.add("printing-deudor");
  window.print();
  setTimeout(() => {
    document.body.classList.remove("printing-deudor");
    modoImpresionActual = "reporte";
  }, 300);
}

// --- MÓDULO DE REPORTES Y GANANCIAS ---
function inicializarFechasReporte() {
  const inicioInput = document.getElementById("rep-fecha-inicio");
  const finInput = document.getElementById("rep-fecha-fin");
  if (!inicioInput || !finInput) return;

  const hoy = obtenerFechaLocalIso();
  if (!inicioInput.value) inicioInput.value = hoy;
  if (!finInput.value) finInput.value = hoy;
}

function aplicarAtajoFecha(tipo) {
  const inicioInput = document.getElementById("rep-fecha-inicio");
  const finInput = document.getElementById("rep-fecha-fin");
  if (!inicioInput || !finInput) return;

  const ahora = new Date();
  const hoyStr = obtenerFechaLocalIso(ahora);
  finInput.value = hoyStr;

  if (tipo === "hoy") {
    inicioInput.value = hoyStr;
  } else if (tipo === "7dias") {
    const hace7 = new Date(ahora);
    hace7.setDate(ahora.getDate() - 6);
    inicioInput.value = obtenerFechaLocalIso(hace7);
  } else if (tipo === "mes") {
    const primerDiaMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
    inicioInput.value = obtenerFechaLocalIso(primerDiaMes);
  }

  generarReportes();
}

function cambiarTabReporte(tab) {
  tabReporteActual = tab;
  document
    .getElementById("tab-rep-ventas")
    ?.classList.toggle("active", tab === "ventas");
  document
    .getElementById("tab-rep-productos")
    ?.classList.toggle("active", tab === "productos");
  document
    .getElementById("panel-rep-ventas")
    ?.classList.toggle("active", tab === "ventas");
  document
    .getElementById("panel-rep-productos")
    ?.classList.toggle("active", tab === "productos");
}

function obtenerRangoReporteNormalizado() {
  let desde =
    document.getElementById("rep-fecha-inicio")?.value ||
    obtenerFechaLocalIso();
  let hasta =
    document.getElementById("rep-fecha-fin")?.value || obtenerFechaLocalIso();

  if (desde > hasta) {
    const temp = desde;
    desde = hasta;
    hasta = temp;
  }
  return { desde, hasta };
}

function generarReportes() {
  if (!db) return;
  const { desde, hasta } = obtenerRangoReporteNormalizado();

  const metaEl = document.getElementById("print-meta-rango");
  if (metaEl) {
    const emitido = new Date().toLocaleString("es-BO", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    metaEl.textContent = `Período: ${desde} al ${hasta} · Emitido: ${emitido}`;
  }

  // Totales de venta: contado vs fiado (excluyendo saldos iniciales de deudores)
  const resResumen = db.exec(
    `SELECT
       COUNT(id),
       COALESCE(SUM(total), 0),
       COALESCE(SUM(CASE WHEN tipo_pago = 'EFECTIVO' THEN total ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN tipo_pago = 'QR_TRANSFERENCIA' THEN total ELSE 0 END), 0),
       COALESCE(SUM(CASE WHEN tipo_pago = 'FIADO' THEN total ELSE 0 END), 0)
     FROM ventas
     WHERE estado NOT IN ('ANULADA', 'SALDO_INICIAL')
       AND date(fecha, 'localtime') >= ?
       AND date(fecha, 'localtime') <= ?`,
    [desde, hasta],
  );

  const cantVentas = resResumen.length ? Number(resResumen[0].values[0][0]) : 0;
  const totalVendido = resResumen.length
    ? Number(resResumen[0].values[0][1])
    : 0;
  const totalEfectivo = resResumen.length
    ? Number(resResumen[0].values[0][2])
    : 0;
  const totalQr = resResumen.length ? Number(resResumen[0].values[0][3]) : 0;
  const totalFiadoPeriodo = resResumen.length
    ? Number(resResumen[0].values[0][4])
    : 0;
  const totalContadoPeriodo = totalEfectivo + totalQr;

  // Ganancia cobrada (solo ventas al contado) vs ganancia en ventas fiadas (aún por cobrar)
  const resGanancias = db.exec(
    `SELECT
       COALESCE(SUM(CASE WHEN v.tipo_pago != 'FIADO' THEN (dv.precio_unit - dv.costo_unit) * dv.cantidad ELSE 0 END), 0) AS ganancia_cobrada,
       COALESCE(SUM(CASE WHEN v.tipo_pago = 'FIADO' THEN (dv.precio_unit - dv.costo_unit) * dv.cantidad ELSE 0 END), 0) AS ganancia_fiada
     FROM detalle_ventas dv
     INNER JOIN ventas v ON v.id = dv.venta_id
     WHERE v.estado NOT IN ('ANULADA', 'SALDO_INICIAL')
       AND date(v.fecha, 'localtime') >= ?
       AND date(v.fecha, 'localtime') <= ?`,
    [desde, hasta],
  );

  const gananciaCobrada = resGanancias.length
    ? Number(resGanancias[0].values[0][0])
    : 0;
  const gananciaFiada = resGanancias.length
    ? Number(resGanancias[0].values[0][1])
    : 0;

  document.getElementById("rep-total-vendido").textContent =
    totalVendido.toFixed(2);
  document.getElementById("rep-ganancia-neta").textContent =
    gananciaCobrada.toFixed(2);
  document.getElementById("rep-cant-ventas").textContent = String(cantVentas);
  document.getElementById("rep-metodos").textContent =
    `${totalEfectivo.toFixed(2)} / ${totalQr.toFixed(2)}`;

  const elGananciaFiada = document.getElementById("rep-ganancia-fiados");
  if (elGananciaFiada) {
    elGananciaFiada.textContent = gananciaFiada.toFixed(2);
  }

  const elDesgloseVenta = document.getElementById("rep-desglose-venta");
  if (elDesgloseVenta) {
    elDesgloseVenta.textContent = `Contado: ${totalContadoPeriodo.toFixed(2)} · Fiado: ${totalFiadoPeriodo.toFixed(2)}`;
  }

  renderReporteVentas(desde, hasta);
  renderReporteProductos(desde, hasta);
}

function renderReporteVentas(desde, hasta) {
  const tbody = document.getElementById("tabla-reporte-ventas");
  if (!tbody) return;
  tbody.innerHTML = "";

  const res = db.exec(
    `SELECT
       v.id,
       v.fecha,
       v.tipo_pago,
       v.total,
       COALESCE(SUM((dv.precio_unit - dv.costo_unit) * dv.cantidad), 0) AS ganancia
     FROM ventas v
     LEFT JOIN detalle_ventas dv ON dv.venta_id = v.id
     WHERE v.estado NOT IN ('ANULADA', 'SALDO_INICIAL')
       AND date(v.fecha, 'localtime') >= ?
       AND date(v.fecha, 'localtime') <= ?
     GROUP BY v.id
     ORDER BY v.fecha DESC`,
    [desde, hasta],
  );

  if (!res.length || !res[0].values.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="color: var(--muted); text-align: center;">Sin ventas en el rango seleccionado.</td></tr>`;
    return;
  }

  res[0].values.forEach(([, fechaIso, tipoPago, total, ganancia]) => {
    const fechaCorta = formatearFechaLocalCorta(fechaIso);
    const esFiado = tipoPago === "FIADO";
    const pagoTexto =
      tipoPago === "QR_TRANSFERENCIA"
        ? "QR / Transf."
        : esFiado
          ? "Fiado (Por cobrar)"
          : "Efectivo";

    const gananciaHtml = esFiado
      ? `<span style="color: var(--muted); font-weight: 600;" title="Pendiente de cobro en fiado">+${Number(ganancia).toFixed(2)} (fiado)</span>`
      : `<span style="color: var(--success); font-weight: 600;">+${Number(ganancia).toFixed(2)}</span>`;

    tbody.innerHTML += `
      <tr>
        <td>${fechaCorta}</td>
        <td>${pagoTexto}</td>
        <td>${gananciaHtml}</td>
        <td><strong>${Number(total).toFixed(2)}</strong></td>
      </tr>
    `;
  });
}

function renderReporteProductos(desde, hasta) {
  const tbody = document.getElementById("tabla-reporte-productos");
  if (!tbody) return;
  tbody.innerHTML = "";

  const res = db.exec(
    `SELECT
       p.nombre,
       COALESCE(SUM(dv.cantidad), 0) AS cant_total,
       COALESCE(SUM(dv.cantidad * dv.precio_unit), 0) AS vendido_total,
       COALESCE(SUM(CASE WHEN v.tipo_pago != 'FIADO' THEN (dv.precio_unit - dv.costo_unit) * dv.cantidad ELSE 0 END), 0) AS ganancia_cobrada,
       COALESCE(SUM(CASE WHEN v.tipo_pago = 'FIADO' THEN (dv.precio_unit - dv.costo_unit) * dv.cantidad ELSE 0 END), 0) AS ganancia_fiada
     FROM detalle_ventas dv
     INNER JOIN ventas v ON v.id = dv.venta_id
     INNER JOIN productos p ON p.id = dv.producto_id
     WHERE v.estado NOT IN ('ANULADA', 'SALDO_INICIAL')
       AND date(v.fecha, 'localtime') >= ?
       AND date(v.fecha, 'localtime') <= ?
     GROUP BY p.id, p.nombre
     ORDER BY vendido_total DESC`,
    [desde, hasta],
  );

  if (!res.length || !res[0].values.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="color: var(--muted); text-align: center;">Sin productos vendidos en este rango.</td></tr>`;
    return;
  }

  res[0].values.forEach(
    ([nombre, cant, vendido, gananciaCobrada, gananciaFiada]) => {
      const notaFiado =
        Number(gananciaFiada) > 0
          ? `<div class="sub-text">Fiado: +${Number(gananciaFiada).toFixed(2)}</div>`
          : "";

      tbody.innerHTML += `
      <tr>
        <td><strong>${nombre}</strong></td>
        <td>${Number(cant)}</td>
        <td>${Number(vendido).toFixed(2)}</td>
        <td>
          <span style="color: var(--success); font-weight: 600;">+${Number(gananciaCobrada).toFixed(2)}</span>
          ${notaFiado}
        </td>
      </tr>
    `;
    },
  );
}

function imprimirReporte() {
  modoImpresionActual = "reporte";
  document.body.classList.remove("printing-deudor");
  generarReportes();
  window.print();
}