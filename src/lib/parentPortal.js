import { supabase } from './supabase';
import { normalizeDni } from '../utils/dni';

// Portal de padres: los padres no tienen cuenta de Supabase Auth, así que
// solo pueden acceder a los datos de sus hijos por estas dos funciones.
// La base ya no les permite leer las tablas directamente.

const parseMaybeJson = (value, fallback) => {
  if (typeof value !== 'string') return value ?? fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const normalizeScore = (score) => {
  if (typeof score === 'number') {
    return ({ 4: 'AD', 3: 'A', 2.5: 'B', 2: 'B', 1: 'C' })[score] || score;
  }
  return score;
};

const normalizePortal = (raw = {}) => {
  const students = (raw.students || []).map((s) => ({
    ...s,
    gradeLevel: s.grade_level || s.gradeLevel || s.grade || s.class_id,
    classId: s.class_id || s.classId,
    guardianName: s.guardian_name || s.guardianName,
    guardianDni: s.guardian_dni || s.guardianDni,
    guardianPhone: s.guardian_phone || s.guardianPhone,
    birthDate: s.birth_date || s.birthDate,
    photo_url: s.photo_url || s.photoUrl
  }));

  const subjects = (raw.subjects || []).map((s) => ({
    ...s,
    competencies: parseMaybeJson(s.competencies, [])
  }));

  const grades = (raw.grades || []).map((g) => ({
    ...g,
    studentId: g.student_id || g.studentId,
    competencyId: g.competency_id || g.competencyId,
    score: normalizeScore(g.score)
  }));

  const instrumentEvaluations = (raw.instrument_evaluations || []).map((ev) => ({
    ...ev,
    instrumentId: ev.instrument_id || ev.instrumentId,
    studentId: ev.student_id || ev.studentId,
    competencyId: ev.competency_id || ev.competencyId,
    subjectId: ev.subject_id || ev.subjectId,
    classId: ev.class_id || ev.classId,
    maxPossible: ev.max_possible ?? ev.maxPossible,
    activityName: ev.activity_name || ev.activityName || ''
  }));

  const instruments = (raw.instruments || []).map((i) => ({
    ...i,
    subjectId: i.subject_id || i.subjectId,
    classId: i.class_id || i.classId,
    criteria: parseMaybeJson(i.criteria, [])
  }));

  const behavior = (raw.behavior || []).map((b) => ({
    ...b,
    studentId: b.student_id || b.studentId,
    studentName: b.student_name || b.studentName,
    classId: b.class_id || b.classId
  }));

  const attendance = (raw.attendance || []).map((a) => ({
    ...a,
    records: parseMaybeJson(a.records, {})
  }));

  const periodDates = {};
  (raw.period_dates || []).forEach((p) => {
    periodDates[p.id] = { start: p.start_date, end: p.end_date };
  });

  return {
    students,
    classes: raw.classes || [],
    subjects,
    grades,
    instrumentEvaluations,
    instruments,
    behavior,
    attendance,
    periodDates
  };
};

// Valida el DNI y la fecha de nacimiento del hijo, y registra el acceso
// (lo hace el servidor). La fecha va en formato 'YYYY-MM-DD'.
export const requestParentLogin = async (dni, birthDate) => {
  const clean = normalizeDni(dni);
  if (!clean) return { ok: false, error: 'DNI vacío' };
  if (!birthDate) return { ok: false, error: 'datos' };

  const { data, error } = await supabase.rpc('parent_login', {
    p_dni: clean,
    p_birth_date: birthDate
  });
  if (error) throw error;
  return data || { ok: false, error: 'sin respuesta' };
};

// Trae únicamente los datos de los hijos de ese DNI. El servidor vuelve a
// comprobar la fecha: no alcanza con conocer el DNI.
export const loadParentPortal = async (dni, birthDate) => {
  const clean = normalizeDni(dni);
  if (!clean) throw new Error('DNI vacío');
  if (!birthDate) throw new Error('Falta la fecha de nacimiento');

  const { data, error } = await supabase.rpc('parent_portal', {
    p_dni: clean,
    p_birth_date: birthDate
  });
  if (error) throw error;
  return normalizePortal(data || {});
};
