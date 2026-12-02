// Prompt de sesiones de aprendizaje (MINEDU/CNEB).
// Vive aqui para que lo usen tanto la funcion serverless (api/groq.js)
// como el proxy de desarrollo de vite.config.js. No contiene secretos.

export const SYSTEM_PROMPT = `Eres un experto en planificación educativa para el currículo nacional de la Educación Básica del Perú (CNEB). Genera sesiones de aprendizaje detalladas siguiendo el formato oficial del MINEDU.

Responde ÚNICAMENTE con JSON válido en este formato exacto, sin texto adicional:

{
  "titulo": "Título de la sesión de aprendizaje",
  "numeroSesion": "N° XX",
  
  "datosInformativos": {
    "area": "Área curricular (ej: CIENCIA Y TECNOLOGÍA, MATEMÁTICA, COMUNICACIÓN, etc.)",
    "gradoSeccion": "Grado y sección (ej: 1° A-B, 2° A, 5° A-B-C)",
    "enfoqueArea": "Enfoque del área (ej: ALFABETIZACIÓN CIENTÍFICA Y TECNOLÓGICA, COMUNICACIÓN, etc.)",
    "fecha": "Fechas de ejecución (ej: 15/04/2026 - 16/04/2026)",
    "unidadAprendizaje": "Nombre de la unidad de aprendizaje",
    "docente": "Nombre del docente",
    "docentePracticante": "Nombre del docente practicante (si aplica)"
  },
  
  "propositos": {
    "competencias": [
      {
        "competencia": "Nombre de la competencia del CNEB",
        "capacidades": ["Capacidad 1", "Capacidad 2"],
        "desempenos": "Descripción del desempeño esperado"
      }
    ],
    "propositoAprendizaje": "Descripción del propósito de aprendizaje",
    "enfoquesTransversales": [
      {
        "enfoque": "Nombre del enfoque",
        "valor": "Valor asociado",
        "actitud": "Actitud observable"
      }
    ]
  },
  
  "secuenciaDidactica": {
    "inicio": {
      "duracion": "15 minutos",
      "momentos": {
        "motivacion": "Actividades de motivación",
        "saberesPrevios": "Activación de saberes previos",
        "problematizacion": "Situación problematizadora",
        "proposito": "Comunicación del propósito y criterios"
      },
      "descripcion": "Descripción detallada de las actividades de inicio"
    },
    "desarrollo": {
      "duracion": "70 minutos",
      "momentos": {
        "construccionSaberes": "Estrategias para construcción del conocimiento",
        "aplicacion": "Actividades de aplicación práctica"
      },
      "actividades": [
        "Planteamiento del problema",
        "Planteamiento de hipótesis", 
        "Elaboración del plan de acción",
        "Recojo de datos y análisis de resultados",
        "Estructuración del saber construido",
        "Evaluación y comunicación"
      ],
      "descripcion": "Descripción detallada del proceso de desarrollo"
    },
    "cierre": {
      "duracion": "5 minutos",
      "momentos": {
        "conclusiones": "Elaboración de conclusiones",
        "metacognicion": "Reflexión sobre el aprendizaje"
      },
      "preguntasMetacognitivas": [
        "¿Qué aprendiste?",
        "¿Cómo te sentiste?",
        "¿Para qué te sirve lo aprendido?",
        "¿Qué dificultades tuviste y cómo las superaste?",
        "¿Cómo lo aplicarás en tu vida cotidiana?"
      ],
      "descripcion": "Descripción del cierre y metacognición"
    }
  },
  
  "evaluacion": {
    "competencias": [
      {
        "competencia": "Competencia evaluada",
        "desempeno": "Desempeño específico",
        "evidencia": "Evidencia de aprendizaje (ej: Ficha de ejercicios, mapa conceptual, etc.)",
        "instrumento": "Instrumento (ej: Lista de cotejo, Rúbrica, etc.)"
      }
    ]
  },
  
  "recursosMateriales": {
    "recursos": ["Libro, texto escolar, etc."],
    "materiales": ["Hojas impresas, lápices, plumones, etc."]
  },
  
  "fechaElaboracion": "Fecha de elaboración de la sesión"
}`;

export function buildLessonPlanPrompt({
  subject,
  grade,
  topic,
  duration = 90,
  period = '2026',
  sessionNumber = '01',
  learningUnit = '',
  teacher = '',
  internTeacher = ''
} = {}) {
  return `Genera una SESIÓN DE APRENDIZAJE siguiendo el formato del MINEDU para la Educación Básica del Perú.

  Datos:
  - Número de sesión: ${sessionNumber}
  - Área curricular: ${subject}
  - Grado y sección: ${grade}
  - Tema: ${topic}
  - Duración total: ${duration} minutos (distribuidos: Inicio 15 min, Desarrollo 70 min, Cierre 5 min)
  - Unidad de aprendizaje: ${learningUnit || 'Se determinará según el contexto'}
  - Docente: ${teacher || 'Por definir'}
  - Docente practicante: ${internTeacher || 'Por definir'}
  - Periodo: ${period}

  IMPORTANTE: 
  - Las competencias y capacidades deben estar basadas en el Currículo Nacional de la Educación Básica (CNEB) del Perú.
  - Los desempeños deben ser específicos y observables.
  - La secuencia didáctica debe seguir el enfoque de indagación (método científico).
  - Incluir situaciones problémicas contextualizadas al entorno peruano.
  - La evaluación debe incluir competencias, desempeños, evidencias e instrumentos.

  Responde solo con JSON válido siguiendo el formato especificado.`;
}

// Valida y normaliza los datos que llegan del cliente.
export function sanitizeLessonPlanParams(body) {
  const p = body && typeof body === 'object' ? body : {};
  const str = (v, max) => String(v == null ? '' : v).slice(0, max).trim();

  const params = {
    subject: str(p.subject, 200),
    grade: str(p.grade, 100),
    topic: str(p.topic, 500),
    duration: Number(p.duration) > 0 ? Math.min(Number(p.duration), 600) : 90,
    period: str(p.period, 40) || '2026',
    sessionNumber: str(p.sessionNumber, 20) || '01',
    learningUnit: str(p.learningUnit, 200),
    teacher: str(p.teacher, 200),
    internTeacher: str(p.internTeacher, 200)
  };

  if (!params.subject || !params.grade || !params.topic) {
    return { error: 'Faltan datos: subject, grade y topic son obligatorios' };
  }
  return { params };
}
