// Capa de interfaz (DOM) segura: usa exclusivamente textContent para datos remotos y mensajes.
// Sin innerHTML con datos de API/WSS; mantiene indicadores independientes y consola acotada.

import { APP_CONFIG, GESTURE_CATALOG_MAP } from "./config.js";
import { CONTROL_STATES } from "./command-controller.js";

function formatTime(ts = Date.now()) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

export class UiController {
  constructor() {
    this.el = {
      // Indicadores independientes
      indCameraDot: document.getElementById("ind-camera-dot"),
      indCameraText: document.getElementById("ind-camera-text"),
      indWsDot: document.getElementById("ind-ws-dot"),
      indWsText: document.getElementById("ind-ws-text"),
      indApiDot: document.getElementById("ind-api-dot"),
      indApiText: document.getElementById("ind-api-text"),
      indRdsDot: document.getElementById("ind-rds-dot"),
      indRdsText: document.getElementById("ind-rds-text"),

      // Video y overlay
      video: document.getElementById("camera-video"),
      canvas: document.getElementById("landmark-canvas"),
      cameraPlaceholder: document.getElementById("camera-placeholder"),
      cameraBadge: document.getElementById("camera-status-badge"),
      handLeftBadge: document.getElementById("hand-left-badge"),
      handRightBadge: document.getElementById("hand-right-badge"),
      calibrationBadge: document.getElementById("calibration-badge"),

      // Botones principales
      btnStartCamera: document.getElementById("btn-start-camera"),
      btnStopCamera: document.getElementById("btn-stop-camera"),
      btnCalibrate: document.getElementById("btn-calibrate"),
      btnResetCalibrate: document.getElementById("btn-reset-calibrate"),
      toggleLocalMode: document.getElementById("toggle-local-mode"),
      btnArmSend: document.getElementById("btn-arm-send"),
      btnStopPriority: document.getElementById("btn-stop-priority"),
      btnClearConsole: document.getElementById("btn-clear-console"),

      // Sesión AWS y vehículo
      authForm: document.getElementById("aws-auth-form"),
      inputUser: document.getElementById("aws-username"),
      inputPass: document.getElementById("aws-password"),
      btnLogin: document.getElementById("btn-aws-login"),
      btnLogout: document.getElementById("btn-aws-logout"),
      authSessionBox: document.getElementById("aws-session-box"),
      authUserLabel: document.getElementById("aws-user-label"),
      selectVehicle: document.getElementById("select-vehicle"),
      btnConnectWs: document.getElementById("btn-connect-ws"),
      btnRefreshHealth: document.getElementById("btn-refresh-health"),

      // Umbrales ajustables
      inputConfirmMs: document.getElementById("cfg-confirm-ms"),
      valConfirmMs: document.getElementById("val-confirm-ms"),
      inputLossMs: document.getElementById("cfg-loss-ms"),
      valLossMs: document.getElementById("val-loss-ms"),
      inputTiltDeg: document.getElementById("cfg-tilt-deg"),
      valTiltDeg: document.getElementById("val-tilt-deg"),
      inputPinchRatio: document.getElementById("cfg-pinch-ratio"),
      valPinchRatio: document.getElementById("val-pinch-ratio"),
      toggleMirror: document.getElementById("cfg-mirror"),

      // Estados y trazabilidad separada (Gesto / Comando / HTTP / WSS)
      controllerStateBadge: document.getElementById("controller-state-badge"),
      gestureSymbol: document.getElementById("out-gesture-symbol"),
      gestureReason: document.getElementById("out-gesture-reason"),
      gestureMetrics: document.getElementById("out-gesture-metrics"),
      cmdRequested: document.getElementById("out-cmd-requested"),
      cmdRequestedMeta: document.getElementById("out-cmd-requested-meta"),
      httpStatus: document.getElementById("out-http-status"),
      httpMeta: document.getElementById("out-http-meta"),
      wsEventType: document.getElementById("out-ws-event"),
      wsEventMeta: document.getElementById("out-ws-meta"),

      // Leyenda y consola
      legendBody: document.getElementById("gesture-legend-body"),
      consoleList: document.getElementById("event-console-list"),
      consoleCount: document.getElementById("console-count")
    };

    this.legendRows = new Map();
    this.buildGestureLegend();
  }

  buildGestureLegend(catalogMap = new Map()) {
    const tbody = this.el.legendBody;
    if (!tbody) return;
    tbody.replaceChildren();
    this.legendRows.clear();

    for (const item of GESTURE_CATALOG_MAP) {
      const tr = document.createElement("tr");
      tr.dataset.symbol = item.symbol;

      const tdHand = document.createElement("td");
      const handSpan = document.createElement("span");
      handSpan.className =
        item.hand === "Left"
          ? "hand-pill hand-left"
          : item.hand === "Right"
            ? "hand-pill hand-right"
            : "hand-pill hand-both";
      handSpan.textContent = item.hand === "Left" ? "Izquierda" : item.hand === "Right" ? "Derecha" : "Ambas";
      tdHand.appendChild(handSpan);

      const tdGesture = document.createElement("td");
      tdGesture.textContent = item.gestureLabel;

      const tdCmd = document.createElement("td");
      const real = catalogMap.get(item.commandCode);
      const codeStrong = document.createElement("strong");
      codeStrong.textContent = item.commandCode;
      const nameText = document.createTextNode(` · ${real ? real.nombre : item.fallbackName}`);
      tdCmd.append(codeStrong, nameText);

      const tdCatalog = document.createElement("td");
      tdCatalog.className = "text-end";
      const statusSpan = document.createElement("span");
      if (item.commandCode === "STOP") {
        statusSpan.className = "cat-pill cat-stop";
        statusSpan.textContent = "POST /detener";
      } else if (real) {
        statusSpan.className = "cat-pill cat-ok";
        statusSpan.textContent = `ID #${real.id_comando}`;
      } else {
        statusSpan.className = "cat-pill cat-local";
        statusSpan.textContent = "Local / sin cargar";
      }
      tdCatalog.appendChild(statusSpan);

      tr.append(tdHand, tdGesture, tdCmd, tdCatalog);
      tbody.appendChild(tr);
      this.legendRows.set(item.symbol, tr);
    }
  }

  highlightGestureSymbol(symbol) {
    for (const [sym, tr] of this.legendRows.entries()) {
      tr.classList.toggle("legend-active", sym === symbol);
    }
  }

  setIndicator(which, level, text) {
    const dotMap = {
      camera: [this.el.indCameraDot, this.el.indCameraText],
      ws: [this.el.indWsDot, this.el.indWsText],
      api: [this.el.indApiDot, this.el.indApiText],
      rds: [this.el.indRdsDot, this.el.indRdsText]
    };
    const pair = dotMap[which];
    if (!pair || !pair[0] || !pair[1]) return;
    pair[0].className = `status-dot dot-${level}`;
    pair[1].textContent = text;
  }

  setCameraActive(active, message) {
    if (this.el.cameraPlaceholder) {
      this.el.cameraPlaceholder.hidden = active;
    }
    if (this.el.btnStartCamera) this.el.btnStartCamera.disabled = active;
    if (this.el.btnStopCamera) this.el.btnStopCamera.disabled = !active;
    if (this.el.btnCalibrate) this.el.btnCalibrate.disabled = !active;
    if (this.el.cameraBadge) {
      this.el.cameraBadge.textContent = message || (active ? "Cámara activa · Local" : "Cámara detenida");
    }
  }

  setMirrorVideo(mirrored) {
    if (this.el.video) {
      this.el.video.classList.toggle("mirrored", Boolean(mirrored));
    }
  }

  setCalibrationStatus(calibration) {
    if (!this.el.calibrationBadge) return;
    if (calibration?.calibrated) {
      this.el.calibrationBadge.textContent = `Calibrado (θ₀=${calibration.tiltAngleDeg}°, Y₀=${Math.round(calibration.wristY * 100)}%)`;
      this.el.calibrationBadge.className = "overlay-pill pill-ok";
    } else {
      this.el.calibrationBadge.textContent = "Sin calibrar (valores base)";
      this.el.calibrationBadge.className = "overlay-pill pill-muted";
    }
  }

  setControllerState(ctrlState) {
    const badge = this.el.controllerStateBadge;
    if (!badge) return;
    badge.textContent = ctrlState.state;
    badge.className = "state-badge";
    if (ctrlState.state === CONTROL_STATES.ARMED) badge.classList.add("state-armed");
    else if (ctrlState.state === CONTROL_STATES.SENDING) badge.classList.add("state-sending");
    else if (ctrlState.state === CONTROL_STATES.LOCAL) badge.classList.add("state-local");
    else if (ctrlState.state === CONTROL_STATES.ERROR) badge.classList.add("state-error");
    else badge.classList.add("state-disarmed");
  }

  updateArmButton({ localMode, armed, canArm }) {
    const btn = this.el.btnArmSend;
    if (!btn) return;
    if (localMode) {
      btn.disabled = true;
      btn.textContent = "Envío deshabilitado (Modo Local)";
      btn.classList.remove("btn-armed-active");
      return;
    }
    if (armed) {
      btn.disabled = false;
      btn.textContent = "Desarmar envío real";
      btn.classList.add("btn-armed-active");
      return;
    }
    btn.disabled = !canArm;
    btn.textContent = canArm ? "Habilitar envío real (Armar)" : "Habilitar envío (requiere API + WSS)";
    btn.classList.remove("btn-armed-active");
  }

  setAuthView(user, vehicles = [], selectedVehicleId = null) {
    const loggedIn = Boolean(user);
    if (this.el.authForm) this.el.authForm.hidden = loggedIn;
    if (this.el.authSessionBox) this.el.authSessionBox.hidden = !loggedIn;
    if (this.el.authUserLabel && user) {
      this.el.authUserLabel.textContent = `${user.nombre_usuario} (${user.rol})`;
    }
    if (this.el.selectVehicle) {
      this.el.selectVehicle.replaceChildren();
      if (!loggedIn || vehicles.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = loggedIn ? "Sin vehículos autorizados" : "Inicia sesión para cargar unidades";
        this.el.selectVehicle.appendChild(opt);
        this.el.selectVehicle.disabled = true;
      } else {
        for (const v of vehicles) {
          const opt = document.createElement("option");
          opt.value = String(v.id_vehiculo);
          const estado = v.estado_comercial ? ` · ${v.estado_comercial}` : "";
          opt.textContent = `#${v.id_vehiculo} ${v.nombre || v.nombre_modelo || "Vehículo"}${estado}`;
          this.el.selectVehicle.appendChild(opt);
        }
        this.el.selectVehicle.disabled = false;
        if (selectedVehicleId && vehicles.some(v => Number(v.id_vehiculo) === Number(selectedVehicleId))) {
          this.el.selectVehicle.value = String(selectedVehicleId);
        }
      }
    }
    if (this.el.btnConnectWs) {
      this.el.btnConnectWs.disabled = !loggedIn || vehicles.length === 0;
    }
  }

  setWsButtonState(connected) {
    if (!this.el.btnConnectWs) return;
    this.el.btnConnectWs.textContent = connected ? "Desconectar WSS" : "Conectar WSS";
  }

  updateGestureReadout(evaluation) {
    if (!evaluation) return;
    this.highlightGestureSymbol(evaluation.symbol);

    if (this.el.handLeftBadge) {
      if (evaluation.left) {
        this.el.handLeftBadge.textContent = `Izq: θ=${evaluation.left.tiltAngleDeg}° · lat=${Math.round(evaluation.left.handednessScore * 100)}%`;
        this.el.handLeftBadge.className = "overlay-pill pill-left";
      } else {
        this.el.handLeftBadge.textContent = "Izq: no detectada";
        this.el.handLeftBadge.className = "overlay-pill pill-muted";
      }
    }

    if (this.el.handRightBadge) {
      if (evaluation.right) {
        this.el.handRightBadge.textContent = `Der: dedos=${evaluation.right.extendedCount} · pinza=${evaluation.right.pinchRatio.toFixed(2)} · lat=${Math.round(evaluation.right.handednessScore * 100)}%`;
        this.el.handRightBadge.className = "overlay-pill pill-right";
      } else {
        this.el.handRightBadge.textContent = "Der: no detectada";
        this.el.handRightBadge.className = "overlay-pill pill-muted";
      }
    }

    if (this.el.gestureSymbol) {
      this.el.gestureSymbol.textContent = evaluation.symbol;
    }
    if (this.el.gestureReason) {
      this.el.gestureReason.textContent = evaluation.reason || "—";
    }
    if (this.el.gestureMetrics) {
      const heurPct = Math.round((evaluation.heuristicScore || 0) * 100);
      const latPct = Math.round((evaluation.handednessScore || 0) * 100);
      this.el.gestureMetrics.textContent = `Score heurístico: ${heurPct}% · Confianza lateralidad MediaPipe: ${latPct}%`;
    }
  }

  updateCommandRequested(label, meta) {
    if (this.el.cmdRequested) this.el.cmdRequested.textContent = label;
    if (this.el.cmdRequestedMeta) this.el.cmdRequestedMeta.textContent = meta;
  }

  updateHttpStatus(label, meta, level = "neutral") {
    if (this.el.httpStatus) {
      this.el.httpStatus.textContent = label;
      this.el.httpStatus.className = `trace-value trace-${level}`;
    }
    if (this.el.httpMeta) this.el.httpMeta.textContent = meta;
  }

  updateWsEvent(label, meta, level = "neutral") {
    if (this.el.wsEventType) {
      this.el.wsEventType.textContent = label;
      this.el.wsEventType.className = `trace-value trace-${level}`;
    }
    if (this.el.wsEventMeta) this.el.wsEventMeta.textContent = meta;
  }

  log(level, message, ts = Date.now()) {
    const list = this.el.consoleList;
    if (!list) return;

    const item = document.createElement("li");
    item.className = `console-entry entry-${level}`;

    const timeSpan = document.createElement("span");
    timeSpan.className = "console-time";
    timeSpan.textContent = `[${formatTime(ts)}]`;

    const levelSpan = document.createElement("span");
    levelSpan.className = "console-level";
    levelSpan.textContent = String(level || "info").toUpperCase();

    const msgSpan = document.createElement("span");
    msgSpan.className = "console-msg";
    msgSpan.textContent = String(message || "");

    item.append(timeSpan, levelSpan, msgSpan);
    list.prepend(item);

    while (list.children.length > APP_CONFIG.CONSOLE_MAX_ENTRIES) {
      list.lastElementChild.remove();
    }

    if (this.el.consoleCount) {
      this.el.consoleCount.textContent = `${list.children.length}/${APP_CONFIG.CONSOLE_MAX_ENTRIES}`;
    }
  }

  clearConsole() {
    if (this.el.consoleList) this.el.consoleList.replaceChildren();
    if (this.el.consoleCount) this.el.consoleCount.textContent = `0/${APP_CONFIG.CONSOLE_MAX_ENTRIES}`;
  }
}
