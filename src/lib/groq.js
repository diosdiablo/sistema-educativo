// La llamada a Groq vive en el servidor (api/groq.js): la API key ya no
// viaja al navegador. El prompt tambien se arma alli.

export async function generateLessonPlan({
  subject,
  grade,
  topic,
  duration = 90,
  period = '2026',
  sessionNumber = '01',
  learningUnit = '',
  teacher = '',
  internTeacher = ''
}) {
  const response = await fetch('/api/groq', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject, grade, topic, duration, period,
      sessionNumber, learningUnit, teacher, internTeacher
    })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `Error API: ${response.status}`);
  }

  const content = data.content;
  if (!content) {
    throw new Error('Respuesta vacía de la API');
  }

  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('No se pudo parsear la respuesta como JSON');
  }

  return JSON.parse(jsonMatch[0]);
}

export function formatLessonPlanAsText(plan) {
  const d = plan.datosInformativos || {};
  const p = plan.propositos || {};
  const s = plan.secuenciaDidactica || {};
  const e = plan.evaluacion || {};
  const r = plan.recursosMateriales || {};

  let text = '';
  text += `SESIÓN DE APRENDIZAJE ${plan.numeroSesion || 'N° XX'}\n`;
  text += `${plan.titulo}\n`;
  text += `${'═'.repeat(60)}\n\n`;

  text += `I. DATOS INFORMATIVOS\n`;
  text += `${'─'.repeat(40)}\n`;
  text += `ÁREA\t\t${d.area || '-'}\n`;
  text += `GRADO Y SECCIÓN\t${d.gradoSeccion || '-'}\n`;
  text += `ENFOQUE DEL ÁREA\t${d.enfoqueArea || '-'}\n`;
  text += `FECHA\t\t${d.fecha || '-'}\n`;
  text += `UNIDAD DE APRENDIZAJE\t${d.unidadAprendizaje || '-'}\n`;
  text += `DOCENTE\t\t${d.docente || '-'}\n`;
  text += `DOCENTE PRACTICANTE\t${d.docentePracticante || '-'}\n\n`;

  text += `II. PROPÓSITOS DE APRENDIZAJE / APRENDIZAJES ESPERADOS\n`;
  text += `${'─'.repeat(40)}\n\n`;

  if (p.competencias && p.competencias.length > 0) {
    text += `COMPETENCIAS\t\t\t\t\tCAPACIDADES\t\t\t\tDESEMPEÑOS\n`;
    text += `${'─'.repeat(80)}\n`;
    p.competencias.forEach(comp => {
      text += `${comp.competencia || '-'}\n`;
      text += `\t\t\t\t\t${(comp.capacidades || []).join(', ')}\n`;
      text += `\t\t\t\t\t${comp.desempenos || '-'}\n\n`;
    });
  }

  text += `PROPÓSITO DE APRENDIZAJE\n${p.propositoAprendizaje || '-'}\n\n`;

  if (p.enfoquesTransversales && p.enfoquesTransversales.length > 0) {
    text += `ENFOQUES TRANSVERSALES\t\tVALORES\t\t\t\tACTITUDES\n`;
    text += `${'─'.repeat(60)}\n`;
    p.enfoquesTransversales.forEach(enf => {
      text += `${enf.enfoque || '-'}\t\t${enf.valor || '-'}\t\t${enf.actitud || '-'}\n`;
    });
    text += `\n`;
  }

  text += `III. PROCESOS PEDAGÓGICOS Y PROCESOS DIDÁCTICOS\n`;
  text += `${'─'.repeat(40)}\n\n`;

  text += `🚀 INICIO (${s.inicio?.duracion || '15 minutos'})\n`;
  text += `${'─'.repeat(30)}\n`;
  if (s.inicio?.momentos) {
    text += `MOTIVACIÓN:\n${s.inicio.momentos.motivacion || '-'}\n\n`;
    text += `SABERES PREVIOS:\n${s.inicio.momentos.saberesPrevios || '-'}\n\n`;
    text += `PROBLEMATIZACIÓN:\n${s.inicio.momentos.problematizacion || '-'}\n\n`;
    text += `PROPÓSITO:\n${s.inicio.momentos.proposito || '-'}\n\n`;
  }
  text += `${s.inicio?.descripcion || ''}\n\n`;

  text += `📖 DESARROLLO (${s.desarrollo?.duracion || '70 minutos'})\n`;
  text += `${'─'.repeat(30)}\n`;
  if (s.desarrollo?.momentos) {
    text += `CONSTRUCCIÓN DE SABERES:\n${s.desarrollo.momentos.construccionSaberes || '-'}\n\n`;
    text += `APLICACIÓN:\n${s.desarrollo.momentos.aplicacion || '-'}\n\n`;
  }
  if (s.desarrollo?.actividades && s.desarrollo.actividades.length > 0) {
    text += `ACTIVIDADES:\n`;
    s.desarrollo.actividades.forEach((act, i) => {
      text += `${i + 1}. ${act}\n`;
    });
    text += `\n`;
  }
  text += `${s.desarrollo?.descripcion || ''}\n\n`;

  text += `🔚 CIERRE (${s.cierre?.duracion || '5 minutos'})\n`;
  text += `${'─'.repeat(30)}\n`;
  if (s.cierre?.momentos) {
    text += `CONCLUSIONES:\n${s.cierre.momentos.conclusiones || '-'}\n\n`;
    text += `METACOGNICIÓN:\n${s.cierre.momentos.metacognicion || '-'}\n\n`;
  }
  if (s.cierre?.preguntasMetacognitivas && s.cierre.preguntasMetacognitivas.length > 0) {
    text += `PREGUNTAS METACOGNITIVAS:\n`;
    s.cierre.preguntasMetacognitivas.forEach(preg => {
      text += `• ${preg}\n`;
    });
    text += `\n`;
  }
  text += `${s.cierre?.descripcion || ''}\n\n`;

  text += `IV. EVALUACIÓN\n`;
  text += `${'─'.repeat(40)}\n`;
  text += `EVALUACIÓN DE LOS APRENDIZAJES\n\n`;

  if (e.competencias && e.competencias.length > 0) {
    text += `COMPETENCIA\t\t\t\tDESEMPEÑO\t\t\t\tEVIDENCIA\t\t\tINSTRUMENTO\n`;
    text += `${'─'.repeat(80)}\n`;
    e.competencias.forEach(comp => {
      text += `${comp.competencia || '-'}\n`;
      text += `\t\t\t\t${comp.desempeno || '-'}\n`;
      text += `\t\t\t\t\t\t${comp.evidencia || '-'}\n`;
      text += `\t\t\t\t\t\t\t\t\t${comp.instrumento || '-'}\n\n`;
    });
  }

  text += `V. RECURSOS Y MATERIALES\n`;
  text += `${'─'.repeat(40)}\n`;
  text += `RECURSOS:\n${(r.recursos || []).join(', ')}\n\n`;
  text += `MATERIALES:\n${(r.materiales || []).join(', ')}\n\n`;

  text += `${'═'.repeat(60)}\n`;
  text += `V° B° DIRECTIVO/COORDINADOR\t\t\tDOCENTE RESPONSABLE\n\n\n`;
  text += `\t\t\t\t\t\tDOCENTE PRACTICANTE\t\t\tFORMADORA DE PRÁCTICA\n`;

  return text;
}
