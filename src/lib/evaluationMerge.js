// Helpers para guardar evaluaciones sin pisar el trabajo de otro docente.
// Se usan desde StoreContext y se prueban aparte con node.

const FIELD_MAP = {
  instrument_id: 'instrumentId',
  student_id: 'studentId',
  user_id: 'userId',
  score: 'score',
  max_possible: 'maxPossible',
  qualitative: 'qualitative',
  competency_id: 'competencyId',
  subject_id: 'subjectId',
  subject_name: 'subjectName',
  period: 'period',
  class_id: 'classId',
  activity_name: 'activityName',
  instrument_type: 'instrumentType',
  student_name: 'studentName',
  date: 'date'
};

const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);

// Devuelve solo los campos que cambiaron, en snake_case, con `scores`
// reducido a las claves tocadas. Null si no hay nada que guardar.
export function buildEvaluationPatch(prev, next) {
  if (!prev || !next) return null;
  const patch = {};

  for (const [snake, camel] of Object.entries(FIELD_MAP)) {
    const before = prev[camel] !== undefined ? prev[camel] : prev[snake];
    const after = next[camel] !== undefined ? next[camel] : next[snake];
    if (after === undefined) continue;
    if (!same(before, after)) patch[snake] = after;
  }

  if (!same(prev.criteria || [], next.criteria || [])) {
    patch.criteria = next.criteria || [];
  }

  const beforeScores = prev.scores && typeof prev.scores === 'object' ? prev.scores : {};
  const afterScores = next.scores && typeof next.scores === 'object' ? next.scores : {};
  const scoresPatch = {};
  for (const key of Object.keys(afterScores)) {
    if (!same(beforeScores[key], afterScores[key])) scoresPatch[key] = afterScores[key];
  }
  if (Object.keys(scoresPatch).length > 0) patch.scores = scoresPatch;

  return patch;
}

export function hasPatchContent(patch) {
  return !!patch && Object.keys(patch).length > 0;
}

export function mergeEvaluationScores(serverScores, patchScores) {
  const base = serverScores && typeof serverScores === 'object' ? serverScores : {};
  const extra = patchScores && typeof patchScores === 'object' ? patchScores : {};
  return { ...base, ...extra };
}

// Fila de Supabase (snake_case) -> forma que usa la app (camelCase),
// igual que `normEval` en performLoad.
export function normalizeEvaluationRow(row) {
  if (!row) return row;
  const parse = (value, fallback) => {
    if (value === null || value === undefined) return fallback;
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return fallback; }
  };
  return {
    ...row,
    instrumentId: row.instrument_id !== undefined ? row.instrument_id : row.instrumentId,
    studentId: row.student_id !== undefined ? row.student_id : row.studentId,
    competencyId: row.competency_id !== undefined ? row.competency_id : row.competencyId,
    subjectId: row.subject_id !== undefined ? row.subject_id : row.subjectId,
    classId: row.class_id !== undefined ? row.class_id : row.classId,
    maxPossible: row.max_possible !== undefined ? row.max_possible : row.maxPossible,
    activityName: (row.activity_name !== undefined ? row.activity_name : row.activityName) || '',
    userId: row.user_id !== undefined ? row.user_id : row.userId,
    scores: parse(row.scores, {}),
    criteria: parse(row.criteria, []),
    instrumentType: row.instrument_type !== undefined ? row.instrument_type : row.instrumentType,
    createdAt: row.created_at !== undefined ? row.created_at : row.createdAt
  };
}
