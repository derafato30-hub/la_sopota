import { auth } from '../firebase';

async function callAIAssistant(action, payload) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Debes iniciar sesión para usar el asistente IA.');
  }
  const idToken = await user.getIdToken();
  const resp = await fetch('/api/ai-assistant', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({ action, payload })
  });

  const json = await resp.json();
  if (!resp.ok) {
    throw new Error(json.error || 'Error al comunicarse con el asistente IA');
  }
  return json;
}

/**
 * Envía el historial de ventas al backend seguro y retorna una propuesta de menú.
 */
export const generarPropuestaMenuIA = async (historialVentas) => {
  const res = await callAIAssistant('menu_proposal', { historialVentas });
  return res.text;
};

/**
 * Extrae pedidos del Club de Cadetes a partir de una imagen usando el backend seguro.
 */
export const extraerPedidosClub = async (base64Image, mimeType, menuDisponibles) => {
  const res = await callAIAssistant('club_cadetes_ocr', {
    base64Image,
    mimeType,
    menuDisponibles
  });
  return res.items;
};

/**
 * Analiza texto financiero en lenguaje natural desde el backend seguro.
 */
export const analizarMovimientoFinanzasIA = async (nlpText, accountsList) => {
  const res = await callAIAssistant('finanzas_nlp', { nlpText, accountsList });
  return res.data;
};
