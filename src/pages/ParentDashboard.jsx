import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../context/StoreContext';
import { useCurrentPeriod } from '../lib/useCurrentPeriod';
import { loadParentPortal } from '../lib/parentPortal';
import { normalizeDni } from '../utils/dni';
import { LEVELS, statusForEntry } from '../utils/attendanceLevels';
import { LogOut, GraduationCap, CalendarCheck, ChevronDown, BookOpen, Target, ArrowLeft, User, ThumbsUp, ThumbsDown } from 'lucide-react';

const PERIODS = ['I Bimestre', 'II Bimestre', 'III Bimestre', 'IV Bimestre'];
const GRADE_TO_NUM = { AD: 4, A: 3, B: 2, C: 1 };
const NUM_TO_GRADE = (n) => {
  if (n >= 3.5) return 'AD';
  if (n >= 2.5) return 'A';
  if (n >= 1.5) return 'B';
  return 'C';
};
const GRADE_COLOR = { AD: '#188038', A: '#1a73e8', B: '#e37400', C: '#d93025' };
const GRADE_LABEL = { AD: 'Destacado', A: 'Logrado', B: 'En Proceso', C: 'En Inicio' };
const gradeColor = (g) => GRADE_COLOR[g] || '#94a3b8';
const gradeLabel = (g) => GRADE_LABEL[g] || '';

export default function ParentDashboard() {
  const navigate = useNavigate();
  const store = useStore();
  const parentDni = sessionStorage.getItem('edu_parent_dni');
  const parentBirth = sessionStorage.getItem('edu_parent_birth');
  const [portalData, setPortalData] = useState(null);
  const [portalLoading, setPortalLoading] = useState(() => Boolean(parentDni && parentBirth));
  const [portalError, setPortalError] = useState('');
  const [selectedStudentIdx, setSelectedStudentIdx] = useState(0);
  const [view, setView] = useState('grades');

  // El portal de padres pide solo los datos de sus hijos al servidor, y el
  // servidor vuelve a comprobar el DNI junto con la fecha de nacimiento.
  useEffect(() => {
    let alive = true;
    if (!parentDni || !parentBirth) return;
    loadParentPortal(parentDni, parentBirth)
      .then((data) => {
        if (!alive) return;
        setPortalData(data);
        if (!data.students.length) setPortalError('No pudimos validar tus datos. Volvé a ingresar.');
        setPortalLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setPortalError('No se pudo consultar el portal. Revisá tu conexión e intentá de nuevo.');
        setPortalLoading(false);
      });
    return () => { alive = false; };
  }, [parentDni, parentBirth]);

  const {
    students, grades, attendance, subjects, classes, behavior,
    instrumentEvaluations, instruments, periodDates
  } = portalData || store;

  const [selectedPeriod, setSelectedPeriod] = useCurrentPeriod(periodDates, { fallback: 0, zeroIndexed: true });

  const children = useMemo(() => {
    if (!parentDni) return [];
    const nd = normalizeDni(parentDni);
    return students.filter(s => normalizeDni(s.guardianDni) === nd || normalizeDni(s.guardian_dni) === nd);
  }, [students, parentDni]);

  const currentChild = children[selectedStudentIdx];

  const childAttendance = useMemo(() => {
    if (!currentChild) return [];
    const records = [];
    attendance.forEach(a => {
      let recs = a.records;
      if (typeof recs === 'string') try { recs = JSON.parse(recs); } catch { recs = {}; }
      if (!recs || typeof recs !== 'object' || Array.isArray(recs)) recs = {};
      const entry = recs[currentChild.id];
      if (entry == null || entry === '-') return;
      const stat = statusForEntry(entry, LEVELS.CLASE, null) || statusForEntry(entry, LEVELS.IE, null);
      if (!stat) return;
      const status = stat === 'P' ? 'presente' : stat === 'T' ? 'tardanza' : stat === 'J' ? 'justificado' : 'falta';
      records.push({ date: a.date, status });
    });
    return records.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [attendance, currentChild]);

  const childBehavior = useMemo(() => {
    if (!currentChild) return [];
    return behavior.filter(r => r.studentId === currentChild.id).sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [behavior, currentChild]);

  const subjectsWithGrades = useMemo(() => {
    if (!currentChild) return [];
    const period = String(selectedPeriod + 1);
    const childGrades = grades.filter(g => g.studentId === currentChild.id && String(g.period) === period);
    const childEvals = instrumentEvaluations.filter(e => e.studentId === currentChild.id && String(e.period) === period);
    const instrTitle = (id) => instruments.find(i => i.id === id)?.title || '';
    const results = subjects.map(sub => {
      const competencies = (sub.competencies || []).map(comp => {
        const evals = childEvals
          .filter(e => (e.competencyId === comp.id || e.competency_id === comp.id) && (e.subjectId === sub.id || e.subject_id === sub.id))
          .sort((a, b) => String(a.activityName || '').localeCompare(String(b.activityName || ''), 'es'));
        const assigned = childGrades.find(g => (g.subject === sub.name || g.subjectId === sub.id || g.subject_id === sub.id) && (g.competencyId === comp.id || g.competency_id === comp.id));
        let level = null;
        if (assigned && ['AD', 'A', 'B', 'C'].includes(String(assigned.score ?? assigned.conclusion ?? '').toUpperCase())) {
          level = String(assigned.score ?? assigned.conclusion).toUpperCase();
        } else {
          const letters = evals
            .map(e => e.qualitative || (e.maxPossible ? NUM_TO_GRADE(((e.score ?? 0) / e.maxPossible) * 4) : null))
            .filter(l => GRADE_TO_NUM[l] !== undefined);
          if (letters.length > 0) level = NUM_TO_GRADE(letters.reduce((a, b) => a + GRADE_TO_NUM[b], 0) / letters.length);
        }
        const activities = evals
          .filter(ev => ev.score != null || ev.qualitative)
          .map(ev => ({
            id: ev.id || `${comp.id}-${ev.activityName || ev.instrumentId || 'act'}_${ev.qualitative || ev.score || ''}`,
            title: ev.activityName || instrTitle(ev.instrumentId) || 'Actividad',
            qual: ev.qualitative || (ev.maxPossible ? NUM_TO_GRADE(((ev.score ?? 0) / ev.maxPossible) * 4) : null)
          }));
        return { id: comp.id, name: comp.name, level, activities };
      });
      if ((sub.competencies || []).length === 0) return null;
      return {
        subject: sub,
        competencies
      };
    }).filter(Boolean);
    return results;
  }, [currentChild, grades, instrumentEvaluations, instruments, subjects, selectedPeriod]);

  const getStudentClass = (student) => {
    // En los datos actuales `students.class_id` guarda el NOMBRE de la clase
    // ("5° GRADO A"), no el id interno de `classes`.
    const key = student.classId || student.class_id;
    if (!key) return null;
    return classes.find(c => c.id === key || c.name === key) || { name: key };
  };

  // Sección del alumno, sin repetir el mismo dato dos veces.
  const sectionLabel = (student) => {
    const name = getStudentClass(student)?.name || '';
    const grade = student.gradeLevel || student.grade || '';
    if (name && grade && name !== grade) return `${name} | ${grade}`;
    return name || grade || 'Sin sección';
  };

  const handleLogout = () => {
    sessionStorage.removeItem('edu_parent_dni');
    sessionStorage.removeItem('edu_parent_birth');
    navigate('/parent');
  };

  if (portalLoading && !portalData && (students?.length ?? 0) === 0) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: '1rem', background: 'var(--surface-muted)' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>Cargando...</div>
      </div>
    );
  }

  if (!parentDni || children.length === 0) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: '1rem', background: 'var(--surface-muted)' }}>
        <div style={{ textAlign: 'center', maxWidth: '420px' }}>
          <h2 style={{ color: 'var(--text-secondary)' }}>
            {portalError || 'No se encontraron hijos con estos datos'}
          </h2>
          <button onClick={handleLogout} className="btn-primary" style={{
            marginTop: '1rem', padding: '0.55rem 1.25rem', borderRadius: '20px', fontSize: '0.875rem'
          }}>Volver</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface-muted)', paddingBottom: '2rem' }}>
      {/* Encabezado */}
      <div style={{
        background: 'var(--bg-color-surface)',
        borderBottom: '1px solid var(--border-color)',
        padding: '1rem 1.5rem'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', maxWidth: '900px', margin: '0 auto' }}>
          <div>
            <h1 style={{ fontSize: '1.35rem', fontWeight: 400, margin: 0, color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>Portal para Padres</h1>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '2px 0 0' }}>DNI: {parentDni}</p>
          </div>
          <button onClick={handleLogout} style={{
            display: 'flex', alignItems: 'center', gap: '0.5rem',
            background: 'var(--bg-color-surface)', border: '1px solid var(--border-color)', color: 'var(--text-primary)',
            padding: '0.45rem 1rem', borderRadius: '20px', cursor: 'pointer',
            fontSize: '0.85rem', fontWeight: 500
          }}>
            <LogOut size={16} /> Salir
          </button>
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '1.5rem 1rem' }}>
        {/* Student selector */}
        {children.length > 1 && (
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: 600, display: 'block', marginBottom: '0.5rem' }}>
              Seleccionar hijo:
            </label>
            <select value={selectedStudentIdx} onChange={e => setSelectedStudentIdx(Number(e.target.value))} style={{
              width: '100%', padding: '0.75rem 1rem', borderRadius: '12px',
              border: '1px solid var(--border-color)', fontSize: '0.95rem', background: 'var(--bg-color-surface)',
              cursor: 'pointer'
            }}>
              {children.map((c, i) => (
                <option key={c.id} value={i}>{c.name} - {sectionLabel(c)}</option>
              ))}
            </select>
          </div>
        )}

        {currentChild && (
          <>
            {/* Student info card */}
            <div style={{
              background: 'var(--bg-color-surface)', borderRadius: '12px', padding: '1.25rem',
              border: '1px solid var(--border-color)', marginBottom: '1.5rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div style={{
                  width: '52px', height: '52px', borderRadius: '50%',
                  background: 'var(--nav-active-bg)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: 'var(--nav-active-fg)', fontWeight: 500, fontSize: '1.2rem'
                }}>{currentChild.name?.charAt(0)?.toUpperCase() || '?'}</div>
                <div>
                  <h2 style={{ fontSize: '1.15rem', fontWeight: 500, margin: 0, color: 'var(--text-primary)' }}>{currentChild.name}</h2>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                    {sectionLabel(currentChild)}
                  </p>
                </div>
              </div>
            </div>

            {/* View tabs */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem' }}>
              <button onClick={() => setView('grades')} style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                padding: '0.6rem', borderRadius: '20px',
                border: view === 'grades' ? '1px solid var(--nav-active-fg)' : '1px solid var(--border-color)',
                fontSize: '0.85rem', fontWeight: 500, cursor: 'pointer',
                background: view === 'grades' ? 'var(--nav-active-bg)' : 'transparent',
                color: view === 'grades' ? 'var(--nav-active-fg)' : 'var(--text-secondary)'
              }}>
                <GraduationCap size={18} /> Notas
              </button>
              <button onClick={() => setView('attendance')} style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                padding: '0.6rem', borderRadius: '20px',
                border: view === 'attendance' ? '1px solid var(--nav-active-fg)' : '1px solid var(--border-color)',
                fontSize: '0.85rem', fontWeight: 500, cursor: 'pointer',
                background: view === 'attendance' ? 'var(--nav-active-bg)' : 'transparent',
                color: view === 'attendance' ? 'var(--nav-active-fg)' : 'var(--text-secondary)'
              }}>
                <CalendarCheck size={18} /> Asistencia
              </button>
              <button onClick={() => setView('behavior')} style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                padding: '0.6rem', borderRadius: '20px',
                border: view === 'behavior' ? '1px solid var(--nav-active-fg)' : '1px solid var(--border-color)',
                fontSize: '0.85rem', fontWeight: 500, cursor: 'pointer',
                background: view === 'behavior' ? 'var(--nav-active-bg)' : 'transparent',
                color: view === 'behavior' ? 'var(--nav-active-fg)' : 'var(--text-secondary)'
              }}>
                <ThumbsUp size={18} /> Conducta
              </button>
            </div>

            {/* Period selector for grades */}
            {view === 'grades' && (
              <div style={{ marginBottom: '1rem' }}>
                <select value={selectedPeriod} onChange={e => setSelectedPeriod(Number(e.target.value))} style={{
                  width: '100%', padding: '0.75rem 1rem', borderRadius: '12px',
                  border: '1px solid var(--border-color)', fontSize: '0.9rem', background: 'var(--bg-color-surface)',
                  cursor: 'pointer'
                }}>
                  {PERIODS.map((p, i) => <option key={i} value={i}>{p}</option>)}
                </select>
              </div>
            )}

            {/* Grades view */}
            {view === 'grades' && (
              <div>
                {subjectsWithGrades.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-secondary)' }}>
                    <BookOpen size={48} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
                    <p>No hay notas registradas para este período</p>
                  </div>
                ) : (
                  subjectsWithGrades.map(({ subject, competencies }) => (
                    <div key={subject.id || subject.name} style={{
                      background: 'var(--bg-color-surface)', borderRadius: '12px',
                      border: '1px solid var(--border-color)',
                      marginBottom: '1rem', overflow: 'hidden'
                    }}>
                      <div style={{
                        padding: '0.75rem 1rem',
                        background: 'var(--surface-muted)',
                        borderBottom: '1px solid var(--border-color)',
                        color: 'var(--text-primary)', fontWeight: 500, fontSize: '0.9rem',
                        display: 'flex', alignItems: 'center'
                      }}>
                        <BookOpen size={15} style={{ marginRight: '0.5rem', color: 'var(--accent-primary)' }} />
                        {subject.name}
                      </div>
                      <div style={{ padding: '0.75rem 1rem' }}>
                        {competencies.map(comp => (
                          <div key={comp.id} style={{
                            padding: '0.5rem 0', borderBottom: '1px solid var(--surface-muted)'
                          }}>
                            <div style={{
                              display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                            }}>
                              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', flex: 1, paddingRight: '0.5rem' }}>
                                <Target size={12} style={{ marginRight: '0.25rem', color: 'var(--text-secondary)' }} />
                                {comp.name || comp.id || 'Competencia'}
                              </div>
                              <div style={{ fontWeight: 500, fontSize: '0.95rem', minWidth: '130px', textAlign: 'right' }}>
                                {comp.level ? (
                                  <>
                                    <span style={{ color: gradeColor(comp.level), fontWeight: 600 }}>{comp.level}</span>{' '}
                                    <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{gradeLabel(comp.level)}</span>
                                  </>
                                ) : (
                                  <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>Sin calificar</span>
                                )}
                              </div>
                            </div>
                            {comp.activities.length > 0 && (
                              <div style={{ marginTop: '0.35rem', paddingLeft: '1.25rem' }}>
                                <div style={{
                                  padding: '0.35rem 0.6rem', borderRadius: '8px', background: 'var(--surface-muted)',
                                  display: 'flex', fontSize: '0.7rem', color: 'var(--text-secondary)',
                                  fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.03em'
                                }}>
                                  <span style={{ flex: 1 }}>Instrumento / Actividad</span>
                                  <span style={{ minWidth: '90px', textAlign: 'right' }}>Nivel</span>
                                </div>
                                {comp.activities.map(act => (
                                  <div key={act.id} style={{
                                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                    padding: '0.35rem 0.6rem', borderBottom: '1px solid var(--surface-muted)'
                                  }}>
                                    <span style={{ fontSize: '0.8rem', color: 'var(--text-primary)', flex: 1, paddingRight: '0.5rem' }}>
                                      {act.title}
                                    </span>
                                    <span style={{ fontSize: '0.85rem', fontWeight: 600, minWidth: '90px', textAlign: 'right' }}>
                                      {act.qual ? (
                                        <span style={{
                                          padding: '0.1rem 0.45rem', borderRadius: '20px',
                                          fontSize: '0.7rem', fontWeight: 600,
                                          background: (gradeColor(act.qual) + '18'),
                                          color: gradeColor(act.qual)
                                        }}>{act.qual}</span>
                                      ) : (
                                        <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>—</span>
                                      )}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Behavior view */}
            {view === 'behavior' && (
              <div>
                {childBehavior.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-secondary)' }}>
                    <ThumbsUp size={48} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
                    <p>No hay registros de conducta</p>
                  </div>
                ) : (
                  <div style={{ background: 'var(--bg-color-surface)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
                    <div style={{
                      padding: '0.75rem 1rem', borderBottom: '1px solid var(--border-color)',
                      background: 'var(--surface-muted)', fontWeight: 500, fontSize: '0.9rem',
                      color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem'
                    }}>
                      <ThumbsUp size={16} /> Registro de Conducta
                    </div>
                    <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                      {childBehavior.map((r, idx) => (
                        <div key={idx} style={{
                          display: 'flex', alignItems: 'center', gap: '0.75rem',
                          padding: '0.65rem 1rem', borderBottom: '1px solid var(--surface-muted)'
                        }}>
                          <div style={{
                            width: '32px', height: '32px', borderRadius: '50%', flexShrink: 0,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            background: r.type === 'positive' ? '#18803815' : 'var(--danger-tint-bg)'
                          }}>
                            {r.type === 'positive' ? <ThumbsUp size={16} color="#188038" /> : <ThumbsDown size={16} color="var(--danger-tint-fg)" />}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '0.85rem', color: 'var(--text-primary)', fontWeight: 500 }}>{r.description}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                              {new Date(r.date).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })}
                            </div>
                          </div>
                          <span style={{
                            padding: '0.25rem 0.75rem', borderRadius: '20px', fontSize: '0.75rem', fontWeight: 500,
                            background: r.type === 'positive' ? '#18803815' : 'var(--danger-tint-bg)',
                            color: r.type === 'positive' ? '#188038' : 'var(--danger-tint-fg)'
                          }}>
                            {r.type === 'positive' ? 'Positivo' : 'Negativo'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Attendance view */}
            {view === 'attendance' && (
              <div>
                {childAttendance.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-secondary)' }}>
                    <CalendarCheck size={48} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
                    <p>No hay registros de asistencia</p>
                  </div>
                ) : (
                  <div style={{ background: 'var(--bg-color-surface)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
                    <div style={{
                      padding: '0.75rem 1rem', borderBottom: '1px solid var(--border-color)',
                      background: 'var(--surface-muted)', fontWeight: 500, fontSize: '0.9rem',
                      color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem'
                    }}>
                      <CalendarCheck size={16} /> Registro de Asistencia
                    </div>
                    <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                      {childAttendance.map((a, idx) => (
                        <div key={idx} style={{
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          padding: '0.65rem 1rem', borderBottom: '1px solid var(--surface-muted)'
                        }}>
                          <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                            {new Date(a.date).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </span>
                          <span style={{
                            padding: '0.25rem 0.75rem', borderRadius: '20px', fontSize: '0.75rem',
                            fontWeight: 500,
                            background: a.status === 'presente' ? '#18803815' : a.status === 'tardanza' ? '#e3740015' : a.status === 'justificado' ? '#007b8315' : 'var(--danger-tint-bg)',
                            color: a.status === 'presente' ? '#188038' : a.status === 'tardanza' ? '#e37400' : a.status === 'justificado' ? '#007b83' : 'var(--danger-tint-fg)'
                          }}>
                            {a.status === 'presente' ? 'Presente' : a.status === 'tardanza' ? 'Tardanza' : a.status === 'justificado' ? 'Justificado' : 'Falta'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}