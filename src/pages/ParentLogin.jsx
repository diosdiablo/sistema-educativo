import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../context/StoreContext';
import { normalizeDni } from '../utils/dni';
import { requestParentLogin } from '../lib/parentPortal';
import { Users, ArrowRight, AlertCircle, CalendarDays } from 'lucide-react';
import Logo from '../assets/logo.png';

export default function ParentLogin() {
  const navigate = useNavigate();
  const { schoolBranding } = useStore();
  const [dni, setDni] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Escribe la fecha como dd/mm/aaaa mientras el apoderado tipea numeros.
  const maskDate = (value) => {
    const d = value.replace(/\D/g, '').slice(0, 8);
    if (d.length <= 2) return d;
    if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
    return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
  };

  // dd/mm/aaaa -> YYYY-MM-DD, rechazando fechas que no existen (31/02...).
  const toIsoDate = (masked) => {
    const m = masked.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return `${m[3]}-${m[2]}-${m[1]}`;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const cleanDni = normalizeDni(dni);
    if (!cleanDni) { setError('Ingresa tu DNI'); return; }

    const isoBirth = toIsoDate(birthDate);
    if (!isoBirth) { setError('Ingresa la fecha de nacimiento de tu hijo (dd/mm/aaaa)'); return; }

    setLoading(true);

    try {
      // El servidor comprueba el DNI y la fecha, registra el acceso y
      // devuelve los hijos. No hay PIN: nadie tiene que crearlo.
      const result = await requestParentLogin(cleanDni, isoBirth);

      if (!result?.ok) {
        setError(result?.error === 'bloqueado'
          ? 'Demasiados intentos fallidos. Espera 15 minutos y volvé a probar.'
          : 'El DNI o la fecha de nacimiento no coinciden. Revisá los datos.');
        setLoading(false);
        return;
      }

      sessionStorage.setItem('edu_parent_dni', cleanDni);
      sessionStorage.setItem('edu_parent_birth', isoBirth);
      setLoading(false);
      navigate('/parent/dashboard');
    } catch {
      setError('No se pudo consultar el portal. Revisá tu conexión e intentá de nuevo.');
      setLoading(false);
    }
  };

  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      minHeight: '100vh', width: '100vw',
      background: 'var(--bg-color)',
      position: 'fixed', top: 0, left: 0, zIndex: 9999,
      padding: '1rem', overflow: 'hidden'
    }}>
      <div style={{
        width: '100%', maxWidth: '400px',
        background: 'var(--bg-color-surface)',
        borderRadius: '16px',
        padding: '2.5rem 2rem',
        border: '1px solid var(--border-color)',
        position: 'relative', zIndex: 1
      }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{
            display: 'inline-flex', padding: '0.75rem',
            borderRadius: '18px',
            background: 'var(--surface-muted)',
            marginBottom: '1rem'
          }}>
            <img src={schoolBranding?.logoUrl || Logo} alt="Logo del colegio" style={{ width: '48px', height: '48px', objectFit: 'contain' }} />
          </div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 400, color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.02em' }}>
            Portal para Padres
          </h2>
          {schoolBranding?.colegio && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginTop: '0.4rem', marginBottom: 0 }}>
              {schoolBranding.colegio}
            </p>
          )}
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.5rem' }}>
            Ingresa tu DNI y la fecha de nacimiento de tu hijo o hija
          </p>
        </div>

        {error && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: '0.5rem',
            padding: '0.75rem 1rem', background: 'var(--danger-tint-bg)', color: 'var(--danger-tint-fg)',
            borderRadius: '12px', fontSize: '0.85rem', marginBottom: '1rem'
          }}>
            <AlertCircle size={16} />
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ position: 'relative' }}>
            <input
              type="text" inputMode="numeric"
              placeholder="DNI del apoderado"
              value={dni} maxLength={8}
              onChange={e => setDni(e.target.value.replace(/\D/g, ''))}
              onFocus={e => { e.currentTarget.style.borderColor = 'var(--accent-primary)'; e.currentTarget.style.boxShadow = 'none'; }}
              onBlur={e => { e.currentTarget.style.borderColor = 'var(--border-color)'; e.currentTarget.style.boxShadow = 'none'; }}
              style={{
                width: '100%', padding: '0.875rem 1rem 0.875rem 2.75rem',
                borderRadius: '12px', border: '1px solid var(--border-color)',
                fontSize: '0.95rem', outline: 'none',
                background: 'var(--surface-muted)',
                color: 'var(--text-primary)', boxSizing: 'border-box'
              }}
            />
            <Users style={{
              position: 'absolute', left: '0.875rem', top: '50%',
              transform: 'translateY(-50%)', color: 'var(--text-secondary)'
            }} size={18} />
          </div>

          <div style={{ position: 'relative' }}>
            <input
              type="text" inputMode="numeric"
              placeholder="Nacimiento del hijo (dd/mm/aaaa)"
              value={birthDate} maxLength={10}
              onChange={e => setBirthDate(maskDate(e.target.value))}
              onFocus={e => { e.currentTarget.style.borderColor = 'var(--accent-primary)'; e.currentTarget.style.boxShadow = 'none'; }}
              onBlur={e => { e.currentTarget.style.borderColor = 'var(--border-color)'; e.currentTarget.style.boxShadow = 'none'; }}
              style={{
                width: '100%', padding: '0.875rem 1rem 0.875rem 2.75rem',
                borderRadius: '12px', border: '1px solid var(--border-color)',
                fontSize: '0.95rem', outline: 'none',
                background: 'var(--surface-muted)',
                color: 'var(--text-primary)', boxSizing: 'border-box'
              }}
            />
            <CalendarDays style={{
              position: 'absolute', left: '0.875rem', top: '50%',
              transform: 'translateY(-50%)', color: 'var(--text-secondary)'
            }} size={18} />
          </div>

          <button type="submit" className="btn-primary" disabled={loading} style={{
            display: 'flex', justifyContent: 'center', alignItems: 'center',
            gap: '0.5rem', width: '100%', padding: '0.775rem',
            marginTop: '0.5rem',
            borderRadius: '24px',
            fontSize: '0.95rem',
            opacity: loading ? 0.7 : 1
          }}>
            {loading ? 'Consultando...' : 'Consultar'}
            <ArrowRight size={18} />
          </button>
        </form>

        <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
          <button onClick={() => navigate('/login')} style={{
            background: 'none', border: 'none', color: 'var(--text-secondary)',
            fontSize: '0.85rem', cursor: 'pointer'
          }}
            onMouseEnter={e => { e.currentTarget.style.color = 'var(--accent-primary)'; }}
            onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-secondary)'; }}
          >
            ← Acceso para docentes
          </button>
        </div>
      </div>
    </div>
  );
}
