// Orquestador principal de SCARLETTE CV (Práctica 5.1).
// Conecta cámara, MediaPipe Hand Landmarker, motor puro de gestos, controlador seguro, REST, WSS y UI.

import { APP_CONFIG } from "./config.js";
import { CameraManager } from "./camera.js";
import { HandTracker } from "./hand-tracker.js";
import { createDefaultGestureConfig, createNeutralCalibration, evaluateHands } from "./gesture-engine.js";
import { CommandController } from "./command-controller.js";
import { ApiClient } from "./api-client.js";
import { WsClient } from "./ws-client.js";
import { UiController } from "./ui.js";

const ui = new UiController();
const api = new ApiClient();

const runtime = {
  user: null,
  vehicles: [],
  vehicleId: APP_CONFIG.DEFAULT_VEHICLE_ID,
  apiReady: false,
  wsReady: false,
  catalogReady: false,
  gestureConfig: createDefaultGestureConfig(APP_CONFIG.DEFAULT_THRESHOLDS),
  calibration: null,
  lastEvaluation: null,
  lastRequestedCode: null,
  lastRequestedAt: null,
  healthTimer: null
};

const controller = new CommandController({
  confirmMs: APP_CONFIG.DEFAULT_THRESHOLDS.confirmMs,
  lossStopMs: APP_CONFIG.DEFAULT_THRESHOLDS.lossStopMs,
  localMode: true,
  adapter: api.createCommandAdapter(() => runtime.vehicleId),
  onStateChange: stateObj => {
    ui.setControllerState(stateObj);
    syncArmUi();
  },
  onDispatchEvent: evt => handleDispatchEvent(evt),
  onLog: (level, msg) => ui.log(level, msg)
});

const ws = new WsClient(api, {
  onStatusChange: (status, label) => {
    runtime.wsReady = status === "connected";
    const dot =
      status === "connected"
        ? "ok"
        : status === "connecting" || status === "reconnecting"
          ? "warn"
          : status === "error"
            ? "error"
            : "muted";
    ui.setIndicator("ws", dot, label);
    ui.setWsButtonState(runtime.wsReady);
    syncArmUi();
  },
  onEvent: evt => handleWsEvent(evt),
  onDisconnect: motivo => {
    runtime.wsReady = false;
    syncArmUi();
    if (controller.obtenerEstado().armed) {
      controller.manejarFalloCanal(motivo, { canReachRest: runtime.apiReady });
    } else {
      ui.log("warn", `${motivo} (control ya desarmado).`);
    }
  },
  onLog: (level, msg) => ui.log(level, msg)
});

const camera = new CameraManager(ui.el.video, ui.el.canvas, {
  onUnexpectedStop: motivo => {
    tracker.stopLoop();
    ui.setCameraActive(false, "Cámara interrumpida");
    ui.setIndicator("camera", "error", "Interrumpida");
    controller.manejarFalloCanal(motivo, { canReachRest: runtime.apiReady });
  }
});

const tracker = new HandTracker(ui.el.video, ui.el.canvas, {
  onResults: (hands, timestampMs) => {
    const previousSymbol = runtime.lastEvaluation?.symbol || null;
    const evaluation = evaluateHands(hands, {
      config: runtime.gestureConfig,
      calibration: runtime.calibration,
      previousSymbol
    });
    runtime.lastEvaluation = evaluation;
    tracker.setGestureSummary(evaluation);
    ui.updateGestureReadout(evaluation);
    controller.actualizar(evaluation, timestampMs);
  },
  onError: error => {
    ui.log("error", `Error en inferencia MediaPipe: ${error.message || error}`);
    controller.manejarFalloCanal("Fallo de inferencia MediaPipe", { canReachRest: runtime.apiReady });
  }
});

function syncArmUi() {
  const st = controller.obtenerEstado();
  const canArm =
    !st.localMode &&
    api.isAuthenticated() &&
    runtime.apiReady &&
    runtime.wsReady &&
    runtime.catalogReady &&
    camera.active;
  ui.updateArmButton({ localMode: st.localMode, armed: st.armed, canArm });
}

function handleDispatchEvent(evt) {
  const hora = new Date(evt.timestamp || Date.now()).toLocaleTimeString("es-MX");

  if (evt.kind === "local_command") {
    ui.updateCommandRequested(
      `${evt.command.nombre} (${evt.command.codigo})`,
      `Simulación LOCAL · ${hora} · sin envío a AWS`
    );
    ui.updateHttpStatus("Modo local", "Sin solicitud REST (simulación segura)", "neutral");
    return;
  }

  if (evt.kind === "local_stop") {
    ui.updateCommandRequested("DETENER (STOP)", `Simulación LOCAL · ${evt.motivo} · ${hora}`);
    ui.updateHttpStatus("Modo local", "STOP local (sin envío a AWS)", "warn");
    return;
  }

  if (evt.kind === "http_request") {
    runtime.lastRequestedCode = evt.command.codigo;
    runtime.lastRequestedAt = evt.timestamp;
    ui.updateCommandRequested(
      `${evt.command.nombre} (${evt.command.codigo})`,
      `POST /vehiculos/${runtime.vehicleId}/movimientos · id_comando=${evt.command.id_comando} · ${hora}`
    );
    ui.updateHttpStatus("Enviando...", `Esperando aceptación REST para ${evt.command.codigo}`, "warn");
    return;
  }

  if (evt.kind === "http_accepted") {
    const status = evt.response?.status ?? 200;
    ui.updateHttpStatus(
      `HTTP ${status} Aceptado`,
      `${evt.command.nombre} (${evt.command.codigo}) aceptado por API AWS · ${hora} (no confirma ejecución física)`,
      "ok"
    );
    ui.log("ok", `REST HTTP ${status}: ${evt.command.nombre} (${evt.command.codigo}) aceptado por servidor.`);
    return;
  }

  if (evt.kind === "http_stop_request") {
    runtime.lastRequestedCode = "STOP";
    runtime.lastRequestedAt = evt.timestamp;
    ui.updateCommandRequested("DETENER (STOP)", `POST /vehiculos/${runtime.vehicleId}/detener · ${evt.motivo} · ${hora}`);
    ui.updateHttpStatus("Enviando STOP...", "Solicitando detención prioritaria en AWS", "warn");
    return;
  }

  if (evt.kind === "http_stop_accepted") {
    const status = evt.response?.status ?? 200;
    ui.updateHttpStatus(
      `HTTP ${status} STOP Aceptado`,
      `DETENER aceptado por API AWS (${evt.motivo}) · ${hora}`,
      "ok"
    );
    ui.log("ok", `REST HTTP ${status}: DETENER aceptado por servidor (${evt.motivo}).`);
    return;
  }

  if (evt.kind === "http_error") {
    const codeText = evt.status ? `HTTP ${evt.status}` : "Sin red";
    ui.updateHttpStatus(`Error (${codeText})`, `${evt.error} · ${hora}`, "error");
  }
}

function handleWsEvent(evt) {
  const hora = new Date(evt.receivedAt).toLocaleTimeString("es-MX");
  const isStop = evt.tipo === "detener_vehiculo";
  const code = isStop ? "STOP" : evt.codigo || "—";
  const cmdLabel = isStop ? "DETENER" : evt.comando || evt.mensaje || evt.tipo;

  let correlation = "";
  if (runtime.lastRequestedCode && code === runtime.lastRequestedCode && runtime.lastRequestedAt) {
    const latency = Math.max(0, evt.receivedAt - runtime.lastRequestedAt);
    correlation = ` · correlacionado (${latency} ms)`;
  }

  const level = evt.tipo === "error" || evt.tipo === "demo_error" ? "error" : "ok";
  ui.updateWsEvent(
    `${evt.tipo} · ${cmdLabel} (${code})`,
    `Vehículo #${evt.id_vehiculo} · ${hora}${correlation} · difusión servidor (sin hardware conectado)`,
    level
  );
  ui.log("ws", `WSS [${evt.tipo}] vehículo #${evt.id_vehiculo}: ${cmdLabel} (${code})${correlation}`);
}

async function refreshHealth() {
  const health = await api.checkHealth();
  runtime.apiReady = health.apiAvailable;
  ui.setIndicator("api", health.apiAvailable ? "ok" : "error", health.apiLabel);
  ui.setIndicator(
    "rds",
    health.rdsState === "ok" ? "ok" : health.rdsState === "down" ? "error" : "muted",
    health.rdsLabel
  );
  syncArmUi();
  return health;
}

async function loadVehicleCatalog(vehicleId) {
  runtime.catalogReady = false;
  try {
    const list = await api.getCatalog(vehicleId);
    controller.actualizarCatalogo(list);
    runtime.catalogReady = controller.obtenerEstado().catalogSize > 0;
    ui.buildGestureLegend(controller.catalogByCode);
    ui.log("ok", `Catálogo real cargado para Unidad #${vehicleId}: ${controller.obtenerEstado().catalogSize} comandos activos.`);
  } catch (error) {
    controller.actualizarCatalogo([]);
    ui.buildGestureLegend(new Map());
    ui.log("error", `No se pudo cargar catálogo de Unidad #${vehicleId}: ${error.message}`);
  }
  syncArmUi();
}

async function loadSessionContext(user) {
  runtime.user = user;
  try {
    const vehicles = await api.getAuthorizedVehicles(user.rol);
    runtime.vehicles = vehicles;
    const preferred =
      vehicles.find(v => Number(v.id_vehiculo) === APP_CONFIG.DEFAULT_VEHICLE_ID) || vehicles[0] || null;
    runtime.vehicleId = preferred ? Number(preferred.id_vehiculo) : null;
    ui.setAuthView(user, vehicles, runtime.vehicleId);
    if (runtime.vehicleId) {
      await loadVehicleCatalog(runtime.vehicleId);
    }
  } catch (error) {
    ui.log("error", `No se pudieron cargar las unidades autorizadas: ${error.message}`);
    ui.setAuthView(user, [], null);
  }
  syncArmUi();
}

async function handleStartCamera() {
  try {
    ui.el.btnStartCamera.disabled = true;
    ui.setIndicator("camera", "warn", "Iniciando...");
    ui.log("info", "Solicitando permiso de cámara local (sin grabación ni envío de video)...");

    const dims = await camera.start();
    ui.setMirrorVideo(runtime.gestureConfig.mirrorCamera);
    tracker.setMirror(runtime.gestureConfig.mirrorCamera);
    ui.setCameraActive(true, `Cámara ${dims.width}×${dims.height} · Cargando modelo...`);

    if (!tracker.ready) {
      ui.log("info", `Cargando MediaPipe Hand Landmarker v${APP_CONFIG.MEDIAPIPE.VERSION} (WASM + modelo)...`);
      await tracker.init();
      ui.log("ok", "MediaPipe Hand Landmarker listo (numHands: 2, modo VIDEO).");
    }

    controller.iniciar();
    tracker.startLoop();
    ui.setCameraActive(true, `Cámara activa (${dims.width}×${dims.height}) · Local`);
    ui.setIndicator("camera", "ok", "Activa");
    syncArmUi();
  } catch (error) {
    camera.stop();
    tracker.stopLoop();
    ui.setCameraActive(false, "Error de cámara");
    ui.setIndicator("camera", "error", "Error");
    ui.log("error", error.message || "Error al iniciar cámara/modelo.");
    syncArmUi();
  }
}

function handleStopCamera(motivo = "Cierre manual de cámara") {
  const wasArmed = controller.obtenerEstado().armed;
  tracker.stopLoop();
  camera.stop();
  runtime.lastEvaluation = null;
  ui.setCameraActive(false, "Cámara detenida");
  ui.setIndicator("camera", "muted", "Inactiva");
  ui.highlightGestureSymbol(null);

  if (wasArmed) {
    controller.desarmar(motivo, { requestStop: true, canReachRest: runtime.apiReady });
  } else {
    controller.desarmar(motivo, { requestStop: false, canReachRest: false });
  }
  syncArmUi();
}

function bindEvents() {
  ui.el.btnStartCamera?.addEventListener("click", () => void handleStartCamera());
  ui.el.btnStopCamera?.addEventListener("click", () => handleStopCamera("Cierre manual de cámara"));

  ui.el.btnCalibrate?.addEventListener("click", () => {
    const leftHand = runtime.lastEvaluation?.left;
    if (!leftHand) {
      ui.log("warn", "Para calibrar, muestra tu mano izquierda abierta y centrada frente a la cámara.");
      return;
    }
    runtime.calibration = createNeutralCalibration(leftHand);
    tracker.setCalibration(runtime.calibration);
    ui.setCalibrationStatus(runtime.calibration);
    ui.log(
      "ok",
      `Mano izquierda calibrada: θ₀=${runtime.calibration.tiltAngleDeg}°, Y₀=${Math.round(runtime.calibration.wristY * 100)}%, palma=${runtime.calibration.palmLength}.`
    );
  });

  ui.el.btnResetCalibrate?.addEventListener("click", () => {
    runtime.calibration = null;
    tracker.setCalibration(null);
    ui.setCalibrationStatus(null);
    ui.log("info", "Calibración restablecida a valores base.");
  });

  ui.el.toggleLocalMode?.addEventListener("change", e => {
    controller.establecerModoLocal(e.target.checked);
    syncArmUi();
  });

  ui.el.btnArmSend?.addEventListener("click", () => {
    const st = controller.obtenerEstado();
    if (st.armed) {
      controller.desarmar("Desarmado por usuario", { requestStop: true, canReachRest: runtime.apiReady });
      syncArmUi();
      return;
    }
    try {
      controller.armar({
        apiReady: runtime.apiReady,
        wsReady: runtime.wsReady,
        authenticated: api.isAuthenticated(),
        catalogReady: runtime.catalogReady
      });
      syncArmUi();
    } catch (error) {
      ui.log("warn", error.message);
    }
  });

  ui.el.btnStopPriority?.addEventListener("click", () => {
    controller.detener("Botón DETENER prioritario", { canReachRest: runtime.apiReady });
  });

  ui.el.btnClearConsole?.addEventListener("click", () => ui.clearConsole());

  // Sesión AWS (sin secretos en código)
  ui.el.authForm?.addEventListener("submit", async e => {
    e.preventDefault();
    const u = ui.el.inputUser?.value || "";
    const p = ui.el.inputPass?.value || "";
    ui.el.btnLogin.disabled = true;
    try {
      const user = await api.login(u, p);
      if (ui.el.inputPass) ui.el.inputPass.value = "";
      ui.log("ok", `Sesión iniciada en AWS como ${user.nombre_usuario} (${user.rol}).`);
      await refreshHealth();
      await loadSessionContext(user);
    } catch (error) {
      ui.log("error", `Error de autenticación: ${error.message}`);
    } finally {
      ui.el.btnLogin.disabled = false;
    }
  });

  ui.el.btnLogout?.addEventListener("click", async () => {
    if (controller.obtenerEstado().armed) {
      controller.desarmar("Cierre de sesión", { requestStop: true, canReachRest: runtime.apiReady });
    }
    ws.disconnect();
    try {
      await api.logout();
    } catch {
      // Continuar limpieza local
    }
    runtime.user = null;
    runtime.vehicles = [];
    runtime.catalogReady = false;
    controller.actualizarCatalogo([]);
    ui.buildGestureLegend(new Map());
    ui.setAuthView(null, [], null);
    ui.log("info", "Sesión cerrada y token eliminado de sessionStorage.");
    syncArmUi();
  });

  ui.el.selectVehicle?.addEventListener("change", async e => {
    const nextId = Number(e.target.value);
    if (!Number.isInteger(nextId) || nextId <= 0) return;
    if (controller.obtenerEstado().armed) {
      controller.desarmar("Cambio de vehículo", { requestStop: true, canReachRest: runtime.apiReady });
    }
    ws.disconnect();
    runtime.vehicleId = nextId;
    await loadVehicleCatalog(nextId);
  });

  ui.el.btnConnectWs?.addEventListener("click", async () => {
    if (ws.isConnected() || ws.connecting) {
      if (controller.obtenerEstado().armed) {
        controller.desarmar("Desconexión manual de WSS", { requestStop: true, canReachRest: runtime.apiReady });
      }
      ws.disconnect();
      return;
    }
    try {
      await ws.connect(runtime.vehicleId);
    } catch (error) {
      ui.log("error", error.message);
    }
  });

  ui.el.btnRefreshHealth?.addEventListener("click", async () => {
    ui.log("info", "Consultando diagnóstico real GET /sistema/salud...");
    const health = await refreshHealth();
    ui.log("info", `Diagnóstico: API=${health.apiLabel}, RDS=${health.rdsLabel}.`);
  });

  // Sliders de umbrales ajustables
  ui.el.inputConfirmMs?.addEventListener("input", e => {
    const v = Number(e.target.value);
    ui.el.valConfirmMs.textContent = `${v} ms`;
    controller.actualizarUmbrales({ confirmMs: v });
  });

  ui.el.inputLossMs?.addEventListener("input", e => {
    const v = Number(e.target.value);
    ui.el.valLossMs.textContent = `${v} ms`;
    controller.actualizarUmbrales({ lossStopMs: v });
  });

  ui.el.inputTiltDeg?.addEventListener("input", e => {
    const v = Number(e.target.value);
    ui.el.valTiltDeg.textContent = `${v}°`;
    runtime.gestureConfig = createDefaultGestureConfig({
      ...runtime.gestureConfig,
      tiltAngleEnterDeg: v,
      tiltAngleExitDeg: Math.max(8, Math.round(v * 0.64))
    });
  });

  ui.el.inputPinchRatio?.addEventListener("input", e => {
    const v = Number(e.target.value);
    ui.el.valPinchRatio.textContent = v.toFixed(2);
    runtime.gestureConfig = createDefaultGestureConfig({
      ...runtime.gestureConfig,
      pinchEnterRatio: v,
      pinchExitRatio: Number((v + 0.1).toFixed(2))
    });
  });

  ui.el.toggleMirror?.addEventListener("change", e => {
    const mirror = Boolean(e.target.checked);
    runtime.gestureConfig = createDefaultGestureConfig({
      ...runtime.gestureConfig,
      mirrorCamera: mirror
    });
    ui.setMirrorVideo(mirror);
    tracker.setMirror(mirror);
    ui.log("info", `Modo espejo ${mirror ? "activado" : "desactivado"}.`);
  });

  // Teclado accesible: Space o Escape dispara DETENER prioritario (fuera de inputs)
  document.addEventListener("keydown", e => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "Space" || e.code === "Escape") {
      e.preventDefault();
      controller.detener(`Atajo de teclado (${e.code})`, { canReachRest: runtime.apiReady });
    }
  });

  // Seguridad al ocultar pestaña: desarmar y solicitar STOP si hay REST (sin depender de cierre de página)
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && controller.obtenerEstado().armed) {
      controller.desarmar("Pestaña oculta (visibilitychange)", {
        requestStop: true,
        canReachRest: runtime.apiReady
      });
      syncArmUi();
    }
  });

  window.addEventListener("pagehide", () => {
    handleStopCamera("Salida de página");
    ws.disconnect({ silent: true });
    if (runtime.healthTimer) clearInterval(runtime.healthTimer);
  });
}

async function bootstrap() {
  bindEvents();
  ui.setIndicator("camera", "muted", "Inactiva");
  ui.setIndicator("ws", "muted", "Desconectado");
  ui.setIndicator("api", "muted", "Sin verificar");
  ui.setIndicator("rds", "muted", "Sin verificar");
  ui.setControllerState(controller.obtenerEstado());
  ui.setCalibrationStatus(null);
  ui.setAuthView(null, [], null);
  syncArmUi();

  ui.log("info", "Aplicación CV iniciada en estado DESARMADO y Modo LOCAL predeterminado.");
  await refreshHealth();

  if (api.isAuthenticated()) {
    try {
      const user = await api.getMe();
      ui.log("ok", `Sesión restaurada para ${user.nombre_usuario} (${user.rol}).`);
      await loadSessionContext(user);
    } catch {
      api.clearToken();
      ui.setAuthView(null, [], null);
    }
  }

  runtime.healthTimer = setInterval(() => {
    void refreshHealth();
  }, APP_CONFIG.HEALTH_POLL_INTERVAL_MS);
}

void bootstrap();
