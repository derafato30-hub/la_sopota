import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { toast } from 'sonner';
import { logAuditAction, getDeviceSummary, setAuditUserName } from '../utils/auditLogger';
import { ChefHat, Eye, EyeOff } from 'lucide-react';
import './Login.css';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  
  // Show error if redirected due to suspension or inactivity
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (location.state?.error === 'CUENTA_SUSPENDIDA') {
      auth.signOut();
      setError('Esta cuenta ha sido suspendida por el administrador.');
    } else if (params.get('reason') === 'inactivity') {
      setError('Tu sesión se cerró automáticamente por inactividad para proteger tu cuenta.');
    } else if (params.get('reason') === 'revoked') {
      setError('Tu sesión fue cerrada remotamente por un administrador.');
    } else if (params.get('reason') === 'blocked') {
      setError('Este dispositivo o cuenta se encuentra bloqueado por seguridad.');
    } else if (params.get('reason') === 'schedule') {
      setError('Acceso denegado: fuera del horario autorizado para tu rol o sucursal.');
    }
  }, [location]);

  const handleReset = async () => {
    if (!email) {
      toast.error('Ingresa tu correo electrnico primero');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      toast.success('Correo de recuperacin enviado a ' + email);
    } catch (e) {
      toast.error('Error enviando correo: ' + e.message);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    try {
      setError('');
      setLoading(true);
      const cred = await signInWithEmailAndPassword(auth, email, password);

      let resolvedName = cred.user.displayName || email.split('@')[0];
      try {
        const uSnap = await getDoc(doc(db, 'users', cred.user.uid));
        if (uSnap.exists() && uSnap.data()?.name) {
          resolvedName = uSnap.data().name.trim();
        }
      } catch (fetchErr) {
        console.warn('No se pudo obtener nombre de usuario para log:', fetchErr);
      }

      setAuditUserName(resolvedName);
      try {
        localStorage.setItem('lasopota_last_activity', String(Date.now()));
      } catch {}
      await logAuditAction(
        'INICIO_SESION',
        'AUTH',
        `${resolvedName} inició sesión desde ${getDeviceSummary()}`,
        { uid: cred.user.uid, email: cred.user.email, name: resolvedName }
      );

      navigate('/');
    } catch (err) {
      setError('Credenciales inválidas o error de conexión.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-container">
      <div className="login-card card">
        <div className="login-header">
          <ChefHat size={48} color="var(--primary-color)" />
          <h1>La Sopota</h1>
          <p>Sistema de Administración</p>
        </div>

        {error && <div className="login-error">{error}</div>}

        <form onSubmit={handleLogin} className="login-form">
          <div className="form-group">
            <label>Correo Electrónico</label>
            <input 
              type="email" 
              className="input-field" 
              required 
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@lasopota.com"
            />
          </div>
          
          <div className="form-group">
            <label>Contraseña</label>
            <div className="password-input-container">
              <input 
                type={showPassword ? "text" : "password"}
                className="input-field" 
                required 
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
              <button 
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowPassword(!showPassword)}
                title={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
              >
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
          </div>

          <div style={{ textAlign: 'right', marginBottom: '1rem' }}>
            <button type="button" onClick={handleReset} style={{ background: 'none', border: 'none', color: 'var(--primary-color)', cursor: 'pointer', fontSize: '0.9rem' }}>
              Olvid mi contrasea
            </button>
          </div>
          <button disabled={loading} type="submit" className="btn-primary login-btn">
            {loading ? 'Ingresando...' : 'Iniciar Sesión'}
          </button>
        </form>
      </div>
    </div>
  );
}
