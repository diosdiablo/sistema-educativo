import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase, setSupabaseReadOnly } from '../lib/supabase';
import {
  signInWithUsername,
  signOutNow,
  getCurrentSession,
  onAuthChange,
  loadStaffProfile,
  changeOwnPassword,
  staffRequest,
  normalizeRole
} from '../lib/auth';
import { uploadDocFile, getDocFile, deleteDocFile } from '../lib/storage';
import { useToast } from '../components/Toast';
import { LEVELS } from '../utils/attendanceLevels';
import { normalizeDni } from '../utils/dni';
import {
  buildEvaluationPatch,
  hasPatchContent,
  mergeEvaluationScores,
  normalizeEvaluationRow
} from '../lib/evaluationMerge';

const StoreContext = createContext();

export const useStore = () => useContext(StoreContext);

const generateId = () => `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

const normalizeDocSections = (doc) => ({
  ...doc,
  sections: typeof doc.sections === 'string' ? JSON.parse(doc.sections) : (doc.sections || [])
});

const loadData = (key, defaultValue) => {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : defaultValue;
  } catch {
    return defaultValue;
  }
};

const safeParse = (val, fallback) => {
  if (typeof val !== 'string') return val ?? fallback;
  try { return JSON.parse(val); } catch { return fallback; }
};

const sanitizeUser = (u) => {
  if (!u) return u;
  const { password, ...safe } = u;
  return safe;
};

// Preferencias y trabajo pendiente que deben sobrevivir al cambio de usuario.
const CACHE_KEYS_TO_KEEP = new Set([
  'edu_theme',
  'edu_pending_writes',
  'edu_pending_deletes'
]);

// Borra la caché de datos de un usuario (localStorage y sessionStorage).
// Se usa al cerrar sesión y cuando entra alguien distinto en la misma PC.
const clearLocalDataCache = () => {
  try {
    for (const store of [localStorage, sessionStorage]) {
      const keys = [];
      for (let i = 0; i < store.length; i++) keys.push(store.key(i));
      for (const key of keys) {
        if (key && key.startsWith('edu_') && !CACHE_KEYS_TO_KEEP.has(key)) {
          store.removeItem(key);
        }
      }
    }
  } catch (err) { console.warn('No se pudo limpiar la caché local:', err.message); }
};

const fetchAllRows = async (table, { orderBy = 'created_at', filter } = {}) => {
  const PAGE = 1000;
  let from = 0;
  const all = [];
  for (;;) {
    let query = supabase.from(table).select('*').range(from, from + PAGE - 1);
    if (orderBy) query = query.order(orderBy, { ascending: true });
    if (filter) query = filter(query);
    const { data, error } = await query;
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return { data: all };
};

const upsertById = (existing, incoming) => {
  if (!incoming || incoming.length === 0) return existing || [];
  const map = new Map((existing || []).map(i => [i.id, i]));
  for (const item of incoming) {
    if (item && item.id) map.set(item.id, item);
  }
  return Array.from(map.values());
};

const DEFAULT_SUBJECTS = [
  { id: 'cneb-mat', name: 'Matemática', competencies: [
    { id: 'c1', name: 'Resolución de problemas' },
    { id: 'c2', name: 'Razonamiento lógico' }
  ]},
  { id: 'cneb-com', name: 'Comunicación', competencies: [
    { id: 'c1', name: 'Comprensión lectora' },
    { id: 'c2', name: 'Expresión oral' }
  ]},
  { id: 'cneb-cta', name: 'Ciencia y Tecnología', competencies: [
    { id: 'c1', name: 'Investigación científica' },
    { id: 'c2', name: 'Uso de Tecnología' }
  ]},
  { id: 'cneb-per', name: 'Personal Social', competencies: [
    { id: 'c1', name: 'Identidad personal' },
    { id: 'c2', name: 'Relaciones interpersonales' }
  ]},
  { id: 'cneb-arte', name: 'Arte y Cultura', competencies: [
    { id: 'c1', name: 'Apreciación artística' },
    { id: 'c2', name: 'Expresión creativa' }
  ]}
];

const sortByName = (a, b) => (a.name || '').localeCompare(b.name || '', undefined, { numeric: true });
const sortClassesByName = (list) => [...(list || [])].sort(sortByName);

const DEFAULT_CLASSES = sortClassesByName([
  { id: '1a', name: '1° GRADO A', color: '#10b981' },
  { id: '1b', name: '1° GRADO B', color: '#3b82f6' },
  { id: '2a', name: '2° GRADO A', color: '#8b5cf6' },
  { id: '2b', name: '2° GRADO B', color: '#f59e0b' },
  { id: '3a', name: '3° GRADO A', color: '#ef4444' },
  { id: '3b', name: '3° GRADO B', color: '#06b6d4' },
  { id: '4a', name: '4° GRADO A', color: '#84cc16' },
  { id: '4b', name: '4° GRADO B', color: '#f97316' },
  { id: '5a', name: '5° GRADO A', color: '#ec4899' }
]);

const DEFAULT_PERIOD_DATES = {
  '1': { start: '2026-03-01', end: '2026-05-15' },
  '2': { start: '2026-05-16', end: '2026-07-24' },
  '3': { start: '2026-08-10', end: '2026-10-16' },
  '4': { start: '2026-10-17', end: '2026-12-22' }
};

export const StoreProvider = ({ children }) => {
  const { addToast } = useToast() || {};
  const [isOnline] = useState(() => {
    const online = !!import.meta.env.VITE_SUPABASE_URL;
    console.log('isOnline:', online, '| VITE_SUPABASE_URL:', import.meta.env.VITE_SUPABASE_URL);
    return online;
  });
  const [isLoading, setIsLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState('checking');
  const realtimeChannelsRef = useRef([]);
  const broadcastChannelRef = useRef(null);
  const studentIdSetRef = useRef(null);
  const attendanceRpcAvailableRef = useRef(false);
  const syncedIdsRef = useRef(null);

  // Ids confirmados en Supabase (edu_synced_ids). Sirven para conciliar
  // borrados hechos en otros dispositivos: en la carga delta se eliminan del
  // estado local las filas confirmadas que ya no existen en el servidor.
  // Nunca se marca lo recibido solo por broadcast (puede no estar subido).
  const getSyncedIds = () => {
    if (!syncedIdsRef.current) {
      try { syncedIdsRef.current = JSON.parse(localStorage.getItem('edu_synced_ids')) || {}; }
      catch { syncedIdsRef.current = {}; }
    }
    return syncedIdsRef.current;
  };
  const persistSyncedIds = () => {
    try { localStorage.setItem('edu_synced_ids', JSON.stringify(syncedIdsRef.current || {})); } catch {}
  };
  const markSynced = (table, ids) => {
    if (!table) return;
    const map = getSyncedIds();
    if (!map[table]) map[table] = {};
    (ids || []).forEach(id => { if (id) map[table][id] = 1; });
    persistSyncedIds();
  };
  const unmarkSynced = (table, ids) => {
    if (!table) return;
    const map = getSyncedIds();
    if (!map[table]) return;
    (ids || []).forEach(id => { delete map[table][id]; });
    persistSyncedIds();
  };
  const resetSynced = (table, ids) => {
    if (!table) return;
    const map = getSyncedIds();
    map[table] = {};
    (ids || []).forEach(id => { if (id) map[table][id] = 1; });
    persistSyncedIds();
  };

  // --- Cola de cambios que no llegaron a Supabase --------------------------
  // Nada se pierde en silencio: lo que falla queda guardado (memoria +
  // localStorage) y se reintenta al volver la conexion o con "Reintentar".
  const pendingWritesRef = useRef(null);
  const pendingDeletesRef = useRef(null);
  const [pendingCount, setPendingCount] = useState(() => {
    try {
      const w = JSON.parse(localStorage.getItem('edu_pending_writes')) || {};
      const d = JSON.parse(localStorage.getItem('edu_pending_deletes')) || {};
      return Object.values(w).reduce((acc, m) => acc + Object.keys(m || {}).length, 0)
        + Object.values(d).reduce((acc, m) => acc + Object.keys(m || {}).length, 0);
    } catch { return 0; }
  });
  const saveErrorToastRef = useRef(0);
  const toastRef = useRef(null);

  const getPendingWrites = () => {
    if (!pendingWritesRef.current) {
      try { pendingWritesRef.current = JSON.parse(localStorage.getItem('edu_pending_writes')) || {}; }
      catch { pendingWritesRef.current = {}; }
    }
    return pendingWritesRef.current;
  };
  const getPendingDeletes = () => {
    if (!pendingDeletesRef.current) {
      try { pendingDeletesRef.current = JSON.parse(localStorage.getItem('edu_pending_deletes')) || {}; }
      catch { pendingDeletesRef.current = {}; }
    }
    return pendingDeletesRef.current;
  };
  const persistPending = () => {
    try { localStorage.setItem('edu_pending_writes', JSON.stringify(pendingWritesRef.current || {})); } catch {}
    try { localStorage.setItem('edu_pending_deletes', JSON.stringify(pendingDeletesRef.current || {})); } catch {}
    const writes = pendingWritesRef.current || {};
    const deletes = pendingDeletesRef.current || {};
    const n = Object.values(writes).reduce((acc, m) => acc + Object.keys(m || {}).length, 0)
      + Object.values(deletes).reduce((acc, m) => acc + Object.keys(m || {}).length, 0);
    setPendingCount(n);
  };
  const addPendingWrite = (table, rows) => {
    // El historial de accesos no se encola: se escribe con bestEffortSync.
    if (table === 'login_history') return;
    const map = getPendingWrites();
    if (!map[table]) map[table] = {};
    (rows || []).forEach(row => { if (row && row.id) map[table][row.id] = row; });
    persistPending();
  };
  const clearPendingWrite = (table, ids) => {
    const map = getPendingWrites();
    if (!map[table]) return;
    (ids || []).forEach(id => { if (id) delete map[table][id]; });
    if (Object.keys(map[table]).length === 0) delete map[table];
    persistPending();
  };
  const addPendingDelete = (table, id) => {
    if (!id) return;
    const map = getPendingDeletes();
    if (!map[table]) map[table] = {};
    map[table][id] = Date.now();
    persistPending();
  };
  const clearPendingDelete = (table, id) => {
    const map = getPendingDeletes();
    if (!map[table]) return;
    delete map[table][id];
    if (Object.keys(map[table]).length === 0) delete map[table];
    persistPending();
  };
  // Avisa una sola vez cada 20 s para no llenar la pantalla de toasts.
  const notifySaveError = (table) => {
    const now = Date.now();
    if (now - saveErrorToastRef.current < 20000) return;
    saveErrorToastRef.current = now;
    try {
      toastRef.current?.(`No se pudo guardar en "${table}". Tus cambios quedan guardados en este equipo y se reintentarán solos.`, 'error', 7000);
    } catch {}
  };
  // `addToast` cambia de identidad en cada render; guardamos siempre el ultimo.
  toastRef.current = addToast || null;

  const fetchAllIds = async (table, filter) => {
    const ids = [];
    const PAGE = 1000;
    let from = 0;
    for (;;) {
      let query = supabase.from(table).select('id').order('id', { ascending: true }).range(from, from + PAGE - 1);
      if (filter) query = filter(query);
      const { data, error } = await query;
      if (error) throw error;
      if (!data || data.length === 0) break;
      data.forEach(r => { if (r && r.id) ids.push(r.id); });
      if (data.length < PAGE) break;
      from += PAGE;
    }
    return ids;
  };

  const [users, setUsers] = useState(() => loadData('edu_users', []).map(sanitizeUser));
  const [currentUser, setCurrentUser] = useState(null);
  const [loginHistory, setLoginHistory] = useState(() => loadData('edu_login_history', []));
  const [students, setStudents] = useState(() => loadData('edu_students', []));
  const [attendance, setAttendance] = useState(() => {
    const data = loadData('edu_attendance', []).map(r => r.id ? r : { ...r, id: generateId() });
    return data.map(r => {
      let records = r.records;
      if (typeof records === 'string') {
        try { records = JSON.parse(records); } catch { records = {}; }
      }
      return { ...r, records: records && typeof records === 'object' ? records : {} };
    });
  });
const [grades, setGrades] = useState(() => loadData('edu_grades', []));
  const [sessionReady, setSessionReady] = useState(false);

  // ---- Ciclos (año escolar / colegio) ----
  const [ciclos, setCiclos] = useState([]);
  const [viewCicloIdState, setViewCicloIdState] = useState(() => {
    try { return localStorage.getItem('edu_ciclo_vista') || null; } catch { return null; }
  });
  const activeCiclo = useMemo(() => ciclos.find(c => c.estado === 'activo') || null, [ciclos]);
  const activeCicloId = activeCiclo?.id || null;
  const viewCiclo = useMemo(
    () => ciclos.find(c => c.id === (viewCicloIdState || activeCicloId)) || activeCiclo,
    [ciclos, viewCicloIdState, activeCicloId]
  );
  const soloLectura = Boolean(viewCicloIdState && activeCicloId && viewCicloIdState !== activeCicloId);
  const cicloActivoRef = useRef(null);
  const soloLecturaRef = useRef(false);
  useEffect(() => { cicloActivoRef.current = activeCicloId; }, [activeCicloId]);
  useEffect(() => { soloLecturaRef.current = soloLectura; }, [soloLectura]);

  // Cambiar de ciclo recarga la app: si no, quedarían en memoria los datos
  // del ciclo anterior.
  const setViewCicloId = useCallback((id) => {
    setViewCicloIdState(id || null);
    try {
      if (id) localStorage.setItem('edu_ciclo_vista', id);
      else localStorage.removeItem('edu_ciclo_vista');
    } catch { /* sin storage */ }
    window.location.reload();
  }, []);

  const schoolBranding = useMemo(() => {
    const codigo = viewCiclo?.codigo || '110';
    return {
      nombre: viewCiclo?.colegio_corto || 'Portal Agro',
      colegio: viewCiclo?.colegio || 'I.E.P. AGROPECUARIO 110 - YURIMAGUAS',
      codigo,
      codigoCorto: `I.E.P. ${codigo}`,
      logoUrl: viewCiclo?.logo_url || null,
      cicloNombre: viewCiclo?.nombre || '',
      // Identidad visual por ciclo (migración 008). Sin cargar, se usan
      // los colores actuales para que el ciclo vigente no cambie de aspecto.
      colorSidebar: viewCiclo?.color_sidebar || '#004d4d',
      colorAcento: viewCiclo?.color_acento || '#1a73e8',
      codigoModular: viewCiclo?.codigo_modular || '',
      nivel: viewCiclo?.nivel || 'SECUNDARIA',
      plantillaRegistroUrl: viewCiclo?.plantilla_registro_url || null,
      plantillaRegNotasUrl: viewCiclo?.plantilla_regnotas_url || null
    };
  }, [viewCiclo]);

  // Los colores y el título salen del ciclo que se está viendo. El
  // ícono/nombre de la PWA instalada no cambia (es de build).
  useEffect(() => {
    const root = document.documentElement;
    const hex = /^#[0-9a-fA-F]{6}$/;
    if (hex.test(schoolBranding.colorSidebar)) {
      root.style.setProperty('--sidebar-bg', schoolBranding.colorSidebar);
      const theme = document.querySelector('meta[name="theme-color"]');
      if (theme) theme.setAttribute('content', schoolBranding.colorSidebar);
    }
    if (hex.test(schoolBranding.colorAcento)) {
      root.style.setProperty('--accent-primary', schoolBranding.colorAcento);
      root.style.setProperty('--accent-hover', `color-mix(in srgb, ${schoolBranding.colorAcento} 82%, black)`);
    }
    document.title = `${schoolBranding.nombre} ${schoolBranding.codigo} - Sistema Educativo`;
    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle) appleTitle.setAttribute('content', schoolBranding.nombre);
  }, [schoolBranding]);

  // Se lee también sin sesión para que el login muestre el colegio correcto.
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error } = await supabase.from('ciclos').select('*').order('anio', { ascending: false });
      if (alive && !error && Array.isArray(data)) setCiclos(data);
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        const session = await getCurrentSession();
        if (session?.user) {
          const profile = await loadStaffProfile(session.user.id);
          if (profile && alive) {
            const normalizedUser = {
              ...sanitizeUser(profile),
              role: normalizeRole(profile.role),
              assignments: normalizeAssignments(profile.assignments)
            };
            setCurrentUser(normalizedUser);
            sessionStorage.setItem('edu_current_user_session', JSON.stringify(normalizedUser));
          }
        } else {
          sessionStorage.removeItem('edu_current_user_session');
          localStorage.removeItem('edu_current_user_session');
        }
      } catch (err) {
        console.error('No se pudo restaurar la sesión:', err.message);
      }
      if (alive) {
        setIsLoading(false);
        setSessionReady(true);
      }
    })();

    // Si Supabase cierra la sesión (token revocado, logout en otro dispositivo),
    // se limpia el usuario en memoria. Ya no se confía en el localStorage.
    const unsubscribe = onAuthChange((session) => {
      if (!session) {
        setCurrentUser(null);
        sessionStorage.removeItem('edu_current_user_session');
        localStorage.removeItem('edu_current_user_session');
      }
    });

    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  // Auto-refresh when new version is deployed
  useEffect(() => {
    let buildVersion = null;
    const check = async () => {
      try {
        const res = await fetch('/version.json?v=' + Date.now());
        const data = await res.json();
        if (buildVersion === null) {
          buildVersion = data.v;
        } else if (data.v !== buildVersion) {
          console.log('New version detected, reloading...');
          window.location.reload(true);
        }
      } catch (e) {}
    };
    check();
    const interval = setInterval(check, 120000);
    return () => clearInterval(interval);
  }, []);

useEffect(() => {
    // Sin sesión no se descarga nada: antes la app traía toda la base
    // incluso en la pantalla de login. Los padres tampoco disparan la carga:
    // sus datos llegan por RPC (parent_portal) y la cola de 16 consultas
    // vacías solo gastaba conexiones.
    if (isOnline && sessionReady && currentUser?.id) {
      performLoad();
    }
  }, [isOnline, sessionReady, currentUser?.id]);

  const performLoad = async () => {
    if (!isOnline) return;
    setSyncStatus('syncing');

    const now = Date.now();
    let lastSync = null;
    const hasLocalStudents = Array.isArray(students) && students.length > 0;
    try {
      const raw = localStorage.getItem('edu_last_sync');
      const ts = raw ? new Date(raw).getTime() : NaN;
      if (!isNaN(ts) && now - ts > 0 && now - ts < 24 * 3600 * 1000) lastSync = raw;
    } catch { lastSync = null; }
    // Si la caché local de estudiantes está vacía, forzar descarga completa (full load)
    // para que datos corregidos externamente / caché borrada siempre se reflejen.
    const isDelta = hasLocalStudents && !!lastSync;

    const isAdminUser = currentUser?.role === 'admin' || currentUser?.username === 'admin';
    let roleFilter = null;
    let subjectFilter = null;
    if (!isAdminUser && Array.isArray(currentUser?.assignments)) {
      const ids = [...new Set(currentUser.assignments
        .map(a => a.classId || a.class_id)
        .filter(Boolean))];
      if (ids.length > 0) roleFilter = ids;
      const subjects = [...new Set(currentUser.assignments
        .map(a => a.subjectId || a.subject_id)
        .filter(Boolean))];
      if (subjects.length > 0) subjectFilter = subjects;
    }

    let roleFilterClassMatch = null;
    if (roleFilter) {
      const { data: classRefData } = await supabase
        .from('classes')
        .select('id,name');
      const nameById = new Map((classRefData || []).map(c => [c.id, c.name]));
      const names = [...new Set(roleFilter.map(id => nameById.get(id)).filter(Boolean))];
      roleFilterClassMatch = [...new Set([...roleFilter, ...names])];
    }

    const mkQ = (table) => {
      let query = supabase.from(table).select('*');
      if (isDelta) query = query.gte('updated_at', lastSync);
      return query;
    };

    const normStudent = (s) => ({
      ...s,
      name: s.name,
      dni: s.dni,
      gradeLevel: s.grade_level || s.gradeLevel || s.grade || s.class_id,
      classId: s.class_id || s.classId,
      guardianName: s.guardian_name || s.guardianName,
      guardianDni: s.guardian_dni || s.guardianDni,
      guardianPhone: s.guardian_phone || s.guardianPhone,
      birthDate: s.birth_date || s.birthDate,
      address: s.address,
      phone: s.phone,
      photo_url: s.photo_url || s.photoUrl
    });
    const normSubject = (s) => ({
      ...s,
      competencies: typeof s.competencies === 'string' ? JSON.parse(s.competencies) : (s.competencies || [])
    });
    const normGrade = (g) => {
      let score = g.score;
      if (typeof score === 'number') {
        score = ({ 4: 'AD', 3: 'A', 2.5: 'B', 2: 'B', 1: 'C' })[score] || score;
      }
      return { ...g, studentId: g.student_id, competencyId: g.competency_id, score };
    };
    const normInstrument = (i) => ({
      ...i,
      instrumentId: i.instrument_id,
      subjectId: i.subject_id,
      classId: i.class_id,
      criteria: typeof i.criteria === 'string' ? JSON.parse(i.criteria) : (i.criteria || [])
    });
    const normEval = (ev) => ({
      ...ev,
      instrumentId: ev.instrument_id,
      studentId: ev.student_id,
      competencyId: ev.competency_id,
      subjectId: ev.subject_id,
      classId: ev.class_id,
      maxPossible: ev.max_possible,
      activityName: ev.activity_name || '',
      userId: ev.user_id,
      scores: safeParse(ev.scores, {}),
      criteria: safeParse(ev.criteria, []),
      instrumentType: ev.instrument_type,
      createdAt: ev.created_at
    });
    const normDoc = (d) => normalizeDocSections({
      ...d,
      fileData: d.file_data || d.fileData,
      fileName: d.file_name || d.fileName,
      uploadedBy: d.uploaded_by,
      uploadedById: d.uploaded_by_id
    });
    const setMerged = (table, setter, data, normalize) => {
      if (!data || data.length === 0) return;
      const normalized = normalize ? data.map(normalize) : data;
      if (isDelta) {
        markSynced(table, normalized.map(item => item && item.id));
        setter(prev => upsertById(prev, normalized));
      } else {
        // Antes de resetear, guardamos que ids ya estaban confirmados: las
        // filas locales que NO estan ahi son cambios sin subir y no se pisan
        // en una carga completa (antes se perdian).
        const previouslySynced = { ...(getSyncedIds()[table] || {}) };
        resetSynced(table, normalized.map(item => item && item.id));
        setter(prev => {
          const serverIds = new Set(normalized.map(item => item && item.id));
          const pendingLocal = (prev || []).filter(
            item => item && item.id && !serverIds.has(item.id) && !previouslySynced[item.id]
          );
          return pendingLocal.length ? upsertById(normalized, pendingLocal) : normalized;
        });
      }
    };

    try {
      // Ciclo de trabajo: el activo, o el que el admin eligió mirar.
      let cicloFiltro = null;
      try {
        const { data: ciclosData } = await supabase.from('ciclos').select('*').order('anio', { ascending: false });
        if (Array.isArray(ciclosData) && ciclosData.length) {
          setCiclos(ciclosData);
          const activo = ciclosData.find(c => c.estado === 'activo');
          cicloFiltro = viewCicloIdState || activo?.id || null;
        }
      } catch { /* tabla ciclos todavía no creada */ }
      const enCiclo = (q) => (cicloFiltro ? q.eq('ciclo_id', cicloFiltro) : q);

      // Si el ciclo que se va a cargar no es el que quedo cacheado en este
      // equipo, se borra el cache: si no, al abrir un ciclo nuevo y vacio la
      // app seguiria mostrando alumnos y notas del ciclo anterior.
      let cicloCambio = false;
      if (cicloFiltro) {
        let cacheCiclo = null;
        try { cacheCiclo = localStorage.getItem('edu_ciclo_cache'); } catch { /* sin storage */ }
        if (cacheCiclo !== cicloFiltro) {
          cicloCambio = true;
          for (const k of CICLO_TABLES) {
            try { localStorage.removeItem('edu_' + k); } catch { /* sin storage */ }
          }
          try { localStorage.setItem('edu_ciclo_cache', cicloFiltro); } catch { /* sin storage */ }
        }
      }

      let studentsQuery = enCiclo(supabase.from('students').select('*'));
      if (isDelta) studentsQuery = studentsQuery.gte('updated_at', lastSync);
      if (roleFilterClassMatch) studentsQuery = studentsQuery.in('class_id', roleFilterClassMatch);
      const { data: studentsData } = await studentsQuery;

      const studentIdSet = roleFilter ? new Set((studentsData || []).map(s => s.id)) : null;
      studentIdSetRef.current = studentIdSet;

      const [
        { data: classesData },
        { data: subjectsData },
        { data: gradesData },
        { data: attendanceData },
        { data: instrumentsData },
        { data: instrumentEvalsData },
        { data: scheduleData },
        { data: diagnosticData },
        { data: usersData },
        { data: learningSessionsData },
        { data: eventsData },
        { data: behaviorData }
      ] = await Promise.all([
        enCiclo(mkQ('classes')),
        mkQ('subjects'),
        (() => {
          let query = enCiclo(mkQ('grades'));
          if (studentIdSet) query = query.in('student_id', [...studentIdSet]);
          return query;
        })(),
        (() => {
          if (roleFilter && studentIdSet) {
            return supabase.rpc('get_attendance_for_students', { p_student_ids: [...studentIdSet] })
              .then(({ data, error }) => {
                if (error || !data) {
                  attendanceRpcAvailableRef.current = false;
                  console.warn('RPC get_attendance_for_students no disponible, usando query completa:', error?.message || 'sin datos');
                  let query = enCiclo(supabase.from('attendance').select('*'));
                  if (isDelta) query = query.gte('updated_at', lastSync);
                  return query;
                }
                attendanceRpcAvailableRef.current = true;
                return { data };
              });
          }
          let query = enCiclo(supabase.from('attendance').select('*'));
          if (isDelta) query = query.gte('updated_at', lastSync);
          return query;
        })(),
        enCiclo(mkQ('instruments')),
        fetchAllRows('instrument_evaluations', {
          filter: (q) => {
            if (isDelta) q = q.gte('updated_at', lastSync);
            if (roleFilterClassMatch) q = q.in('class_id', roleFilterClassMatch);
            return enCiclo(q);
          }
        }),
        enCiclo(mkQ('schedule')),
        (() => {
          let query = enCiclo(mkQ('diagnostic_evaluations'));
          if (roleFilterClassMatch) query = query.in('class_id', roleFilterClassMatch);
          return query;
        })(),
        (() => {
          let query = supabase.from('users')
            .select('id, username, name, role, assignments, force_logout, created_at, updated_at');
          if (isDelta) query = query.gte('updated_at', lastSync);
          return query;
        })(),
        (() => {
          let query = supabase.from('learning_sessions')
            .select('id,title,description,sections,subject_id,period,grade_level,file_name,storage_path,uploaded_by,uploaded_at,updated_at');
          if (isDelta) query = query.gte('updated_at', lastSync);
          if (subjectFilter) query = query.in('subject_id', subjectFilter);
          return enCiclo(query);
        })(),
        enCiclo(mkQ('events')),
        (() => {
          let query = enCiclo(supabase.from('behavior').select('*'));
          if (isDelta) query = query.gte('updated_at', lastSync);
          if (roleFilter && studentIdSet) query = query.in('student_id', [...studentIdSet]);
          return query;
        })(),
      ]);

      const [{ data: planningDocsData }, { data: periodDatesData }, { data: loginHistoryData }] = await Promise.all([
        (() => {
          let query = supabase.from('planning_documents')
            .select('id,title,description,sections,subject_id,period,grade_level,file_name,storage_path,uploaded_by,uploaded_at,updated_at');
          if (subjectFilter) query = query.in('subject_id', subjectFilter);
          return enCiclo(query);
        })(),
        enCiclo(supabase.from('period_dates').select('*')),
        supabase.from('login_history').select('*').order('login_at', { ascending: false }).limit(200)
      ]);

      if (cicloCambio) {
        // Se vacia el estado antes de volcar lo que vino del servidor: si el
        // ciclo nuevo no tiene datos, la pantalla queda en blanco (no hereda
        // los del ciclo anterior).
        setStudents([]);
        setClasses([]);
        setGrades([]);
        setAttendance([]);
        setInstruments([]);
        setInstrumentEvaluations([]);
        setSchedule([]);
        setDiagnosticEvaluations([]);
        setPeriodDates(DEFAULT_PERIOD_DATES);
        setPlanningDocuments([]);
        setLearningSessions([]);
        setEvents([]);
        setBehavior([]);
      }

      setMerged('students', setStudents, studentsData, normStudent);
      setMerged('classes', setClasses, sortClassesByName(classesData));
      setMerged('subjects', setSubjects, subjectsData, normSubject);
      setMerged('grades', setGrades, gradesData, normGrade);
      setMerged('instruments', setInstruments, instrumentsData, normInstrument);
      setMerged('instrument_evaluations', setInstrumentEvaluations, instrumentEvalsData, normEval);
      setMerged('diagnostic_evaluations', setDiagnosticEvaluations, diagnosticData);
      setMerged('users', setUsers, usersData);
      if (currentUser?.id && Array.isArray(usersData)) {
        const freshUser = usersData.find(u => u.id === currentUser.id);
        if (freshUser && (freshUser.force_logout || freshUser.forceLogout)) {
          setCurrentUser(null);
          try {
            localStorage.removeItem('edu_current_user_session');
            sessionStorage.removeItem('edu_current_user_session');
          } catch (e) { console.warn('session clear warning:', e.message); }
        } else if (freshUser) {
          const refreshed = {
            ...currentUser,
            ...freshUser,
            role: normalizeRole(freshUser.role || currentUser.role),
            assignments: normalizeAssignments(freshUser.assignments)
          };
          setCurrentUser(refreshed);
          try {
            localStorage.setItem('edu_current_user_session', JSON.stringify(refreshed));
            sessionStorage.setItem('edu_current_user_session', JSON.stringify(refreshed));
          } catch (e) { console.warn('session persist warning:', e.message); }
        }
      }
      setMerged('learning_sessions', setLearningSessions, learningSessionsData, normDoc);
      setMerged('events', setEvents, eventsData);

      const normAttendance = (a) => {
        let records = a.records;
        if (typeof records === 'string') {
          try { records = JSON.parse(records); } catch { records = {}; }
        }
        return { ...a, records: records || {} };
      };
      const normBehavior = (b) => ({
        ...b,
        studentId: b.student_id,
        studentName: b.student_name,
        classId: b.class_id,
        userId: b.user_id,
        userName: b.user_name
      });
      setMerged('attendance', setAttendance, attendanceData, normAttendance);
      setMerged('behavior', setBehavior, behaviorData, normBehavior);

      // Concilia borrados hechos en otros dispositivos. En modo delta la fusión
      // solo agrega/actualiza; sin esto, lo borrado en otra PC/celular seguiría
      // visible hasta una descarga completa. Solo se eliminan filas confirmadas
      // en el servidor que estén dentro del alcance actual; lo nunca confirmado
      // (posible local sin subir) se conserva.
      if (isDelta) {
        const reconcileTable = async (table, setter, fetchIds, inScope) => {
          try {
            const remoteIds = await fetchIds();
            if (!remoteIds) return; // alcance indeterminable: no tocar nada
            const remoteSet = new Set(remoteIds);
            markSynced(table, remoteIds);
            const synced = getSyncedIds()[table] || {};
            setter(prev => {
              const next = prev.filter(item => {
                if (!item || !item.id) return true;
                if (remoteSet.has(item.id)) return true;
                if (!synced[item.id]) return true;
                if (inScope && !inScope(item)) return true;
                return false;
              });
              if (next.length !== prev.length) {
                const kept = new Set(next.map(item => item && item.id));
                unmarkSynced(table, prev.filter(item => item && item.id && !kept.has(item.id)).map(item => item.id));
                return next;
              }
              return prev;
            });
          } catch (e) { console.warn(`Reconcile ${table}:`, e.message); }
        };

        if (!roleFilter || (studentIdSet && studentIdSet.size > 0)) {
          const gradesScope = roleFilter ? studentIdSet : null;
          await reconcileTable('grades', setGrades,
            () => fetchAllIds('grades', (q) => studentIdSet ? q.in('student_id', [...studentIdSet]) : q),
            (g) => !gradesScope || gradesScope.has(g.studentId));
        }
        await reconcileTable('instrument_evaluations', setInstrumentEvaluations,
          () => fetchAllIds('instrument_evaluations', (q) => roleFilterClassMatch ? q.in('class_id', roleFilterClassMatch) : q),
          (e) => !roleFilterClassMatch || roleFilterClassMatch.includes(e.classId));
        await reconcileTable('instruments', setInstruments,
          () => fetchAllIds('instruments'),
          null);
      }

      if (scheduleData?.length > 0) {
        const classMap = {};
        classesData?.forEach(c => { classMap[c.id] = c.color; });
        const normalizedSchedule = scheduleData.map(s => {
          let color = s.color || classMap[s.class_id] || '#10b981';
          if (s.class_id === '__ATENCION__') color = '#6366f1';
          if (s.class_id === '__TRABAJO__') color = '#8b5cf6';
          return {
            ...s,
            userId: s.user_id,
            classId: s.class_id,
            subjectId: s.subject_id,
            color
          };
        });
        setSchedule(prev => isDelta ? upsertById(prev, normalizedSchedule) : normalizedSchedule);
        const schedulesNeedingColorUpdate = scheduleData.filter(s => !s.color && classMap[s.class_id]);
        if (schedulesNeedingColorUpdate.length > 0) {
          try {
            await Promise.all(schedulesNeedingColorUpdate.map(s =>
              supabase.from('schedule').update({ color: classMap[s.class_id] }).eq('id', s.id)
            ));
          } catch (err) {
            console.error('Error updating schedule colors:', err);
          }
        }
      }

      setMerged('planning_documents', setPlanningDocuments, planningDocsData, normDoc);

      if (periodDatesData?.length > 0) {
        const periodDatesMap = {};
        periodDatesData.forEach(p => {
          // El id real es "ciclo:periodo"; la app trabaja con "1".."4".
          const key = String(p.id).includes(':') ? String(p.id).split(':').slice(1).join(':') : String(p.id);
          periodDatesMap[key] = { start: p.start_date, end: p.end_date };
        });
        setPeriodDates(periodDatesMap);
      }

      if (loginHistoryData?.length > 0) {
        const remoteHistory = loginHistoryData.map(h => ({
          ...h,
          userId: h.user_id,
          userName: h.user_name,
          loginAt: h.login_at,
          logoutAt: h.logout_at
        }));
        const localIds = new Set(loginHistory.map(l => l.id));
        const merged = [...loginHistory, ...remoteHistory.filter(r => !localIds.has(r.id))];
        merged.sort((a, b) => new Date(b.loginAt) - new Date(a.loginAt));
        setLoginHistory(merged);
      }

      if (!isDelta && !eventsData?.length && events.length > 0) {
        await safeSync('events', events, true);
      }

      try {
        localStorage.setItem('edu_last_sync', new Date().toISOString());
      } catch (e) { /* ignore quota errors */ }

      console.log('Loaded:', studentsData?.length, 'students | delta:', isDelta);
      setSyncStatus('synced');
      trimLoginHistory();
    } catch (err) {
      console.error('Fetch error:', err);
      setSyncStatus('error');
    }
  };

  // Canales de tiempo real SOLO para el personal autenticado. Antes dependía
  // únicamente de `isOnline`, así que cualquier visita al login o al portal de
  // padres dejaba dos WebSocket abiertos contra Supabase (límite de
  // concurrencia del plan). Además, al suscribirse con el usuario ya cargado,
  // los filtros por alcance capturan el rol correcto.
  useEffect(() => {
    if (!isOnline || !currentUser?.id || !supabase || typeof supabase.channel !== 'function') return;

    let channel, bc;
    try {
      channel = supabase.channel('db-changes');
      bc = supabase.channel('broadcast-sync');
    } catch (e) {
      console.error('Failed to create Realtime channels:', e);
      return;
    }

    const normalizeRecords = (records) => {
      let out = records;
      if (typeof out === 'string') {
        try { out = JSON.parse(out); } catch { out = {}; }
      }
      return out && typeof out === 'object' && !Array.isArray(out) ? out : {};
    };

    const pruneRecordsForUser = (records) => {
      const normalized = normalizeRecords(records);
      const ids = studentIdSetRef.current;
      if (!ids) return normalized;
      const pruned = {};
      for (const key of Object.keys(normalized)) {
        if (ids.has(key)) pruned[key] = normalized[key];
      }
      return pruned;
    };

    const isInScope = (studentId) => {
      const ids = studentIdSetRef.current;
      if (!ids) return true;
      return !!studentId && ids.has(studentId);
    };

    const handleUpsert = (setter, normalize, table) => (payload) => {
      if (payload.eventType === 'DELETE') {
        if (table && payload.old && payload.old.id) unmarkSynced(table, [payload.old.id]);
        setter(prev => prev.filter(item => item.id !== payload.old.id));
      } else if (payload.new) {
        const normalized = normalize ? normalize(payload.new) : payload.new;
        if (table && normalized && normalized.id) markSynced(table, [normalized.id]);
        setter(prev => {
          const exists = prev.find(item => item.id === normalized.id);
          if (exists) {
            return prev.map(item => item.id === normalized.id ? { ...item, ...normalized, _syncedAt: Date.now() } : item);
          }
          return [...prev, { ...normalized, _syncedAt: Date.now() }];
        });
      }
    };

    // -- Simple tables (passthrough) --
    const handleUserRow = (payload) => {
      handleUpsert(setUsers, sanitizeUser)(payload);
      if (payload.eventType === 'DELETE') {
        setCurrentUser(prev => prev && prev.id === payload.old.id ? null : prev);
      } else if (payload.new) {
        const safe = sanitizeUser(payload.new);
        setCurrentUser(prev => prev && prev.id === safe.id
          ? { ...prev, ...safe, assignments: normalizeAssignments(safe.assignments) }
          : prev);
        // Realtime: si nos estan cerrando la sesion ahora mismo, salimos ya.
        if (safe.force_logout && currentUserIdRef.current === safe.id) {
          closeStaffSession('el administrador cerro tu sesion');
        }
      }
    };
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, handleUserRow);

    // -- Attendance: poda los records de estudiantes ajenos antes de guardar en estado --
    const handleAttendanceRow = (payload) => {
      if (payload.eventType === 'DELETE') {
        setAttendance(prev => prev.filter(item => item.id !== payload.old.id));
      } else if (payload.new) {
        const pruned = {
          ...payload.new,
          records: pruneRecordsForUser(payload.new.records),
        };
        setAttendance(prev => {
          const exists = prev.find(item => item.id === pruned.id);
          if (exists) {
            return prev.map(item => item.id === pruned.id ? { ...item, ...pruned, _syncedAt: Date.now() } : item);
          }
          return [...prev, { ...pruned, _syncedAt: Date.now() }];
        });
      }
    };

    // -- Behavior: solo registros de estudiantes del docente --
    const handleBehaviorRow = (payload) => {
      if (payload.eventType === 'DELETE') {
        if (!isInScope(payload.old?.student_id || payload.old?.studentId)) return;
        setBehavior(prev => prev.filter(item => item.id !== payload.old.id));
      } else if (payload.new) {
        if (!isInScope(payload.new.student_id || payload.new.studentId)) return;
        handleUpsert(setBehavior)(payload);
      }
    };

    const simple = [
      ['classes', setClasses],
      ['diagnostic_evaluations', setDiagnosticEvaluations],
    ];
    simple.forEach(([table, setter]) => {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, handleUpsert(setter));
    });
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, handleAttendanceRow);
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'behavior' }, handleBehaviorRow);

    // -- events --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, handleUpsert(setEvents));

    // -- instruments --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'instruments' }, handleUpsert(setInstruments, (d) => {
      try {
        return {
          ...d,
          instrumentId: d.instrument_id,
          subjectId: d.subject_id,
          classId: d.class_id,
          criteria: typeof d.criteria === 'string' ? JSON.parse(d.criteria) : (d.criteria || []),
        };
      } catch (err) {
        console.error('Error normalizing instrument from Realtime:', err, d);
        return d;
      }
    }, 'instruments'));

    // -- students --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'students' }, handleUpsert(setStudents, (d) => ({
      ...d,
      gradeLevel: d.grade_level || d.gradeLevel || d.grade || d.class_id,
      classId: d.class_id || d.classId,
      guardianName: d.guardian_name || d.guardianName,
      guardianDni: d.guardian_dni || d.guardianDni,
      guardianPhone: d.guardian_phone || d.guardianPhone,
      birthDate: d.birth_date || d.birthDate,
      photo_url: d.photo_url || d.photoUrl,
    })));

    // -- subjects --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'subjects' }, handleUpsert(setSubjects, (d) => ({
      ...d,
      competencies: typeof d.competencies === 'string' ? JSON.parse(d.competencies) : (d.competencies || []),
    })));

    // -- grades --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'grades' }, handleUpsert(setGrades, (d) => ({
      ...d,
      studentId: d.student_id,
      competencyId: d.competency_id,
    }), 'grades'));

    // -- instrument_evaluations --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'instrument_evaluations' }, handleUpsert(setInstrumentEvaluations, (d) => ({
      ...d,
      instrumentId: d.instrument_id,
      studentId: d.student_id,
      studentName: d.student_name,
      competencyId: d.competency_id,
      subjectId: d.subject_id,
      subjectName: d.subject_name,
      classId: d.class_id,
      maxPossible: d.max_possible,
      activityName: d.activity_name || '',
      userId: d.user_id,
      scores: typeof d.scores === 'string' ? JSON.parse(d.scores) : (d.scores || {}),
      criteria: typeof d.criteria === 'string' ? JSON.parse(d.criteria) : (d.criteria || []),
      instrumentType: d.instrument_type,
      createdAt: d.created_at,
    }), 'instrument_evaluations'));

    // -- schedule --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'schedule' }, handleUpsert(setSchedule, (d) => ({
      ...d,
      userId: d.user_id,
      classId: d.class_id,
      subjectId: d.subject_id,
    })));

    // -- planning_documents --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'planning_documents' }, handleUpsert(setPlanningDocuments, (d) => normalizeDocSections({
      ...d,
      fileData: d.file_data || d.fileData,
      fileName: d.file_name || d.fileName,
      uploadedBy: d.uploaded_by,
      uploadedById: d.uploaded_by_id,
    })));

    // -- learning_sessions --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'learning_sessions' }, handleUpsert(setLearningSessions, (d) => normalizeDocSections({
      ...d,
      fileData: d.file_data || d.fileData,
      fileName: d.file_name || d.fileName,
      uploadedBy: d.uploaded_by,
      uploadedById: d.uploaded_by_id,
    })));

    // -- login_history --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'login_history' }, handleUpsert(setLoginHistory, (d) => ({
      ...d,
      userId: d.user_id,
      userName: d.user_name,
      loginAt: d.login_at,
      logoutAt: d.logout_at,
    })));

    // -- period_dates (stored as object map not array) --
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'period_dates' }, (payload) => {
      if (payload.eventType === 'DELETE') {
        setPeriodDates(prev => {
          const next = { ...prev };
          delete next[payload.old.id];
          return next;
        });
      } else if (payload.new) {
        setPeriodDates(prev => ({
          ...prev,
          [payload.new.id]: { start: payload.new.start_date, end: payload.new.end_date }
        }));
      }
    });

    channel.subscribe((status) => {
      console.log('Realtime db-changes status:', status);
    });
    realtimeChannelsRef.current.push(channel);
    broadcastChannelRef.current = null;
    bc.on('broadcast', { event: 'sync' }, (payload) => {
      const msg = payload?.payload || payload;
      const { table, action, data } = msg;

      const handleUpsert = (setter) => {
        if (action === 'DELETE') {
          setter(prev => prev.filter(i => i.id !== data.id));
        } else if (action === 'INSERT' || action === 'UPDATE') {
          setter(prev => {
            const exists = prev.find(i => i.id === data.id);
            if (exists) return prev.map(i => i.id === data.id ? { ...i, ...data, _syncedAt: Date.now() } : i);
            return [...prev, { ...data, _syncedAt: Date.now() }];
          });
        }
      };

      switch (table) {
        case 'users': handleUpsert(setUsers, sanitizeUser); break;
        case 'students': handleUpsert(setStudents); break;
        case 'subjects': handleUpsert(setSubjects); break;
        case 'classes': handleUpsert(setClasses); break;
        case 'grades': handleUpsert(setGrades); break;
        case 'attendance':
          if (action === 'DELETE') {
            setAttendance(prev => prev.filter(i => i.id !== data.id));
          } else {
            setAttendance(prev => {
              const pruned = { ...data, records: pruneRecordsForUser(data.records) };
              const exists = prev.find(i => i.id === pruned.id);
              if (exists) return prev.map(i => i.id === pruned.id ? { ...i, ...pruned, _syncedAt: Date.now() } : i);
              return [...prev, { ...pruned, _syncedAt: Date.now() }];
            });
          }
          break;
        case 'behavior':
          if (!isInScope(data.student_id || data.studentId)) break;
          handleUpsert(setBehavior);
          break;
        case 'instruments': handleUpsert(setInstruments); break;
        case 'instrument_evaluations': handleUpsert(setInstrumentEvaluations); break;
        case 'schedule': handleUpsert(setSchedule); break;
        case 'diagnostic_evaluations': handleUpsert(setDiagnosticEvaluations); break;
        case 'planning_documents': handleUpsert(setPlanningDocuments); break;
        case 'learning_sessions': handleUpsert(setLearningSessions); break;
        case 'login_history': handleUpsert(setLoginHistory); break;
        case 'behavior': handleUpsert(setBehavior); break;
        case 'period_dates':
          if (action === 'DELETE') {
            setPeriodDates(prev => { const n = { ...prev }; delete n[data.id]; return n; });
          } else if (data._batch) {
            // Batch seed for events uses events table
          } else {
            setPeriodDates(prev => ({ ...prev, [data.id]: { start: data.start, end: data.end } }));
          }
          break;
        case 'events':
          if (action === 'DELETE') {
            setEvents(prev => prev.filter(i => i.id !== data.id));
          } else if (data._batch) {
            setEvents(prev => {
              const existingTitles = new Set(prev.map(e => e.title));
              const filtered = data._batch.filter(ev => !existingTitles.has(ev.title));
              return [...prev, ...filtered];
            });
          } else {
            handleUpsert(setEvents);
          }
          break;
        case 'notifications': handleUpsert(setNotifications); break;
      }
    });
    bc.subscribe((status) => {
      console.log('Broadcast channel status:', status);
      if (status === 'SUBSCRIBED') broadcastChannelRef.current = bc;
    });
    realtimeChannelsRef.current.push(bc);

    return () => {
      realtimeChannelsRef.current = realtimeChannelsRef.current.filter(ch => ch !== channel && ch !== bc);
      try { supabase.removeChannel(channel); } catch (e) { /* ignore */ }
      try { supabase.removeChannel(bc); } catch (e) { /* ignore */ }
      broadcastChannelRef.current = null;
    };
  }, [isOnline, currentUser?.id]);

  useEffect(() => {
    console.log('Current user changed:', currentUser?.name, 'assignments:', currentUser?.assignments);
  }, [currentUser]);

  const fetchFromSupabase = performLoad;

  const [subjects, setSubjects] = useState(() => {
    const loaded = loadData('edu_subjects', DEFAULT_SUBJECTS);
    if (loaded.length < 5) return DEFAULT_SUBJECTS;
    return loaded;
  });

  const [classes, setClasses] = useState(() => sortClassesByName(loadData('edu_classes', DEFAULT_CLASSES)));
  const [instruments, setInstruments] = useState(() => loadData('edu_instruments', []));
  const [instrumentEvaluations, setInstrumentEvaluations] = useState(() => loadData('edu_instrument_evaluations', []));
  const [schedule, setSchedule] = useState(() => loadData('edu_schedule', []));
  const [diagnosticEvaluations, setDiagnosticEvaluations] = useState(() => loadData('edu_diagnostic_evaluations', []));
  const [planningDocuments, setPlanningDocuments] = useState(() =>
    loadData('edu_planning_documents', []).map(normalizeDocSections)
  );
  const [learningSessions, setLearningSessions] = useState(() =>
    loadData('edu_learning_sessions', []).map(normalizeDocSections)
  );
  const [periodDates, setPeriodDates] = useState(() => loadData('edu_period_dates', DEFAULT_PERIOD_DATES));
  const [events, setEvents] = useState(() => loadData('edu_events', []));
  const [notifications, setNotifications] = useState(() => loadData('edu_notifications', []));
  const [behavior, setBehavior] = useState(() => loadData('edu_behavior', []));

  useEffect(() => { try { localStorage.setItem('edu_students', JSON.stringify(students)); } catch(e) { console.warn('localStorage edu_students error:', e.message); } }, [students]);
  useEffect(() => { try { localStorage.setItem('edu_attendance', JSON.stringify(attendance)); } catch(e) { console.warn('localStorage edu_attendance error:', e.message); } }, [attendance]);
  useEffect(() => { try { localStorage.setItem('edu_period_dates', JSON.stringify(periodDates)); } catch(e) { console.warn('localStorage edu_period_dates error:', e.message); } }, [periodDates]);
  useEffect(() => { try { localStorage.setItem('edu_grades', JSON.stringify(grades)); } catch(e) { console.warn('localStorage edu_grades error:', e.message); } }, [grades]);
  useEffect(() => { try { localStorage.setItem('edu_subjects', JSON.stringify(subjects)); } catch(e) { console.warn('localStorage edu_subjects error:', e.message); } }, [subjects]);
  useEffect(() => { try { localStorage.setItem('edu_classes', JSON.stringify(classes)); } catch(e) { console.warn('localStorage edu_classes error:', e.message); } }, [classes]);
  useEffect(() => { try { localStorage.setItem('edu_users', JSON.stringify(users.map(sanitizeUser))); } catch(e) { console.warn('localStorage edu_users error:', e.message); } }, [users]);
  useEffect(() => { try { localStorage.setItem('edu_instruments', JSON.stringify(instruments)); } catch(e) { console.warn('localStorage edu_instruments error:', e.message); } }, [instruments]);
  useEffect(() => { try { localStorage.setItem('edu_instrument_evaluations', JSON.stringify(instrumentEvaluations)); } catch(e) { console.warn('localStorage edu_instrument_evaluations error:', e.message); } }, [instrumentEvaluations]);
  useEffect(() => { try { localStorage.setItem('edu_schedule', JSON.stringify(schedule)); } catch(e) { console.warn('localStorage edu_schedule error:', e.message); } }, [schedule]);
  useEffect(() => { try { localStorage.setItem('edu_diagnostic_evaluations', JSON.stringify(diagnosticEvaluations)); } catch(e) { console.warn('localStorage edu_diagnostic_evaluations error:', e.message); } }, [diagnosticEvaluations]);
  useEffect(() => { try { localStorage.setItem('edu_planning_documents', JSON.stringify(planningDocuments.map(({ fileData, ...rest }) => rest))); } catch(e) { console.warn('localStorage edu_planning_documents error:', e.message); } }, [planningDocuments]);
  useEffect(() => { try { localStorage.setItem('edu_learning_sessions', JSON.stringify(learningSessions.map(({ fileData, ...rest }) => rest))); } catch(e) { console.warn('localStorage edu_learning_sessions error:', e.message); } }, [learningSessions]);
  useEffect(() => { try { localStorage.setItem('edu_login_history', JSON.stringify(loginHistory)); } catch(e) { console.warn('localStorage edu_login_history error:', e.message); } }, [loginHistory]);
  useEffect(() => { try { localStorage.setItem('edu_events', JSON.stringify(events)); } catch(e) { console.warn('localStorage edu_events error:', e.message); } }, [events]);
  useEffect(() => { try { localStorage.setItem('edu_notifications', JSON.stringify(notifications)); } catch(e) { console.warn('localStorage edu_notifications error:', e.message); } }, [notifications]);
  useEffect(() => { try { localStorage.setItem('edu_behavior', JSON.stringify(behavior)); } catch(e) { console.warn('localStorage edu_behavior error:', e.message); } }, [behavior]);

  const toSnakeCase = useCallback((str) => str.replace(/[A-Z]/g, l => `_${l.toLowerCase()}`), []);

  const TABLE_COLUMNS = useMemo(() => ({
    users: ['id', 'username', 'password', 'name', 'role', 'assignments', 'created_at', 'updated_at', 'force_logout'],
    students: ['id', 'name', 'dni', 'class_id', 'guardian_name', 'guardian_dni', 'guardian_phone', 'birth_date', 'created_at', 'updated_at', 'grade_level', 'photo_url', 'address', 'phone'],
    subjects: ['id', 'name', 'competencies', 'created_at', 'updated_at'],
    classes: ['id', 'name', 'created_at', 'updated_at', 'color'],
    grades: ['id', 'student_id', 'subject', 'competency_id', 'period', 'score', 'conclusion', 'created_at', 'updated_at'],
    attendance: ['id', 'date', 'records', 'created_at', 'updated_at'],
    instruments: ['id', 'name', 'type', 'subject_id', 'class_id', 'date', 'max_score', 'description', 'created_at', 'updated_at', 'title', 'criteria', 'user_id'],
    instrument_evaluations: ['id', 'instrument_id', 'student_id', 'user_id', 'score', 'max_possible', 'qualitative', 'competency_id', 'subject_id', 'subject_name', 'period', 'class_id', 'activity_name', 'scores', 'date', 'created_at', 'updated_at', 'student_name', 'criteria', 'instrument_type'],
    schedule: ['id', 'class_id', 'subject_id', 'created_at', 'updated_at', 'user_id', 'day', 'time', 'color'],
    diagnostic_evaluations: ['id', 'class_id', 'subject_id', 'period', 'proficiency_level', 'student_results', 'observations', 'created_at', 'updated_at'],
    period_dates: ['id', 'start_date', 'end_date', 'updated_at'],
    planning_documents: ['id', 'title', 'description', 'sections', 'subject_id', 'period', 'grade_level', 'file_data', 'file_name', 'storage_path', 'uploaded_by', 'uploaded_at', 'updated_at', 'uploaded_by_id'],
    learning_sessions: ['id', 'title', 'description', 'sections', 'subject_id', 'period', 'grade_level', 'file_data', 'file_name', 'storage_path', 'uploaded_by', 'uploaded_at', 'updated_at', 'uploaded_by_id'],
    login_history: ['id', 'user_id', 'user_name', 'username', 'login_at', 'logout_at', 'duration', 'updated_at'],
    events: ['id', 'title', 'date', 'type', 'description', 'created_at', 'updated_at', 'createdAt'],
    behavior: ['id', 'student_id', 'student_name', 'class_id', 'type', 'description', 'date', 'user_id', 'user_name', 'created_at', 'updated_at'],
  }), []);

  const prepareForSupabase = useCallback((item, table) => {
    const allowed = TABLE_COLUMNS[table];
    if (!allowed) return { ...item };
    const result = {};
    for (const key of Object.keys(item || {})) {
      if (key.startsWith('_')) continue;
      const snakeKey = toSnakeCase(key);
      if (!allowed.includes(snakeKey)) continue;
      const val = item[key];
      if (val === null || val === undefined) continue;
      // address/phone (migración 009): si vienen vacíos no se envían. Así la
      // app sigue guardando alumnos aunque la migración aún no se haya
      // corrido, y un vacío nunca borra un dato ya cargado.
      if (table === 'students' && (snakeKey === 'address' || snakeKey === 'phone') && String(val).trim() === '') continue;
      if (typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date) && !(val instanceof File)) {
        try { result[snakeKey] = JSON.stringify(val); } catch { result[snakeKey] = val; }
      } else {
        result[snakeKey] = val;
      }
    }
    // Fallbacks for required columns
    if (table === 'instruments' && !result.name && result.title) {
      result.name = result.title;
    }
    if (table === 'students' && !result.class_id && result.grade_level) {
      result.class_id = result.grade_level;
    }
    if (table === 'grades' && typeof result.score === 'string' && result.score !== '') {
      const numMap = { AD: 4, A: 3, B: 2, C: 1 };
      const n = numMap[result.score.toUpperCase()];
      if (n !== undefined) result.score = n;
    }
    return result;
  }, [toSnakeCase, TABLE_COLUMNS]);

  const CICLO_TABLES = useMemo(() => new Set([
    'students', 'classes', 'attendance', 'grades', 'instruments',
    'instrument_evaluations', 'schedule', 'diagnostic_evaluations',
    'period_dates', 'planning_documents', 'learning_sessions', 'behavior',
    'events', 'chat_messages'
  ]), []);

  const syncToSupabase = useCallback(async (table, data, skipBroadcast = false) => {
    if (!isOnline) return;
    if (soloLecturaRef.current && CICLO_TABLES.has(table)) {
      throw new Error('Estás viendo un ciclo cerrado: es solo lectura.');
    }
    const prepared = data.map(item => {
      const row = prepareForSupabase(item, table);
      if (CICLO_TABLES.has(table) && cicloActivoRef.current) {
        row.ciclo_id = cicloActivoRef.current;
      }
      return row;
    });
    if (prepared.length > 0) {
      console.log(`Syncing ${table}:`, prepared.length, 'rows, sample keys:', Object.keys(prepared[0]));
    }
    const { error } = await supabase.from(table).upsert(prepared, { onConflict: 'id' });
    if (error) {
      console.error(`Supabase error for ${table}:`, JSON.stringify(error));
      throw error;
    }
    markSynced(table, data.map(item => item && item.id));
    if (!skipBroadcast) {
      for (const item of data) {
        sendBroadcast(table, 'INSERT', item);
      }
    }
  }, [isOnline, prepareForSupabase, CICLO_TABLES]);

  const persistAttendanceRow = useCallback(async (row) => {
    if (!isOnline || !row) return true;
    try {
      if (attendanceRpcAvailableRef.current) {
        const { error } = await supabase.rpc('merge_attendance', {
          p_id: row.id, p_date: row.date, p_records: row.records || {}
        });
        if (error) throw new Error(`merge_attendance error: ${error.message}`);
      } else {
        await syncToSupabase('attendance', [row]);
      }
      clearPendingWrite('attendance', [row.id]);
      return true;
    } catch (err) {
      // La asistencia no se pierde: queda en la cola y se reintenta.
      console.error('No se pudo guardar la asistencia:', err?.message || err);
      setSyncStatus('error');
      addPendingWrite('attendance', [{ ...row }]);
      notifySaveError('attendance');
      return false;
    }
  }, [isOnline, syncToSupabase]);

  const deleteFromSupabase = useCallback(async (table, id) => {
    if (!isOnline) {
      // Sin conexion: el borrado se encola y se aplica al volver.
      addPendingDelete(table, id);
      return false;
    }
    // `.delete()` no lanza: el error viene en la respuesta.
    const { error } = await supabase.from(table).delete().eq('id', id);
    if (error) {
      console.error(`Error deleting from ${table}:`, error.message || error);
      setSyncStatus('error');
      addPendingDelete(table, id);
      notifySaveError(table);
      return false;
    }
    clearPendingDelete(table, id);
    unmarkSynced(table, [id]);
    sendBroadcast(table, 'DELETE', { id });
    return true;
  }, [isOnline]);

  // Guarda en Supabase sin perder el cambio si falla: lo deja en la cola,
  // avisa al usuario y lo reintenta despues. Nunca rechaza la promesa.
  const safeSync = useCallback((table, data, options = {}) => {
    const rows = (data || []).filter(Boolean);
    if (rows.length === 0) return Promise.resolve(true);
    // Viendo un ciclo cerrado: no se guarda ni se encola nada (si se encolara,
    // mas tarde entraria al ciclo activo y mezclaria los años).
    if (soloLecturaRef.current && CICLO_TABLES.has(table)) {
      if (addToast) addToast('Estás viendo un ciclo cerrado: no se puede modificar.', 'error');
      return Promise.resolve(false);
    }
    // Acepta tanto `true` (skipBroadcast) como un objeto de opciones.
    const skipBroadcast = typeof options === 'boolean' ? options : !!options.skipBroadcast;
    return syncToSupabase(table, rows, skipBroadcast)
      .then(() => {
        clearPendingWrite(table, rows.map(row => row.id));
        return true;
      })
      .catch((err) => {
        console.error(`No se pudo guardar en ${table}:`, err?.message || err);
        setSyncStatus('error');
        addPendingWrite(table, rows);
        notifySaveError(table);
        return false;
      });
  }, [syncToSupabase]);

  // Cambios de "historial de accesos": si fallan no se encolan. Es metadata
  // de auditoria, no trabajo del usuario; encolarlos dejaba un aviso eterno
  // porque al cerrar sesion ya no hay token para reintentar.
  const bestEffortSync = useCallback((table, data) => {
    if (!isOnline || !data || data.length === 0) return;
    syncToSupabase(table, data, true)
      .catch(err => console.warn(`No se pudo registrar en ${table}:`, err?.message || err));
  }, [isOnline, syncToSupabase]);

  // Reintenta todo lo pendiente (upserts y borrados). Se llama al recuperar
  // la conexion, al volver a iniciar sesion y desde el boton "Reintentar".
  const retryPendingWrites = useCallback(async () => {
    if (!isOnline) return { ok: 0, fail: 0 };
    let ok = 0;
    let fail = 0;

    // Limpieza: versiones anteriores encolaban el historial de accesos y al
    // cerrar sesión ya no había token para reintentarlo (aviso eterno).
    const stale = getPendingWrites();
    if (stale.login_history) {
      delete stale.login_history;
      persistPending();
    }

    for (const [table, rowsMap] of Object.entries(getPendingWrites())) {
      const rows = Object.values(rowsMap || {});
      if (rows.length === 0) continue;
      try {
        if (table === 'attendance') {
          // La asistencia se re-mezcla por alumno, no se pisa la fila entera.
          // Se intenta la RPC aunque todavia no sepamos si existe (el reintento
          // puede correr antes de la primera carga); el upsert queda como
          // respaldo solo si la funcion no esta instalada.
          for (const row of rows) {
            const { error: rpcError } = await supabase.rpc('merge_attendance', {
              p_id: row.id, p_date: row.date, p_records: row.records || {}
            });
            let saved = false;
            if (!rpcError) {
              attendanceRpcAvailableRef.current = true;
              clearPendingWrite('attendance', [row.id]);
              saved = true;
            } else if (rpcError.code === 'PGRST202' || rpcError.code === '42883') {
              saved = await persistAttendanceRow(row);
            } else {
              console.error('Reintento de asistencia fallido:', rpcError.message || rpcError);
            }
            if (saved) ok += 1; else fail += 1;
          }
          continue;
        }
        await syncToSupabase(table, rows, true);
        clearPendingWrite(table, rows.map(row => row.id));
        ok += rows.length;
      } catch (err) {
        console.error(`Reintento fallido en ${table}:`, err?.message || err);
        fail += rows.length;
      }
    }

    for (const [table, idsMap] of Object.entries(getPendingDeletes())) {
      for (const id of Object.keys(idsMap || {})) {
        try {
          const { error } = await supabase.from(table).delete().eq('id', id);
          if (error) {
            console.error(`Reintento de borrado fallido en ${table}:`, error.message || error);
            fail += 1;
            continue;
          }
          unmarkSynced(table, [id]);
          clearPendingDelete(table, id);
          ok += 1;
        } catch (err) {
          console.error(`Reintento de borrado fallido en ${table}:`, err?.message || err);
          fail += 1;
        }
      }
    }

    setSyncStatus(fail > 0 ? 'error' : 'synced');
    if (ok > 0 && fail === 0) {
      try { toastRef.current?.(`Se guardaron ${ok} ${ok === 1 ? 'cambio' : 'cambios'} pendientes.`, 'success', 4000); } catch {}
    }
    return { ok, fail };
  }, [isOnline, syncToSupabase, persistAttendanceRow]);

  // Al recuperar la conexion (o al iniciar sesion) se reintenta lo pendiente.
  useEffect(() => {
    if (!isOnline || !currentUser?.id) return;
    retryPendingWrites();
    const onOnline = () => retryPendingWrites();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [isOnline, currentUser?.id, retryPendingWrites]);

  const normalizeAssignments = useCallback((assignments) => {
    if (!Array.isArray(assignments)) return [];
    return assignments.map(a => ({
      ...a,
      subjectId: a.subject_id || a.subjectId,
      classId: a.class_id || a.classId
    }));
  }, []);

  const sendBroadcast = useCallback((table, action, data) => {
    if (broadcastChannelRef.current) {
      broadcastChannelRef.current.send({
        type: 'broadcast',
        event: 'sync',
        payload: { table, action, data }
      });
    }
  }, []);

  const login = async (username, password) => {
    let loggedInUser = null;

    // Si la persona anterior no cerró sesión (cerró la ventana), su caché
    // seguiría en esta PC: se borra antes de cargar los datos del nuevo.
    try {
      const previa = localStorage.getItem('edu_current_user_session');
      if (previa) {
        const previaUser = JSON.parse(previa);
        if (previaUser && previaUser.username && previaUser.username !== username) {
          clearLocalDataCache();
        }
      }
    } catch (err) { /* si no se puede leer, se sigue */ }

    if (isOnline) {
      try {
        const session = await signInWithUsername(username, password);
        const profile = await loadStaffProfile(session.user.id);
        if (profile) {
          loggedInUser = {
            ...sanitizeUser(profile),
            role: normalizeRole(profile.role),
            assignments: normalizeAssignments(profile.assignments)
          };
          setCurrentUser(loggedInUser);
          sessionStorage.setItem('edu_current_user_session', JSON.stringify(loggedInUser));
          localStorage.setItem('edu_current_user_session', JSON.stringify(loggedInUser));
        } else {
          // Cuenta de Auth sin fila en `users`: no tiene perfil ni permisos.
          await signOutNow();
        }
      } catch (err) {
        console.error('Login error:', err.message);
      }
    }

    if (loggedInUser) {
      setUsers(prev => prev.map(u => u.id === loggedInUser.id ? { ...u, force_logout: false } : u));
      if (isOnline) {
        // Con RLS activo, un docente no puede escribir en `users`; el servidor
        // limpia la marca con una funcion acotada. Si la funcion todavia no
        // existe (base sin el paso 3), se usa la via directa de antes.
        supabase.rpc('clear_force_logout')
          .then(({ error }) => {
            if (!error) return;
            supabase.from('users').update({ force_logout: false }).eq('id', loggedInUser.id)
              .then(({ error: fallbackError }) => {
                if (fallbackError) console.warn('force_logout clear:', fallbackError.message);
              })
              .catch(err => console.warn('force_logout clear:', err.message));
          })
          .catch(err => console.warn('force_logout clear:', err.message));
      }
      const entry = {
        id: generateId(),
        userId: loggedInUser.id,
        userName: loggedInUser.name,
        username: loggedInUser.username,
        loginAt: new Date().toISOString(),
        logoutAt: null,
        duration: null
      };
      const entryForSupabase = {
        ...entry,
        user_id: entry.userId,
        user_name: entry.userName,
        login_at: entry.loginAt,
        logout_at: entry.logoutAt
      };
      delete entryForSupabase.userId;
      delete entryForSupabase.userName;
      delete entryForSupabase.loginAt;
      delete entryForSupabase.logoutAt;
      setLoginHistory(prev => [entry, ...prev]);
      sessionStorage.setItem('edu_current_login_entry', entry.id);
      bestEffortSync('login_history', [entryForSupabase]);
      return true;
    }
    return false;
  };

  const logout = async () => {
    if (currentUser) {
      const logoutAt = new Date().toISOString();
      const entryId = sessionStorage.getItem('edu_current_login_entry');
      if (entryId) {
        // Se busca la entrada fuera del updater: escribir en Supabase dentro
        // de `setLoginHistory` corría después de `signOutNow()` y sin token.
        const entry = (loginHistory || []).find(e => e.id === entryId);
        sessionStorage.removeItem('edu_current_login_entry');
        if (entry) {
          const loginTime = new Date(entry.loginAt).getTime();
          const logoutTime = new Date(logoutAt).getTime();
          const duration = Math.round((logoutTime - loginTime) / 60000);
          setLoginHistory(prev => prev.map(e => e.id === entryId ? { ...e, logoutAt, duration } : e));
          if (isOnline) {
            // Se espera la escritura, pero sin demorar el cierre de sesión.
            await Promise.race([
              bestEffortSync('login_history', [{
                id: entry.id,
                user_id: entry.userId,
                user_name: entry.userName,
                username: entry.username,
                login_at: entry.loginAt,
                logout_at: logoutAt,
                duration
              }]),
              new Promise(resolve => setTimeout(resolve, 1500))
            ]);
          }
        }
      }
    }
    setCurrentUser(null);
    localStorage.removeItem('edu_current_user');
    localStorage.removeItem('edu_current_user_v2');
    sessionStorage.removeItem('edu_current_user_session');
    localStorage.removeItem('edu_current_user_session');
    // En un colegio varias personas usan la misma PC: si no se borra la caché,
    // el siguiente hereda alumnos, notas y asistencia del anterior.
    clearLocalDataCache();
    signOutNow();
  };

  const addStudent = async (student) => {
    const newStudent = { ...student, id: generateId(), createdAt: new Date().toISOString() };
    setStudents(prev => {
      const updated = [...prev, newStudent];
      localStorage.setItem('edu_students', JSON.stringify(updated));
      return updated;
    });
    try {
      await safeSync('students', [newStudent]);
    } catch (err) {
      console.error('Error syncing student to Supabase:', err);
    }
    return newStudent;
  };

  const updateStudent = (id, updates) => {
    setStudents(prev => {
      const updated = prev.map(s => s.id === id ? { ...s, ...updates } : s);
      localStorage.setItem('edu_students', JSON.stringify(updated));
      return updated;
    });
    safeSync('students', [{ id, ...updates }]);
  };

  const deleteStudent = (id) => {
    setStudents(prev => {
      const updated = prev.filter(s => s.id !== id);
      localStorage.setItem('edu_students', JSON.stringify(updated));
      return updated;
    });
    deleteFromSupabase('students', id);
  };

  // Espera estudiantes ya mapeados/validados (src/lib/importStudents.js).
  // Guarda por tandas y devuelve el conteo real: insertados en el servidor
  // vs. fallados (quedan en la cola de reintento o fueron bloqueados).
  const importStudentsBulk = async (data) => {
    const lista = Array.isArray(data) ? data.filter(Boolean) : [];
    if (lista.length === 0) return { inserted: 0, failed: 0, total: 0 };
    if (soloLecturaRef.current) return { inserted: 0, failed: lista.length, total: lista.length, blocked: true };

    const newStudents = lista.map(s => ({ ...s, id: generateId(), createdAt: new Date().toISOString() }));
    setStudents(prev => {
      const updated = [...prev, ...newStudents];
      try { localStorage.setItem('edu_students', JSON.stringify(updated)); } catch { /* sin cuota: se sincroniza igual */ }
      return updated;
    });

    let inserted = 0;
    let failed = 0;
    const CHUNK = 100;
    for (let i = 0; i < newStudents.length; i += CHUNK) {
      const chunk = newStudents.slice(i, i + CHUNK);
      const okChunk = await safeSync('students', chunk, true);
      if (okChunk) inserted += chunk.length; else failed += chunk.length;
    }
    return { inserted, failed, total: newStudents.length };
  };

  const addSubject = (subject) => {
    const newSubject = { ...subject, id: generateId() };
    setSubjects(prev => [...prev, newSubject]);
    safeSync('subjects', [newSubject]);
  };

  const deleteSubject = (id) => {
    setSubjects(prev => prev.filter(s => s.id !== id));
    deleteFromSupabase('subjects', id);
  };

  const addCompetency = (subjectId, competency) => {
    const newCompetency = { ...competency, id: generateId() };
    setSubjects(prev => {
      const updated = prev.map(s =>
        s.id === subjectId ? { ...s, competencies: [...(s.competencies || []), newCompetency] } : s
      );
      const subject = updated.find(s => s.id === subjectId);
      if (subject) safeSync('subjects', [subject]);
      return updated;
    });
  };

  const deleteCompetency = (subjectId, competencyId) => {
    setSubjects(prev => {
      const updated = prev.map(s =>
        s.id === subjectId ? { ...s, competencies: s.competencies.filter(c => c.id !== competencyId) } : s
      );
      const subject = updated.find(s => s.id === subjectId);
      if (subject) safeSync('subjects', [subject]);
      return updated;
    });
  };

  const addClass = (cls) => {
    const newClass = { ...cls, id: generateId() };
    setClasses(prev => sortClassesByName([...prev, newClass]));
    safeSync('classes', [newClass]);
  };

  const deleteClass = (id) => {
    setClasses(prev => prev.filter(c => c.id !== id));
    deleteFromSupabase('classes', id);
  };

  const updateClassColor = (id, color) => {
    setClasses(prev => prev.map(c => c.id === id ? { ...c, color } : c));
    if (isOnline) {
      supabase.from('classes').update({ color }).eq('id', id).catch(() => {});
    }
  };

  const reassignClassColors = () => {
    const colors = ['#10b981', '#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444', '#06b6d4', '#84cc16', '#f97316', '#ec4899'];
    setClasses(prev => {
      const updated = prev.map((c, i) => ({ ...c, color: colors[i % colors.length] }));
      safeSync('classes', updated);
      return updated;
    });
  };

  const updateUser = (id, updates) => {
    const cleanUpdates = { ...updates };
    const prevUser = users.find(u => u.id === id);
    const passwordChanged = !!cleanUpdates.password && (!prevUser || prevUser.password !== cleanUpdates.password);
    const payload = passwordChanged && prevUser && prevUser.id !== currentUser?.id
      ? { ...cleanUpdates, force_logout: true }
      : cleanUpdates;
    setUsers(prev => prev.map(u => u.id === id ? { ...sanitizeUser(u), ...sanitizeUser(payload) } : u));
    if (currentUser?.id === id) {
      setCurrentUser(prev => ({ ...prev, ...sanitizeUser(payload) }));
    }
    if (isOnline) {
      // Las contraseñas ya no se guardan en la tabla `users`: viven en Supabase Auth.
      if (cleanUpdates.password) {
        if (currentUser?.id === id) {
          changeOwnPassword(cleanUpdates.password)
            .catch(err => console.error('No se pudo cambiar la contraseña:', err.message));
        } else {
          staffRequest({ action: 'set-password', userId: id, password: cleanUpdates.password })
            .catch(err => console.error('No se pudo cambiar la contraseña:', err.message));
        }
      }
      const prepared = prepareForSupabase({ id, ...cleanUpdates }, 'users');
      delete prepared.id;
      delete prepared.password;
      supabase.from('users').update(prepared).eq('id', id)
        .then(({ error }) => {
          if (error) console.error('Supabase error updating user:', JSON.stringify(error));
        })
        .catch(err => console.error('Error updating user:', err));
      sendBroadcast('users', 'INSERT', sanitizeUser({ id, ...cleanUpdates }));
    }
  };

  const deleteUser = async (id) => {
    if (users.length <= 1) return false;
    
    setUsers(prev => prev.filter(u => u.id !== id));
    setSchedule(prev => prev.filter(s => s.userId !== id));
    setInstrumentEvaluations(prev => prev.filter(e => e.userId !== id));
    setInstruments(prev => prev.filter(i => i.userId !== id));
    setPlanningDocuments(prev => prev.filter(d => d.uploadedById !== id));
    setLearningSessions(prev => prev.filter(l => l.uploadedById !== id));
    
    if (currentUser?.id === id) setCurrentUser(null);

    if (isOnline) {
      // Borra también la cuenta de acceso (Supabase Auth) y la fila de `users`.
      try {
        await staffRequest({ action: 'delete', userId: id });
      } catch (err) {
        console.error('No se pudo borrar la cuenta de acceso:', err.message);
      }
      deleteFromSupabase('users', id);
    }
    
    if (isOnline) {
      try {
        await supabase.from('schedule').delete().eq('user_id', id);
        await supabase.from('instruments').delete().eq('user_id', id);
        await supabase.from('instrument_evaluations').delete().eq('user_id', id);
        await supabase.from('planning_documents').delete().eq('uploaded_by_id', id);
        await supabase.from('learning_sessions').delete().eq('uploaded_by_id', id);
      } catch (err) {
        console.error('Error deleting user related data from Supabase:', err);
      }
    }
    
    return true;
  };

  // Cierra las sesiones de otro usuario desde el servidor. `block` además le
  // impide volver a entrar mientras no se reactive.
  const expelUser = async (id, block = true) => {
    if (id === currentUser?.id) return false;
    if (!isOnline) return false;
    setUsers(prev => prev.map(u => u.id === id ? { ...u, force_logout: true } : u));
    try {
      await staffRequest({ action: 'expel', userId: id, block });
      sendBroadcast('users', 'INSERT', sanitizeUser({ id, force_logout: true }));
      return true;
    } catch (err) {
      console.error('No se pudo expulsar al usuario:', err.message);
      return false;
    }
  };

  const unbanUser = async (id) => {
    if (!isOnline) return false;
    try {
      await staffRequest({ action: 'unban', userId: id });
      setUsers(prev => prev.map(u => u.id === id ? { ...u, force_logout: false } : u));
      sendBroadcast('users', 'INSERT', sanitizeUser({ id, force_logout: false }));
      return true;
    } catch (err) {
      console.error('No se pudo reactivar el acceso:', err.message);
      return false;
    }
  };

  // Cierra la sesion del personal cuando el administrador lo expulsa, le
  // bloquea el acceso o borra la cuenta. Antes solo se notaba al recargar.
  const closeStaffSession = useCallback(async (reason) => {
    setCurrentUser(null);
    try {
      localStorage.removeItem('edu_current_user_session');
      sessionStorage.removeItem('edu_current_user_session');
    } catch (err) { console.warn('session clear warning:', err.message); }
    try { await signOutNow(); } catch (err) { console.warn('signOut warning:', err.message); }
    if (reason) {
      const toast = toastRef.current;
      if (toast) toast(`Tu sesion fue cerrada: ${reason}. Hasta pronto.`, 'warning', 8000);
      console.warn('Sesion cerrada por el administrador:', reason);
    }
  }, []);

  useEffect(() => {
    if (!currentUser?.id || !isOnline) return;
    const check = async () => {
      try {
        const { data, error } = await supabase
          .from('users')
          .select('id, force_logout')
          .eq('id', currentUser.id)
          .maybeSingle();
        if (error) return; // sin red o sin permiso: se reintenta en el proximo ciclo
        if (!data) {
          await closeStaffSession('la cuenta fue eliminada');
        } else if (data.force_logout) {
          await closeStaffSession('el administrador cerro tu sesion');
        }
      } catch (err) { /* seguir intentando */ }
    };
    check();
    const interval = setInterval(check, 60000);
    return () => clearInterval(interval);
  }, [currentUser?.id, isOnline, closeStaffSession]);

  const register = async (name, username, password, role = 'teacher') => {
    if (users.find(u => String(u.username).toLowerCase() === String(username).toLowerCase())) return false;
    if (!isOnline) return false;

    try {
      // El servidor crea la cuenta de acceso y la fila en `users`.
      const { user } = await staffRequest({ action: 'create', name, username, password, role });
      const newUser = { ...user, assignments: user.assignments || [] };
      setUsers(prev => [...prev, sanitizeUser(newUser)]);
      sendBroadcast('users', 'INSERT', sanitizeUser(newUser));
      return newUser;
    } catch (err) {
      console.error('Error registering user:', err.message);
      return false;
    }
  };

  const saveAttendanceDate = (date, records = {}, level = LEVELS.CLASE) => {
    setAttendance(prev => {
      const existing = prev.find(a => a.date === date);
      const stamped = {};
      let hasValues = false;
      for (const [studentId, value] of Object.entries(records)) {
        const cur = existing?.records?.[studentId];
        if (value && typeof value === 'object' && !Array.isArray(value) && (value.llega || value.clase)) {
          stamped[studentId] = value;
          hasValues = true;
          continue;
        }
        const s = value == null ? null : String(value);
        if (!s && !cur) continue;
        const base = cur && typeof cur === 'object' && !Array.isArray(cur) ? cur : {};
        const mark = s ? { s, u: currentUser?.id || '', n: currentUser?.name || '' } : null;
        stamped[studentId] = { ...base, [level]: mark };
        hasValues = true;
      }
      if (!hasValues && !existing) return prev;
      if (existing) {
        const recordsMap = existing.records ? { ...existing.records, ...stamped } : stamped;
        const updated = prev.map(a => a.date === date ? { ...a, records: recordsMap } : a);
        persistAttendanceRow(updated.find(a => a.date === date));
        return updated;
      }
      const newRecord = { id: generateId(), date, records: stamped };
      persistAttendanceRow(newRecord);
      return [...prev, newRecord];
    });
  };

  const setAttendanceForStudent = (date, studentId, patch) => {
    setAttendance(prev => {
      const existing = prev.find(a => a.date === date);
      if (existing) {
        const cur = existing.records?.[studentId];
        const base = cur && typeof cur === 'object' && !Array.isArray(cur) ? cur : {};
        const next = { ...base, ...patch };
        const records = { ...existing.records, [studentId]: next };
        const updated = prev.map(a => a.date === date ? { ...a, records } : a);
        persistAttendanceRow(updated.find(a => a.date === date));
        return updated;
      }
      const newRecord = { id: generateId(), date, records: { [studentId]: { ...patch } } };
      persistAttendanceRow(newRecord);
      return [...prev, newRecord];
    });
  };

  const saveAttendanceNote = (date, studentId, note) => {
    const trimmed = (note || '').trim();
    const record = attendance.find(a => a.date === date);
    const cur = record?.records?.[studentId];
    if (!cur && !trimmed) return;
    setAttendanceForStudent(date, studentId, { o: trimmed });
  };

  const deleteAttendanceDate = (date) => {
    setAttendance(prev => {
      const record = prev.find(a => a.date === date);
      if (record?.id) deleteFromSupabase('attendance', record.id);
      return prev.filter(a => a.date !== date);
    });
  };

  const gradeKey = (studentId, subject, competencyId, period) => {
    const raw = `${studentId}|${subject}|${competencyId}|${period}`;
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'g-' + (h >>> 0).toString(36);
  };

  const saveGrade = (studentId, subject, competencyId, period, score, conclusion) => {
    setGrades(prev => {
      const existing = prev.find(g =>
        g.studentId === studentId && g.subject === subject && g.competencyId === competencyId && g.period === period
      );
      const id = existing?.id || gradeKey(studentId, subject, competencyId, period);
      if (existing) {
        const updated = { ...existing, id, score, conclusion };
        safeSync('grades', [updated]);
        return prev.map(g =>
          (g.studentId === studentId && g.subject === subject && g.competencyId === competencyId && g.period === period)
            ? updated
            : g
        );
      }
      const newGrade = { id, studentId, subject, competencyId, period, score, conclusion };
      safeSync('grades', [newGrade]);
      return [...prev, newGrade];
    });
  };

  const deleteGrade = (studentId, subject, competencyId, period) => {
    setGrades(prev => {
      const existing = prev.find(g =>
        g.studentId === studentId && g.subject === subject && g.competencyId === competencyId && g.period === period
      );
      if (existing) {
        deleteFromSupabase('grades', existing.id);
        return prev.filter(g => g.id !== existing.id);
      }
      return prev;
    });
  };

  const calculateQualitativeGrade = (score, max = 20) => {
    const percentage = (score / max) * 100;
    if (percentage >= 90) return 'AD';
    if (percentage >= 75) return 'A';
    if (percentage >= 60) return 'B';
    return 'C';
  };

  const addInstrument = async (instrument) => {
    const newInstrument = { ...instrument, id: generateId(), userId: instrument.userId };
    setInstruments(prev => [...prev, newInstrument]);
    try {
      await safeSync('instruments', [newInstrument]);
    } catch (err) {
      console.error('Error syncing instrument to Supabase:', err);
    }
    return newInstrument;
  };

  const updateInstrument = async (id, updates) => {
    setInstruments(prev => prev.map(i => i.id === id ? { ...i, ...updates } : i));
    try {
      await safeSync('instruments', [{ id, ...updates }]);
    } catch (err) {
      console.error('Error syncing instrument update to Supabase:', err);
    }
  };

  const deleteInstrument = (id) => {
    setInstruments(prev => prev.filter(i => i.id !== id));
    deleteFromSupabase('instruments', id);
  };

  const saveQuickGrade = async ({ studentId, studentName, subjectId, subjectName, competencyId, period, classId, score, activityName, date, note }) => {
    const qualitative = score;
    const newEval = {
      id: generateId(),
      instrumentId: 'quick',
      studentId, studentName, subjectId, subjectName,
      competencyId: competencyId || '__all__',
      period, classId,
      score: null, maxPossible: 20, qualitative,
      activityName, instrumentType: 'quick',
      userId: currentUser?.id,
      date: date || new Date().toISOString().split('T')[0],
      scores: note ? { __note__: note } : {},
      criteria: [],
      createdAt: new Date().toISOString()
    };
    setInstrumentEvaluations(prev => {
      const exists = prev.find(e => e.id === newEval.id);
      if (exists) {
        return prev.map(e => e.id === newEval.id ? { ...e, ...newEval } : e);
      }
      return [...prev, newEval];
    });
    if (isOnline) {
      const supabaseRow = {
        id: newEval.id, instrument_id: 'quick',
        student_id: studentId, student_name: studentName,
        user_id: currentUser?.id || null,
        subject_id: subjectId, subject_name: subjectName,
        competency_id: newEval.competencyId,
        period, class_id: classId, score: null, max_possible: 20,
        qualitative, activity_name: activityName,
        instrument_type: 'quick',
        date: newEval.date, scores: newEval.scores, criteria: [],
        created_at: newEval.createdAt
      };
      // Si falla la red, la nota queda en la cola y se reintenta sola.
      await safeSync('instrument_evaluations', [supabaseRow]);
    }
    return newEval;
  };

  const deleteInstrumentEvaluation = (id) => {
    setInstrumentEvaluations(prev => prev.filter(e => e.id !== id));
    deleteFromSupabase('instrument_evaluations', id);
  };

  const saveInstrumentEvaluation = async (evaluation) => {
    const newEvaluation = { ...evaluation, id: evaluation.id || generateId(), createdAt: new Date().toISOString() };
    const previous = evaluation.id ? instrumentEvaluations.find(e => e.id === evaluation.id) : null;
    console.log('Saving evaluation locally:', newEvaluation.id, '| isOnline:', isOnline);
    setInstrumentEvaluations(prev => {
      const exists = prev.find(e => e.id === newEvaluation.id);
      if (exists) {
        return prev.map(e => e.id === newEvaluation.id ? { ...e, ...newEvaluation } : e);
      }
      return [...prev, newEvaluation];
    });

    if (!isOnline) return;

    const supabaseData = {
      id: newEvaluation.id,
      instrument_id: newEvaluation.instrumentId,
      student_id: newEvaluation.studentId,
      user_id: currentUser?.id || null,
      competency_id: newEvaluation.competencyId,
      subject_id: newEvaluation.subjectId,
      class_id: newEvaluation.classId,
      score: newEvaluation.score,
      max_possible: newEvaluation.maxPossible,
      qualitative: newEvaluation.qualitative,
      period: newEvaluation.period,
      activity_name: newEvaluation.activityName,
      instrument_type: newEvaluation.instrumentType,
      scores: typeof newEvaluation.scores === 'object' ? JSON.stringify(newEvaluation.scores) : newEvaluation.scores,
      criteria: typeof newEvaluation.criteria === 'object' ? JSON.stringify(newEvaluation.criteria) : newEvaluation.criteria,
      date: newEvaluation.date || new Date().toISOString().split('T')[0]
    };

    // Fila existente con versión conocida: se guarda por parche y, si otro
    // docente ya guardó, se mezcla en vez de pisarlo (RPC 003).
    if (previous && previous.updated_at) {
      const patch = buildEvaluationPatch(previous, newEvaluation);
      if (hasPatchContent(patch)) {
        let attemptPatch = patch;
        let expected = previous.updated_at;
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            const { data, error } = await supabase.rpc('merge_instrument_evaluation', {
              p_id: newEvaluation.id,
              p_patch: attemptPatch,
              p_expected_updated_at: expected
            });
            if (error) {
              // Función no instalada o rota (tipos/versión): se usa el camino
              // de siempre en vez de dejar la nota esperando en la cola.
              if (['PGRST202', '42883', '42804'].includes(error.code)) break;
              throw error;
            }
            const status = data && data.status;
            if (status === 'applied') {
              const row = normalizeEvaluationRow(data.row);
              setInstrumentEvaluations(prev => prev.map(e => e.id === row.id ? { ...e, ...row } : e));
              clearPendingWrite('instrument_evaluations', [newEvaluation.id]);
              markSynced('instrument_evaluations', [newEvaluation.id]);
              sendBroadcast('instrument_evaluations', 'UPDATE', row);
              return;
            }
            if (status === 'missing') break;
            if (status === 'denied') {
              // La fila existe pero este rol no puede actualizarla: se deja
              // que el upsert de abajo lo intente y, si tampoco puede, la
              // nota queda en la cola (nunca se pierde en silencio).
              break;
            }
            if (status === 'conflict') {
              const serverRow = normalizeEvaluationRow(data.row || {});
              attemptPatch = {
                ...attemptPatch,
                scores: mergeEvaluationScores(serverRow.scores, attemptPatch.scores)
              };
              expected = (data.row && data.row.updated_at) || serverRow.updated_at;
              if (attempt === 2) {
                // Choque sostenido: se guarda lo mezclado en la cola, sin perder nada.
                const queued = {
                  ...(data.row || {}),
                  ...attemptPatch,
                  scores: JSON.stringify(attemptPatch.scores || {})
                };
                // No se reescribe `updated_at`: dejar una version vieja
                // rompe el control de version de los siguientes guardados.
                delete queued.updated_at;
                addPendingWrite('instrument_evaluations', [queued]);
                setSyncStatus('error');
                try {
                  toastRef.current?.('Otro usuario está editando esta evaluación. Tus cambios quedaron guardados en este equipo y se reintentarán.', 'error', 8000);
                } catch {}
                return;
              }
              continue;
            }
            break;
          }
        } catch (err) {
          console.error('Error guardando evaluación (merge):', err?.message || err);
          addPendingWrite('instrument_evaluations', [supabaseData]);
          setSyncStatus('error');
          notifySaveError('instrument_evaluations');
          return;
        }
      }
    }

    try {
      const { error } = await supabase.from('instrument_evaluations').upsert(supabaseData, { onConflict: 'id' });
      if (error) {
        console.error('Error saving evaluation to Supabase:', error, error.details);
        // No se pierde: queda en la cola con el mismo formato que usa Supabase.
        addPendingWrite('instrument_evaluations', [supabaseData]);
        setSyncStatus('error');
        notifySaveError('instrument_evaluations');
      } else {
        clearPendingWrite('instrument_evaluations', [newEvaluation.id]);
        markSynced('instrument_evaluations', [newEvaluation.id]);
        sendBroadcast('instrument_evaluations', 'INSERT', newEvaluation);
      }
    } catch (err) {
      console.error('Supabase sync error:', err);
      addPendingWrite('instrument_evaluations', [supabaseData]);
      setSyncStatus('error');
      notifySaveError('instrument_evaluations');
    }
  };

  const saveScheduleItem = async (item) => {
    let classColor = '#10b981';
    if (item.classId === '__ATENCION__') {
      classColor = '#6366f1';
    } else if (item.classId === '__TRABAJO__') {
      classColor = '#8b5cf6';
    } else if (item.classId) {
      const targetClass = classes.find(c => c.id === item.classId);
      if (targetClass?.color) {
        classColor = targetClass.color;
      } else {
        try {
          const { data: classData } = await supabase.from('classes').select('color').eq('id', item.classId).single();
          if (classData?.color) classColor = classData.color;
        } catch (e) {}
      }
    }
    const newItem = { ...item, id: item.id || generateId(), color: classColor };
    setSchedule(prev => {
      if (prev.find(s => s.id === newItem.id)) {
        return prev.map(s => s.id === newItem.id ? newItem : s);
      }
      return [...prev, newItem];
    });
    if (isOnline) {
      const supabaseItem = {
        id: newItem.id,
        user_id: newItem.userId,
        class_id: newItem.classId,
        subject_id: newItem.subjectId,
        day: newItem.day,
        time: newItem.time,
        color: newItem.color
      };
      await supabase.from('schedule').upsert(supabaseItem, { onConflict: 'id' });
      sendBroadcast('schedule', 'INSERT', newItem);
    }
    return newItem;
  };

  const deleteScheduleItem = (id) => {
    setSchedule(prev => prev.filter(s => s.id !== id));
    deleteFromSupabase('schedule', id);
  };

  const recordParentLogin = (dni) => {
    const nd = normalizeDni(dni);
    const parentName = students.find(s => normalizeDni(s.guardianDni) === nd || normalizeDni(s.guardian_dni) === nd)?.guardianName || `Padre (DNI: ${dni})`;
    const entry = {
      id: generateId(),
      userId: dni,
      userName: parentName,
      username: dni,
      role: 'parent',
      loginAt: new Date().toISOString(),
      logoutAt: null,
      duration: null
    };
    const entryForSupabase = {
      id: entry.id,
      user_id: entry.userId,
      user_name: entry.userName,
      username: entry.username,
      role: entry.role,
      login_at: entry.loginAt,
      logout_at: entry.logoutAt
    };
    setLoginHistory(prev => [entry, ...prev]);
    bestEffortSync('login_history', [entryForSupabase]);
    sessionStorage.setItem('edu_current_login_entry', entry.id);
  };

  const updatePeriodDates = (periodId, dates) => {
    setPeriodDates(prev => {
      const updated = { ...prev, [periodId]: dates };
      // El id lleva el ciclo adelante para no pisar los bimestres de otro ciclo.
      const rowId = cicloActivoRef.current ? `${cicloActivoRef.current}:${periodId}` : periodId;
      safeSync('period_dates', [{ id: rowId, start_date: dates.start, end_date: dates.end }]);
      return updated;
    });
  };

  const saveDiagnosticEvaluation = (evaluation) => {
    const newEvaluation = { ...evaluation, id: generateId(), createdAt: new Date().toISOString() };
    setDiagnosticEvaluations(prev => [...prev, newEvaluation]);
    safeSync('diagnostic_evaluations', [newEvaluation]);
    return newEvaluation;
  };

  const getDiagnosticEvaluation = (studentId, subjectId) => {
    return diagnosticEvaluations.find(e => e.studentId === studentId && e.subjectId === subjectId);
  };

  const deleteDiagnosticEvaluation = (id) => {
    setDiagnosticEvaluations(prev => prev.filter(e => e.id !== id));
    deleteFromSupabase('diagnostic_evaluations', id);
  };

  const addPlanningDocument = async (doc) => {
    const newDoc = { ...doc, id: generateId(), uploadedAt: new Date().toISOString(), uploadedBy: currentUser?.name || 'Usuario', uploadedById: currentUser?.id };
    setPlanningDocuments(prev => [...prev, newDoc]);
    
    const adminUsers = users.filter(u => u.role === 'admin' || u.username === 'admin');
    adminUsers.forEach(admin => {
      if (admin.id !== currentUser?.id) {
        addNotification(
          'Nuevo documento de planificación',
          `${currentUser?.name || 'Un docente'} subió: ${newDoc.title}`,
          'planning'
        );
      }
    });

    if (isOnline) {
      try {
        const storagePath = newDoc.fileData ? await uploadDocFile('planning_documents', newDoc.id, newDoc.fileData) : null;
        const supabaseDoc = {
          id: newDoc.id,
          title: newDoc.title,
          description: newDoc.description,
          sections: newDoc.sections || [],
          subject_id: newDoc.subjectId,
          period: newDoc.period,
          grade_level: newDoc.gradeLevel,
          storage_path: storagePath,
          file_data: storagePath ? null : newDoc.fileData,
          file_name: newDoc.fileName,
          uploaded_by: newDoc.uploadedBy,
          uploaded_at: newDoc.uploadedAt
        };
        await safeSync('planning_documents', [supabaseDoc]);
      } catch (err) {
        console.error('Error syncing planning doc to Supabase:', err);
      }
    }
  };

  const deletePlanningDocument = (id) => {
    setPlanningDocuments(prev => prev.filter(d => d.id !== id));
    deleteDocFileFromTable('planning_documents', id);
  };

  const updatePlanningFileData = async (table, id, fileData) => {
    if (table === 'learning_sessions') {
      setLearningSessions(prev => prev.map(d => d.id === id ? { ...d, fileData } : d));
    } else {
      setPlanningDocuments(prev => prev.map(d => d.id === id ? { ...d, fileData } : d));
    }
    try {
      if (!isOnline) return;
      const storagePath = await uploadDocFile(table, id, fileData);
      await safeSync(table, [{
        id,
        storage_path: storagePath,
        file_data: storagePath ? null : fileData
      }]);
    } catch (err) {
      console.error('Error updating planning file data:', err);
    }
  };

  const deleteDocFileFromTable = async (table, id) => {
    if (isOnline) {
      try {
        const { data } = await supabase.from(table).select('storage_path').eq('id', id).single();
        if (data?.storage_path) {
          await deleteDocFile(data.storage_path);
        }
      } catch (e) {
        console.warn('Error reading storage path for delete:', e);
      }
    }
    deleteFromSupabase(table, id);
  };

  const addLearningSession = async (session) => {
    const newSession = { ...session, id: generateId(), createdAt: new Date().toISOString(), uploadedBy: currentUser?.name || 'Admin', uploadedById: currentUser?.id };
    setLearningSessions(prev => [...prev, newSession]);
    
    if (isOnline) {
      try {
        const storagePath = newSession.fileData ? await uploadDocFile('learning_sessions', newSession.id, newSession.fileData) : null;
        const supabaseSession = {
          id: newSession.id,
          title: newSession.title,
          description: newSession.description,
          sections: newSession.sections || [],
          subject_id: newSession.subjectId,
          period: newSession.period,
          grade_level: newSession.gradeLevel,
          storage_path: storagePath,
          file_data: storagePath ? null : newSession.fileData,
          file_name: newSession.fileName,
          uploaded_by: newSession.uploadedBy,
          uploaded_at: newSession.uploadedAt
        };
        await safeSync('learning_sessions', [supabaseSession]);
      } catch (err) {
        console.error('Error syncing learning session to Supabase:', err);
      }
    }
  };

  const deleteLearningSession = (id) => {
    setLearningSessions(prev => prev.filter(d => d.id !== id));
    deleteDocFileFromTable('learning_sessions', id);
  };

  const cleanupOrphanedData = async () => {
    const removed = { schedule: 0, instruments: 0, evaluations: 0, documents: 0, sessions: 0 };
    
    if (!isOnline) {
      alert('Sin conexión a internet');
      return removed;
    }
    
    try {
      const { data: allUsers } = await supabase.from('users').select('id');
      const validUserIds = allUsers?.map(u => u.id) || [];
      
      if (validUserIds.length === 0) {
        alert('No hay usuarios en la base de datos');
        return removed;
      }
      
      const currentSchedules = schedule.filter(s => validUserIds.includes(s.userId));
      const orphanedScheduleIds = schedule.filter(s => !validUserIds.includes(s.userId)).map(s => s.id);
      setSchedule(currentSchedules);
      removed.schedule = orphanedScheduleIds.length;
      
      if (orphanedScheduleIds.length > 0) {
        await Promise.all(
          orphanedScheduleIds.map(id => supabase.from('schedule').delete().eq('id', id))
        );
      }
      
      const validInstruments = instruments.filter(i => {
        const isValid = i.userId ? validUserIds.includes(i.userId) : true;
        if (!isValid) removed.instruments++;
        return isValid;
      });
      setInstruments(validInstruments);
      
      const validEvaluations = instrumentEvaluations.filter(e => {
        const isValid = e.userId ? validUserIds.includes(e.userId) : true;
        if (!isValid) removed.evaluations++;
        return isValid;
      });
      setInstrumentEvaluations(validEvaluations);
      
      const { data: allDocs } = await supabase.from('planning_documents').select('uploaded_by');
      const validDocIds = allDocs?.map(d => d.uploaded_by).filter(Boolean) || [];
      const validDocs = planningDocuments.filter(d => {
        const isValid = d.uploadedById ? validDocIds.includes(d.uploadedById) : true;
        if (!isValid) removed.documents++;
        return isValid;
      });
      setPlanningDocuments(validDocs);
      
      const { data: allSessions } = await supabase.from('learning_sessions').select('uploaded_by');
      const validSessionIds = allSessions?.map(l => l.uploaded_by).filter(Boolean) || [];
      const validSessions = learningSessions.filter(l => {
        const isValid = l.uploadedById ? validSessionIds.includes(l.uploadedById) : true;
        if (!isValid) removed.sessions++;
        return isValid;
      });
      setLearningSessions(validSessions);
      
    } catch (err) {
      console.error('Error in cleanupOrphanedData:', err);
    }
    
    return removed;
  };

  const syncToSupabaseManual = useCallback(async () => {
    if (!isOnline) return;
    // No se sube la tabla users en la sincronización manual: el estado local
    // está saneado sin password por seguridad, mientras la BD exige password
    // NOT NULL. Altas/cambios/bajas de usuarios usan register/updateUser/deleteUser.
    const tables = [
      { name: 'students', data: students },
      { name: 'subjects', data: subjects },
      { name: 'classes', data: classes },
      { name: 'grades', data: grades },
      { name: 'instruments', data: instruments },
      { name: 'instrument_evaluations', data: instrumentEvaluations },
      { name: 'schedule', data: schedule },
      { name: 'diagnostic_evaluations', data: diagnosticEvaluations },
      {
        name: 'period_dates',
        data: Object.entries(periodDates).map(([id, dates]) => ({
          id: cicloActivoRef.current ? `${cicloActivoRef.current}:${id}` : id,
          start_date: dates.start,
          end_date: dates.end
        }))
      },
      { name: 'planning_documents', data: planningDocuments },
      { name: 'login_history', data: loginHistory },
      { name: 'events', data: events },
      { name: 'behavior', data: behavior },
    ];
    const promises = tables.map(t => syncToSupabase(t.name, t.data, true)
      .then(() => ({ table: t.name, status: 'ok' }))
      .catch(err => ({ table: t.name, status: 'error', error: err.message })));
    for (const row of attendance) {
      promises.push(persistAttendanceRow(row)
        .then((ok) => ({ table: 'attendance', status: ok ? 'ok' : 'error', error: ok ? undefined : 'no se pudo guardar' })));
    }
    const results = await Promise.allSettled(promises);
    const errors = results.map(r => r.value).filter(v => v?.status === 'error');
    if (errors.length > 0) {
      errors.forEach(e => console.error(`Error sync ${e.table}:`, e.error));
      const rlsHint = errors.some(e => String(e.error || '').includes('row-level security'))
        ? '\n\n(Sugerencia: revisá tu rol en Usuarios. Un docente no puede borrar alumnos ni crear grados; el auxiliar no puede tocar notas.)'
        : '';
      alert(`Error en:\n${errors.map(e => `- ${e.table}: ${e.error}`).join('\n')}${rlsHint}`);
    } else {
      // Todo subio: la cola de cambios pendientes ya esta reflejada en la base.
      pendingWritesRef.current = {};
      persistPending();
      if (Object.keys(getPendingDeletes()).length > 0) await retryPendingWrites();
      alert(`✓ Todos los datos sincronizados (${tables.length + 1} tablas)`);
    }
  }, [isOnline, students, subjects, classes, grades, instruments, instrumentEvaluations, schedule, diagnosticEvaluations, periodDates, events, loginHistory, planningDocuments, behavior, attendance, syncToSupabase, persistAttendanceRow]);

  const clearAllGrades = () => {
    setGrades([]);
    localStorage.removeItem('edu_grades');
  };

  const clearAllAttendance = () => {
    setAttendance([]);
    localStorage.removeItem('edu_attendance');
  };

  const clearAllStudents = () => {
    setStudents([]);
    setGrades([]);
    setAttendance([]);
    localStorage.removeItem('edu_students');
    localStorage.removeItem('edu_grades');
    localStorage.removeItem('edu_attendance');
  };

  const clearAllInstruments = async () => {
    setInstruments([]);
    setInstrumentEvaluations([]);
    localStorage.removeItem('edu_instruments');
    localStorage.removeItem('edu_instrument_evaluations');
    if (isOnline) {
      const { error: instError } = await supabase.from('instruments').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      const { error: evalError } = await supabase.from('instrument_evaluations').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      if (instError || evalError) console.error('Error clearing from Supabase:', instError, evalError);
    }
  };

  const clearAllData = () => {
    setStudents([]);
    setGrades([]);
    setAttendance([]);
    setClasses(DEFAULT_CLASSES);
    setSubjects(DEFAULT_SUBJECTS);
    setUsers([]);
    setSchedule([]);
    setInstrumentEvaluations([]);
    setInstruments([]);
    setDiagnosticEvaluations([]);
    setPlanningDocuments([]);
    setLearningSessions([]);
    localStorage.clear();
  };

  const trimLoginHistory = useCallback(async () => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 90);
    const cutoffISO = cutoff.toISOString();
    setLoginHistory(prev => {
      const trimmed = prev.filter(e => e.loginAt && new Date(e.loginAt) >= cutoff);
      if (trimmed.length !== prev.length) {
        localStorage.setItem('edu_login_history', JSON.stringify(trimmed));
        if (isOnline) {
          supabase.from('login_history').delete().lt('login_at', cutoffISO)
            .then(({ error }) => { if (error) console.error('Error trimming login_history:', error); });
        }
      }
      return trimmed;
    });
  }, [isOnline]);

  const addEvent = async (event) => {
    const newEvent = { ...event, id: generateId(), created_at: new Date().toISOString() };
    setEvents(prev => [...prev, newEvent]);
    try {
      await safeSync('events', [newEvent]);
    } catch (err) {
      console.error('Error syncing event to Supabase:', err);
    }
    if (currentUser?.role === 'admin' || currentUser?.username === 'admin') {
      const dateStr = new Date(event.date + 'T00:00:00').toLocaleDateString('es-PE', { day: 'numeric', month: 'long' });
      addNotification('Nuevo evento', `${event.title} - ${dateStr}`, 'event_created');
      fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '📅 Nuevo evento', message: `${event.title} - ${dateStr}`, url: '/calendar' })
      }).catch(() => {});
    }
    return newEvent;
  };

  const updateEvent = async (id, updates) => {
    setEvents(prev => prev.map(e => e.id === id ? { ...e, ...updates } : e));
    try {
      await safeSync('events', [{ id, ...updates }]);
    } catch (err) {
      console.error('Error syncing event update to Supabase:', err);
    }
  };

  const deleteEvent = async (id) => {
    setEvents(prev => prev.filter(e => e.id !== id));
    deleteFromSupabase('events', id);
  };

  const seedEvents = async (eventsToSeed) => {
    const newEvents = eventsToSeed.map(ev => ({ ...ev, id: generateId(), created_at: new Date().toISOString() }));
    setEvents(prev => {
      const existingTitles = new Set(prev.map(e => e.title));
      const filtered = newEvents.filter(ev => !existingTitles.has(ev.title));
      return [...prev, ...filtered];
    });
    try {
      await safeSync('events', newEvents, true);
      sendBroadcast('events', 'INSERT', { _batch: newEvents });
    } catch (err) {
      console.error('Error seeding events:', err);
    }
  };

  const removeDuplicateEvents = async () => {
    const seen = new Map();
    const duplicates = [];
    events.forEach(ev => {
      const key = `${ev.date}|${(ev.title || '').trim().toLowerCase()}`;
      if (!seen.has(key)) {
        seen.set(key, ev.id);
      } else {
        duplicates.push(ev);
      }
    });
    if (duplicates.length === 0) return 0;
    setEvents(prev => prev.filter(ev => !duplicates.some(d => d.id === ev.id)));
    await Promise.all(duplicates.map(d => deleteFromSupabase('events', d.id)));
    return duplicates.length;
  };

  const markNotificationRead = (notificationId) => {
    if (!currentUser) return;
    const target = notifications.find(n => n.id === notificationId && !(n.readBy || []).includes(currentUser.id));
    if (!target) return;
    const updated = { ...target, readBy: [...target.readBy, currentUser.id] };
    setNotifications(prev => prev.map(n => n.id === notificationId ? updated : n));
    sendBroadcast('notifications', 'UPDATE', updated);
  };

  const deleteNotification = (notificationId) => {
    setNotifications(prev => prev.filter(n => n.id !== notificationId));
    sendBroadcast('notifications', 'DELETE', { id: notificationId });
  };

  const addBehaviorRecord = (record) => {
    const newRecord = {
      ...record,
      id: generateId(),
      createdAt: new Date().toISOString()
    };
    setBehavior(prev => [...prev, newRecord]);
    safeSync('behavior', [newRecord]);
    return newRecord;
  };

  const deleteBehaviorRecord = (id) => {
    setBehavior(prev => prev.filter(r => r.id !== id));
    deleteFromSupabase('behavior', id);
  };

  const getPlanningFileData = async (table, id) => {
    const { data, error } = await supabase.from(table).select('file_data, storage_path').eq('id', id).single();
    if (error) throw error;
    if (data?.storage_path) {
      return getDocFile(data.storage_path, data?.file_data || null);
    }
    return data?.file_data || null;
  };

  const addNotification = (title, message, type = 'chat_message') => {
    const notification = {
      id: generateId(),
      type,
      title,
      message,
      createdAt: new Date().toISOString(),
      readBy: []
    };
    setNotifications(prev => [notification, ...prev]);
    sendBroadcast('notifications', 'INSERT', notification);
    return notification;
  };

  const autoBackup = () => {
    const backupData = {
      version: '1.0',
      exportDate: new Date().toISOString(),
      data: { users, students, attendance, grades, classes, subjects, instruments, instrumentEvaluations, schedule, diagnosticEvaluations }
    };
    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `respaldo_sistema_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const mergeData = (local, cloud) => {
    const map = new Map();
    local.forEach(item => map.set(item.id, item));
    cloud.forEach(item => map.set(item.id, item));
    return Array.from(map.values());
  };

  const isGuest = currentUser?.isGuest === true;

  useEffect(() => {
    setSupabaseReadOnly(isGuest);
  }, [isGuest]);

  // Id del usuario en curso: el canal de realtime se crea una sola vez
  // (depende de isOnline), asi que no puede depender de `currentUser`.
  const currentUserIdRef = useRef(null);
  useEffect(() => {
    currentUserIdRef.current = currentUser?.id || null;
  }, [currentUser]);

  const cerrarCiclo = useCallback(async ({ nombre, anio, colegio, colegioCorto, codigo, logoUrl, colorSidebar, colorAcento, codigoModular, nivel }) => {
    if (!(currentUser?.role === 'admin' || currentUser?.username === 'admin')) {
      throw new Error('Solo el administrador puede cerrar el ciclo.');
    }
    const activo = ciclos.find(c => c.estado === 'activo');
    if (!activo) throw new Error('No hay un ciclo activo.');
    if (!anio) throw new Error('Falta el año del ciclo nuevo.');
    const nuevoId = `ciclo-${anio}`;
    if (ciclos.some(c => c.id === nuevoId)) throw new Error(`El ciclo ${anio} ya existe.`);

    const { error: errCerrar } = await supabase
      .from('ciclos')
      .update({ estado: 'cerrado', updated_at: new Date().toISOString() })
      .eq('id', activo.id);
    if (errCerrar) throw errCerrar;

    const { error: errNuevo } = await supabase.from('ciclos').insert({
      id: nuevoId,
      nombre: nombre || `Ciclo ${anio}`,
      anio,
      colegio: colegio || activo.colegio,
      colegio_corto: colegioCorto || activo.colegio_corto,
      codigo: codigo || activo.codigo,
      logo_url: logoUrl || null,
      color_sidebar: colorSidebar || activo.color_sidebar || '#004d4d',
      color_acento: colorAcento || activo.color_acento || '#1a73e8',
      codigo_modular: codigoModular || null,
      nivel: nivel || activo.nivel || 'SECUNDARIA',
      estado: 'activo'
    });
    if (errNuevo) {
      // Deshacer para no dejar la app sin ciclo activo.
      await supabase.from('ciclos').update({ estado: 'activo' }).eq('id', activo.id);
      throw errNuevo;
    }

    try { localStorage.removeItem('edu_ciclo_vista'); } catch { /* sin storage */ }
    window.location.reload();
  }, [ciclos, currentUser]);

  // Edita nombre/código/colores/logo/plantillas de un ciclo ya creado,
  // para corregir la identidad sin SQL y sin cerrar/abrir de nuevo.
  const actualizarIdentidadCiclo = useCallback(async (cicloId, identidad = {}) => {
    if (!(currentUser?.role === 'admin' || currentUser?.username === 'admin')) {
      throw new Error('Solo el administrador puede editar la identidad del ciclo.');
    }
    if (!cicloId) throw new Error('Falta el ciclo a editar.');

    const payload = { updated_at: new Date().toISOString() };
    if (identidad.nombre !== undefined) payload.nombre = identidad.nombre;
    if (identidad.anio !== undefined) payload.anio = identidad.anio;
    if (identidad.colegio !== undefined) payload.colegio = identidad.colegio || null;
    if (identidad.colegioCorto !== undefined) payload.colegio_corto = identidad.colegioCorto || null;
    if (identidad.codigo !== undefined) payload.codigo = identidad.codigo || null;
    if (identidad.logoUrl !== undefined) payload.logo_url = identidad.logoUrl || null;
    if (identidad.colorSidebar !== undefined) payload.color_sidebar = identidad.colorSidebar || null;
    if (identidad.colorAcento !== undefined) payload.color_acento = identidad.colorAcento || null;
    if (identidad.codigoModular !== undefined) payload.codigo_modular = identidad.codigoModular || null;
    if (identidad.nivel !== undefined) payload.nivel = identidad.nivel || null;
    if (identidad.plantillaRegistroUrl !== undefined) payload.plantilla_registro_url = identidad.plantillaRegistroUrl || null;
    if (identidad.plantillaRegNotasUrl !== undefined) payload.plantilla_regnotas_url = identidad.plantillaRegNotasUrl || null;

    const { error } = await supabase.from('ciclos').update(payload).eq('id', cicloId);
    if (error) throw error;

    setCiclos(prev => prev.map(c => (c.id === cicloId ? { ...c, ...payload } : c)));
  }, [currentUser]);

  const baseValue = {
    isOnline, isLoading, syncStatus, pendingCount, retryPendingWrites,
    users, currentUser, login, logout, loginHistory,
    students, subjects, attendance, grades, classes,
    instruments, instrumentEvaluations, diagnosticEvaluations,
    addStudent, updateStudent, deleteStudent, importStudentsBulk, clearAllStudents,
    clearAllAttendance, clearAllGrades, clearAllInstruments, clearAllData,
    addSubject, deleteSubject, addCompetency, deleteCompetency,
    addClass, deleteClass, updateClassColor, reassignClassColors, updateUser, deleteUser, cleanupOrphanedData, register,
    expelUser, unbanUser,
    saveAttendanceDate, saveAttendanceNote, setAttendanceForStudent, deleteAttendanceDate, saveGrade, deleteGrade,
    calculateQualitativeGrade, addInstrument, updateInstrument, deleteInstrument, deleteInstrumentEvaluation, saveInstrumentEvaluation, saveQuickGrade,
    schedule, saveScheduleItem, deleteScheduleItem,
    periodDates, updatePeriodDates,
    saveDiagnosticEvaluation, getDiagnosticEvaluation, deleteDiagnosticEvaluation,
    planningDocuments, addPlanningDocument, updatePlanningFileData, deletePlanningDocument,
    learningSessions, addLearningSession, deleteLearningSession,
    events, addEvent, updateEvent, deleteEvent, seedEvents, removeDuplicateEvents,
    notifications, markNotificationRead, addNotification, deleteNotification,
    behavior, addBehaviorRecord, deleteBehaviorRecord, recordParentLogin,
    setUsers, setStudents, setAttendance, setGrades, setClasses, setSubjects,
    setInstruments, setInstrumentEvaluations, setSchedule, setDiagnosticEvaluations, setCurrentUser,
    autoBackup, syncToSupabaseManual, fetchFromSupabase, getPlanningFileData,
    isGuest,
    isAdmin: currentUser?.role === 'admin' || currentUser?.username === 'admin',
    isAssistant: currentUser?.role === 'assistant',
    // Ciclos
    ciclos, activeCiclo, activeCicloId, viewCiclo, viewCicloId: viewCicloIdState,
    setViewCicloId, cerrarCiclo, actualizarIdentidadCiclo, soloLectura, schoolBranding
  };


  const value = isGuest ? (() => {
    const noop = async () => { return undefined; };
    const blocked = {
      addStudent, updateStudent, deleteStudent, importStudentsBulk, clearAllStudents,
      clearAllAttendance, clearAllGrades, clearAllInstruments, clearAllData,
      addSubject, deleteSubject, addCompetency, deleteCompetency,
      addClass, deleteClass, updateClassColor, reassignClassColors, updateUser, deleteUser, cleanupOrphanedData, register,
    saveAttendanceDate, saveAttendanceNote, setAttendanceForStudent, deleteAttendanceDate, saveGrade, deleteGrade,
      addInstrument, updateInstrument, deleteInstrument, deleteInstrumentEvaluation, saveInstrumentEvaluation, saveQuickGrade,
      saveScheduleItem, deleteScheduleItem,
      updatePeriodDates,
      saveDiagnosticEvaluation, deleteDiagnosticEvaluation,
      addPlanningDocument, updatePlanningFileData, deletePlanningDocument,
      addLearningSession, deleteLearningSession,
      addEvent, updateEvent, deleteEvent, seedEvents, removeDuplicateEvents,
      addNotification, deleteNotification,
      addBehaviorRecord, deleteBehaviorRecord, recordParentLogin,
      setUsers, setStudents, setAttendance, setGrades, setClasses, setSubjects,
      setInstruments, setInstrumentEvaluations, setSchedule, setDiagnosticEvaluations, setCurrentUser,
      syncToSupabaseManual
    };
    for (const key of Object.keys(blocked)) baseValue[key] = noop;
    return baseValue;
  })() : baseValue;

  return (
    <StoreContext.Provider value={value}>
      {children}
    </StoreContext.Provider>
  );
};

export default StoreProvider;