import { useState, useMemo, useEffect, useRef } from 'react';
import { useStore } from '../context/StoreContext';
import { supabase } from '../lib/supabase';
import { CalendarRange, CheckCircle2, Eye, ArrowLeft, AlertTriangle, Lock, School, Upload, Save } from 'lucide-react';

const CARD = {
  background: 'var(--bg-color-surface)',
  borderRadius: '12px',
  border: '1px solid var(--border-color)',
  padding: '1.25rem'
};

const HEX_OK = /^#[0-9a-fA-F]{6}$/;

function ColorField({ label, value, onChange, inputStyle, labelStyle }) {
  const pickerValue = HEX_OK.test(value || '') ? value : '#004d4d';
  return (
    <div>
      <label style={labelStyle}>{label}</label>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        <input
          type="color"
          value={pickerValue}
          onChange={(e) => onChange(e.target.value)}
          style={{ width: '44px', height: '38px', padding: 0, border: '1px solid var(--border-color)', borderRadius: '10px', background: 'none', cursor: 'pointer' }}
        />
        <input value={value} onChange={(e) => onChange(e.target.value)} style={inputStyle} placeholder="#004d4d" />
      </div>
      <span style={{ display: 'inline-block', width: '14px', height: '14px', borderRadius: '50%', background: pickerValue, border: '1px solid var(--border-color)', marginTop: '0.35rem' }} />
    </div>
  );
}

export default function Ciclos() {
  const {
    ciclos = [], activeCiclo, viewCiclo, viewCicloId,
    setViewCicloId, cerrarCiclo, actualizarIdentidadCiclo, soloLectura, isAdmin
  } = useStore();

  const siguienteAnio = (activeCiclo?.anio || new Date().getFullYear()) + 1;
  const [form, setForm] = useState({
    anio: String(siguienteAnio),
    nombre: `Ciclo ${siguienteAnio}`,
    colegio: activeCiclo?.colegio || '',
    colegioCorto: activeCiclo?.colegio_corto || '',
    codigo: activeCiclo?.codigo || '',
    codigoModular: '',
    nivel: 'SECUNDARIA',
    colorSidebar: '#004d4d',
    colorAcento: '#1a73e8',
    logoUrl: '',
    confirmado: false
  });
  const [error, setError] = useState('');
  const [cerrando, setCerrando] = useState(false);

  // Identidad editable del ciclo activo (colores, logo, plantillas).
  const [identidad, setIdentidad] = useState({
    colegio: '', colegioCorto: '', codigo: '', codigoModular: '', nivel: 'SECUNDARIA',
    colorSidebar: '#004d4d', colorAcento: '#1a73e8', logoUrl: '',
    plantillaRegistroUrl: '', plantillaRegNotasUrl: ''
  });
  const [errorIdentidad, setErrorIdentidad] = useState('');
  const [mensajeIdentidad, setMensajeIdentidad] = useState('');
  const [guardandoIdentidad, setGuardandoIdentidad] = useState(false);
  const identidadCargadaPara = useRef(null);
  const [subiendoLogo, setSubiendoLogo] = useState(false);

  useEffect(() => {
    if (activeCiclo && identidadCargadaPara.current !== activeCiclo.id) {
      identidadCargadaPara.current = activeCiclo.id;
      setIdentidad({
        colegio: activeCiclo.colegio || '',
        colegioCorto: activeCiclo.colegio_corto || '',
        codigo: activeCiclo.codigo || '',
        codigoModular: activeCiclo.codigo_modular || '',
        nivel: activeCiclo.nivel || 'SECUNDARIA',
        colorSidebar: activeCiclo.color_sidebar || '#004d4d',
        colorAcento: activeCiclo.color_acento || '#1a73e8',
        logoUrl: activeCiclo.logo_url || '',
        plantillaRegistroUrl: activeCiclo.plantilla_registro_url || '',
        plantillaRegNotasUrl: activeCiclo.plantilla_regnotas_url || ''
      });
    }
  }, [activeCiclo]);

  const subirLogo = async (file, alSubir) => {
    if (!file) return;
    setSubiendoLogo(true);
    try {
      const nombreArchivo = file.name.replace(/[^\w.-]+/g, '_');
      const path = `logos/${Date.now()}-${nombreArchivo}`;
      const { error: errUpload } = await supabase.storage.from('branding').upload(path, file, {
        upsert: false,
        contentType: file.type || undefined
      });
      if (errUpload) throw errUpload;
      const { data } = supabase.storage.from('branding').getPublicUrl(path);
      alSubir(data.publicUrl);
    } catch (err) {
      const msg = `No se pudo subir el logo: ${err?.message || err}. Si el bucket "branding" no existe, ejecutá migrations/008_identidad_ciclo.sql.`;
      setError(msg);
      setErrorIdentidad(msg);
    } finally {
      setSubiendoLogo(false);
    }
  };

  const ordenados = useMemo(
    () => [...ciclos].sort((a, b) => (b.anio || 0) - (a.anio || 0)),
    [ciclos]
  );

  const set = (campo) => (e) => {
    const valor = campo === 'confirmado' ? e.target.checked : e.target.value;
    setForm(prev => ({ ...prev, [campo]: valor }));
  };

  const setIdentidadCampo = (campo) => (e) => {
    setIdentidad(prev => ({ ...prev, [campo]: e.target.value }));
  };

  const handleGuardarIdentidad = async (e) => {
    e.preventDefault();
    setErrorIdentidad('');
    setMensajeIdentidad('');
    if (!HEX_OK.test(identidad.colorSidebar)) { setErrorIdentidad('El color del menú lateral debe ser un código hex como #004d4d.'); return; }
    if (!HEX_OK.test(identidad.colorAcento)) { setErrorIdentidad('El color de botones y enlaces debe ser un código hex como #1a73e8.'); return; }
    setGuardandoIdentidad(true);
    try {
      await actualizarIdentidadCiclo(activeCiclo.id, {
        colegio: identidad.colegio.trim(),
        colegioCorto: identidad.colegioCorto.trim(),
        codigo: identidad.codigo.trim(),
        codigoModular: identidad.codigoModular.trim(),
        nivel: identidad.nivel,
        colorSidebar: identidad.colorSidebar.trim(),
        colorAcento: identidad.colorAcento.trim(),
        logoUrl: identidad.logoUrl.trim(),
        plantillaRegistroUrl: identidad.plantillaRegistroUrl.trim(),
        plantillaRegNotasUrl: identidad.plantillaRegNotasUrl.trim()
      });
      setMensajeIdentidad('Identidad guardada. La app ya muestra los colores, el nombre y el logo nuevos.');
    } catch (err) {
      setErrorIdentidad(
        `${err?.message || 'No se pudo guardar la identidad.'} Si el mensaje habla de columnas inexistentes, ejecutá migrations/008_identidad_ciclo.sql.`
      );
    } finally {
      setGuardandoIdentidad(false);
    }
  };

  const handleCerrar = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.confirmado) { setError('Marcá la casilla para confirmar que entendés qué hace.'); return; }
    if (!HEX_OK.test(form.colorSidebar)) { setError('El color del menú lateral debe ser un código hex como #004d4d.'); return; }
    if (!HEX_OK.test(form.colorAcento)) { setError('El color de botones y enlaces debe ser un código hex como #1a73e8.'); return; }
    setCerrando(true);
    try {
      await cerrarCiclo({
        nombre: form.nombre.trim() || `Ciclo ${form.anio}`,
        anio: Number(form.anio),
        colegio: form.colegio.trim(),
        colegioCorto: form.colegioCorto.trim(),
        codigo: form.codigo.trim(),
        logoUrl: form.logoUrl.trim(),
        colorSidebar: form.colorSidebar.trim(),
        colorAcento: form.colorAcento.trim(),
        codigoModular: form.codigoModular.trim(),
        nivel: form.nivel
      });
    } catch (err) {
      setError(err?.message || 'No se pudo cerrar el ciclo.');
      setCerrando(false);
    }
  };

  const inputStyle = {
    width: '100%', padding: '0.65rem 0.85rem', borderRadius: '10px',
    border: '1px solid var(--border-color)', background: 'var(--surface-muted)',
    color: 'var(--text-primary)', fontSize: '0.9rem', outline: 'none', boxSizing: 'border-box'
  };
  const labelStyle = { fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem', display: 'block' };

  return (
    <div className="animate-fade-in">
      <div style={{ ...CARD, marginBottom: '1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: '1.75rem', fontWeight: 400, margin: 0, color: 'var(--text-primary)', letterSpacing: '-0.02em', lineHeight: 1.2 }}>
            Ciclos escolares
          </h2>
          <p style={{ fontSize: '0.85rem', margin: '0.15rem 0 0 0', color: 'var(--text-secondary)' }}>
            Cada año (o cada colegio) es un ciclo con sus propios alumnos, notas y asistencia
          </p>
        </div>
        {activeCiclo && (
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
            padding: '0.4rem 0.8rem', borderRadius: '20px', fontSize: '0.8rem',
            background: 'var(--success-tint-bg, #e6f4ea)', color: 'var(--success-tint-fg, #188038)'
          }}>
            <CheckCircle2 size={15} /> Activo: {activeCiclo.nombre}
          </span>
        )}
      </div>

      {soloLectura && (
        <div style={{
          ...CARD, marginBottom: '1.5rem', display: 'flex', alignItems: 'center',
          gap: '0.75rem', flexWrap: 'wrap',
          background: 'var(--warning-tint-bg, #fef7e0)', borderColor: 'var(--warning-tint-fg, #e37400)'
        }}>
          <Lock size={18} style={{ color: 'var(--warning-tint-fg, #e37400)' }} />
          <div style={{ flex: 1, minWidth: '220px' }}>
            <strong>Estás viendo {viewCiclo?.nombre || 'un ciclo cerrado'} (solo lectura).</strong>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Para cargar datos tenés que volver al ciclo activo.
            </div>
          </div>
          <button className="btn-primary" onClick={() => setViewCicloId(null)}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 1rem', borderRadius: '18px', fontSize: '0.85rem' }}>
            <ArrowLeft size={16} /> Volver al ciclo activo
          </button>
        </div>
      )}

      {ordenados.length === 0 && (
        <div style={{ ...CARD, marginBottom: '1.5rem', color: 'var(--text-secondary)' }}>
          Todavía no hay ciclos disponibles. Si acabás de instalar la app, ejecutá
          <code style={{ margin: '0 0.3rem' }}>migrations/007_ciclos.sql</code>
          en Supabase.
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
        {ordenados.map(c => {
          const esActivo = c.estado === 'activo';
          const esVisto = (viewCicloId || activeCiclo?.id) === c.id;
          return (
            <div key={c.id} style={{
              ...CARD,
              borderColor: esVisto ? 'var(--accent-primary)' : 'var(--border-color)',
              borderWidth: esVisto ? '2px' : '1px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                <School size={16} style={{ color: 'var(--accent-primary)' }} />
                <strong style={{ fontSize: '1rem' }}>{c.nombre}</strong>
                {c.color_sidebar && (
                  <span
                    title={`Color del menú: ${c.color_sidebar}`}
                    style={{ width: '14px', height: '14px', borderRadius: '50%', background: c.color_sidebar, border: '1px solid var(--border-color)', display: 'inline-block' }}
                  />
                )}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                {c.colegio || 'Sin colegio definido'}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span style={{
                  fontSize: '0.72rem', padding: '0.2rem 0.6rem', borderRadius: '12px',
                  background: esActivo ? 'var(--success-tint-bg, #e6f4ea)' : 'var(--surface-muted)',
                  color: esActivo ? 'var(--success-tint-fg, #188038)' : 'var(--text-secondary)'
                }}>{esActivo ? 'Activo' : 'Cerrado'}</span>
                {esVisto ? (
                  <span style={{ fontSize: '0.72rem', color: 'var(--accent-primary)' }}>Viéndose ahora</span>
                ) : (
                  <button onClick={() => setViewCicloId(c.id)}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
                      background: 'none', border: 'none', cursor: 'pointer', padding: 0,
                      fontSize: '0.78rem', color: 'var(--accent-primary)'
                    }}>
                    <Eye size={14} /> Ver {esActivo ? 'este ciclo' : 'solo lectura'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {isAdmin && activeCiclo && !soloLectura && (
        <form onSubmit={handleCerrar} style={{ ...CARD, maxWidth: '720px' }}>
          <h3 style={{ margin: '0 0 0.25rem 0', fontSize: '1.1rem', fontWeight: 500 }}>
            Cerrar {activeCiclo.nombre} y abrir el siguiente
          </h3>
          <p style={{ margin: '0 0 1rem 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            No se borra nada: los alumnos, notas y asistencia de {activeCiclo.nombre} quedan guardados y se
            pueden consultar en solo lectura. El ciclo nuevo arranca vacío.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <div>
              <label style={labelStyle}>Año</label>
              <input type="number" value={form.anio} onChange={set('anio')} style={inputStyle} min="2020" max="2100" required />
            </div>
            <div>
              <label style={labelStyle}>Nombre del ciclo</label>
              <input value={form.nombre} onChange={set('nombre')} style={inputStyle} placeholder="Ciclo 2027" />
            </div>
            <div>
              <label style={labelStyle}>Código del colegio</label>
              <input value={form.codigo} onChange={set('codigo')} style={inputStyle} placeholder="110" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <div>
              <label style={labelStyle}>Colegio (encabezado de boletas y registros)</label>
              <input value={form.colegio} onChange={set('colegio')} style={inputStyle} placeholder="I.E.P. AGROPECUARIO 110 - YURIMAGUAS" />
            </div>
            <div>
              <label style={labelStyle}>Nombre corto (menú y login)</label>
              <input value={form.colegioCorto} onChange={set('colegioCorto')} style={inputStyle} placeholder="Portal Agro" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <div>
              <label style={labelStyle}>Código modular (para los registros, opcional)</label>
              <input value={form.codigoModular} onChange={set('codigoModular')} style={inputStyle} placeholder="0579086-0" />
            </div>
            <div>
              <label style={labelStyle}>Nivel</label>
              <select value={form.nivel} onChange={set('nivel')} style={inputStyle}>
                <option value="SECUNDARIA">SECUNDARIA</option>
                <option value="PRIMARIA">PRIMARIA</option>
                <option value="INICIAL">INICIAL</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <ColorField
              label="Color del menú lateral"
              value={form.colorSidebar}
              onChange={(valor) => setForm(prev => ({ ...prev, colorSidebar: valor }))}
              inputStyle={inputStyle}
              labelStyle={labelStyle}
            />
            <ColorField
              label="Color de botones y enlaces"
              value={form.colorAcento}
              onChange={(valor) => setForm(prev => ({ ...prev, colorAcento: valor }))}
              inputStyle={inputStyle}
              labelStyle={labelStyle}
            />
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={labelStyle}>Logo: subir imagen o pegar dirección</label>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="file"
                accept="image/*"
                disabled={subiendoLogo}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) subirLogo(file, (url) => setForm(prev => ({ ...prev, logoUrl: url })));
                  e.target.value = '';
                }}
                style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}
              />
              {subiendoLogo && <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Subiendo…</span>}
            </div>
            <input value={form.logoUrl} onChange={set('logoUrl')} style={{ ...inputStyle, marginTop: '0.5rem' }} placeholder="https://..." />
            {form.logoUrl && (
              <img src={form.logoUrl} alt="Logo del ciclo nuevo" style={{ width: '56px', height: '56px', objectFit: 'contain', marginTop: '0.5rem' }} />
            )}
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
              Si lo dejás vacío se usa el logo actual.
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.82rem', marginBottom: '1rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={form.confirmado} onChange={set('confirmado')} style={{ marginTop: '0.15rem' }} />
            <span>Entiendo que la app va a empezar vacía y que los datos de {activeCiclo.nombre} quedarán en solo lectura.</span>
          </label>

          {error && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem',
              padding: '0.6rem 0.8rem', borderRadius: '10px', fontSize: '0.82rem',
              background: 'var(--danger-tint-bg, #fce8e6)', color: 'var(--danger-tint-fg, #d93025)'
            }}>
              <AlertTriangle size={16} /> {error}
            </div>
          )}

          <button type="submit" className="btn-primary" disabled={cerrando || subiendoLogo}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.25rem', borderRadius: '20px', fontSize: '0.9rem', opacity: (cerrando || subiendoLogo) ? 0.7 : 1 }}>
            <CalendarRange size={18} /> {cerrando ? 'Cerrando...' : `Cerrar ${activeCiclo.nombre} y abrir ${form.anio}`}
          </button>
        </form>
      )}

      {isAdmin && activeCiclo && !soloLectura && (
        <form onSubmit={handleGuardarIdentidad} style={{ ...CARD, maxWidth: '720px', marginTop: '1.5rem' }}>
          <h3 style={{ margin: '0 0 0.25rem 0', fontSize: '1.1rem', fontWeight: 500 }}>
            Identidad de {activeCiclo.nombre}
          </h3>
          <p style={{ margin: '0 0 1rem 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            Nombre, código, colores y logo que ve toda la app (menú, login, portal de padres y encabezados).
            Lo guardás acá y se aplica al instante, sin tocar código.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <div>
              <label style={labelStyle}>Colegio (encabezado de boletas y registros)</label>
              <input value={identidad.colegio} onChange={setIdentidadCampo('colegio')} style={inputStyle} placeholder="I.E.P. AGROPECUARIO 110 - YURIMAGUAS" />
            </div>
            <div>
              <label style={labelStyle}>Nombre corto (menú y login)</label>
              <input value={identidad.colegioCorto} onChange={setIdentidadCampo('colegioCorto')} style={inputStyle} placeholder="Portal Agro" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <div>
              <label style={labelStyle}>Código del colegio</label>
              <input value={identidad.codigo} onChange={setIdentidadCampo('codigo')} style={inputStyle} placeholder="110" />
            </div>
            <div>
              <label style={labelStyle}>Código modular</label>
              <input value={identidad.codigoModular} onChange={setIdentidadCampo('codigoModular')} style={inputStyle} placeholder="0579086-0" />
            </div>
            <div>
              <label style={labelStyle}>Nivel</label>
              <select value={identidad.nivel} onChange={setIdentidadCampo('nivel')} style={inputStyle}>
                <option value="SECUNDARIA">SECUNDARIA</option>
                <option value="PRIMARIA">PRIMARIA</option>
                <option value="INICIAL">INICIAL</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <ColorField
              label="Color del menú lateral"
              value={identidad.colorSidebar}
              onChange={(valor) => setIdentidad(prev => ({ ...prev, colorSidebar: valor }))}
              inputStyle={inputStyle}
              labelStyle={labelStyle}
            />
            <ColorField
              label="Color de botones y enlaces"
              value={identidad.colorAcento}
              onChange={(valor) => setIdentidad(prev => ({ ...prev, colorAcento: valor }))}
              inputStyle={inputStyle}
              labelStyle={labelStyle}
            />
          </div>

          <div style={{ marginBottom: '0.75rem' }}>
            <label style={labelStyle}>Logo: subir imagen o pegar dirección</label>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <Upload size={15} style={{ color: 'var(--text-secondary)' }} />
              <input
                type="file"
                accept="image/*"
                disabled={subiendoLogo}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) subirLogo(file, (url) => setIdentidad(prev => ({ ...prev, logoUrl: url })));
                  e.target.value = '';
                }}
                style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}
              />
              {subiendoLogo && <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Subiendo…</span>}
            </div>
            <input value={identidad.logoUrl} onChange={setIdentidadCampo('logoUrl')} style={{ ...inputStyle, marginTop: '0.5rem' }} placeholder="https://..." />
            {identidad.logoUrl && (
              <img src={identidad.logoUrl} alt="Logo del ciclo activo" style={{ width: '56px', height: '56px', objectFit: 'contain', marginTop: '0.5rem' }} />
            )}
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
              Vacío = se usa el logo que trae la app.
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
            <div>
              <label style={labelStyle}>Plantilla del Registro Auxiliar (dirección del archivo, opcional)</label>
              <input value={identidad.plantillaRegistroUrl} onChange={setIdentidadCampo('plantillaRegistroUrl')} style={inputStyle} placeholder="Vacío = plantilla actual" />
            </div>
            <div>
              <label style={labelStyle}>Plantilla RegNotas (dirección del archivo, opcional)</label>
              <input value={identidad.plantillaRegNotasUrl} onChange={setIdentidadCampo('plantillaRegNotasUrl')} style={inputStyle} placeholder="Vacío = plantilla actual" />
            </div>
          </div>
          <p style={{ margin: '0 0 1rem 0', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
            Las plantillas propias se definen al abrir el ciclo nuevo, con el archivo del colegio en mano.
            Vacío se exporta con el formato actual.
          </p>

          {errorIdentidad && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem',
              padding: '0.6rem 0.8rem', borderRadius: '10px', fontSize: '0.82rem',
              background: 'var(--danger-tint-bg, #fce8e6)', color: 'var(--danger-tint-fg, #d93025)'
            }}>
              <AlertTriangle size={16} /> {errorIdentidad}
            </div>
          )}
          {mensajeIdentidad && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem',
              padding: '0.6rem 0.8rem', borderRadius: '10px', fontSize: '0.82rem',
              background: 'var(--success-tint-bg, #e6f4ea)', color: 'var(--success-tint-fg, #188038)'
            }}>
              <CheckCircle2 size={16} /> {mensajeIdentidad}
            </div>
          )}

          <button type="submit" className="btn-primary" disabled={guardandoIdentidad || subiendoLogo}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.25rem', borderRadius: '20px', fontSize: '0.9rem', opacity: (guardandoIdentidad || subiendoLogo) ? 0.7 : 1 }}>
            <Save size={16} /> {guardandoIdentidad ? 'Guardando...' : 'Guardar identidad'}
          </button>
        </form>
      )}
    </div>
  );
}
