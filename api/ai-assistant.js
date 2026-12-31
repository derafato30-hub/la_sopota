import { GoogleGenerativeAI } from '@google/generative-ai';
import { getAdminAuth, getAdminDb, isCallerAdmin } from './_lib/firebaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token de autorización requerido' });
    }
    const idToken = authHeader.slice(7).trim();
    const decoded = await getAdminAuth().verifyIdToken(idToken, true);
    const callerSnap = await getAdminDb().collection('users').doc(decoded.uid).get();
    const callerData = callerSnap.exists ? callerSnap.data() : null;
    if (!callerSnap.exists || callerData?.active === false) {
      return res.status(403).json({ error: 'Cuenta inactiva o sin perfil autorizado.' });
    }
    const roleUpper = (callerData?.role || '').toString().trim().toUpperCase();
    if (roleUpper === 'COCINERO' && !isCallerAdmin(callerData, decoded)) {
      return res.status(403).json({ error: 'Acceso denegado por Principio de Menor Privilegio.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en Vercel.' });
    }

    const { action, payload } = req.body || {};
    if (!action || !payload) {
      return res.status(400).json({ error: 'Falta action o payload.' });
    }

    const genAI = new GoogleGenerativeAI(apiKey);

    if (action === 'menu_proposal') {
      const model = genAI.getGenerativeModel({ model: 'gemini-flash-latest' });
      const prompt = `
        Eres un experto analista gastronómico y gerente de restaurante de comida hondureña para el local "La Sopota".
        A continuación, te proporciono un resumen de ventas recientes y popularidad de acompañantes:
        ${JSON.stringify(payload.historialVentas || {})}

        Basado en estos datos empíricos, tu tarea es proponer el "Menú del Día" ideal para el día de mañana, maximizando la rentabilidad y la satisfacción del cliente.
        
        Debes incluir:
        1. Dos opciones de carnes principales.
        2. Tres opciones de acompañantes que la gente haya demostrado que ama.
        3. Una opción de sopa (considerando hace cuánto no se hace una sopa popular).
        4. Una breve explicación de POR QUÉ elegiste esa combinación basada en los datos.

        Formatea la respuesta en un Markdown claro y muy elegante.
      `;
      const result = await model.generateContent(prompt);
      return res.status(200).json({ text: result.response.text() });
    }

    if (action === 'club_cadetes_ocr') {
      const { base64Image, mimeType, menuDisponibles = [] } = payload;
      if (!base64Image || !mimeType) {
        return res.status(400).json({ error: 'Falta imagen o tipo MIME.' });
      }
      const model = genAI.getGenerativeModel({ model: 'gemini-flash-latest' });
      const prompt = `
        Analiza la imagen adjunta. Es una lista de pedidos de comida de cadetes (puede estar escrita a mano o ser un excel).
        Necesito que extraigas una lista estricta en formato JSON.
        
        Reglas:
        1. "cadetName": Intenta extraer Apellidos y Nombres.
        2. "year": Debe ser ESTRICTAMENTE uno de estos valores: "I año", "II año", "III año", "IV año" o "Extra".
        3. "dishName": Relaciona lo que el usuario pidió con uno de los siguientes platos disponibles (si no se parece a ninguno, déjalo como lo leíste o pon "Desconocido"). Platos disponibles: ${menuDisponibles.map(m => m.name).join(', ')}.
        
        SOLO DEBES RESPONDER CON UN ARREGLO JSON CRUDO. SIN MARKDOWN. SIN \`\`\`json. SOLO EL ARREGLO EMPEZANDO CON [ y TERMINANDO CON ].
      `;
      const result = await model.generateContent([
        prompt,
        { inlineData: { data: base64Image, mimeType } }
      ]);
      const cleaned = result.response.text().trim().replace(/```json/g, '').replace(/```/g, '').trim();
      return res.status(200).json({ items: JSON.parse(cleaned) });
    }

    if (action === 'finanzas_nlp') {
      const { nlpText, accountsList = [] } = payload;
      if (!nlpText) {
        return res.status(400).json({ error: 'Falta nlpText.' });
      }
      const prompt = `
        Eres un asistente contable experto. Analiza el siguiente texto de un usuario y extrae los datos de la transacción financiera.
        Devuelve ÚNICAMENTE un objeto JSON válido con esta estructura exacta:
        {
          "txType": "IN" o "OUT" o "TRANSFER",
          "amount": número,
          "category": "ID_CATEGORIA" (solo si IN o OUT),
          "desc": "Breve descripción corta del motivo",
          "sourceAccId": "ID_CUENTA" (de donde sale el dinero, null si es IN),
          "destAccId": "ID_CUENTA" (a donde entra el dinero, null si es OUT)
        }

        Cuentas disponibles: ${JSON.stringify(accountsList)}
        
        Categorías de EGRESO (OUT): INVERSION, PLANILLA, CAJA_CHICA, CUENTAS_PAGADAS, GASTO_PERSONAL, AJUSTE_NEGATIVO
        Categorías de INGRESO (IN): VENTA_POS, CLUB, COBRO_CREDITO, AJUSTE_POSITIVO

        Reglas muy estrictas:
        1. Usa inteligencia para deducir la cuenta correcta de la lista de cuentas disponibles. Por ejemplo si dice "atlantida" busca el ID de "Banco Atlántida".
        2. Si compra producto, materia prima (ej. gallinas, pollo, papas), la categoría es INVERSION.
        3. Si transfiere o pasa dinero entre cuentas, el txType es TRANSFER, category es nulo, sourceAccId es de donde sale y destAccId a donde entra.
        4. Si es un pago hacia ellos o un cobro (ej: "me pagaron", "ingresó"), el dinero ENTRA (IN).
        5. "Cuentas pagadas" es cuando ELLOS pagan una deuda a alguien más. Si les pagan a ellos algo que debían, es COBRO_CREDITO.

        Texto del usuario a analizar: "${nlpText}"
      `;

      let model = genAI.getGenerativeModel({
        model: 'gemini-flash-latest',
        generationConfig: { responseMimeType: 'application/json' }
      });

      let result;
      try {
        result = await model.generateContent(prompt);
      } catch (err) {
        if (err.message && err.message.includes('503')) {
          model = genAI.getGenerativeModel({
            model: 'gemini-pro-latest',
            generationConfig: { responseMimeType: 'application/json' }
          });
          result = await model.generateContent(prompt);
        } else {
          throw err;
        }
      }
      return res.status(200).json({ data: JSON.parse(result.response.text()) });
    }

    return res.status(400).json({ error: 'Acción no reconocida' });
  } catch (err) {
    console.error('Error en /api/ai-assistant:', err);
    return res.status(500).json({ error: err.message || 'Error interno en asistente IA' });
  }
}
