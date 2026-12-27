# Avatar — Asistente Personal con Voz en Tiempo Real (Gemini)

Monorepo unificado (`/backend` + `/frontend` + `Dockerfile` multi-stage) listo para pruebas locales y despliegue en **Google Cloud Run** con soporte para separar el frontend a **Cloudflare Pages** en el futuro.

## Hito 1 (Incluido)
- **Candado personal obligatorio (`APP_ACCESS_KEY`):** Cookie `HttpOnly` firmada (stateless) que protege `/api/*` y rechaza el handshake de `/ws/live` antes de abrir sesión con Gemini.
- **Voz bidireccional en tiempo real (`gemini-live-1`):** Captura PCM 16 kHz vía `AudioWorklet`, reproducción PCM 24 kHz en streaming, interrupciones naturales (*barge-in*), reconexión ante `GoAway` y reintentos ante `429`.
- **Avatar 2D reactivo (`AvatarCanvas.tsx`):** SVG desacoplado sincronizado con `AnalyserNode` (Web Audio API) a costo \$0 en servidor.
- **Chat rápido (`gemini-3.5-flash-lite`):** Configurado con `thinking_level="MINIMAL"` y sin `google_search` por defecto.

---

## Variables de entorno

Copia `.env.example` a `.env` para pruebas locales (`.env` está bloqueado en `.gitignore`):

| Variable | Obligatoria | Descripción |
| --- | --- | --- |
| `GEMINI_API_KEY` | Sí | Tu clave de Gemini API desde Google AI Studio |
| `APP_ACCESS_KEY` | Sí | Clave personal para desbloquear la web |
| `GEMINI_LIVE_MODEL` | No | Por defecto `gemini-live-1` |
| `GEMINI_CHAT_MODEL` | No | Por defecto `gemini-3.5-flash-lite` |
| `GEMINI_LIVE_VOICE` | No | Voz predefinida de Live API (por defecto `Aoede`) |
| `CORS_ORIGINS` | No | Orígenes permitidos separados por coma (útil para dev local o Cloudflare Pages) |
| `PORT` | No | Puerto HTTP (Cloud Run inyecta `8080`) |

---

## Desarrollo local

### 1. Backend
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8080
```

### 2. Frontend (en otra terminal)
```bash
cd frontend
npm install
npm run dev
```
Abre `http://localhost:5173`.

---

## Despliegue en Google Cloud Run (con timeout de 60 min para WebSockets)

Desde la raíz del repositorio:

```bash
gcloud run deploy avatar-assistant \
  --source . \
  --project="TU_PROJECT_ID" \
  --region="us-east1" \
  --allow-unauthenticated \
  --timeout=3600 \
  --min-instances=0 \
  --max-instances=1 \
  --memory=512Mi \
  --set-env-vars="GEMINI_API_KEY=TU_GEMINI_API_KEY,APP_ACCESS_KEY=TU_CLAVE_PERSONAL" \
  --quiet
```

- `--timeout=3600`: mantiene sesiones WebSocket de voz abiertas hasta 60 minutos.
- `--min-instances=0`: escala a cero cuando no usas la app (maximiza el uso del nivel gratuito de Cloud Run).
- `--allow-unauthenticated`: permite cargar la pantalla del candado desde tu PC o teléfono; tu app exige `APP_ACCESS_KEY` antes de permitir cualquier API o WebSocket.
