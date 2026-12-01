// Pruebas unitarias deterministas con landmarks sintéticos (21 puntos por mano)
// Cubre los 13 movimientos del Terreneitor (B..N) + DETENER prioritario.
// Ejecutar con: node --test tests/gesture-engine.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import {
  analyzeSingleHand,
  createDefaultGestureConfig,
  createNeutralCalibration,
  evaluateHands
} from "../js/gesture-engine.js";
import { CommandController, CONTROL_STATES } from "../js/command-controller.js";

function buildSyntheticHand({
  wristX = 0.5,
  wristY = 0.56,
  palmLength = 0.14,
  tiltDeg = 0,
  fingers = {},
  pinch = false,
  thumbPose = null
} = {}) {
  const rad = (tiltDeg * Math.PI) / 180;
  const ux = Math.sin(rad);
  const uy = -Math.cos(rad);
  const rx = Math.cos(rad);
  const ry = Math.sin(rad);

  const pt = (along, side) => ({
    x: wristX + ux * along * palmLength + rx * side * palmLength,
    y: wristY + uy * along * palmLength + ry * side * palmLength,
    z: 0
  });

  const lm = new Array(21);
  lm[0] = pt(0, 0);

  const placeFinger = (baseIdx, sideOffset, state = "extended") => {
    lm[baseIdx] = pt(1.0, sideOffset);
    if (state === "extended") {
      lm[baseIdx + 1] = pt(1.45, sideOffset);
      lm[baseIdx + 2] = pt(1.8, sideOffset);
      lm[baseIdx + 3] = pt(2.1, sideOffset);
    } else if (state === "flexed") {
      lm[baseIdx + 1] = pt(1.18, sideOffset);
      lm[baseIdx + 2] = pt(0.92, sideOffset + 0.03);
      lm[baseIdx + 3] = pt(0.7, sideOffset + 0.02);
    } else {
      lm[baseIdx + 1] = pt(1.36, sideOffset);
      lm[baseIdx + 2] = pt(1.5, sideOffset + 0.24);
      lm[baseIdx + 3] = pt(1.45, sideOffset + 0.52);
    }
  };

  placeFinger(5, -0.32, fingers.index || "extended");
  placeFinger(9, 0.0, fingers.middle || "extended");
  placeFinger(13, 0.3, fingers.ring || "extended");
  placeFinger(17, 0.58, fingers.pinky || "extended");

  if (thumbPose === "up") {
    lm[1] = { x: wristX + 0.02, y: wristY - 0.02, z: 0 };
    lm[2] = { x: wristX + 0.02, y: wristY - palmLength * 0.4, z: 0 };
    lm[3] = { x: wristX + 0.02, y: wristY - palmLength * 0.95, z: 0 };
    lm[4] = { x: wristX + 0.02, y: wristY - palmLength * 1.45, z: 0 };
    return lm;
  }

  if (thumbPose === "down") {
    lm[1] = { x: wristX - 0.02, y: wristY + 0.02, z: 0 };
    lm[2] = { x: wristX - 0.02, y: wristY + palmLength * 0.4, z: 0 };
    lm[3] = { x: wristX - 0.02, y: wristY + palmLength * 0.95, z: 0 };
    lm[4] = { x: wristX - 0.02, y: wristY + palmLength * 1.45, z: 0 };
    return lm;
  }

  const thumbState = fingers.thumb || "extended";
  lm[1] = pt(0.32, -0.35);
  lm[2] = pt(0.62, -0.58);
  if (pinch) {
    lm[6] = pt(1.32, -0.34);
    lm[7] = pt(1.46, -0.44);
    lm[8] = pt(1.42, -0.56);
    lm[3] = pt(1.02, -0.68);
    lm[4] = pt(1.26, -0.6);
  } else if (thumbState === "extended") {
    lm[3] = pt(0.92, -0.82);
    lm[4] = pt(1.22, -1.04);
  } else {
    lm[3] = pt(0.85, -0.3);
    lm[4] = pt(0.92, -0.05);
  }

  return lm;
}

const FIST_FINGERS = { thumb: "flexed", index: "flexed", middle: "flexed", ring: "flexed", pinky: "flexed" };
const ONE_FINGER = { thumb: "flexed", index: "extended", middle: "flexed", ring: "flexed", pinky: "flexed" };
const TWO_FINGERS = { thumb: "flexed", index: "extended", middle: "extended", ring: "flexed", pinky: "flexed" };

test("1. Sin manos devuelve NO_HANDS", () => {
  const res = evaluateHands([]);
  assert.equal(res.symbol, "NO_HANDS");
  assert.equal(res.immediateStop, false);
});

test("2. Mano izquierda: los 8 desplazamientos (B, C, M, N, G, I, D, F), histéresis y puño reposo", () => {
  const uprightLm = buildSyntheticHand({ wristX: 0.35, wristY: 0.56, tiltDeg: 0 });
  const cal = createNeutralCalibration(analyzeSingleHand(uprightLm, "Left", 0.96), 1000);

  // Palma arriba -> B (AVANZAR)
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.96, landmarks: uprightLm }], { calibration: cal }).symbol, "MOVE_FORWARD");
  // Pulgar abajo -> C (RETROCEDER)
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: -90, fingers: FIST_FINGERS, thumbPose: "down" }) }], { calibration: cal }).symbol, "MOVE_BACKWARD");
  // Palma inclinada izq/der -> M/N (GIRO) + histéresis
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: -28 }) }], { calibration: cal }).symbol, "TURN_LEFT");
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: -15 }) }], { calibration: cal, previousSymbol: "TURN_LEFT" }).symbol, "TURN_LEFT");
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: 28 }) }], { calibration: cal }).symbol, "TURN_RIGHT");
  // 1 dedo izq/der -> G/I (RECTO IZQUIERDA / DERECHA)
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: -45, fingers: ONE_FINGER }) }], { calibration: cal }).symbol, "STRAFE_LEFT");
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: 45, fingers: ONE_FINGER }) }], { calibration: cal }).symbol, "STRAFE_RIGHT");
  // 2 dedos izq/der -> D/F (DIAGONAL IZQUIERDA / DERECHA)
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: -28, fingers: TWO_FINGERS }) }], { calibration: cal }).symbol, "DIAG_LEFT");
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: 28, fingers: TWO_FINGERS }) }], { calibration: cal }).symbol, "DIAG_RIGHT");
  // Puño izq -> NEUTRAL
  assert.equal(evaluateHands([{ handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ fingers: FIST_FINGERS }) }], { calibration: cal }).symbol, "NEUTRAL");
});

test("3. Mano derecha: los 5 mecanismos (E, H, K, L, J) y puño reposo", () => {
  // Pinza / OK -> E
  assert.equal(evaluateHands([{ handedness: "Right", handednessScore: 0.94, landmarks: buildSyntheticHand({ pinch: true, fingers: { middle: "extended", ring: "extended", pinky: "extended" } }) }]).symbol, "MECH_LIGHTS");
  // 1 dedo -> H
  assert.equal(evaluateHands([{ handedness: "Right", handednessScore: 0.94, landmarks: buildSyntheticHand({ fingers: ONE_FINGER }) }]).symbol, "MECH_POSTURE");
  // 2 dedos -> K
  assert.equal(evaluateHands([{ handedness: "Right", handednessScore: 0.94, landmarks: buildSyntheticHand({ fingers: TWO_FINGERS }) }]).symbol, "MECH_MUSIC");
  // Pulgar arriba -> L
  assert.equal(evaluateHands([{ handedness: "Right", handednessScore: 0.94, landmarks: buildSyntheticHand({ tiltDeg: 90, fingers: FIST_FINGERS, thumbPose: "up" }) }]).symbol, "MECH_SPIN_360");
  // Palma abierta derecha -> J (DEMO)
  assert.equal(evaluateHands([{ handedness: "Right", handednessScore: 0.94, landmarks: buildSyntheticHand({ fingers: { thumb: "extended", index: "extended", middle: "extended", ring: "extended", pinky: "extended" } }) }]).symbol, "MECH_DEMO");
  // Puño derecho -> NEUTRAL
  assert.equal(evaluateHands([{ handedness: "Right", handednessScore: 0.94, landmarks: buildSyntheticHand({ fingers: FIST_FINGERS }) }]).symbol, "NEUTRAL");
});

test("4. Ambos puños cerrados activan STOP_BOTH_FISTS inmediato y gesto simultáneo activa CONFLICT", () => {
  const bothFists = evaluateHands([
    { handedness: "Left", handednessScore: 0.97, landmarks: buildSyntheticHand({ fingers: FIST_FINGERS }) },
    { handedness: "Right", handednessScore: 0.97, landmarks: buildSyntheticHand({ fingers: FIST_FINGERS }) }
  ]);
  assert.equal(bothFists.symbol, "STOP_BOTH_FISTS");
  assert.equal(bothFists.immediateStop, true);

  const conflict = evaluateHands([
    { handedness: "Left", handednessScore: 0.95, landmarks: buildSyntheticHand({ tiltDeg: 0 }) },
    { handedness: "Right", handednessScore: 0.95, landmarks: buildSyntheticHand({ fingers: TWO_FINGERS }) }
  ]);
  assert.equal(conflict.symbol, "CONFLICT");
  assert.equal(conflict.immediateStop, true);
});

test("5. Postura intermedia no asignada devuelve AMBIGUOUS", () => {
  const amb = evaluateHands([{
    handedness: "Right",
    handednessScore: 0.9,
    landmarks: buildSyntheticHand({ fingers: { thumb: "flexed", index: "mid", middle: "mid", ring: "flexed", pinky: "flexed" } })
  }]);
  assert.equal(amb.symbol, "AMBIGUOUS");
});

test("6. CommandController respeta confirmación 250 ms, anti-ráfagas, pérdida 200 ms y respuestas tardías tras STOP", async () => {
  let sentMoves = [];
  let sentStops = 0;
  let resolveSlowHttp;

  const adapter = {
    sendCommand: cmd => {
      sentMoves.push(cmd.codigo);
      return new Promise(resolve => {
        resolveSlowHttp = () => resolve({ status: 200, data: { ok: true } });
      });
    },
    sendStop: async () => {
      sentStops += 1;
      return { status: 200, data: { stopped: true } };
    }
  };

  const ctrl = new CommandController({ confirmMs: 250, lossStopMs: 200, localMode: false, adapter });
  assert.throws(() => ctrl.armar({ apiReady: false, wsReady: true, authenticated: true, catalogReady: true }));

  ctrl.actualizarCatalogo([
    { id_comando: 1, nombre: "AVANZAR", codigo: "B", activo: true },
    { id_comando: 9, nombre: "DEMO", codigo: "J", activo: true }
  ]);
  ctrl.armar({ apiReady: true, wsReady: true, authenticated: true, catalogReady: true });
  assert.equal(ctrl.obtenerEstado().state, CONTROL_STATES.ARMED);

  ctrl.actualizar({ symbol: "MOVE_FORWARD", immediateStop: false }, 1000);
  ctrl.actualizar({ symbol: "MOVE_FORWARD", immediateStop: false }, 1200);
  assert.equal(sentMoves.length, 0);

  ctrl.actualizar({ symbol: "MOVE_FORWARD", immediateStop: false }, 1260);
  ctrl.actualizar({ symbol: "MOVE_FORWARD", immediateStop: false }, 1400);
  assert.deepEqual(sentMoves, ["B"]);

  ctrl.actualizar({ symbol: "STOP_BOTH_FISTS", immediateStop: true, reason: "Ambos puños" }, 1650);
  assert.equal(sentStops, 1);

  resolveSlowHttp();
  await Promise.resolve();
  assert.equal(ctrl.obtenerEstado().activeSymbol, "STOP");

  ctrl.actualizar({ symbol: "MECH_DEMO", immediateStop: false }, 2000);
  ctrl.actualizar({ symbol: "MECH_DEMO", immediateStop: false }, 2260);
  resolveSlowHttp();
  await Promise.resolve();
  assert.deepEqual(sentMoves, ["B", "J"]);

  ctrl.actualizar({ symbol: "NO_HANDS", immediateStop: false }, 2400);
  ctrl.actualizar({ symbol: "NO_HANDS", immediateStop: false }, 2610);
  assert.equal(sentStops, 2);

  ctrl.manejarFalloCanal("WSS desconectado", { canReachRest: false });
  assert.equal(ctrl.obtenerEstado().state, CONTROL_STATES.ERROR);
  assert.equal(ctrl.obtenerEstado().armed, false);
});

test("7. createDefaultGestureConfig permite sobrescribir umbrales", () => {
  const cfg = createDefaultGestureConfig({ tiltAngleEnterDeg: 28, pinchEnterRatio: 0.35 });
  assert.equal(cfg.tiltAngleEnterDeg, 28);
  assert.equal(cfg.pinchEnterRatio, 0.35);
});
