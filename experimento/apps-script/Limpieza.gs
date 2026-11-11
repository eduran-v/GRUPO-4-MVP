/* ==========================================================
   Experimento Grupo 4 — Limpieza de la hoja antes de entregar
   Pégalo como un archivo NUEVO en el mismo proyecto de Apps Script
   (junto a Code.gs). No hace falta volver a implementar.

   1) Ejecuta  vistaPreviaLimpieza  → solo muestra qué se borraría.
   2) Si está bien, ejecuta  limpiarHoja  → guarda un respaldo y borra.
   ========================================================== */

const LIMPIEZA = {
  // Estudiantes que volvieron a ingresar: se conserva SOLO su último intento.
  NOMBRES_REINGRESO: ["Camila Castillo", "Dagmar Pozo"],
  // Muestra válida: E01 … E15. Todo lo demás (TEST1, PRUEBA, SC-…) se borra.
  TOTAL: 15,
  PREFIJO: "E",
};

function vistaPreviaLimpieza() { limpiar_(false); }
function limpiarHoja() { limpiar_(true); }

function limpiar_(aplicar) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const hoja = obtenerHoja_();
    const datos = hoja.getDataRange().getValues();
    const cab = datos[0];
    const c = (n) => cab.indexOf(n);
    const iP = c("participante"), iN = c("nombre"), iS = c("sesion"), iF = c("fecha_servidor"), iE = c("evento");
    const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
    const cod = (r) => String(datos[r][iP] || "").trim().toUpperCase();
    const muestra = new Set(Array.from({ length: LIMPIEZA.TOTAL }, (_, i) => LIMPIEZA.PREFIJO + String(i + 1).padStart(2, "0")));
    const log = [];

    // 1) Códigos usados por quienes reingresaron (buscando su nombre)
    const reingreso = {};
    for (let r = 1; r < datos.length; r++) {
      const n = norm(datos[r][iN]);
      LIMPIEZA.NOMBRES_REINGRESO.forEach((nombre) => {
        const partes = norm(nombre).split(" ");
        if (n && partes.every((p) => n.includes(p))) reingreso[cod(r)] = nombre;
      });
    }
    LIMPIEZA.NOMBRES_REINGRESO.forEach((nombre) => {
      const codigos = Object.keys(reingreso).filter((k) => reingreso[k] === nombre);
      if (!codigos.length) log.push(`⚠️ No encontré filas con el nombre "${nombre}". Revisa cómo lo escribió en la hoja.`);
      else log.push(`👤 ${nombre}: código(s) ${codigos.join(", ")}`);
      codigos.filter((k) => !muestra.has(k)).forEach((k) => log.push(`⚠️ ${nombre} usó el código ${k}, que NO es de la muestra (E01–E${LIMPIEZA.TOTAL}). Sus filas se borrarían como prueba: revisa antes de limpiar.`));
    });

    // 2) Último intento (sesión que empezó más tarde) de cada código con reingreso
    const sesiones = {}; // codigo -> { sesion -> {inicio, tieneCV} }
    for (let r = 1; r < datos.length; r++) {
      const p = cod(r); if (!reingreso[p]) continue;
      const s = String(datos[r][iS] || "sin-sesion"), t = new Date(datos[r][iF]).getTime();
      if (!sesiones[p]) sesiones[p] = {};
      if (!sesiones[p][s]) sesiones[p][s] = { inicio: t, tieneCV: false };
      const o = sesiones[p][s];
      o.inicio = Math.min(o.inicio, t);
      if (datos[r][iE] === "cv_enviado") o.tieneCV = true;
    }
    const conservar = {};
    Object.keys(sesiones).forEach((p) => {
      const lista = Object.entries(sesiones[p]).sort((a, b) => b[1].inicio - a[1].inicio);
      if (lista.length < 2) { log.push(`ℹ️ ${p} (${reingreso[p]}) tiene un solo intento: no se borra nada de esa persona.`); return; }
      if (!lista[0][1].tieneCV) { log.push(`⚠️ El último intento de ${p} (${reingreso[p]}) no tiene "cv_enviado". Por seguridad NO se borran sus intentos anteriores.`); return; }
      conservar[p] = lista[0][0];
      log.push(`✔️ ${p} (${reingreso[p]}): se conserva el intento del ${new Date(lista[0][1].inicio).toLocaleString()} y se borran ${lista.length - 1} intento(s) anterior(es).`);
    });

    // 3) Filas a borrar
    const borrar = [], motivos = { prueba: 0, anterior: 0 }, codigosPrueba = new Set();
    for (let r = 1; r < datos.length; r++) {
      const p = cod(r);
      if (!muestra.has(p)) { borrar.push(r); motivos.prueba++; codigosPrueba.add(p || "(vacío)"); }
      else if (conservar[p] && String(datos[r][iS] || "sin-sesion") !== conservar[p]) { borrar.push(r); motivos.anterior++; }
    }
    log.push(`🧪 Filas de prueba / fuera de la muestra: ${motivos.prueba}${codigosPrueba.size ? " (" + [...codigosPrueba].join(", ") + ")" : ""}`);
    log.push(`🔁 Filas de intentos anteriores: ${motivos.anterior}`);
    log.push(`📄 Filas que quedan: ${datos.length - 1 - borrar.length} de ${datos.length - 1}`);

    if (!aplicar) {
      log.push("👀 VISTA PREVIA: no se borró nada. Si todo está bien, ejecuta limpiarHoja.");
      Logger.log(log.join("\n"));
      return;
    }
    if (!borrar.length) { log.push("Nada que borrar."); Logger.log(log.join("\n")); return; }

    // 4) Respaldo completo en un archivo aparte de tu Drive
    const respaldo = SpreadsheetApp.create("Respaldo Experimento Grupo 4 - " + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm"));
    respaldo.getSheets()[0].getRange(1, 1, datos.length, cab.length).setValues(datos);
    log.push("💾 Respaldo guardado: " + respaldo.getUrl());

    // 5) Borrar de abajo hacia arriba
    borrar.sort((a, b) => b - a).forEach((r) => hoja.deleteRow(r + 1));

    // 6) Enviar a la papelera los CV de prueba en Drive (se recuperan durante 30 días)
    let cvs = 0;
    const carpetas = DriveApp.getFoldersByName(CARPETA_CVS);
    if (carpetas.hasNext()) {
      const archivos = carpetas.next().getFiles();
      while (archivos.hasNext()) {
        const f = archivos.next(), p = f.getName().split(" - ")[0].trim().toUpperCase();
        if (!muestra.has(p)) { f.setTrashed(true); cvs++; }
      }
    }
    log.push(`🗑️ CV de prueba enviados a la papelera de Drive: ${cvs}`);
    log.push(`✅ Listo: se borraron ${borrar.length} filas.`);
    Logger.log(log.join("\n"));
  } finally {
    lock.releaseLock();
  }
}
