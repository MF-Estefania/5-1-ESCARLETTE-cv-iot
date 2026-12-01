# SCARLETTE GESTOS — Práctica 5.1: Visión por Computadora para IoT

Aplicación web independiente y modular de **visión por computadora** que detecta **21 puntos anatómicos por mano** con **MediaPipe Hand Landmarker**, interpreta gestos de ambas manos mediante geometría normalizada y valida la traducción a comandos contra las **21+ APIs REST y WebSockets seguros (WSS)** existentes en AWS.

- **Sitio público HTTPS (Vercel):** https://5-1-escarlette-cv-iot.vercel.app/
- **Pruebas unitarias en línea (landmarks sintéticos):** https://5-1-escarlette-cv-iot.vercel.app/tests/test-runner.html
- **Repositorio GitHub:** https://github.com/MF-Estefania/5-1-ESCARLETTE-cv-iot
- **Backend existente (sin modificar):** `https://api-terreneitor-km2026.duckdns.org`
- **Documentación Swagger:** `https://api-terreneitor-km2026.duckdns.org/docs`
- **Canal WebSocket seguro:** `wss://api-terreneitor-km2026.duckdns.org/ws/vehiculos/{id_vehiculo}?ticket={ticket}`
- **Autoría:** Desarrollado por Karen Marín · Ingeniería en Sistemas Computacionales · Implementación de Soluciones I © 2026

> **Alcance de la Práctica 5.1:** esta aplicación es un laboratorio CV independiente. No modifica la aplicación de CONTROL (Prácticas 4.1–4.3), no modifica el backend ni Amazon RDS MySQL, y **no conecta el vehículo físico (ESP8266)**. La validación concluye en la aceptación HTTP y el evento recibido en WSS.

---

## 1. Arquitectura y Flujo de Datos

```mermaid
flowchart LR
    CAM["Cámara local (getUserMedia)"] --> MP["MediaPipe Hand Landmarker (21 puntos × 2 manos)"]
    MP --> GE["gesture-engine.js (Geometría pura)"]
    GE --> CC["command-controller.js (Filtro 250 ms / Pérdida 200 ms / STOP)"]
    CC -->|Modo LOCAL| UI["ui.js (Simulación segura + Consola)"]
    CC -->|Modo ARMADO| API["api-client.js (HTTPS POST /movimientos y /detener)"]
    API --> AWS["FastAPI AWS EC2 + RDS MySQL"]
    AWS -->|WSS Ticket Temporal| WS["ws-client.js + Cliente externo Postman"]
    WS --> UI
```

### Árbol de archivos modular
```text
practica-5-1-cv-iot/
├── index.html                   # Interfaz responsiva Bootstrap 5 + Canvas + trazabilidad + consola
├── favicon.svg                  # Ícono vectorial SCARLETTE CV
├── css/styles.css               # Tema oscuro neón de alto contraste y accesible por teclado
├── js/
│   ├── config.js                # URLs HTTPS/WSS, versión fija MediaPipe/WASM y tabla de gestos (sin secretos)
│   ├── camera.js                # Gestión de getUserMedia, metadatos, relación de aspecto y liberación de tracks
│   ├── hand-tracker.js          # MediaPipe Tasks Vision (VIDEO, numHands: 2), espejo consistente y dibujo de 21 landmarks
│   ├── gesture-engine.js        # Motor PURO: vector 0→9, ángulos de dedos, pinza 4–8/0–9, calibración, zona muerta e histéresis
│   ├── command-controller.js    # Controlador PURO: DESARMADO/LOCAL/ARMADO/ENVIANDO/ERROR, anti-ráfagas y STOP prioritario
│   ├── api-client.js            # Cliente REST Fetch async/await, timeout, Bearer en sessionStorage y adaptador reutilizable
│   ├── ws-client.js             # Cliente WSS con ticket temporal, reconexión exponencial acotada y filtro de eventos
│   ├── ui.js                    # Actualización segura del DOM con textContent (sin innerHTML remoto)
│   └── app.js                   # Orquestador general, atajos de teclado (Space/Esc) y failsafe visibilitychange
├── tests/
│   ├── gesture-engine.test.mjs  # Pruebas unitarias deterministas (Node --test)
│   └── test-runner.html         # Ejecutor de pruebas unitarias directamente en el navegador
├── docs/
│   └── INTEGRACION_CONTROL.md   # Guía de integración futura con CONTROL (selección exclusiva Joystick vs CV)
├── .gitignore
└── README.md
```

---

## 2. Dependencias y Versiones Fijadas
- **MediaPipe Tasks Vision:** `@mediapipe/tasks-vision@0.10.14` (`vision_bundle.mjs` + WASM `0.10.14` + modelo oficial `hand_landmarker.task` float16 v1).
- **UI:** Bootstrap `5.3.3` vía CDN + CSS3 propio (`css/styles.css`).
- **JavaScript:** ES6+ nativo (`type="module"`), sin frameworks adicionales ni paso de compilación requerido.

---

## 3. Contratos Reales Reutilizados (AWS FastAPI)

| Operación | Método y Ruta | Autenticación | Notas |
|---|---|---|---|
| Diagnóstico API y RDS | `GET /sistema/salud` | Pública | Separa `api_status` y `rds_status` (muestra *Sin verificar* si no responde) |
| Inicio / Cierre sesión | `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` | `Bearer` en `sessionStorage` | Nunca se guardan contraseñas ni claves en el código |
| Unidades autorizadas | `GET /mis-vehiculos` (usuario) / `GET /admin/unidades` (admin) | `Bearer` | Permite seleccionar la **Unidad #1 (Terreneitor)** |
| Catálogo real de comandos | `GET /vehiculos/{id}/comandos` | `Bearer` | Mapea dinámicamente códigos `B..N` a sus `id_comando` reales |
| Enviar movimiento | `POST /vehiculos/{id}/movimientos` | `Bearer` | JSON `{ "id_comando": <int>, "origen": "scarlette_cv" }` |
| Detener prioritario | `POST /vehiculos/{id}/detener` | `Bearer` | Prioridad inmediata; invalida respuestas tardías en vuelo |
| Ticket WebSocket | `POST /auth/ws-ticket?id_vehiculo={id}` | `Bearer` | Ticket temporal de un solo uso para `wss://.../ws/vehiculos/{id}?ticket=...` |
| Eventos WSS recibidos | `estado_inicial`, `movimiento_individual`, `detener_vehiculo`, `error` | Ticket WSS | Se filtra por `id_vehiculo` y nunca se confunde con ejecución física |

---

## 4. Tabla de Gestos y Umbrales Ajustables (13 Movimientos Completos + DETENER)

| Mano | Gesto y geometría empleada | Umbral inicial | Comando real | Código |
|---|---|---|---|---|
| **Ambas manos** | **Ambos puños cerrados** (4 dedos flexionados sin pulgar arriba/abajo) | Prioridad `0 ms` | `DETENER` | `STOP` |
| **Izquierda** | **Palma abierta hacia arriba** (vector `0→9` dentro de zona central `±20°`) | Confirmación `250 ms` | `AVANZAR` | `B` |
| **Izquierda** | **Pulgar abajo** (4 dedos doblados + pulgar extendido hacia abajo) | Confirmación `250 ms` | `RETROCEDER` | `C` |
| **Izquierda** | **Palma inclinada a la izquierda** (`Δθ ≤ -20°`, histéresis salida `-13°`) | Confirmación `250 ms` | `GIRO IZQUIERDA` | `M` |
| **Izquierda** | **Palma inclinada a la derecha** (`Δθ ≥ +20°`, histéresis salida `+13°`) | Confirmación `250 ms` | `GIRO DERECHA` | `N` |
| **Izquierda** | **1 dedo apuntando a la izquierda** (vector índice `5→8 ≤ -18°`, salida `-11°`) | Confirmación `250 ms` | `RECTO IZQUIERDA` | `G` |
| **Izquierda** | **1 dedo apuntando a la derecha** (vector índice `5→8 ≥ +18°`, salida `+11°`) | Confirmación `250 ms` | `RECTO DERECHA` | `I` |
| **Izquierda** | **2 dedos (V) inclinados a la izquierda** (vector `≤ -16°`, salida `-10°`) | Confirmación `250 ms` | `DIAGONAL IZQUIERDA` | `D` |
| **Izquierda** | **2 dedos (V) inclinados a la derecha** (vector `≥ +16°`, salida `+10°`) | Confirmación `250 ms` | `DIAGONAL DERECHA` | `F` |
| **Izquierda** | **Puño izquierdo cerrado** (reposo / freno natural) | Retorno `200 ms` | `DETENER` | `STOP` |
| **Derecha** | **Pinza / OK** `dist(4,8) / palma(0,9) ≤ 0.42` (salida `0.52`) | Confirmación `250 ms` | `CONTROL / LUCES` | `E` |
| **Derecha** | **1 dedo extendido (índice)** | Confirmación `250 ms` | `ENDEREZAR / JOROBAR` | `H` |
| **Derecha** | **2 dedos extendidos (V)** (índice + medio) | Confirmación `250 ms` | `MUSICA` | `K` |
| **Derecha** | **Pulgar arriba** (4 dedos doblados + pulgar extendido hacia arriba) | Confirmación `250 ms` | `GIRO 360` | `L` |
| **Derecha** | **Palma abierta derecha** (4 dedos principales extendidos) | Confirmación `250 ms` | `DEMO` | `J` |
| **Conflicto / Pérdida** | Gestos simultáneos en ambas manos (`0 ms`) o pérdida/ambigüedad (`200 ms`) | Failsafe | `DETENER` | `STOP` |

> **Nota sobre métricas:** la interfaz distingue explícitamente entre la **confianza de lateralidad de MediaPipe** (`handednessScore`) y el **score heurístico** calculado geométricamente a partir del margen sobre los umbrales.

---

## 5. Ejecución Local y Pruebas

### Servidor local (requiere `localhost` o `HTTPS` para cámara)
```powershell
cd "c:\Users\l2220\Documents\IoT 9no\practica-5-1-cv-iot"
python -m http.server 5500
```
- Abrir la aplicación: `http://localhost:5500/`
- Abrir pruebas unitarias con landmarks sintéticos en navegador: `http://localhost:5500/tests/test-runner.html`
- Si tienes Node.js 18+ instalado: `node --test tests/gesture-engine.test.mjs`

### Verificación independiente en Postman (WSS externo)
1. En Swagger o Postman, obtén tu token con `POST /auth/login` (cuenta `usuario`).
2. Solicita un ticket temporal con `POST /auth/ws-ticket?id_vehiculo=1` enviando `Authorization: Bearer <token>`.
3. En Postman crea una pestaña **New → WebSocket** hacia:
   `wss://api-terreneitor-km2026.duckdns.org/ws/vehiculos/1?ticket=<TICKET>`
4. Pulsa **Connect** (con el vehículo físico desconectado).
5. En la app web CV, inicia sesión, conecta WSS, desactiva **Modo local**, pulsa **Habilitar envío real (Armar)** y realiza cada gesto y `DETENER`; compara en Postman que lleguen `movimiento_individual` y `detener_vehiculo` con el mismo vehículo y código.

---

## 6. Despliegue en Vercel y Checklist de Seguridad

### Despliegue en Vercel (frontend estático)
1. Inicializa un repositorio Git independiente en `practica-5-1-cv-iot` y súbelo a GitHub (verificando que no existan secretos).
2. En **Vercel → Add New Project**, importa el repositorio, selecciona **Framework Preset: Other** (sin comando de build, directorio raíz `./`) y despliega.
3. Copia la URL HTTPS generada por Vercel (ej. `https://practica-5-1-cv-iot.vercel.app`) y agrégala a `CORS_ORIGINS` en el servidor AWS EC2 para autorizar peticiones desde ese origen sin desactivar seguridad.

### Checklist de seguridad verificado
- [x] Comunicación exclusiva por `HTTPS` (API) y `WSS` (WebSocket) sin *mixed content*.
- [x] Cero contraseñas, llaves `.pem`, claves RDS o tokens privilegiados en el repositorio.
- [x] Sin acceso directo a MySQL desde el navegador.
- [x] Procesamiento de cámara 100 % local: no se graban ni transmiten fotogramas a la nube.
- [x] Renderizado seguro con `textContent` (sin `innerHTML` para datos remotos).
- [x] Inicia siempre `DESARMADO` y en `Modo LOCAL`; impide armar si API o WSS no están disponibles.
- [x] Ante error HTTP/WSS, cierre de cámara o pestaña oculta (`visibilitychange`), desarma automáticamente y no reproduce comandos pendientes al reconectar.
