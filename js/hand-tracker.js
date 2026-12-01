// Integración de MediaPipe Tasks Vision Hand Landmarker (modo VIDEO, numHands: 2).
// Dibuja 21 landmarks, conexiones, vector 0->9, zona calibrada y etiquetas sin invertir texto.

import { APP_CONFIG } from "./config.js";
import { HAND_CONNECTIONS, LANDMARK } from "./gesture-engine.js";

export class HandTracker {
  constructor(videoElement, canvasElement, { onResults, onError } = {}) {
    this.video = videoElement;
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext("2d");
    this.onResults = typeof onResults === "function" ? onResults : () => {};
    this.onError = typeof onError === "function" ? onError : () => {};

    this.landmarker = null;
    this.loading = false;
    this.ready = false;
    this.running = false;
    this.rafId = null;

    this.lastVideoTime = -1;
    this.lastTimestampMs = 0;
    this.lastFrameProcessedMs = 0;
    this.mirrorCamera = APP_CONFIG.DEFAULT_THRESHOLDS.mirrorCamera;
    this.calibration = null;
    this.latestGestureSummary = null;
  }

  setMirror(mirror) {
    this.mirrorCamera = Boolean(mirror);
  }

  setCalibration(calibration) {
    this.calibration = calibration;
  }

  setGestureSummary(summary) {
    this.latestGestureSummary = summary;
  }

  async init() {
    if (this.ready && this.landmarker) return;
    if (this.loading) return;
    this.loading = true;

    try {
      const visionModule = await import(APP_CONFIG.MEDIAPIPE.MODULE_URL);
      const { FilesetResolver, HandLandmarker } = visionModule;
      if (!FilesetResolver || !HandLandmarker) {
        throw new Error("No se pudieron cargar HandLandmarker y FilesetResolver desde MediaPipe.");
      }

      const fileset = await FilesetResolver.forVisionTasks(APP_CONFIG.MEDIAPIPE.WASM_ROOT);
      const baseOptions = {
        modelAssetPath: APP_CONFIG.MEDIAPIPE.MODEL_URL,
        delegate: "GPU"
      };
      const options = {
        baseOptions,
        runningMode: "VIDEO",
        numHands: APP_CONFIG.MEDIAPIPE.NUM_HANDS,
        minHandDetectionConfidence: APP_CONFIG.MEDIAPIPE.MIN_DETECTION_CONFIDENCE,
        minHandPresenceConfidence: APP_CONFIG.MEDIAPIPE.MIN_PRESENCE_CONFIDENCE,
        minTrackingConfidence: APP_CONFIG.MEDIAPIPE.MIN_TRACKING_CONFIDENCE
      };

      try {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, options);
      } catch {
        // Fallback seguro a CPU si WebGL/GPU no está disponible en el dispositivo
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          ...options,
          baseOptions: {
            modelAssetPath: APP_CONFIG.MEDIAPIPE.MODEL_URL,
            delegate: "CPU"
          }
        });
      }

      this.ready = true;
    } catch (error) {
      this.ready = false;
      throw new Error(`Fallo al inicializar MediaPipe Hand Landmarker: ${error.message || error}`);
    } finally {
      this.loading = false;
    }
  }

  startLoop() {
    if (!this.ready || !this.landmarker) {
      throw new Error("El modelo de MediaPipe aún no está inicializado.");
    }
    if (this.running) return;
    this.running = true;
    this.lastVideoTime = -1;

    const minFrameIntervalMs = 1000 / Math.max(APP_CONFIG.MEDIAPIPE.TARGET_FPS || 30, 10);

    const tick = () => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(tick);

      if (!this.video || this.video.readyState < 2 || this.video.videoWidth === 0) {
        return;
      }

      const now = performance.now();
      if (now - this.lastFrameProcessedMs < minFrameIntervalMs) {
        return;
      }

      // Evitar inferencias duplicadas sobre el mismo fotograma
      if (this.video.currentTime === this.lastVideoTime) {
        return;
      }

      this.lastVideoTime = this.video.currentTime;
      this.lastFrameProcessedMs = now;
      const monotonicTs = Math.max(Math.round(now), this.lastTimestampMs + 1);
      this.lastTimestampMs = monotonicTs;

      try {
        const rawResult = this.landmarker.detectForVideo(this.video, monotonicTs);
        const hands = this.#normalizeHands(rawResult);
        this.onResults(hands, monotonicTs);
        this.#drawOverlay(hands);
      } catch (error) {
        this.stopLoop();
        this.onError(error);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.clearCanvas();
  }

  clearCanvas() {
    if (this.ctx && this.canvas) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  close() {
    this.stopLoop();
    if (this.landmarker && typeof this.landmarker.close === "function") {
      try {
        this.landmarker.close();
      } catch {
        // Ignorar
      }
    }
    this.landmarker = null;
    this.ready = false;
  }

  #normalizeHands(rawResult) {
    const list = [];
    const landmarksList = rawResult?.landmarks || [];
    const handednessList = rawResult?.handednesses || [];

    for (let i = 0; i < landmarksList.length; i += 1) {
      const rawPoints = landmarksList[i];
      const handedInfo = handednessList[i]?.[0];
      const rawLabel = handedInfo?.categoryName || "Unknown";
      const score = typeof handedInfo?.score === "number" ? handedInfo.score : 0;

      // MediaPipe HandLandmarker ya clasifica la lateralidad asumiendo cámara frontal (selfie):
      // rawLabel "Left" corresponde a la mano izquierda anatómica del usuario y "Right" a la derecha.
      // Solo espejeamos la coordenada X cuando la vista en pantalla está en modo espejo frontal
      // para que el esqueleto y los giros izquierda/derecha coincidan con la vista real del usuario.
      const anatomicalHand = rawLabel;

      const points = rawPoints.map(pt => ({
        x: this.mirrorCamera ? 1 - pt.x : pt.x,
        y: pt.y,
        z: pt.z ?? 0
      }));

      list.push({
        handedness: anatomicalHand,
        rawHandedness: rawLabel,
        handednessScore: score,
        landmarks: points
      });
    }

    return list;
  }

  #drawOverlay(hands) {
    const ctx = this.ctx;
    if (!ctx || !this.canvas) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Guía angular de zona central para mano izquierda cuando está presente
    const leftSummary = this.latestGestureSummary?.left;
    if (leftSummary) {
      const baseAngle = this.calibration?.calibrated ? this.calibration.tiltAngleDeg : 0;
      const wx = leftSummary.wrist.x * w;
      const wy = leftSummary.wrist.y * h;
      const radius = Math.max(48, leftSummary.palmLength * w * 0.95);
      const halfAngleRad = (APP_CONFIG.DEFAULT_THRESHOLDS.tiltAngleEnterDeg * Math.PI) / 180;
      const centerRad = ((baseAngle - 90) * Math.PI) / 180;

      ctx.save();
      ctx.strokeStyle = "rgba(57, 230, 163, 0.5)";
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(wx + Math.cos(centerRad - halfAngleRad) * radius, wy + Math.sin(centerRad - halfAngleRad) * radius);
      ctx.moveTo(wx, wy);
      ctx.lineTo(wx + Math.cos(centerRad + halfAngleRad) * radius, wy + Math.sin(centerRad + halfAngleRad) * radius);
      ctx.stroke();
      ctx.restore();
    }

    for (const hand of hands) {
      const isLeft = hand.handedness === "Left";
      const strokeColor = isLeft ? "#ff4da6" : "#39e6a3";
      const pointColor = isLeft ? "#ff9fd0" : "#8ef7ce";
      const pts = hand.landmarks;

      // Conexiones anatómicas
      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
        const a = pts[startIdx];
        const b = pts[endIdx];
        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.stroke();
      }

      // Vector 0 -> 9 destacado (inclinación y escala de palma)
      const wrist = pts[LANDMARK.WRIST];
      const mcp9 = pts[LANDMARK.MIDDLE_MCP];
      ctx.strokeStyle = "#ffd166";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(wrist.x * w, wrist.y * h);
      ctx.lineTo(mcp9.x * w, mcp9.y * h);
      ctx.stroke();

      // Línea de pinza 4 - 8 en mano derecha
      if (!isLeft) {
        const t4 = pts[LANDMARK.THUMB_TIP];
        const i8 = pts[LANDMARK.INDEX_TIP];
        ctx.strokeStyle = "rgba(120, 215, 255, 0.85)";
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(t4.x * w, t4.y * h);
        ctx.lineTo(i8.x * w, i8.y * h);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 21 landmarks numerados en puntos clave
      for (let idx = 0; idx < pts.length; idx += 1) {
        const pt = pts[idx];
        const isKey = idx === 0 || idx === 4 || idx === 8 || idx === 9;
        ctx.beginPath();
        ctx.arc(pt.x * w, pt.y * h, isKey ? 5.5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = isKey ? "#ffffff" : pointColor;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = isKey ? strokeColor : "#120b18";
        ctx.stroke();
      }

      // Etiqueta de mano (texto siempre legible, sin espejo)
      const labelText = `${isLeft ? "IZQUIERDA · Desplazamiento" : "DERECHA · Mecanismos"} (${Math.round(hand.handednessScore * 100)}%)`;
      const lx = Math.max(10, Math.min(w - 250, wrist.x * w - 90));
      const ly = Math.max(26, Math.min(h - 14, wrist.y * h + 28));

      ctx.font = "700 13px system-ui, sans-serif";
      const metrics = ctx.measureText(labelText);
      const padX = 8;
      ctx.fillStyle = "rgba(18, 11, 24, 0.86)";
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(lx - padX, ly - 16, metrics.width + padX * 2, 24, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(labelText, lx, ly);
      ctx.restore();
    }
  }
}
