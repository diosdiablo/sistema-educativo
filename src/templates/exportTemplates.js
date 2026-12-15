import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { LEVELS, markFor, markIsOwn, statusForEntry, noteFor } from '../utils/attendanceLevels';

export const TEMPLATE_CONFIG = {
  attendance: {
    id: 'attendance',
    name: 'Registro de Asistencia',
    description: 'Plantilla para exportar asistencia diaria',
    templateFile: 'asistencia.xlsx',
    requiredColumns: ['Estudiante'],
    dataStartRow: 2
  },
  
  auxiliaryRegister: {
    id: 'auxiliaryRegister',
    name: 'Registro de Calificaciones',
    description: 'Plantilla simple con estudiantes, competencias y promedio',
    templateFile: 'calificaciones_simple.xlsx',
    requiredColumns: ['N°'],
    dataStartRow: 3
  },
  
  finalReport: {
    id: 'finalReport',
    name: 'Reporte Final',
    description: 'Plantilla oficial con conclusiones descriptivas',
    templateFile: 'reporte_final.xlsx',
    requiredColumns: ['Estudiante'],
    dataStartRow: 9
  },

  instrumentGrades: {
    id: 'instrumentGrades',
    name: 'Calificaciones por Instrumento',
    description: 'Plantilla para exportar evaluaciones por instrumento',
    templateFile: 'instrumentos.xlsx',
    requiredColumns: ['Estudiante'],
    dataStartRow: 4
  },

  studentList: {
    id: 'studentList',
    name: 'Lista de Estudiantes',
    description: 'Plantilla para exportar lista de estudiantes',
    templateFile: 'lista_estudiantes.xlsx',
    requiredColumns: ['Estudiante'],
    dataStartRow: 2
  }
};

export const createSimpleGradesTemplate = (subject, period, className) => {
  const wb = XLSX.utils.book_new();
  
  // Crear hoja
  const ws = XLSX.utils.aoa_to_sheet([
    [`REGISTRO DE CALIFICACIONES - ${subject.name}`],
    [`Grado: ${className}`],
    [`Bimestre: ${period}`],
    [],
    ['N°', 'Estudiante', ...subject.competencies.map(c => c.name), 'PROMEDIO']
  ]);
  
  ws['!cols'] = [
    { wch: 5 },  // N°
    { wch: 30 }, // Estudiante
    ...subject.competencies.map(() => ({ wch: 15 })), // Competencias
    { wch: 10 }  // Promedio
  ];
  
  XLSX.utils.book_append_sheet(wb, ws, 'Calificaciones');
  return wb;
};

export const loadTemplate = async (templateFileName) => {
  try {
    const response = await fetch(`/templates/${templateFileName}`);
    if (!response.ok) {
      return null;
    }
    const arrayBuffer = await response.arrayBuffer();
    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
    return workbook;
  } catch (error) {
    console.warn(`No se encontró plantilla: ${templateFileName}`);
    return null;
  }
};

export const fillTemplateWithData = (workbook, data, config) => {
  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];
  
  const dataStartRow = config.dataStartRow || 2;
  
  data.forEach((rowData, rowIndex) => {
    const excelRow = dataStartRow + rowIndex;
    
    Object.entries(rowData).forEach(([key, value]) => {
      let colIndex = -1;
      
      const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
      for (let col = 0; col <= range.e.c; col++) {
        const cellRef = XLSX.utils.encode_cell({ r: dataStartRow - 1, c: col });
        const cellValue = worksheet[cellRef]?.v;
        
        if (cellValue && String(cellValue).toLowerCase().trim() === String(key).toLowerCase().trim()) {
          colIndex = col;
          break;
        }
      }
      
      if (colIndex !== -1) {
        const targetCell = XLSX.utils.encode_cell({ r: excelRow, c: colIndex });
        worksheet[targetCell] = { t: typeof value === 'number' ? 'n' : 's', v: value };
      }
    });
  });
  
  return workbook;
};

export const createWorkbookFromData = (data, sheetName = 'Sheet1') => {
  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  return workbook;
};

export const buildAttendanceData = (students, attendance, dates, opts = {}) => {
  const {
    ownRecordsOnly = false,
    currentUserId = '',
    assistantIds = new Set(),
    level = LEVELS.CLASE
  } = opts;
  const rows = [];
  
  students.forEach(student => {
    const row = { Estudiante: student.name };
    let hasOwn = false;
    const notes = [];
    let skippedClassAfterArrival = 0;
    
    dates.forEach(date => {
      const record = attendance.find(a => a.date === date);
      const entry = record?.records?.[student.id];
      const mark = markFor(entry, level, assistantIds);
      const status = mark?.s || null;
      const note = noteFor(entry);
      if (ownRecordsOnly) {
        const isMine = markIsOwn(mark, currentUserId);
        if (isMine && status) {
          row[date] = status;
          hasOwn = true;
        } else {
          row[date] = '-';
        }
        if (isMine && note) notes.push(`${date}: ${note}`);
      } else {
        row[date] = status || '-';
        if (note) notes.push(`${date}: ${note}`);
        if (level === LEVELS.CLASE) {
          const arrival = statusForEntry(entry, LEVELS.IE, assistantIds);
          if ((arrival === 'P' || arrival === 'T') && !['P', 'T', 'J'].includes(status)) skippedClassAfterArrival++;
        }
      }
    });
    
    if (ownRecordsOnly && !hasOwn && notes.length === 0) return;
    row['Observaciones'] = notes.join('; ');
    if (!ownRecordsOnly && level === LEVELS.CLASE) row['Faltó a clase habiendo llegado'] = skippedClassAfterArrival || '';
    rows.push(row);
  });
  
  return rows;
};

export const getQualitativeGrade = (score, maxScore = 20) => {
  if (score === null || score === undefined || score === '-') return '-';
  if (maxScore === 0) return 'C';
  const percentage = (score / maxScore) * 100;
  if (percentage >= 90) return 'AD';
  if (percentage >= 70) return 'A';
  if (percentage >= 50) return 'B';
  return 'C';
};

// Calcular promedio cualitativo de varias calificaciones
export const getAverageQualitative = (scores) => {
  if (!scores || scores.length === 0) return '-';
  
  const validScores = scores.filter(s => typeof s === 'number');
  if (validScores.length > 0) {
    const avg = validScores.reduce((a, b) => a + b, 0) / validScores.length;
    return getQualitativeGrade(avg);
  }
  
  const validQual = scores.filter(s => typeof s === 'string' && s !== '-' && s !== undefined);
  if (validQual.length === 0) return '-';
  
  if (validQual.length === 1) return validQual[0];
  
  const qualMap = { 'AD': 4, 'A': 3, 'B': 2, 'C': 1 };
  const numValues = validQual.map(q => qualMap[q] || 0);
  const avgNum = numValues.reduce((a, b) => a + b, 0) / numValues.length;
  
  if (avgNum >= 3.5) return 'AD';
  if (avgNum >= 2.5) return 'A';
  if (avgNum >= 1.5) return 'B';
  return 'C';
};

export const buildAuxiliaryRegisterData = (students, instrumentEvaluations, subject, period) => {
  return students.map((student, idx) => {
    const studentEvals = instrumentEvaluations.filter(ev => {
      if (ev.period !== period) return false;
      const idMatch = ev.studentId === student.id || ev.student_id === student.id;
      const nameMatch = ev.student_name && ev.student_name === student.name;
      return idMatch || nameMatch;
    });
    
    const row = { 
      'N°': idx + 1,
      'Estudiante': student.name 
    };
    
    subject.competencies.forEach(comp => {
      const compEvals = studentEvals.filter(ev => {
        const cid = ev.competencyId || ev.competency_id;
        return cid === comp.id || cid === '__all__';
      });
      
      const scores = compEvals.map(ev => ev.score !== null && ev.score !== undefined ? ev.score : ev.qualitative);
      
      row[comp.name] = getAverageQualitative(scores);
    });
    
    const allScores = studentEvals.map(ev => ev.score).filter(s => typeof s === 'number');
    row['PROMEDIO'] = getAverageQualitative(allScores);
    
    return row;
  });
};

export const buildFinalReportData = (students, grades, subject, period) => {
  return students.map((student, idx) => {
    const row = { 'N°': idx + 1, 'Estudiante': student.name };
    
    subject.competencies.forEach(comp => {
      const grade = grades.find(g => 
        g.studentId === student.id && 
        g.subject === subject.name && 
        g.competencyId === comp.id && 
        g.period === period
      );
      row[comp.name] = grade?.score ?? '-';
      row[`${comp.name} - Conclusión`] = grade?.conclusion ?? '-';
    });

    return row;
  });
};

export const buildStudentListData = (students) => {
  return students.map((student, idx) => ({
    'N°': idx + 1,
    'Estudiante': student.name,
    'DNI': student.dni || '-',
    'Fecha de Nacimiento': student.birthDate || '-',
    'Nombre del Apoderado': student.guardianName || '-',
    'Teléfono': student.guardianPhone || '-'
  }));
};

export const buildInstrumentGradesData = (students, evaluations, instruments, period) => {
  const data = [];
  
  students.forEach((student, idx) => {
    const studentEvals = evaluations.filter(ev => {
      if (ev.period !== period) return false;
      const idMatch = ev.studentId === student.id || ev.student_id === student.id;
      const nameMatch = ev.student_name && ev.student_name === student.name;
      return idMatch || nameMatch;
    });

    if (studentEvals.length > 0) {
      studentEvals.forEach(ev => {
        data.push({
          'N°': idx + 1,
          'Estudiante': student.name,
          'Instrumento': ev.activityName || ev.instrumentName || '-',
          'Puntaje': ev.score,
          'Máximo': ev.maxPossible || 20,
          'Fecha': ev.date || '-'
        });
      });
    }
  });
  
  return data;
};

export const buildDetailedGradesReport = (students, instrumentEvaluations, subjects, subjectId, period) => {
  const maxGradesPerCompetency = {};
  const subject = subjects.find(s => s.id === subjectId);
  if (!subject) return { headerRow1: [], headerRow2: [], data: [], maxGradesPerCompetency: {} };
  
  const studentsByName = {};
  students.forEach(s => { studentsByName[s.name] = s; });

  const getStudentEvals = (student) => {
    const evals = instrumentEvaluations.filter(ev => {
      if (ev.period !== period) return false;
      const idMatch = ev.studentId === student.id || ev.student_id === student.id;
      const nameMatch = ev.student_name && ev.student_name === student.name;
      return idMatch || nameMatch;
    });
    return evals;
  };
  
  students.forEach(student => {
    const studentEvals = getStudentEvals(student);
    
    subject.competencies.forEach(comp => {
      const compEvals = studentEvals.filter(ev => {
        const cid = ev.competencyId || ev.competency_id;
        return cid === comp.id;
      });
      const groupedByInstrument = {};
      compEvals.forEach(ev => {
        const key = ev.activityName || ev.instrumentId;
        if (!groupedByInstrument[key]) groupedByInstrument[key] = ev;
      });
      const compCount = Object.keys(groupedByInstrument).length;
      if (!maxGradesPerCompetency[comp.id] || compCount > maxGradesPerCompetency[comp.id]) {
        maxGradesPerCompetency[comp.id] = compCount;
      }
    });
  });
  
  const headerRow1 = ['ESTUDIANTE'];
  const headerRow2 = ['Estudiante'];
  
  subject.competencies.forEach(comp => {
    const numCols = maxGradesPerCompetency[comp.id] || 1;
    headerRow1.push(comp.name);
    for (let i = 1; i < numCols; i++) {
      headerRow1.push('');
    }
    headerRow1.push('PROMEDIO');
    for (let i = 0; i < numCols; i++) {
      headerRow2.push(`c${i + 1}`);
    }
    headerRow2.push('PROM');
  });
  
  const data = [];
  
  students.forEach((student) => {
    const studentEvals = getStudentEvals(student);
    
    const row = [student.name];
    
      subject.competencies.forEach(comp => {
      const compEvals = studentEvals.filter(ev => {
        const cid = ev.competencyId || ev.competency_id;
        return cid === comp.id;
      });
      const groupedByInstrument = {};
      compEvals.forEach(ev => {
        const key = ev.activityName || ev.instrumentId;
        if (!groupedByInstrument[key]) groupedByInstrument[key] = ev;
      });
      const instruments = Object.values(groupedByInstrument);
      const numCols = maxGradesPerCompetency[comp.id] || 1;
      const compQualitatives = [];
      
      for (let i = 0; i < numCols; i++) {
        if (i < instruments.length) {
          const qual = instruments[i].qualitative || '-';
          compQualitatives.push(qual);
          row.push(qual);
        } else {
          compQualitatives.push(null);
          row.push('-');
        }
      }
      
      const validQual = compQualitatives.filter(q => q !== null && q !== '-' && q !== undefined);
      const avgQual = getAverageQualitative(validQual);
      row.push(avgQual);
    });
    
    data.push({ _row: row });
  });
  
  return { headerRow1, headerRow2, data, maxGradesPerCompetency, subject };
};

export const exportDetailedGradesToExcel = (students, instrumentEvaluations, subjects, subjectId, period, className, periodName) => {
  const result = buildDetailedGradesReport(students, instrumentEvaluations, subjects, subjectId, period);
  if (!result.subject) return null;
  
  const { headerRow1, headerRow2, data, maxGradesPerCompetency, subject } = result;
  
  const wb = XLSX.utils.book_new();
  
  const cols = [{ wch: 30 }];
  subject.competencies.forEach(comp => {
    const numCols = maxGradesPerCompetency[comp.id] || 1;
    for (let i = 0; i < numCols; i++) {
      cols.push({ wch: 10 });
    }
    cols.push({ wch: 10 });
  });
  
  const rows = [
    [`REGISTRO DE CALIFICACIONES DETALLADO - ${subject.name}`],
    [`Grado: ${className}`],
    [`Bimestre: ${periodName}`],
    [],
    headerRow1,
    headerRow2,
    ...data.map(d => d._row)
  ];
  
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = cols;
  
  XLSX.utils.book_append_sheet(wb, ws, 'Calificaciones Detallado');
  return wb;
};

const QUAL_TO_CONCLUSION = {
  'AD': 'Logra realizar las actividades propuestas de manera destacada, demostrando un dominio excelente.',
  'A': 'Logra realizar las actividades propuestas de manera satisfactoria.',
  'B': 'Presenta dificultades para realizar las actividades propuestas.',
  'C': 'No logra realizar las actividades propuestas.',
};

const QUAL_TO_NUMBER = { 'AD': 4, 'A': 3, 'B': 2, 'C': 1 };

// Replica el cálculo "auto" que muestra la grilla de Calificaciones (nivel no asignado = promedio de evidencias)
const computeAutoQual = (evs) => {
  const letters = evs.map(ev => {
    if (ev.qualitative) return ev.qualitative;
    const n = ((ev.score ?? 0) / (ev.maxPossible || 20)) * 4;
    if (n >= 3.5) return 'AD';
    if (n >= 2.5) return 'A';
    if (n >= 1.5) return 'B';
    return 'C';
  }).filter(l => QUAL_TO_NUMBER[l] !== undefined);
  if (letters.length === 0) return '';
  const avg = letters.reduce((a, b) => a + QUAL_TO_NUMBER[b], 0) / letters.length;
  if (avg >= 3.5) return 'AD';
  if (avg >= 2.5) return 'A';
  if (avg >= 1.5) return 'B';
  return 'C';
};

const getQualFromScore = (score) => {
  if (score === null || score === undefined) return null;
  const n = Number(score);
  if (n >= 18) return 'AD';
  if (n >= 14) return 'A';
  if (n >= 11) return 'B';
  return 'C';
};

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function xmlSetCellText(xml, ref, text) {
  const escaped = escapeXml(text);
  const emptyRe = new RegExp('(<c r="' + ref + '"[^>]*?)/>');
  if (emptyRe.test(xml)) {
    return xml.replace(emptyRe, '$1><is><t>' + escaped + '</t></is></c>');
  }
  const cellRe = new RegExp('(<c r="' + ref + '"[^>]*?>)([\\s\\S]*?)(</c>)');
  if (cellRe.test(xml)) {
    return xml.replace(cellRe, (_, open, _inner, close) => {
      let tag = open
        .replace(/\st="(?:s|str|inlineStr|e)"/g, '')
        .replace(/\s*\/?>\s*$/, '>');
      return tag + '<is><t>' + escaped + '</t></is>' + close;
    });
  }
  return xml;
}

function xmlSetValueNoFormula(xml, ref, text) {
  const escaped = escapeXml(text);
  const emptyRe = new RegExp('(<c r="' + ref + '"[^>]*?)/>');
  if (emptyRe.test(xml)) {
    return xml.replace(emptyRe, '$1><v>' + escaped + '</v></c>');
  }
  const cellRe = new RegExp('(<c r="' + ref + '"[^>]*?>)([\\s\\S]*?)(</c>)');
  if (cellRe.test(xml)) {
    return xml.replace(cellRe, (_, open, _inner, close) => {
      let tag = open
        .replace(/\st="(?:s|str|inlineStr|e)"/g, '')
        .replace(/\s*\/?>\s*$/, '>');
      return tag + '<v>' + escaped + '</v>' + close;
    });
  }
  return xml;
}

function xmlSetCellNum(xml, ref, num) {
  const val = String(num);
  const emptyRe = new RegExp('(<c r="' + ref + '"[^>]*?)/>');
  if (emptyRe.test(xml)) {
    return xml.replace(emptyRe, '$1><v>' + val + '</v></c>');
  }
  const cellRe = new RegExp('(<c r="' + ref + '"[^>]*?>)([\\s\\S]*?)(</c>)');
  if (cellRe.test(xml)) {
    return xml.replace(cellRe, (_, open, _inner, close) => {
      let tag = open
        .replace(/\st="(?:s|str|inlineStr|e)"/g, '')
        .replace(/\s*\/?>\s*$/, '>');
      return tag + '<v>' + val + '</v>' + close;
    });
  }
  return xml;
}

export const exportTemplateAuxiliar = async (
  students, instrumentEvaluations, subjects, subjectId, period,
  className, periodName, config = {}, grades = []
) => {
  const subject = subjects.find(s => s.id === subjectId);
  if (!subject) return null;

  const resp = await fetch(config.plantillaRegistroUrl || '/templates/plantilla-registro-auxiliar.xlsx');
  const buf = await resp.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  let xml = await zip.file('xl/worksheets/sheet1.xml').async('string');

  const iep = config.iep || 'IEP';
  const docente = config.docente || '';
  const seccion = config.seccion || '';
  const grado = config.grado || '';
  const trimestre = periodName || `Bimestre ${period}`;
  const year = new Date().getFullYear();

  xml = xmlSetCellText(xml, 'M3', iep);
  xml = xmlSetCellText(xml, 'M4', subject.name.toUpperCase());
  xml = xmlSetCellText(xml, 'M5', docente);
  xml = xmlSetCellText(xml, 'AH3', trimestre.toUpperCase());
  xml = xmlSetCellText(xml, 'AH4', grado.toUpperCase());
  xml = xmlSetCellText(xml, 'AH5', seccion.toUpperCase());

  const trimestreRe = /(<c r="Y3"[^>]*>)(?:<v>[^<]*<\/v>|<is>[^<]*<\/is>)?<\/c>/;
  if (trimestreRe.test(xml)) {
    xml = xml.replace(trimestreRe, '$1><is><t>BIMESTRE</t></is></c>');
  }

  const newTitle = `REGISTRO AUXILIAR DE EVALUACIÓN ${year} - ${config.nivel || 'SECUNDARIA'}`;
  const titleRe = /(<c r="D1"[^>]*>)(?:<v>[^<]*<\/v>|<is>[^<]*<\/is>)?<\/c>/;
  if (titleRe.test(xml)) {
    xml = xml.replace(titleRe, '$1><is><t>' + escapeXml(newTitle) + '</t></is></c>');
  }

  xml = xml.replace(/(<row r="(?:1[1-9]|2\d|3\d|40)"[^>]*>)([\s\S]*?)(<\/row>)/g, (match, open, content, close) => {
    return open + content.replace(/<v>[^<]*<\/v>/g, '<v></v>').replace(/<is><t>[^<]*<\/t><\/is>/g, '<is><t></t></is>') + close;
  });

  const competencies = (subject.competencies || []).slice(0, 4);
  const compCols = [
    { criteria: ['D', 'E', 'F', 'G'], nivel: 'K', conclusion: 'L' },
    { criteria: ['M', 'N', 'O', 'P'], nivel: 'T', conclusion: 'U' },
    { criteria: ['V', 'W', 'X', 'Y'], nivel: 'AC', conclusion: 'AD' },
    { criteria: ['AE', 'AF', 'AG', 'AH'], nivel: 'AL', conclusion: 'AM' },
  ];

  competencies.forEach((comp, ci) => {
    const col = compCols[ci];
    xml = xmlSetCellText(xml, `${col.criteria[0]}8`, comp.name);
    for (let c = 0; c < 4; c++) {
      xml = xmlSetCellText(xml, `${col.criteria[c]}10`, `Criterio ${c + 1}`);
    }
  });

  const sortedStudents = [...students].sort((a, b) => a.name.localeCompare(b.name));
  const maxRows = Math.max(sortedStudents.length, 10);

  const evalSubjectIds = [...new Set(instrumentEvaluations.map(ev => ev.subjectId || ev.subject_id))];
  const compIds = competencies.map(c => c.id);
  console.log('[EXPORT DEBUG] subject:', subject.name, 'id:', subject.id);
  console.log('[EXPORT DEBUG] competencies:', compIds);
  console.log('[EXPORT DEBUG] students:', sortedStudents.length, sortedStudents.map(s => s.name));
  console.log('[EXPORT DEBUG] period:', period, 'type:', typeof period);
  console.log('[EXPORT DEBUG] total evals:', instrumentEvaluations.length, 'subjectIds in evals:', evalSubjectIds);
  const matchingEvals = instrumentEvaluations.filter(ev => {
    const sid = ev.subjectId || ev.subject_id;
    return sid === subject.id || compIds.includes(ev.competencyId || ev.competency_id);
  });
  console.log('[EXPORT DEBUG] matching evals (by subject or competency):', matchingEvals.length);
  if (matchingEvals.length > 0) {
    const ev0 = matchingEvals[0];
    console.log('[EXPORT DEBUG] sample eval:', { studentId: ev0.studentId, student_id: ev0.student_id, student_name: ev0.student_name, competencyId: ev0.competencyId, competency_id: ev0.competency_id, subjectId: ev0.subjectId, subject_id: ev0.subject_id, period: ev0.period, periodo: ev0.periodo, classId: ev0.classId, class_id: ev0.class_id });
  }

  for (let si = 0; si < maxRows; si++) {
    const row = 11 + si;
    const rowRe = new RegExp('<row r="' + row + '"[^>]*>[\\s\\S]*?</row>');

    if (!rowRe.test(xml)) {
      const newRowXml = `<row r="${row}" spans="1:128" ht="49.95" customHeight="1" thickTop="1" thickBot="1" x14ac:dyDescent="0.35">` +
        `<c r="A${row}" s="6"/><c r="B${row}" s="72"/><c r="C${row}" s="35"/>` +
        `<c r="D${row}" s="7"/><c r="E${row}" s="8"/><c r="F${row}" s="8"/><c r="G${row}" s="8"/>` +
        `<c r="H${row}" s="8"/><c r="I${row}" s="8"/><c r="J${row}" s="9"/>` +
        `<c r="K${row}" s="60"/><c r="L${row}" s="67"/>` +
        `<c r="M${row}" s="7"/><c r="N${row}" s="8"/><c r="O${row}" s="8"/><c r="P${row}" s="8"/>` +
        `<c r="Q${row}" s="8"/><c r="R${row}" s="8"/><c r="S${row}" s="9"/>` +
        `<c r="T${row}" s="60"/><c r="U${row}" s="67"/>` +
        `<c r="V${row}" s="7"/><c r="W${row}" s="8"/><c r="X${row}" s="8"/><c r="Y${row}" s="8"/>` +
        `<c r="Z${row}" s="8"/><c r="AA${row}" s="8"/><c r="AB${row}" s="9"/>` +
        `<c r="AC${row}" s="60"/><c r="AD${row}" s="67"/>` +
        `<c r="AE${row}" s="7"/><c r="AF${row}" s="8"/><c r="AG${row}" s="8"/><c r="AH${row}" s="8"/>` +
        `<c r="AI${row}" s="8"/><c r="AJ${row}" s="8"/><c r="AK${row}" s="9"/>` +
        `<c r="AL${row}" s="60"/><c r="AM${row}" s="67"/>` +
        `<c r="AN${row}" s="2"/>` +
        `<c r="AO${row}" s="34"/><c r="AP${row}" s="34"/><c r="AQ${row}" s="34"/><c r="AR${row}" s="33"/>` +
        `</row>`;
      const prevRowRe = new RegExp('</row>\\s*(<row r="' + (row + 1) + '"|</sheetData>)');
      if (prevRowRe.test(xml)) {
        xml = xml.replace(prevRowRe, '</row>\n' + newRowXml + '\n$1');
      } else {
        const insertRef = new RegExp('</row>\\s*(<row r="' + (row - 1) + '")');
        if (insertRef.test(xml)) {
          xml = xml.replace(insertRef, '</row>\n' + newRowXml + '\n$1');
        } else {
          xml = xml.replace(/<\/sheetData>/, newRowXml + '\n</sheetData>');
        }
      }
    }

    if (si < sortedStudents.length) {
      const student = sortedStudents[si];
      xml = xmlSetCellNum(xml, `A${row}`, si + 1);
      xml = xmlSetCellText(xml, `B${row}`, student.name.toUpperCase());

      competencies.forEach((comp, ci) => {
        const col = compCols[ci];

        const stdEvals = instrumentEvaluations.filter(ev => {
          const cid = ev.competencyId || ev.competency_id;
          if (cid !== comp.id) return false;
          const evPeriod = ev.period !== undefined ? ev.period : ev.periodo;
          if (String(evPeriod) !== String(period)) return false;
          const idMatch = ev.studentId === student.id || ev.student_id === student.id;
          const nameMatch = ev.student_name && ev.student_name === student.name;
          return idMatch || nameMatch;
        });

        const groupedByInstrument = {};
        stdEvals.forEach(ev => {
          const key = ev.activityName || ev.instrumentId;
          if (!groupedByInstrument[key]) groupedByInstrument[key] = ev;
        });
        const instrs = Object.values(groupedByInstrument);

        const quals = [];
        for (let c = 0; c < 4; c++) {
          if (c < instrs.length) {
            const ev = instrs[c];
            const qual = ev ? (ev.qualitative || getQualFromScore(ev.score) || '') : '';
            quals.push(qual);
            xml = xmlSetCellText(xml, `${col.criteria[c]}${row}`, qual || '');
          } else {
            xml = xmlSetCellText(xml, `${col.criteria[c]}${row}`, '');
          }
        }

const gradeRow = grades.find(g =>
        (g.studentId || g.student_id) === student.id &&
        g.subject === subject.name &&
        (g.competencyId || g.competency_id) === comp.id &&
        String(g.period) === String(period)
      );

      let avgQual = '';
      let conclusionText = '';
      if (gradeRow) {
        let level = gradeRow.score;
        if (typeof level === 'number') level = ({ 4: 'AD', 3: 'A', 2: 'B', 1: 'C' })[level] || '';
        if (['AD', 'A', 'B', 'C'].includes(level)) {
          avgQual = level;
          conclusionText = gradeRow.conclusion || '';
        }
      }
      if (!avgQual) avgQual = computeAutoQual(stdEvals);

        xml = xmlSetValueNoFormula(xml, `${col.nivel}${row}`, avgQual);
        xml = xmlSetCellText(xml, `${col.conclusion}${row}`, conclusionText);

        const summaryCols = ['AO', 'AP', 'AQ', 'AR'];
        xml = xmlSetValueNoFormula(xml, `${summaryCols[ci]}${row}`, avgQual);
      });
    } else {
      xml = xmlSetCellNum(xml, `A${row}`, si + 1);
      xml = xmlSetCellText(xml, `B${row}`, '');
      competencies.forEach((comp, ci) => {
        const col = compCols[ci];
        for (let c = 0; c < 4; c++) {
          xml = xmlSetCellText(xml, `${col.criteria[c]}${row}`, '');
        }
        xml = xmlSetValueNoFormula(xml, `${col.nivel}${row}`, '');
        xml = xmlSetCellText(xml, `${col.conclusion}${row}`, '');

        const summaryCols = ['AO', 'AP', 'AQ', 'AR'];
        xml = xmlSetValueNoFormula(xml, `${summaryCols[ci]}${row}`, '');
      });
    }
  }

  zip.file('xl/worksheets/sheet1.xml', xml);

  let wbXml = await zip.file('xl/workbook.xml').async('string');
  const sheetName = `REGISTRO AUXILIAR ${subject.name} ${className}`.toUpperCase();
  wbXml = wbXml.replace(
    /<sheet name="[^"]*"[^>]*>/,
    `<sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/>`
  );
  zip.file('xl/workbook.xml', wbXml);

  const outBuf = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  return outBuf;
};

function colLetter(index) {
  let result = '';
  let i = index;
  while (i >= 0) {
    result = String.fromCharCode(65 + (i % 26)) + result;
    i = Math.floor(i / 26) - 1;
  }
  return result;
}

export const exportRegNotas = async (
  students, instrumentEvaluations, subjects, subjectId, period,
  className, periodName, config = {}
) => {
  const subject = subjects.find(s => s.id === subjectId);
  if (!subject) return null;

  const resp = await fetch(config.plantillaRegNotasUrl || '/templates/RegNotas_05790860_20_F02026_B2_9156.xlsx');
  const buf = await resp.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  let xml1 = await zip.file('xl/worksheets/sheet1.xml').async('string');

  const competencies = subject.competencies || [];
  const numComp = competencies.length;

  const lastCol = colLetter(2 + numComp * 2 - 1);
  const totalCols = 3 + numComp * 2;

  const compCols = [];
  for (let ci = 0; ci < numComp; ci++) {
    const nlCol = colLetter(3 + ci * 2);
    const concCol = colLetter(4 + ci * 2);
    compCols.push({ nl: nlCol, conclusion: concCol });
  }

  const sortedStudents = [...students].sort((a, b) => a.name.localeCompare(b.name));
  const maxRows = Math.max(sortedStudents.length, 30);

  let rowsXml = '';

  let headerRow1 = `<row r="1" spans="1:${totalCols}" x14ac:dyDescent="0.3">`;
  headerRow1 += `<c r="A1" s="3"><is><t>ID</t></is></c>`;
  headerRow1 += `<c r="B1" s="3"><is><t>Cód. Estudiante</t></is></c>`;
  headerRow1 += `<c r="C1" s="3"><is><t>Nombres</t></is></c>`;
  competencies.forEach((comp, ci) => {
    const code = String(ci + 1).padStart(2, '0');
    headerRow1 += `<c r="${compCols[ci].nl}1" s="2"><is><t>${code}</t></is></c>`;
    headerRow1 += `<c r="${compCols[ci].conclusion}1" s="3"><is><t>${code}</t></is></c>`;
  });
  headerRow1 += `</row>`;
  rowsXml += headerRow1 + '\n';

  let headerRow2 = `<row r="2" spans="1:${totalCols}" x14ac:dyDescent="0.3">`;
  headerRow2 += `<c r="A2" s="3"/><c r="B2" s="3"/><c r="C2" s="3"/>`;
  competencies.forEach((comp, ci) => {
    headerRow2 += `<c r="${compCols[ci].nl}2" s="39"><is><t>NL</t></is></c>`;
    headerRow2 += `<c r="${compCols[ci].conclusion}2" s="38"><is><t>Conclusión descriptiva de la competencia</t></is></c>`;
  });
  headerRow2 += `</row>`;
  rowsXml += headerRow2 + '\n';

  for (let si = 0; si < maxRows; si++) {
    const row = 3 + si;
    let rowXml = `<row r="${row}" spans="1:${totalCols}" x14ac:dyDescent="0.3">`;
    rowXml += `<c r="A${row}" s="40"/><c r="B${row}" s="41"/>`;

    if (si < sortedStudents.length) {
      const student = sortedStudents[si];
      rowXml += `<c r="C${row}" s="40"><is><t>${escapeXml(student.name.toUpperCase())}</t></is></c>`;

      competencies.forEach((comp, ci) => {
        const col = compCols[ci];

        const stdEvals = instrumentEvaluations.filter(ev => {
          const cid = ev.competencyId || ev.competency_id;
          if (cid !== comp.id) return false;
          const evPeriod = ev.period !== undefined ? ev.period : ev.periodo;
          if (String(evPeriod) !== String(period)) return false;
          const idMatch = ev.studentId === student.id || ev.student_id === student.id;
          const nameMatch = ev.student_name && ev.student_name === student.name;
          return idMatch || nameMatch;
        });

        const groupedByInstrument = {};
        stdEvals.forEach(ev => {
          const key = ev.activityName || ev.instrumentId;
          if (!groupedByInstrument[key]) groupedByInstrument[key] = ev;
        });
        const instrs = Object.values(groupedByInstrument);

        const quals = [];
        for (let c = 0; c < instrs.length; c++) {
          const ev = instrs[c];
          const qual = ev ? (ev.qualitative || getQualFromScore(ev.score) || '') : '';
          quals.push(qual);
        }

        const validQuals = quals.filter(q => q && q !== '');
        let avgQual = '';
        if (validQuals.length > 0) {
          const nums = validQuals.map(q => QUAL_TO_NUMBER[q]).filter(n => n);
          if (nums.length > 0) {
            const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
            if (avg >= 3.5) avgQual = 'AD';
            else if (avg >= 2.5) avgQual = 'A';
            else if (avg >= 1.5) avgQual = 'B';
            else avgQual = 'C';
          }
        }

        const conclusionC = avgQual === 'C' && comp?.name
          ? `No logra ${comp.name.toLowerCase()} de manera autónoma.`
          : '';

        rowXml += `<c r="${col.nl}${row}" s="42"><is><t>${escapeXml(avgQual)}</t></is></c>`;
        rowXml += `<c r="${col.conclusion}${row}" s="43"><is><t>${escapeXml(conclusionC)}</t></is></c>`;
      });
    } else {
      rowXml += `<c r="C${row}" s="40"/>`;
      competencies.forEach((comp, ci) => {
        const col = compCols[ci];
        rowXml += `<c r="${col.nl}${row}" s="42"/><c r="${col.conclusion}${row}" s="43"/>`;
      });
    }

    rowXml += `</row>`;
    rowsXml += rowXml + '\n';
  }

  const legendStartRow = maxRows + 3;
  rowsXml += `<row r="${legendStartRow}" spans="1:${totalCols}" x14ac:dyDescent="0.3"><c r="B${legendStartRow}" s="44"><is><t>LEYENDA</t></is></c></row>\n`;
  rowsXml += `<row r="${legendStartRow + 1}" spans="1:${totalCols}" x14ac:dyDescent="0.3"><c r="B${legendStartRow + 1}" s="1"><is><t>NL = Nivel de logro alcanzado</t></is></c></row>\n`;
  competencies.forEach((comp, ci) => {
    const code = String(ci + 1).padStart(2, '0');
    rowsXml += `<row r="${legendStartRow + 2 + ci}" spans="1:${totalCols}" x14ac:dyDescent="0.3"><c r="B${legendStartRow + 2 + ci}" s="1"><is><t>${code} = ${escapeXml(comp.name)}</t></is></c></row>\n`;
  });

  const dimRef = `A1:${lastCol}${legendStartRow + 2 + numComp}`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac xr xr2 xr3" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision" xmlns:xr2="http://schemas.microsoft.com/office/spreadsheetml/2015/revision2" xmlns:xr3="http://schemas.microsoft.com/office/spreadsheetml/2016/revision3" xr:uid="{00000000-0001-0000-0200-000000000000}">
<dimension ref="${dimRef}"/>
<sheetViews><sheetView tabSelected="1" workbookViewId="0"><selection activeCell="D7" sqref="D7"/></sheetView></sheetViews>
<sheetFormatPr baseColWidth="10" defaultColWidth="8.88671875" defaultRowHeight="14.4" x14ac:dyDescent="0.3"/>
<cols>
<col min="1" max="1" width="10.33203125" customWidth="1"/>
<col min="2" max="2" width="16.6640625" customWidth="1"/>
<col min="3" max="3" width="36.33203125" customWidth="1"/>
${competencies.map((_, ci) => {
  const nlIdx = 4 + ci * 2;
  const concIdx = nlIdx + 1;
  return `<col min="${nlIdx}" max="${nlIdx}" width="12.6640625" style="37" customWidth="1"/>
<col min="${concIdx}" max="${concIdx}" width="45.6640625" customWidth="1"/>`;
}).join('\n')}
</cols>
<sheetData>
${rowsXml}</sheetData>
<mergeCells count="${3 + numComp}">
<mergeCell ref="A1:A2"/>
<mergeCell ref="B1:B2"/>
<mergeCell ref="C1:C2"/>
${competencies.map((_, ci) => `<mergeCell ref="${compCols[ci].nl}1:${compCols[ci].conclusion}1"/>`).join('\n')}
</mergeCells>
</worksheet>`;

  zip.file('xl/worksheets/sheet3.xml', sheetXml);

  const parts = (className || '').split(' ');
  const grado = parts.length > 1 ? parts.slice(0, -1).join(' ').toUpperCase() : (parts[0] || '').toUpperCase();
  const seccion = parts.length > 1 ? parts[parts.length - 1].toUpperCase() : '';

  xml1 = xmlSetCellText(xml1, 'C14', subject.name.toUpperCase());
  xml1 = xmlSetCellText(xml1, 'H10', grado);
  xml1 = xmlSetCellText(xml1, 'J10', seccion);

  zip.file('xl/worksheets/sheet1.xml', xml1);

  let wbXml = await zip.file('xl/workbook.xml').async('string');
  const sheetName = `REGISTRO FINAL ${subject.name} ${className}`.toUpperCase();
  wbXml = wbXml.replace(
    /<sheet name="0004-CIENC TEC"[^>]*>/,
    `<sheet name="${escapeXml(sheetName)}" sheetId="6" r:id="rId3"/>`
  );
  zip.file('xl/workbook.xml', wbXml);

  const outBuf = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  return outBuf;
};

// -------------------------------------------------------------------
// Llenado de la plantilla SIAGIE "Periodo por Excel":
// secretaría descarga la plantilla desde el SIAGIE (Evaluación →
// Registro de calificaciones → Periodo por Excel), la sube acá, la app
// rellena NL y conclusión descriptiva desde instrument_evaluations y
// devuelve el MISMO archivo (mismo nombre y estructura) listo para
// volver a subir al SIAGIE. Solo se editan las celdas de nota en el XML
// de la hoja de datos; el resto del workbook queda intacto.
// -------------------------------------------------------------------

const colLetrasANum = (letras) => String(letras || '').split('').reduce((a, ch) => a * 26 + (ch.charCodeAt(0) - 64), 0);
const numAColLetras = (n) => {
  let s = '';
  let x = n;
  while (x > 0) {
    const m = (x - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
};

const decodificarXml = (s) => String(s ?? '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const claveNormalizada = (s) => String(s ?? '')
  .toUpperCase()
  .normalize('NFD')
  .split('')
  .filter((ch) => { const c = ch.charCodeAt(0); return c < 0x300 || c > 0x36f; })
  .join('')
  .replace(/[^A-Z0-9]/g, '');

const parsearSharedStrings = (xml) => {
  if (!xml) return [];
  const textos = [];
  const re = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) {
    textos.push(decodificarXml(m[1].replace(/<[^>]+>/g, '')));
  }
  return textos;
};

const parsearFilasHoja = (xml, shared) => {
  const filas = new Map();
  const rowRe = /<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const numero = Number(rm[1]);
    const inner = rm[2];
    const celdas = new Map();
    const cellRe = /<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(inner))) {
      const attrs = cm[1] || '';
      const ref = (attrs.match(/\br="([^"]+)"/) || [])[1];
      if (!ref || !/^[A-Z]+\d+$/.test(ref)) continue;
      const tipo = (attrs.match(/\bt="([^"]+)"/) || [])[1] || 'n';
      const cuerpo = cm[2] || '';
      let texto = '';
      const isMatch = cuerpo.match(/<t[^>]*>([\s\S]*?)<\/t>/);
      const vMatch = cuerpo.match(/<v>([\s\S]*?)<\/v>/);
      if (isMatch) texto = decodificarXml(isMatch[1]);
      else if (vMatch) texto = tipo === 's' ? (shared[Number(vMatch[1])] ?? '') : decodificarXml(vMatch[1]);
      const colMatch = ref.match(/^([A-Z]+)(\d+)$/);
      celdas.set(ref, { ref, texto, col: colMatch[1], colNum: colLetrasANum(colMatch[1]) });
    }
    filas.set(numero, celdas);
  }
  return filas;
};

const ponerCeldaInline = (xml, numeroFila, colNum, texto) => {
  const col = numAColLetras(colNum);
  const ref = `${col}${numeroFila}`;
  const rowRe = new RegExp(`(<row\\b[^>]*\\br="${numeroFila}"[^>]*>)([\\s\\S]*?)(</row>)`);
  if (!rowRe.test(xml)) return xml;
  return xml.replace(rowRe, (_, apertura, inner, cierre) => {
    const sinTipo = (attrs) => attrs.replace(/\s+t="[^"]*"/g, '');
    const hacerCelda = (attrs) => (texto
      ? `<c ${sinTipo(attrs)} t="inlineStr"><is><t>${escapeXml(texto)}</t></is></c>`
      : `<c ${sinTipo(attrs)}/>`);
    let nuevoInner = inner;
    const reSelf = new RegExp(`<c\\s+([^>]*\\br="${ref}"[^>]*?)\\/>`);
    const rePar = new RegExp(`<c\\s+([^>]*\\br="${ref}"[^>]*?)>[\\s\\S]*?</c>`);
    if (reSelf.test(inner)) {
      nuevoInner = inner.replace(reSelf, (_m, attrs) => hacerCelda(attrs));
    } else if (rePar.test(inner)) {
      nuevoInner = inner.replace(rePar, (_m, attrs) => hacerCelda(attrs));
    } else if (texto) {
      const estilo = (inner.match(/<c\s[^>]*\bs="([^"]+)"/) || [])[1];
      const nueva = `<c r="${ref}"${estilo ? ` s="${estilo}"` : ''} t="inlineStr"><is><t>${escapeXml(texto)}</t></is></c>`;
      let insertarEn = inner.length;
      const reCualquiera = /<c\s[^>]*\br="([A-Z]+)\d+"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g;
      let am;
      while ((am = reCualquiera.exec(inner))) {
        if (colLetrasANum(am[1]) > colNum) { insertarEn = am.index; break; }
      }
      nuevoInner = inner.slice(0, insertarEn) + nueva + inner.slice(insertarEn);
    }
    return apertura + nuevoInner + cierre;
  });
};

const cualitativoAlumnoCompetencia = (instrumentEvaluations, student, competencyId, period) => {
  const stdEvals = (instrumentEvaluations || []).filter((ev) => {
    const cid = ev.competencyId || ev.competency_id;
    if (cid !== competencyId) return false;
    const evPeriod = ev.period !== undefined ? ev.period : ev.periodo;
    if (String(evPeriod) !== String(period)) return false;
    return ev.studentId === student.id || ev.student_id === student.id
      || (ev.student_name && student.name && ev.student_name === student.name);
  });
  const porInstrumento = {};
  stdEvals.forEach((ev) => {
    const clave = ev.activityName || ev.instrumentId || ev.instrument_id;
    if (!porInstrumento[clave]) porInstrumento[clave] = ev;
  });
  const nums = Object.values(porInstrumento)
    .map((ev) => QUAL_TO_NUMBER[ev.qualitative || getQualFromScore(ev.score) || ''])
    .filter((n) => n);
  if (!nums.length) return '';
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
  if (avg >= 3.5) return 'AD';
  if (avg >= 2.5) return 'A';
  if (avg >= 1.5) return 'B';
  return 'C';
};

const GRADO_PALABRAS = { PRIMERO: 1, SEGUNDO: 2, TERCERO: 3, CUARTO: 4, QUINTO: 5, SEXTO: 6, SEPTIMO: 7 };

const numeroDeGrado = (texto) => {
  const t = String(texto ?? '').toUpperCase();
  const dig = t.match(/\d+/);
  if (dig) return Number(dig[0]);
  for (const [palabra, num] of Object.entries(GRADO_PALABRAS)) {
    if (t.includes(palabra)) return num;
  }
  return null;
};

export const fillSiagieTemplate = async (file, { students = [], instrumentEvaluations = [], subjects = [], subjectId, period, className } = {}) => {
  const subject = (subjects || []).find((s) => s.id === subjectId || String(s.id) === String(subjectId));
  if (!subject) throw new Error('Seleccioná un área curricular.');
  if (!period) throw new Error('Seleccioná el bimestre.');
  if (!className) throw new Error('Seleccioná el grado y la sección.');

  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);

  const sharedXml = zip.file('xl/sharedStrings.xml') ? await zip.file('xl/sharedStrings.xml').async('string') : '';
  const shared = parsearSharedStrings(sharedXml);

  const wbXml = await zip.file('xl/workbook.xml').async('string');
  const relsXml = zip.file('xl/_rels/workbook.xml.rels') ? await zip.file('xl/_rels/workbook.xml.rels').async('string') : '';
  const rels = new Map();
  const relRe = /<Relationship\b([^>]*?)\/>/g;
  let relM;
  while ((relM = relRe.exec(relsXml))) {
    const id = (relM[1].match(/\bId="([^"]+)"/) || [])[1];
    let target = (relM[1].match(/\bTarget="([^"]+)"/) || [])[1] || '';
    if (id && target) {
      target = target.replace(/^\//, '');
      if (!target.startsWith('xl/')) target = `xl/${target}`;
      rels.set(id, target);
    }
  }

  const hojas = [];
  const sheetRe = /<sheet\b([^>]*?)\/>/g;
  let shM;
  while ((shM = sheetRe.exec(wbXml))) {
    const attrs = shM[1];
    const name = decodificarXml((attrs.match(/\bname="([^"]+)"/) || [])[1] || '');
    const rid = (attrs.match(/\br:id="([^"]+)"/) || [])[1];
    const path = rels.get(rid);
    if (name && path && zip.file(path)) hojas.push({ name, path });
  }
  if (!hojas.length) throw new Error('El archivo no parece un Excel del SIAGIE (no se encontraron hojas).');

  // Buscar la hoja de datos: encabezados con Cód. Estudiante / Nombres / NL.
  let datos = null;
  for (const hoja of hojas) {
    const xml = await zip.file(hoja.path).async('string');
    const filas = parsearFilasHoja(xml, shared);
    for (let n = 1; n <= 8 && !datos; n++) {
      const celdas = filas.get(n);
      if (!celdas) continue;
      const entradas = [...celdas.values()];
      const clave = (e) => claveNormalizada(e.texto);
      const cod = entradas.find((e) => clave(e).includes('ESTUDIANTE') && clave(e).includes('COD'));
      const nom = entradas.find((e) => clave(e).includes('NOMBRE'));
      const nlCols = entradas.filter((e) => clave(e) === 'NL').map((e) => e.colNum).sort((a, b) => a - b);
      const idCol = entradas.find((e) => clave(e) === 'ID');
      if (cod && nom && nlCols.length) {
        datos = {
          hoja, xml, filas,
          headerRow: n,
          codeColNum: cod.colNum,
          nameColNum: nom.colNum,
          idColNum: idCol ? idCol.colNum : null,
          nlColNums: nlCols,
          conclColNums: nlCols.map((c) => c + 1)
        };
      }
    }
    if (datos) break;
  }
  if (!datos) {
    throw new Error('No se reconoció la plantilla: no se encontró la hoja de datos con las columnas "Cód. Estudiante", "Nombres" y "NL". Debe ser el archivo descargado de SIAGIE en Evaluación → Registro de calificaciones → Periodo por Excel, sin modificar.');
  }

  const competencias = subject.competencies || [];
  if (datos.nlColNums.length !== competencias.length) {
    throw new Error(`El área seleccionada (${subject.name}) tiene ${competencias.length} competencia(s), pero la plantilla trae ${datos.nlColNums.length} columna(s) de NL. Elegí el área que corresponde a la hoja "${datos.hoja.name}".`);
  }

  // Metadatos de la hoja Parametros (periodo/grado/sección reales del archivo).
  const meta = { periodoCodigo: '', periodoTexto: '', gradoTexto: '', seccionTexto: '' };
  const hojaParam = hojas.find((h) => claveNormalizada(h.name) === 'PARAMETROS');
  if (hojaParam) {
    const filasParam = parsearFilasHoja(await zip.file(hojaParam.path).async('string'), shared);
    for (const celdas of filasParam.values()) {
      const ordenadas = [...celdas.values()].sort((a, b) => a.colNum - b.colNum);
      const etiqueta = claveNormalizada(ordenadas[0]?.texto);
      const resto = ordenadas.slice(1).map((c) => c.texto).filter((t) => String(t).trim() !== '');
      if (etiqueta === 'PERIODO' && resto.length) {
        meta.periodoCodigo = resto[0];
        meta.periodoTexto = resto[1] || '';
      } else if (etiqueta === 'GRADO' && resto.length) {
        meta.gradoTexto = resto[resto.length - 1];
      } else if (etiqueta === 'SECCION' && resto.length) {
        meta.seccionTexto = resto[resto.length - 1];
      }
    }
  }
  const periodoPlantilla = (meta.periodoCodigo.match(/\d+/) || [])[0];
  if (periodoPlantilla && String(periodoPlantilla) !== String(period)) {
    throw new Error(`La plantilla es del periodo ${meta.periodoCodigo} (${meta.periodoTexto || ''}) pero seleccionaste el Bimestre ${period}. Subí la plantilla de ese bimestre.`);
  }
  const gradoPlantilla = numeroDeGrado(meta.gradoTexto);
  const gradoEsperado = numeroDeGrado(className);
  if (gradoPlantilla != null && gradoEsperado != null && gradoPlantilla !== gradoEsperado) {
    throw new Error(`La plantilla es de ${meta.gradoTexto} pero seleccionaste ${className}. Deben coincidir.`);
  }
  const seccionEsperada = String(className).trim().split(/\s+/).pop()?.toUpperCase().replace(/^\d+$/, '') || '';
  const seccionPlantilla = String(meta.seccionTexto || '').trim().toUpperCase().replace(/^0+(?=\w)/, '');
  if (seccionPlantilla && seccionEsperada && seccionPlantilla !== seccionEsperada) {
    throw new Error(`La plantilla es de la sección ${meta.seccionTexto} pero seleccionaste ${className}. Deben coincidir.`);
  }

  // Índices de alumnos: por DNI (columna ID) y por nombre normalizado.
  const claseLimpia = String(className).trim().toLowerCase();
  const ordenTun = [...students].sort((a, b) => {
    const aEs = [a.gradeLevel, a.classId].some((v) => String(v || '').trim().toLowerCase() === claseLimpia) ? 0 : 1;
    const bEs = [b.gradeLevel, b.classId].some((v) => String(v || '').trim().toLowerCase() === claseLimpia) ? 0 : 1;
    return aEs - bEs;
  });
  const porDni = new Map();
  const porNombre = new Map();
  for (const s of ordenTun) {
    if (!s?.name) continue;
    const dni = String(s.dni || '').replace(/\D/g, '');
    if (dni && !porDni.has(dni)) porDni.set(dni, s);
    const k = claveNormalizada(s.name);
    if (!porNombre.has(k)) porNombre.set(k, s);
  }

  let xml = datos.xml;
  const sinCoincidencia = [];
  let coincidentes = 0;
  let conNotas = 0;
  const filasOrdenadas = [...datos.filas.entries()].sort((a, b) => a[0] - b[0]);
  for (const [numeroFila, celdas] of filasOrdenadas) {
    if (numeroFila <= datos.headerRow) continue;
    const celdaNombre = celdas.get(`${numAColLetras(datos.nameColNum)}${numeroFila}`);
    if (!celdaNombre || !String(celdaNombre.texto).trim()) continue;
    const nombrePlantilla = String(celdaNombre.texto).trim();
    const idTxt = datos.idColNum ? String(celdas.get(`${numAColLetras(datos.idColNum)}${numeroFila}`)?.texto || '').replace(/\D/g, '') : '';
    const alumno = (idTxt && porDni.get(idTxt)) || porNombre.get(claveNormalizada(nombrePlantilla));
    if (!alumno) {
      sinCoincidencia.push(nombrePlantilla);
      continue;
    }
    coincidentes++;
    let tieneNotas = false;
    competencias.forEach((comp, ci) => {
      const nl = cualitativoAlumnoCompetencia(instrumentEvaluations, alumno, comp.id, period);
      if (nl) tieneNotas = true;
      xml = ponerCeldaInline(xml, numeroFila, datos.nlColNums[ci], nl || null);
      const conclusion = nl === 'C' ? `No logra ${String(comp.name || '').toLowerCase()} de manera autónoma.` : null;
      xml = ponerCeldaInline(xml, numeroFila, datos.conclColNums[ci], conclusion);
    });
    if (tieneNotas) conNotas++;
  }

  zip.file(datos.hoja.path, xml);
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });

  return {
    blob,
    filename: file.name || `SIAGIE_${subject.name}_${className.replace(/\s+/g, '_')}_B${period}.xlsx`,
    resumen: {
      hoja: datos.hoja.name,
      periodo: meta.periodoCodigo || `B${period}`,
      grado: meta.gradoTexto || className,
      seccion: meta.seccionTexto || seccionEsperada,
      area: subject.name,
      total: coincidentes + sinCoincidencia.length,
      coincidentes,
      conNotas,
      sinNotas: coincidentes - conNotas,
      sinCoincidencia
    }
  };
};