// Mapeo y validación puros para la importación masiva de alumnos desde Excel.
// Sin React ni Supabase: se puede probar con Node.
//
// Acepta filas como arrays (sheet_to_json con header: 1, primera fila = encabezados)
// o como objetos. Devuelve estudiantes listos para importStudentsBulk
// (campos en camelCase, como los crea el formulario) y los rechazos por fila.

const normalizarEncabezado = (h) =>
  String(h ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');

const COLUMNAS = {
  name: ['nombres', 'nombre', 'apellidosynombres', 'apellidosynombre', 'estudiante', 'alumno', 'nombrecompleto', 'nombresyapellidos'],
  dni: ['dni', 'documento', 'nrodocumento', 'dnialumno', 'documentoalumno', 'codigodocumento'],
  classId: ['gradoyseccion', 'gradoseccion', 'gradoysecion', 'grado', 'seccion', 'clase', 'curso', 'gradelevel', 'gradeysecion'],
  birthDate: ['fechadenacimiento', 'nacimiento', 'fnacimiento', 'fechanac'],
  address: ['direccion', 'domicilio'],
  phone: ['telefono', 'celular', 'telefonoalumno', 'celularalumno', 'telefonodelestudiante'],
  guardianName: ['apoderado', 'nombredelapoderado', 'nombreapoderado', 'padremadreotutor', 'tutor', 'apoderadotutor'],
  guardianDni: ['dnidelapoderado', 'dniapoderado', 'documentoapoderado', 'dnipadre', 'dnimadre', 'dnitutor', 'dnidelpadre'],
  guardianPhone: ['telefonodelapoderado', 'telefonoapoderado', 'celularapoderado', 'telefonopadre', 'celularpadre', 'telefonotutor'],
  photo_url: ['foto', 'fotourl', 'urlfoto', 'photo', 'photourl']
};

const campoDeEncabezado = (h) => {
  const n = normalizarEncabezado(h);
  if (!n) return null;
  for (const [campo, variantes] of Object.entries(COLUMNAS)) {
    if (variantes.includes(n)) return campo;
  }
  return null;
};

const limpiarTexto = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');

export const limpiarDni = (v) => {
  if (v === null || v === undefined || v === '') return '';
  let digitos;
  if (typeof v === 'number') {
    digitos = String(Math.trunc(v));
  } else {
    digitos = String(v).replace(/\D/g, '');
  }
  if (!digitos) return '';
  if (digitos.length <= 8) return digitos.padStart(8, '0');
  return digitos;
};

export const normalizarFecha = (v) => {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date && !isNaN(v.getTime())) {
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  if (typeof v === 'number') {
    // Serial de Excel cuando el archivo no trae fechas como texto.
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    if (!isNaN(d.getTime()) && d.getFullYear() >= 1990 && d.getFullYear() <= 2100) {
      return normalizarFecha(d);
    }
    return '';
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
};

const claseCanon = (valor, classes) => {
  const buscado = limpiarTexto(valor).toLowerCase();
  if (!buscado) return null;
  const encontrada = (classes || []).find((c) =>
    String(c.name || '').trim().toLowerCase() === buscado || String(c.id || '') === String(valor).trim()
  );
  return encontrada ? encontrada.name : null;
};

export const STUDENT_TEMPLATE_HEADERS = [
  'Nombres', 'DNI', 'Grado y Sección', 'Fecha de nacimiento', 'Dirección',
  'Teléfono', 'Apoderado', 'DNI del apoderado', 'Teléfono del apoderado', 'Foto URL'
];

export function mapStudentRows(data, { classes = [], existingStudents = [] } = {}) {
  const rechazados = [];
  const validos = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { students: validos, rejected: [{ row: 1, reason: 'El archivo no tiene filas.' }], total: 0 };
  }

  let encabezados;
  let filas;
  if (Array.isArray(data[0])) {
    encabezados = data[0];
    filas = data.slice(1);
  } else {
    encabezados = Object.keys(data[0] || {});
    filas = data;
  }

  const indicePorCampo = {};
  encabezados.forEach((h, i) => {
    const campo = campoDeEncabezado(h);
    if (campo && indicePorCampo[campo] === undefined) indicePorCampo[campo] = i;
  });

  if (indicePorCampo.name === undefined || indicePorCampo.classId === undefined) {
    const faltan = [
      indicePorCampo.name === undefined ? 'Nombres' : null,
      indicePorCampo.classId === undefined ? 'Grado y Sección' : null
    ].filter(Boolean).join(' y ');
    return {
      students: [],
      rejected: [{ row: 1, reason: `Falta la columna ${faltan} en el Excel. Encabezados encontrados: ${encabezados.filter(Boolean).join(', ') || '(ninguno)'}` }],
      total: 0
    };
  }

  const dniExistentes = new Set(
    (existingStudents || []).map((s) => limpiarDni(s.dni || s.DNI)).filter(Boolean)
  );
  const dniVistos = new Set();
  const nombreClaseVistos = new Set();

  const valor = (fila, campo) => {
    const i = indicePorCampo[campo];
    if (i === undefined) return '';
    return Array.isArray(fila) ? fila[i] : fila?.[encabezados[i]];
  };

  filas.forEach((fila, idx) => {
    const numeroFila = idx + 2; // la 1 es el encabezado en el Excel
    const filaVacia = Array.isArray(fila)
      ? fila.every((c) => String(c ?? '').trim() === '')
      : !fila || Object.values(fila).every((c) => String(c ?? '').trim() === '');
    if (filaVacia) return;

    const nombre = limpiarTexto(valor(fila, 'name'));
    const claseCruda = limpiarTexto(valor(fila, 'classId'));
    const dni = limpiarDni(valor(fila, 'dni'));

    if (!nombre) {
      rechazados.push({ row: numeroFila, reason: 'Falta el nombre del estudiante.' });
      return;
    }
    if (!claseCruda) {
      rechazados.push({ row: numeroFila, name: nombre, reason: 'Falta el grado/sección.' });
      return;
    }
    const clase = classes.length ? claseCanon(claseCruda, classes) : claseCruda;
    if (classes.length && !clase) {
      rechazados.push({ row: numeroFila, name: nombre, reason: `La sección "${claseCruda}" no existe en este ciclo. Creala primero en Grados y Secciones.` });
      return;
    }
    if (dni && dniExistentes.has(dni)) {
      rechazados.push({ row: numeroFila, name: nombre, reason: `DNI ${dni} ya existe en este ciclo.` });
      return;
    }
    if (dni && dniVistos.has(dni)) {
      rechazados.push({ row: numeroFila, name: nombre, reason: `DNI ${dni} repetido en el archivo.` });
      return;
    }
    const claveNombreClase = `${nombre.toLowerCase()}|${String(clase).toLowerCase()}`;
    if (nombreClaseVistos.has(claveNombreClase)) {
      rechazados.push({ row: numeroFila, name: nombre, reason: 'Nombre y sección repetidos en el archivo.' });
      return;
    }

    const foto = limpiarTexto(valor(fila, 'photo_url'));
    validos.push({
      name: nombre,
      dni,
      classId: clase,
      gradeLevel: clase,
      birthDate: normalizarFecha(valor(fila, 'birthDate')),
      address: limpiarTexto(valor(fila, 'address')),
      phone: limpiarTexto(valor(fila, 'phone')),
      guardianName: limpiarTexto(valor(fila, 'guardianName')),
      guardianDni: limpiarDni(valor(fila, 'guardianDni')),
      guardianPhone: limpiarTexto(valor(fila, 'guardianPhone')),
      photo_url: /^https?:\/\/|^data:/i.test(foto) ? foto : ''
    });
    if (dni) dniVistos.add(dni);
    nombreClaseVistos.add(claveNombreClase);
  });

  return { students: validos, rejected: rechazados, total: validos.length + rechazados.length };
}
