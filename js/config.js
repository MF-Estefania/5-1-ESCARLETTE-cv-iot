// Configuración pública centralizada para SCARLETTE CV — Práctica 5.1.
// No almacenar contraseñas, API Keys, credenciales RDS ni tokens privilegiados aquí.

export const APP_CONFIG = Object.freeze({
  APP_NAME: "SCARLETTE GESTOS · Visión por Computadora IoT",
  VERSION: "5.1.2",
  API_BASE_URL: "https://api-terreneitor-km2026.duckdns.org",
  WS_BASE_URL: "wss://api-terreneitor-km2026.duckdns.org",
  SWAGGER_URL: "https://api-terreneitor-km2026.duckdns.org/docs",
  DEFAULT_VEHICLE_ID: 1,
  COMMAND_ORIGIN: "scarlette_cv",
  REQUEST_TIMEOUT_MS: 10000,
  HEALTH_POLL_INTERVAL_MS: 30000,
  WS_MAX_RECONNECT_ATTEMPTS: 5,
  WS_BASE_RECONNECT_MS: 1200,
  WS_MAX_RECONNECT_MS: 20000,
  CONSOLE_MAX_ENTRIES: 60,
  MEDIAPIPE: Object.freeze({
    VERSION: "0.10.14",
    MODULE_URL: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs",
    WASM_ROOT: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
    MODEL_URL:
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    NUM_HANDS: 2,
    MIN_DETECTION_CONFIDENCE: 0.6,
    MIN_PRESENCE_CONFIDENCE: 0.6,
    MIN_TRACKING_CONFIDENCE: 0.6,
    TARGET_FPS: 30
  }),
  DEFAULT_THRESHOLDS: Object.freeze({
    confirmMs: 250,
    lossStopMs: 200,
    tiltAngleEnterDeg: 20,
    tiltAngleExitDeg: 13,
    pointAngleEnterDeg: 18,
    pointAngleExitDeg: 11,
    diagAngleEnterDeg: 16,
    diagAngleExitDeg: 10,
    pinchEnterRatio: 0.42,
    pinchExitRatio: 0.52,
    fingerExtendedAngleDeg: 140,
    fingerFlexedAngleDeg: 118,
    mirrorCamera: true
  })
});

// Tabla completa de reglas de negocio: los 13 movimientos reales del Terreneitor + DETENER prioritario.
// Se mapea dinámicamente contra GET /vehiculos/{id}/comandos usando el código real (B..N).
export const GESTURE_CATALOG_MAP = Object.freeze([
  Object.freeze({
    symbol: "MOVE_FORWARD",
    hand: "Left",
    gestureLabel: "Palma abierta hacia arriba",
    commandCode: "B",
    fallbackName: "AVANZAR",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "MOVE_BACKWARD",
    hand: "Left",
    gestureLabel: "Pulgar abajo",
    commandCode: "C",
    fallbackName: "RETROCEDER",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "TURN_LEFT",
    hand: "Left",
    gestureLabel: "Palma inclinada a la izquierda",
    commandCode: "M",
    fallbackName: "GIRO IZQUIERDA",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "TURN_RIGHT",
    hand: "Left",
    gestureLabel: "Palma inclinada a la derecha",
    commandCode: "N",
    fallbackName: "GIRO DERECHA",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "STRAFE_LEFT",
    hand: "Left",
    gestureLabel: "1 dedo apuntando a la izquierda",
    commandCode: "G",
    fallbackName: "RECTO IZQUIERDA",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "STRAFE_RIGHT",
    hand: "Left",
    gestureLabel: "1 dedo apuntando a la derecha",
    commandCode: "I",
    fallbackName: "RECTO DERECHA",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "DIAG_LEFT",
    hand: "Left",
    gestureLabel: "2 dedos (V) inclinados a la izquierda",
    commandCode: "D",
    fallbackName: "DIAGONAL IZQUIERDA",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "DIAG_RIGHT",
    hand: "Left",
    gestureLabel: "2 dedos (V) inclinados a la derecha",
    commandCode: "F",
    fallbackName: "DIAGONAL DERECHA",
    category: "Desplazamiento"
  }),
  Object.freeze({
    symbol: "MECH_LIGHTS",
    hand: "Right",
    gestureLabel: "Pinza / OK (pulgar e índice 4-8)",
    commandCode: "E",
    fallbackName: "CONTROL / LUCES",
    category: "Mecanismo"
  }),
  Object.freeze({
    symbol: "MECH_POSTURE",
    hand: "Right",
    gestureLabel: "1 dedo extendido (índice)",
    commandCode: "H",
    fallbackName: "ENDEREZAR / JOROBAR",
    category: "Mecanismo"
  }),
  Object.freeze({
    symbol: "MECH_MUSIC",
    hand: "Right",
    gestureLabel: "2 dedos extendidos (V)",
    commandCode: "K",
    fallbackName: "MUSICA",
    category: "Mecanismo"
  }),
  Object.freeze({
    symbol: "MECH_SPIN_360",
    hand: "Right",
    gestureLabel: "Pulgar arriba",
    commandCode: "L",
    fallbackName: "GIRO 360",
    category: "Mecanismo"
  }),
  Object.freeze({
    symbol: "MECH_DEMO",
    hand: "Right",
    gestureLabel: "Palma abierta derecha",
    commandCode: "J",
    fallbackName: "DEMO",
    category: "Mecanismo"
  }),
  Object.freeze({
    symbol: "STOP_BOTH_FISTS",
    hand: "Both",
    gestureLabel: "Ambos puños cerrados (o puño izq. en reposo)",
    commandCode: "STOP",
    fallbackName: "DETENER",
    category: "Seguridad"
  })
]);

export const GESTURE_BY_SYMBOL = Object.freeze(
  Object.fromEntries(GESTURE_CATALOG_MAP.map(item => [item.symbol, item]))
);
