import { useState, useMemo } from 'react';
import { useStore } from '../context/StoreContext';
import { CalendarRange, CheckCircle2, Eye, ArrowLeft, AlertTriangle, Lock, School } from 'lucide-react';

const CARD = {
  background: 'var(--bg-color-surface)',
  borderRadius: '12px',
  border: '1px solid var(--border-color)',
  padding: '1.25rem'
};

export default function Ciclos() {
  const {
    ciclos = [], activeCiclo, viewCiclo, viewCicloId,
    setViewCicloId, cerrarCiclo, soloLectura, isAdmin
  } = useStore();

  const siguienteAnio = (activeCiclo?.anio || new Date().getFullYear()) + 1;
  const [form, setForm] = useState({
    anio: String(siguienteAnio),
    nombre: `Ciclo ${siguienteAnio}`,
    colegio: activeCiclo?.colegio || '',
    colegioCorto: activeCiclo?.colegio_corto || '',
    codigo: activeCiclo?.codigo || '',
    logoUrl: '',
    confirmado: false
  });
  const [error, setError] = useState('');
  const [cerrando, setCerrando] = useState(false);

  const ordenados = useMemo(
    () => [...ciclos].sort((a, b) => (b.anio || 0) - (a.anio || 0)),
    [ciclos]
  );

  const set = (campo) => (e) => {
    const valor = campo === 'confirmado' ? e.target.checked : e.target.value;
    setForm(prev => ({ ...prev, [campo]: valor }));
  };

  const handleCerrar = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.confirmado) { setError('Marcá la casilla para confirmar que entendés qué hace.'); return; }
    setCerrando(true);
    try {
      await cerrarCiclo({
        nombre: form.nombre.trim() || `Ciclo ${form.anio}`,
        anio: Number(form.anio),
        colegio: form.colegio.trim(),
        colegioCorto: form.colegioCorto.trim(),
        codigo: form.codigo.trim(),
        logoUrl: form.logoUrl.trim()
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

          <div style={{ marginBottom: '1rem' }}>
            <label style={labelStyle}>Logo (dirección de la imagen, opcional)</label>
            <input value={form.logoUrl} onChange={set('logoUrl')} style={inputStyle} placeholder="https://..." />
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

          <button type="submit" className="btn-primary" disabled={cerrando}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.25rem', borderRadius: '20px', fontSize: '0.9rem', opacity: cerrando ? 0.7 : 1 }}>
            <CalendarRange size={18} /> {cerrando ? 'Cerrando...' : `Cerrar ${activeCiclo.nombre} y abrir ${form.anio}`}
          </button>
        </form>
      )}
    </div>
  );
}
