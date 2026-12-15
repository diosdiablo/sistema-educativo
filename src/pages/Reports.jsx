import { useState, useMemo } from 'react';
import { useStore } from '../context/StoreContext';
import { useCurrentPeriod } from '../lib/useCurrentPeriod';
import { FileDown, CalendarCheck, Download, Table, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import { loadTemplate, buildAttendanceData, exportDetailedGradesToExcel, getAverageQualitative, exportTemplateAuxiliar, exportRegNotas, fillSiagieTemplate } from '../templates/exportTemplates';
import { LEVELS, markFor, markIsOwn } from '../utils/attendanceLevels';

const Reports = () => {
  const { students, classes, subjects, attendance, grades, users, currentUser, periodDates, instrumentEvaluations, instruments, isAdmin, schoolBranding } = useStore();

  const assistantIds = useMemo(
    () => new Set(users.filter(u => u.role === 'assistant').map(u => u.id)),
    [users]
  );

  const [selectedClassAttendance, setSelectedClassAttendance] = useState('');
  const [selectedPeriodAttendance, setSelectedPeriodAttendance] = useCurrentPeriod(periodDates, { fallback: '1' });
  const [selectedClassAux, setSelectedClassAux] = useState('');
  const [selectedSubjectAux, setSelectedSubjectAux] = useState('');
  const [selectedPeriodAux, setSelectedPeriodAux] = useCurrentPeriod(periodDates, { fallback: '1' });
  const [selectedClassFinal, setSelectedClassFinal] = useState('');
  const [selectedSubjectFinal, setSelectedSubjectFinal] = useState('');
  const [selectedPeriodFinal, setSelectedPeriodFinal] = useCurrentPeriod(periodDates, { fallback: '1' });
  const [selectedClassSiagie, setSelectedClassSiagie] = useState('');
  const [selectedSubjectSiagie, setSelectedSubjectSiagie] = useState('');
  const [selectedPeriodSiagie, setSelectedPeriodSiagie] = useCurrentPeriod(periodDates, { fallback: '1' });
  const [siagieFile, setSiagieFile] = useState(null);
  const [siagieBusy, setSiagieBusy] = useState(false);

  const periods = ['1', '2', '3', '4'];

  const availableSubjects = useMemo(() => {
    if (!selectedClassAux) return subjects;
    const classObj = classes.find(c => c.name === selectedClassAux);
    if (!classObj) return subjects;
    if (isAdmin) return subjects;
    if (!currentUser?.assignments) return [];
    const ids = currentUser.assignments
      .filter(a => a.classId === classObj.id)
      .map(a => a.subjectId);
    return subjects.filter(s => ids.includes(s.id));
  }, [selectedClassAux, isAdmin, currentUser, classes, subjects]);

  const availableSubjectsFinal = useMemo(() => {
    if (!selectedClassFinal) return subjects;
    const classObj = classes.find(c => c.name === selectedClassFinal);
    if (!classObj) return subjects;
    if (isAdmin) return subjects;
    if (!currentUser?.assignments) return [];
    const ids = currentUser.assignments
      .filter(a => a.classId === classObj.id)
      .map(a => a.subjectId);
    return subjects.filter(s => ids.includes(s.id));
  }, [selectedClassFinal, isAdmin, currentUser, classes, subjects]);

  const availableSubjectsSiagie = useMemo(() => {
    if (!selectedClassSiagie) return subjects;
    const classObj = classes.find(c => c.name === selectedClassSiagie);
    if (!classObj) return subjects;
    if (isAdmin) return subjects;
    if (!currentUser?.assignments) return [];
    const ids = currentUser.assignments
      .filter(a => a.classId === classObj.id || a.class_id === classObj.id || a.classId === classObj.name)
      .map(a => a.subjectId || a.subject_id);
    return subjects.filter(s => ids.includes(s.id));
  }, [selectedClassSiagie, isAdmin, currentUser, classes, subjects]);

  // El llenado de la plantilla SIAGIE lo puede hacer cada docente de su
  // sección/área; la carga final en el SIAGIE sigue siendo del administrador IE.
  const canFillSiagie = isAdmin || currentUser?.role === 'teacher';

  const cleanClassFilter = (s, selected) => {
    if (!selected) return false;
    const cleanSelected = selected.trim().toLowerCase();
    const cleanGrade = (s.gradeLevel || '').trim().toLowerCase();
    const cleanClass = (s.classId || '').trim().toLowerCase();
    if (cleanGrade === cleanSelected || cleanClass === cleanSelected) return true;
    const matchedClass = classes.find(c => c.name.trim().toLowerCase() === cleanSelected);
    if (matchedClass && cleanClass === matchedClass.id.toLowerCase()) return true;
    return false;
  };

  const exportAttendance = async () => {
    if (!selectedClassAttendance) {
      alert('Por favor selecciona un grado/sección');
      return;
    }

    const classStudents = students.filter(s => cleanClassFilter(s, selectedClassAttendance));
    if (classStudents.length === 0) {
      alert('No hay estudiantes en esta sección');
      return;
    }

    const period = periodDates[selectedPeriodAttendance];
    const allDates = [...new Set(attendance.map(a => a.date))]
      .filter(date => date >= period.start && date <= period.end)
      .sort();
    
    if (allDates.length === 0) {
      alert(`No hay registros de asistencia para el Bimestre ${selectedPeriodAttendance} en las fechas configuradas (${period.start} a ${period.end}).`);
      return;
    }
    
    const isAssistant = currentUser?.role === 'assistant';
    const level = isAssistant ? LEVELS.IE : LEVELS.CLASE;
    let useDates = allDates;
    if (isAssistant) {
      useDates = allDates.filter(date => {
        const record = attendance.find(a => a.date === date);
        if (!record?.records) return false;
        return Object.values(record.records).some(entry => {
          const mark = markFor(entry, LEVELS.IE, assistantIds);
          return markIsOwn(mark, currentUser.id);
        });
      });
      if (useDates.length === 0) {
        alert(`Aún no has registrado llegadas a la I.E. en el Bimestre ${selectedPeriodAttendance}. Este reporte solo muestra los registros que tú realizas.`);
        return;
      }
    }
    
    const data = buildAttendanceData(classStudents, attendance, useDates, {
      ownRecordsOnly: isAssistant,
      currentUserId: currentUser.id,
      assistantIds,
      level
    });

    const template = await loadTemplate('asistencia.xlsx');
    let workbook;
    
    if (template) {
      const sheetName = template.SheetNames[0];
      const worksheet = template.Sheets[sheetName];
      
      data.forEach((row, rowIndex) => {
        Object.entries(row).forEach(([key, value]) => {
          const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
          for (let col = 0; col <= range.e.c; col++) {
            const cellRef = XLSX.utils.encode_cell({ r: 1, c: col });
            const header = worksheet[cellRef]?.v;
            if (header && String(header).toLowerCase().trim() === String(key).toLowerCase().trim()) {
              const targetCell = XLSX.utils.encode_cell({ r: 2 + rowIndex, c: col });
              worksheet[targetCell] = { t: 's', v: String(value) };
              break;
            }
          }
        });
      });
      
      workbook = template;
    } else {
      const worksheet = XLSX.utils.json_to_sheet(data);
      workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Asistencia');
      
      const dateCols = useDates.length;
      const wscols = [
        { wch: 35 },
        ...Array(dateCols).fill({ wch: 10 }),
        { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }
      ];
      worksheet['!cols'] = wscols;
    }

    XLSX.writeFile(workbook, `Asistencia_${selectedClassAttendance.replace(/ /g, '_')}_Bimestre_${selectedPeriodAttendance}.xlsx`);
  };

  const exportFinalReport = async () => {
    if (!selectedClassFinal || !selectedSubjectFinal) {
      alert('Por favor selecciona un grado/sección y un área');
      return;
    }

    const classStudents = students
      .filter(s => cleanClassFilter(s, selectedClassFinal))
      .sort((a, b) => a.name.localeCompare(b.name));
    
    const subject = subjects.find(s => s.id === selectedSubjectFinal);
    if (!subject) return;

    if (classStudents.length === 0) {
      alert('No hay estudiantes en esta sección');
      return;
    }

    const parts = (selectedClassFinal || '').split(' ');
    const grado = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '';
    const seccion = parts.length > 1 ? parts[parts.length - 1] : '';

    const periodLabels = { 1: 'BIMESTRE 1', 2: 'BIMESTRE 2', 3: 'BIMESTRE 3', 4: 'BIMESTRE 4' };
    const periodLabel = periodLabels[selectedPeriodFinal] || `BIMESTRE ${selectedPeriodFinal}`;

    const buf = await exportRegNotas(
      classStudents, instrumentEvaluations, subjects,
      selectedSubjectFinal, selectedPeriodFinal,
      selectedClassFinal, periodLabel,
      { iep: schoolBranding?.colegio || 'I.E.P. AGROPECUARIO 110 - YURIMAGUAS', docente: currentUser?.name || '', seccion, grado, nivel: schoolBranding?.nivel, codigoModular: schoolBranding?.codigoModular, plantillaRegNotasUrl: schoolBranding?.plantillaRegNotasUrl }
    );
    if (!buf) {
      alert('No se pudo generar el reporte');
      return;
    }
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RegNotas_${subject.name}_${selectedClassFinal.replace(/ /g, '_')}_B${selectedPeriodFinal}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFillSiagie = async () => {
    if (!selectedClassSiagie) { alert('Selecciona el grado y sección de la plantilla.'); return; }
    if (!selectedSubjectSiagie) { alert('Selecciona el área curricular de la plantilla.'); return; }
    if (!siagieFile) { alert('Primero subí el archivo Excel descargado del SIAGIE.'); return; }

    setSiagieBusy(true);
    try {
      const classStudents = students.filter(s => cleanClassFilter(s, selectedClassSiagie));
      const { blob, filename, resumen } = await fillSiagieTemplate(siagieFile, {
        students: classStudents,
        instrumentEvaluations,
        subjects,
        subjectId: selectedSubjectSiagie,
        period: selectedPeriodSiagie,
        className: selectedClassSiagie
      });
      const listaSinCoincidencia = resumen.sinCoincidencia.length
        ? `\n• Sin coincidencia en la app (${resumen.sinCoincidencia.length}):\n${resumen.sinCoincidencia.slice(0, 10).map((n) => `  - ${n}`).join('\n')}${resumen.sinCoincidencia.length > 10 ? `\n  - …y ${resumen.sinCoincidencia.length - 10} más` : ''}`
        : '';
      const mensaje = `Plantilla SIAGIE lista:\n\n`
        + `• Periodo ${resumen.periodo} — ${resumen.grado} ${resumen.seccion} — ${resumen.area}\n`
        + `• Estudiantes en la plantilla: ${resumen.total}\n`
        + `• Coinciden con la app: ${resumen.coincidentes} (con notas: ${resumen.conNotas}; todavía sin notas: ${resumen.sinNotas})`
        + `${listaSinCoincidencia}\n\n`
        + `Se descargará con el mismo nombre de archivo (${filename}). Después subila al SIAGIE en Evaluación → Periodo por Excel, sin renombrarla.\n\n¿Descargar?`;
      if (!window.confirm(mensaje)) return;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('No se pudo llenar la plantilla:\n\n' + (err?.message || err));
    } finally {
      setSiagieBusy(false);
    }
  };

  const exportDetailedGrades = async () => {
    if (!selectedClassAux || !selectedSubjectAux) {
      alert('Por favor selecciona un grado/sección y un área');
      return;
    }

    const classStudents = students
      .filter(s => cleanClassFilter(s, selectedClassAux))
      .sort((a, b) => a.name.localeCompare(b.name));
    
    const subject = subjects.find(s => s.id === selectedSubjectAux);
    if (!subject) return;

    if (classStudents.length === 0) {
      alert('No hay estudiantes en esta sección');
      return;
    }

    const parts = (selectedClassAux || '').split(' ');
    const grado = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '';
    const seccion = parts.length > 1 ? parts[parts.length - 1] : '';

    const periodLabels = { 1: 'BIMESTRE 1', 2: 'BIMESTRE 2', 3: 'BIMESTRE 3', 4: 'BIMESTRE 4' };
    const periodLabel = periodLabels[selectedPeriodAux] || `BIMESTRE ${selectedPeriodAux}`;

    const buf = await exportTemplateAuxiliar(
      classStudents, instrumentEvaluations, subjects,
      selectedSubjectAux, selectedPeriodAux,
      selectedClassAux, periodLabel,
      { iep: schoolBranding?.colegio || 'I.E.P. AGROPECUARIO 110 - YURIMAGUAS', docente: currentUser?.name || '', seccion, grado, nivel: schoolBranding?.nivel, codigoModular: schoolBranding?.codigoModular, plantillaRegistroUrl: schoolBranding?.plantillaRegistroUrl },
      grades
    );
    if (!buf) {
      alert('No se pudo generar el reporte');
      return;
    }
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Registro_Auxiliar_${subject.name}_${selectedClassAux.replace(/ /g, '_')}_B${selectedPeriodAux}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div style={{
        background: 'var(--bg-color-surface)',
        borderRadius: '12px',
        padding: '1rem 1.5rem',
        marginBottom: '2rem',
        border: '1px solid var(--border-color)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ fontSize: '1.75rem', fontWeight: 400, margin: 0, color: 'var(--text-primary)', letterSpacing: '-0.02em', lineHeight: 1.2 }}>Centro de Reportes</h2>
            <p style={{ fontSize: '0.85rem', margin: '0.15rem 0 0 0', color: 'var(--text-secondary)' }}>Exporta registros de asistencia y evaluaciones en formato Excel</p>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(450px, 1fr))', gap: '2rem' }}>
        
        <div style={{ 
          background: 'var(--bg-color-surface)', 
          borderRadius: '12px', 
          padding: '2rem',
          border: '1px solid var(--border-color)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.5rem' }}>
            <div style={{ 
              padding: '10px', 
              background: 'var(--nav-active-bg)', 
              borderRadius: '10px' 
            }}>
              <CalendarCheck size={22} color="var(--nav-active-fg)" />
            </div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 500, color: 'var(--text-primary)', margin: 0 }}>Reporte de Asistencia</h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Seleccionar Grado y Sección
              </label>
              <select 
                className="input-field"
                value={selectedClassAttendance}
                onChange={(e) => setSelectedClassAttendance(e.target.value)}
              >
                <option value="">-- Elige una sección --</option>
                {classes.map(c => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Seleccionar Bimestre
              </label>
              <select 
                className="input-field"
                value={selectedPeriodAttendance}
                onChange={(e) => setSelectedPeriodAttendance(e.target.value)}
              >
                {periods.map(p => (
                  <option key={p} value={p}>Bimestre {p}</option>
                ))}
              </select>
            </div>

            <button 
              onClick={exportAttendance}
              className="btn-primary"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '1rem' }}
            >
              <Download size={20} />
              Exportar Asistencia de Bimestre {selectedPeriodAttendance}
            </button>
          </div>

          <div style={{ marginTop: '2rem', padding: '1rem', background: 'var(--surface-muted)', borderRadius: '12px', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
            <p><strong>Nota:</strong> El reporte incluirá todas las fechas registradas hasta el momento para la sección seleccionada.</p>
          </div>
        </div>

        <div style={{ 
          background: 'var(--bg-color-surface)', 
          borderRadius: '12px', 
          padding: '2rem',
          border: '1px solid var(--border-color)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.5rem' }}>
            <div style={{ 
              padding: '10px', 
              background: 'var(--surface-muted)', 
              borderRadius: '10px' 
            }}>
              <Table size={22} color="var(--success-color)" />
            </div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 500, color: 'var(--text-primary)', margin: 0 }}>Registro Auxiliar</h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  Sección
                </label>
                <select 
                  className="input-field"
                  value={selectedClassAux}
                  onChange={(e) => { setSelectedClassAux(e.target.value); setSelectedSubjectAux(''); }}
                >
                  <option value="">-- Sección --</option>
                  {classes.map(c => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  Periodo
                </label>
                <select 
                  className="input-field"
                  value={selectedPeriodAux}
                  onChange={(e) => setSelectedPeriodAux(e.target.value)}
                >
                  {periods.map(p => (
                    <option key={p} value={p}>Bimestre {p}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Área Curricular
              </label>
              <select 
                className="input-field"
                value={selectedSubjectAux}
                onChange={(e) => setSelectedSubjectAux(e.target.value)}
              >
                <option value="">-- Selecciona el Área --</option>
                {availableSubjects.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            <button 
              onClick={exportDetailedGrades}
              className="btn-primary"
              style={{ 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center', 
                gap: '8px', 
                padding: '0.9rem'
              }}
            >
              <Download size={20} />
              Exportar Registro Auxiliar
            </button>
          </div>

          <div style={{ marginTop: '2rem', padding: '1rem', background: 'var(--surface-muted)', borderRadius: '12px', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
            <p><strong>Nota:</strong> Este reporte muestra cada evaluación por competencia con notas literales y promedio.</p>
          </div>
        </div>

        <div style={{ 
          background: 'var(--bg-color-surface)', 
          borderRadius: '12px', 
          padding: '2rem',
          border: '1px solid var(--border-color)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.5rem' }}>
            <div style={{ 
              padding: '10px', 
              background: 'var(--surface-muted)', 
              borderRadius: '10px' 
            }}>
              <FileDown size={22} color="var(--accent-primary)" />
            </div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 500, color: 'var(--text-primary)', margin: 0 }}>Reporte Final (Oficial)</h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  Sección
                </label>
                <select 
                  className="input-field"
                  value={selectedClassFinal}
                  onChange={(e) => { setSelectedClassFinal(e.target.value); setSelectedSubjectFinal(''); }}
                >
                  <option value="">-- Sección --</option>
                  {classes.map(c => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  Periodo
                </label>
                <select 
                  className="input-field"
                  value={selectedPeriodFinal}
                  onChange={(e) => setSelectedPeriodFinal(e.target.value)}
                >
                  {periods.map(p => (
                    <option key={p} value={p}>Bimestre {p}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Área Curricular
              </label>
              <select 
                className="input-field"
                value={selectedSubjectFinal}
                onChange={(e) => setSelectedSubjectFinal(e.target.value)}
              >
                <option value="">-- Selecciona el Área --</option>
                {availableSubjectsFinal.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            <button 
              onClick={exportFinalReport}
              className="btn-primary"
              style={{ 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center', 
                gap: '8px', 
                padding: '0.9rem'
              }}
            >
              <Download size={20} />
              Generar Registro Final (Excel)
            </button>
          </div>

          <div style={{ marginTop: '2rem', padding: '1rem', background: 'var(--surface-muted)', borderRadius: '12px', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
            <p><strong>Nota:</strong> Este reporte incluye el número de orden, notas finales y conclusiones descriptivas por cada competencia.</p>
          </div>
        </div>

        {canFillSiagie && (
        <div style={{
          background: 'var(--bg-color-surface)',
          borderRadius: '12px',
          padding: '2rem',
          border: '1px solid var(--border-color)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.5rem' }}>
            <div style={{
              padding: '10px',
              background: 'var(--surface-muted)',
              borderRadius: '10px'
            }}>
              <FileDown size={22} color="var(--accent-primary)" />
            </div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 500, color: 'var(--text-primary)', margin: 0 }}>Plantilla SIAGIE (llenar y re-descargar)</h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  Sección
                </label>
                <select
                  className="input-field"
                  value={selectedClassSiagie}
                  onChange={(e) => { setSelectedClassSiagie(e.target.value); setSelectedSubjectSiagie(''); }}
                >
                  <option value="">-- Sección --</option>
                  {classes.map(c => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  Periodo
                </label>
                <select
                  className="input-field"
                  value={selectedPeriodSiagie}
                  onChange={(e) => setSelectedPeriodSiagie(e.target.value)}
                >
                  {periods.map(p => (
                    <option key={p} value={p}>Bimestre {p}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Área Curricular
              </label>
              <select
                className="input-field"
                value={selectedSubjectSiagie}
                onChange={(e) => setSelectedSubjectSiagie(e.target.value)}
              >
                <option value="">-- Selecciona el Área --</option>
                {availableSubjectsSiagie.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                Archivo descargado del SIAGIE (.xlsx)
              </label>
              <input
                type="file"
                accept=".xlsx"
                className="input-field"
                onChange={(e) => setSiagieFile(e.target.files?.[0] || null)}
              />
              {siagieFile && (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>{siagieFile.name}</div>
              )}
            </div>

            <button
              onClick={handleFillSiagie}
              disabled={siagieBusy}
              className="btn-primary"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                padding: '0.9rem',
                opacity: siagieBusy ? 0.7 : 1
              }}
            >
              <Upload size={20} />
              {siagieBusy ? 'Llenando plantilla…' : 'Llenar plantilla y descargar'}
            </button>
          </div>

          <div style={{ marginTop: '2rem', padding: '1rem', background: 'var(--surface-muted)', borderRadius: '12px', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
            <p><strong>Flujo:</strong> 1) Descargá la plantilla en SIAGIE (Evaluación → Periodo por Excel) sin cambiarle el nombre. 2) Subila acá: la app la llena con las notas registradas (mismo cálculo del Registro Final; la conclusión automática solo va cuando el NL es “C” y podés revisarla en SIAGIE antes de procesar). 3) Descargá el archivo devuelto y subilo al SIAGIE. Cada docente puede llenar las plantillas de su sección/área y entregar el archivo llenado para la carga, que la hace el administrador de la IE.</p>
          </div>
        </div>
        )}

</div>
    </div>
  );
};

export default Reports;