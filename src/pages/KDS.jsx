import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { collection, query, where, onSnapshot, doc, updateDoc, orderBy } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { logAuditAction } from '../utils/auditLogger';
import { ChefHat, CheckCircle, Clock, Utensils, ShoppingBag, Flame, PlusCircle, AlertTriangle, Bell, Truck } from 'lucide-react';
import './KDS.css';

export default function KDS() {
  const { currentUser, isAdmin, deviceId } = useAuth();
  const [orders, setOrders] = useState([]);
  const [pingedOrders, setPingedOrders] = useState({});
  const lastPingedTimestamps = useRef({});
  const isInitialSnapshot = useRef(true);

  const [currentTime, setCurrentTime] = useState(new Date());

  // Hardening disuasorio para estaciones dedicadas de Cocina (no bloquea a Admins)
  useEffect(() => {
    if (isAdmin) return;
    const blockContext = (e) => e.preventDefault();
    const blockKeys = (e) => {
      if (
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && ['I', 'J', 'C'].includes(e.key.toUpperCase())) ||
        (e.ctrlKey && e.key.toUpperCase() === 'U')
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener('contextmenu', blockContext);
    window.addEventListener('keydown', blockKeys);
    return () => {
      window.removeEventListener('contextmenu', blockContext);
      window.removeEventListener('keydown', blockKeys);
    };
  }, [isAdmin]);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const formatTime12h = (timeStr) => {
    if (!timeStr) return '';
    const [hStr, mStr] = timeStr.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10);
    if (isNaN(h) || isNaN(m)) return timeStr;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 || 12;
    return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
  };

  const formattedClockTime = currentTime.toLocaleTimeString('es-HN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });

  const formattedClockDate = currentTime.toLocaleDateString('es-HN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  });

  useEffect(() => {
    // Escuchar órdenes en tiempo real que no estén completadas ni canceladas
    const q = query(
      collection(db, 'orders'),
      where('estadoCocina', 'in', ['PENDIENTE', 'PREPARANDO'])
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      let ordersData = [];
      let hasNewOrders = false;

      snapshot.forEach((doc) => {
        ordersData.push({ id: doc.id, ...doc.data() });
      });

      if (!isInitialSnapshot.current) {
        let incomingPings = [];
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added') {
            hasNewOrders = true;
          }
          if (change.type === 'modified' || change.type === 'added') {
            const data = change.doc.data();
            if (data.pingTimestamp) {
              const pingMs = data.pingTimestamp.toMillis();
              if (Date.now() - pingMs < 10000 && lastPingedTimestamps.current[change.doc.id] !== pingMs) {
                lastPingedTimestamps.current[change.doc.id] = pingMs;
                incomingPings.push(change.doc.id);
              }
            }
          }
        });

        if (hasNewOrders) {
          try {
            const audio = new Audio('https://cdn.pixabay.com/download/audio/2021/08/04/audio_c6ccf3232f.mp3?filename=ding-idea-40142.mp3');
            audio.volume = 0.5;
            audio.play().catch(e => console.log('El navegador bloqueó el audio automático', e));
            toast.info('¡Nueva Orden Entrante!');
          } catch (err) {}
        }

        if (incomingPings.length > 0) {
          try {
            const pingAudio = new Audio('https://cdn.pixabay.com/download/audio/2021/08/04/audio_c6ccf3232f.mp3?filename=ding-idea-40142.mp3');
            pingAudio.volume = 0.8;
            pingAudio.play().catch(e => console.log(e));
          } catch(e) {}
          
          setPingedOrders(prev => {
            const next = { ...prev };
            incomingPings.forEach(id => next[id] = true);
            return next;
          });
          
          setTimeout(() => {
            setPingedOrders(prev => {
              const next = { ...prev };
              incomingPings.forEach(id => delete next[id]);
              return next;
            });
          }, 5000);
        }
      }
      
      isInitialSnapshot.current = false;
      
      // Ordenar localmente por fecha de creación (más antiguo primero)
      ordersData.sort((a, b) => {
        if (!a.createdAt || !b.createdAt) return 0;
        return a.createdAt.toMillis() - b.createdAt.toMillis();
      });

      setOrders(ordersData);
    });

    return () => unsubscribe();
  }, []);

  const changeStatus = async (orderId, newStatus, clientName) => {
    try {
      await updateDoc(doc(db, 'orders', orderId), { estadoCocina: newStatus });
      await logAuditAction(
        'ACTUALIZAR_ORDEN', 
        'KDS', 
        `Orden de ${clientName} movida a ${newStatus}`, 
        currentUser
      );
    } catch (error) {
      console.error("Error cambiando el estado de la orden:", error);
    }
  };

  const toggleItemCheck = async (order, idx) => {
    try {
      const newItems = [...order.items];
      newItems[idx].checked = !newItems[idx].checked;
      await updateDoc(doc(db, 'orders', order.id), { items: newItems });
    } catch(error) {
      console.error("Error actualizando checkbox:", error);
    }
  };

  const getElapsedMinutes = (timestamp) => {
    if (!timestamp) return 0;
    const diffMs = Date.now() - timestamp.toMillis();
    return Math.max(0, Math.floor(diffMs / 60000));
  };

  const getElapsedTime = (timestamp) => {
    return `${getElapsedMinutes(timestamp)} min`;
  };

  const getUrgencyClass = (timestamp, isFuture) => {
    if (isFuture) return 'urgency-future';
    const mins = getElapsedMinutes(timestamp);
    if (mins >= 18) return 'urgency-critical';
    if (mins >= 10) return 'urgency-warning';
    return 'urgency-normal';
  };

  const isScheduledForFuture = (scheduledTimeStr) => {
    if (!scheduledTimeStr) return false;
    const [hours, minutes] = scheduledTimeStr.split(':').map(Number);
    const scheduledDate = new Date();
    scheduledDate.setHours(hours, minutes, 0, 0);
    return scheduledDate > currentTime;
  };

  const getOrderBadge = (type) => {
    if (type === 'LOCAL') {
      return (
        <span className="badge-local">
          <Utensils size={14} /> COMER AQUÍ
        </span>
      );
    } else {
      return (
        <span className="badge-llevar">
          <ShoppingBag size={14} /> LLEVAR
        </span>
      );
    }
  };
  
  const getCardTypeClass = (type) => {
    return type === 'LOCAL' ? 'card-local' : 'card-llevar';
  };

  const joinSpanishList = (rawList) => {
    const items = rawList
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} y ${items[1]}`;
    return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
  };

  const formatKitchenItem = (fullName, qty = 1) => {
    let baseName = (fullName || '').trim();
    let variation = null;
    let sauces = null;
    let sides = null;
    let extraNotes = null;

    // 1. Extraer [Salsas: ...] o [...] (acompañantes de Plato del Día / Pollo)
    const sauceMatch = baseName.match(/\[Salsas:\s*(.*?)\]/i);
    if (sauceMatch) {
      sauces = sauceMatch[1].trim();
      baseName = baseName.replace(sauceMatch[0], '').trim();
    } else {
      const bracketMatch = baseName.match(/\[(.*?)\]/);
      if (bracketMatch) {
        sides = bracketMatch[1].trim();
        baseName = baseName.replace(bracketMatch[0], '').trim();
      }
    }

    // 2. Extraer variación entre paréntesis (...)
    const varMatch = baseName.match(/\((.*?)\)/);
    if (varMatch) {
      variation = varMatch[1].trim();
      baseName = baseName.replace(varMatch[0], '').trim();
    }

    // 3. Extraer "+ ..." al final y omitir "3 Tortillas" / "X Tortillas" que ya vienen por defecto en almuerzos
    const plusMatch = baseName.match(/\+\s*(.*)/);
    if (plusMatch) {
      const plusContent = plusMatch[1].trim();
      const isDefaultTortillas = /^\d+\s*tortillas?$/i.test(plusContent);
      if (!isDefaultTortillas) {
        extraNotes = plusContent;
      }
      baseName = baseName.replace(plusMatch[0], '').trim();
    }

    // Limpiar guiones sueltos al final o entre partes
    baseName = baseName.replace(/\s*-\s*$/, '').replace(/\s{2,}/g, ' ').trim();

    const parseSidesArray = (rawSides) => {
      if (!rawSides) return [];
      return rawSides
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    };

    const lowerBase = baseName.toLowerCase();
    const lowerVar = (variation || '').toLowerCase();

    // CASO A: ALITAS -> "1 orden de 6 Alitas" + "en Salsa BBQ y Buffalo"
    if (lowerBase.includes('alita')) {
      const countMatch = (variation || baseName).match(/(\d+)/);
      const pieceCount = countMatch ? countMatch[1] : null;
      const ordenLabel = qty === 1 ? 'orden' : 'órdenes';
      const displayTitle = pieceCount
        ? `${ordenLabel} de ${pieceCount} Alitas`
        : `${ordenLabel} de Alitas`;

      return {
        displayTitle,
        saucesText: sauces ? `en ${sauces.includes(',') ? 'Salsas' : 'Salsa'} ${joinSpanishList(sauces)}` : null,
        sidesList: parseSidesArray(sides),
        variationBadge: null,
        extraNotes,
        categoryTag: 'ALITAS'
      };
    }

    // CASO B: PLATO DEL DÍA / ALMUERZO -> "Plato Completo de Carne Asada" + lista vertical de acompañantes (sin tortillas)
    if (lowerBase.includes('plato del día') || lowerBase.includes('plato del dia')) {
      const carne = baseName.replace(/plato del d[ií]a\s*-?\s*/i, '').trim();
      let sizeText = 'Plato del Día';
      if (lowerVar.includes('completo')) sizeText = 'Plato Completo';
      else if (lowerVar.includes('medio')) sizeText = 'Medio Plato';

      const displayTitle = carne ? `${sizeText} de ${carne}` : sizeText;
      return {
        displayTitle,
        saucesText: sauces ? `en Salsa ${joinSpanishList(sauces)}` : null,
        sidesList: parseSidesArray(sides),
        variationBadge: null,
        extraNotes,
        categoryTag: 'ALMUERZO'
      };
    }

    // CASO C: POLLO -> "porción completa de Pechuga/Pierna con Tajadas" o "media de Muslo con Papas"
    if (lowerBase.includes('pollo')) {
      const combined = `${baseName} ${variation || ''} ${sides || ''}`.trim();
      const lowerComb = combined.toLowerCase();

      let portion = '';
      if (lowerComb.includes('completa') || lowerComb.includes('completo') || lowerComb.includes('entera') || lowerComb.includes('entero')) {
        portion = 'porción completa de ';
      } else if (lowerComb.includes('media') || lowerComb.includes('medio') || lowerComb.includes('1/2')) {
        portion = 'media de ';
      }

      // Limpiar palabras redundantes para construir frase natural
      let cleanDetail = (variation || baseName)
        .replace(/pollo\s*(frito|asado|a la plancha)?/i, '')
        .replace(/\b(porci[oó]n\s*)?(completa|completo|entera|entero|media|medio|1\/2)\b/i, '')
        .replace(/^\s*[-–/]\s*|\s*[-–/]\s*$/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();

      // Si el acompañante venía separado con "-" dentro de la variación (ej: "Pechuga/Pierna - Tajadas")
      let detectedSides = sides;
      if (!detectedSides && /\s+-\s+/.test(cleanDetail)) {
        const parts = cleanDetail.split(/\s+-\s+/);
        cleanDetail = parts[0].trim();
        detectedSides = parts.slice(1).join(', ').trim();
      }

      // Si baseName tenía "Pollo Frito" etc., conservar el estilo si no quedó detalle
      const polloPrefix = portion ? portion : `${baseName} `;
      const displayTitle = cleanDetail
        ? `${polloPrefix}${cleanDetail}`.replace(/\s{2,}/g, ' ').trim()
        : baseName;

      return {
        displayTitle,
        saucesText: sauces ? `en Salsa ${joinSpanishList(sauces)}` : null,
        sidesList: parseSidesArray(detectedSides),
        variationBadge: null,
        extraNotes,
        categoryTag: 'POLLO'
      };
    }

    // CASO GENERAL (Sopas, Bebidas, Otros platillos)
    return {
      displayTitle: baseName,
      saucesText: sauces ? `en Salsa ${joinSpanishList(sauces)}` : null,
      sidesList: parseSidesArray(sides),
      variationBadge: variation,
      extraNotes,
      categoryTag: 'GENERAL'
    };
  };

  const activeOrders = [];
  const futureOrders = [];

  orders.forEach(o => {
    if (isScheduledForFuture(o.scheduledTime)) {
      futureOrders.push(o);
    } else {
      activeOrders.push(o);
    }
  });

  const renderOrderCard = (order, isFuture = false) => (
    <motion.div 
      layout
      initial={{ opacity: 0, scale: 0.9 }} 
      animate={{ opacity: isFuture ? 0.7 : 1, scale: 1 }} 
      exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.2 } }}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.2}
      onDragEnd={(e, info) => {
        if (info.offset.x > 150) {
          const nextStatus = 'LISTO';
          changeStatus(order.id, nextStatus, order.clientName);
          toast.success(`${order.clientName} -> ${nextStatus}`);
        }
      }}
      key={order.id} 
      className={`kds-card ${getCardTypeClass(order.orderType)} status-${(order.estadoCocina || '').toLowerCase()} ${pingedOrders[order.id] ? 'pinged-card' : ''}`}
      style={{
        boxShadow: pingedOrders[order.id] ? '0 0 25px 8px rgba(255, 152, 0, 0.8)' : undefined,
        border: pingedOrders[order.id] ? '3px solid #ff9800' : undefined,
        transition: 'box-shadow 0.3s ease-in-out, border 0.3s ease-in-out',
        transform: pingedOrders[order.id] ? 'scale(1.02)' : 'none',
        zIndex: pingedOrders[order.id] ? 10 : 1
      }}
    >
      <div className="kds-card-header">
        <div className="kds-card-header-top">
          <h3 title={order.clientName}>{order.clientName}</h3>
          <div className={`kds-time-bar ${getUrgencyClass(order.createdAt, isFuture)}`}>
            <Clock size={16} />
            <span>{isFuture ? formatTime12h(order.scheduledTime) : getElapsedTime(order.createdAt)}</span>
          </div>
        </div>
        <div className="kds-card-badges">
          {getOrderBadge(order.orderType)}
          {order.deliveryTime && (
            <span className="kds-delivery-pill">
              <Truck size={14} /> Entrega: {formatTime12h(order.deliveryTime)}
            </span>
          )}
          {order.scheduledTime && (
            <span className="kds-reminder-pill">
              <Bell size={13} /> Cocina: {formatTime12h(order.scheduledTime)}
            </span>
          )}
        </div>
      </div>

      <div className="kds-items">
        <ul>
          {order.items.map((item, idx) => {
            const { displayTitle, saucesText, sidesList, variationBadge, extraNotes } = formatKitchenItem(item.name, item.qty);
            const isChecked = item.checked;
            
            return (
              <li 
                key={idx}
                className={`kds-item-row ${isChecked ? 'is-checked' : ''}`}
                onClick={() => toggleItemCheck(order, idx)}
              >
                <div className="kds-item-main">
                  <div className={`kds-checkbox ${isChecked ? 'checked' : ''}`}>
                    {isChecked && <CheckCircle size={18} strokeWidth={3} />}
                  </div>
                  <span className="kds-qty">{item.qty}</span>
                  <div className="kds-item-text-group">
                    <span className="kds-name">{displayTitle}</span>
                    {variationBadge && (
                      <span className="kds-spec-pill spec-variation">{variationBadge}</span>
                    )}
                  </div>
                </div>
                
                {(saucesText || sidesList.length > 0 || extraNotes || (item.addedExtras && item.addedExtras.length > 0)) && (
                  <div className="kds-addons">
                    {saucesText && (
                      <span className="kds-spec-pill spec-sauce">
                        <Flame size={16} /> {saucesText}
                      </span>
                    )}
                    {sidesList.length > 0 && (
                      <div className="kds-sides-box">
                        {sidesList.map((side, sIdx) => (
                          <div key={sIdx} className="kds-side-line">
                            <span className="kds-side-dash">-</span>
                            <span>{side}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {extraNotes && (
                      <span className="kds-spec-pill spec-extra">
                        + {extraNotes}
                      </span>
                    )}
                    
                    {item.addedExtras && item.addedExtras.map((ext, i) => (
                      <span key={i} className="kds-spec-pill spec-added">
                        <PlusCircle size={15} /> {ext.name}
                      </span>
                    ))}
                  </div>
                )}

                {item.comment && (
                  <div className="kds-comment-container">
                    <AlertTriangle size={20} className="kds-comment-icon" />
                    <div className="kds-comment-text">OJO: {item.comment.toUpperCase()}</div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="kds-actions">
        { (order.estadoCocina === 'PENDIENTE' || order.estadoCocina === 'PREPARANDO') && (
          <button 
            className="btn-primary ready-btn" 
            onClick={() => changeStatus(order.id, 'LISTO', order.clientName)}
          >
            <CheckCircle size={20} /> ¡Platillo Listo!
          </button>
        )}
      </div>
    </motion.div>
  );

  return (
    <div className="kds-container">
      <div className="kds-header">
        <h1><ChefHat size={32} /> Kitchen Display System (KDS)</h1>
        <div className="kds-header-right">
          <p>Órdenes urgentes: {activeOrders.length}</p>
          <div className="kds-live-clock" aria-label="Reloj actual">
            <Clock size={22} className="kds-live-clock-icon" />
            <div className="kds-live-clock-text">
              <span className="kds-live-clock-time">{formattedClockTime}</span>
              <span className="kds-live-clock-date">{formattedClockDate}</span>
            </div>
          </div>
        </div>
      </div>

      <motion.div layout className="kds-grid">
        <AnimatePresence>
          {activeOrders.length === 0 && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="kds-empty"
            >
              <ChefHat size={64} opacity={0.2} />
              <h2>No hay órdenes urgentes</h2>
              <p>La cocina está al día. ¡Buen trabajo!</p>
            </motion.div>
          )}

          {activeOrders.map((order) => renderOrderCard(order, false))}
        </AnimatePresence>
      </motion.div>

      {futureOrders.length > 0 && (
        <>
          <h2 className="kds-future-title">Órdenes Agendadas ({futureOrders.length})</h2>
          <motion.div layout className="kds-grid future-grid">
            <AnimatePresence>
              {futureOrders.map((order) => renderOrderCard(order, true))}
            </AnimatePresence>
          </motion.div>
        </>
      )}
    </div>
  );
}
