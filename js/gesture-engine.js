// Motor puro de geometría y clasificación de gestos de ambas manos (21 landmarks MediaPipe).
// Cubre los 13 movimientos completos del catálogo Terreneitor (B..N) + DETENER prioritario.
// Sin dependencias de DOM, red ni APIs del navegador: reutilizable directamente en CONTROL.

export const LANDMARK = Object.freeze({
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20
});

export const HAND_CONNECTIONS = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17]
]);

export function createDefaultGestureConfig(overrides = {}) {
  return {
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
    ...overrides
  };
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function distance2D(a, b) {
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  return Math.hypot(dx, dy);
}

export function distance3D(a, b) {
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(dx, dy, dz);
}

export function angle3DDeg(a, b, c) {
  const v1x = (a.x ?? 0) - (b.x ?? 0);
  const v1y = (a.y ?? 0) - (b.y ?? 0);
  const v1z = (a.z ?? 0) - (b.z ?? 0);
  const v2x = (c.x ?? 0) - (b.x ?? 0);
  const v2y = (c.y ?? 0) - (b.y ?? 0);
  const v2z = (c.z ?? 0) - (b.z ?? 0);
  const mag1 = Math.hypot(v1x, v1y, v1z);
  const mag2 = Math.hypot(v2x, v2y, v2z);
  if (mag1 < 1e-6 || mag2 < 1e-6) return 0;
  const cos = clamp((v1x * v2x + v1y * v2y + v1z * v2z) / (mag1 * mag2), -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

export function normalizeAngleDelta(deg) {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function classifyFinger(lm, mcp, pip, dip, tip, palmLength, cfg) {
  const pipAngle = angle3DDeg(lm[mcp], lm[pip], lm[dip]);
  const dipAngle = angle3DDeg(lm[pip], lm[dip], lm[tip]);
  const avgAngle = (pipAngle + dipAngle) / 2;

  const tipToWrist = distance2D(lm[LANDMARK.WRIST], lm[tip]);
  const pipToWrist = distance2D(lm[LANDMARK.WRIST], lm[pip]);
  const mcpToTip = distance2D(lm[mcp], lm[tip]);
  const extensionRatio = tipToWrist / Math.max(pipToWrist, 1e-4);

  let state = "mid";
  const clearlyExtended =
    (avgAngle >= cfg.fingerExtendedAngleDeg && extensionRatio >= 1.05) ||
    (extensionRatio >= 1.2 && avgAngle >= cfg.fingerExtendedAngleDeg - 16 && mcpToTip >= palmLength * 0.62);

  const clearlyFlexed =
    extensionRatio <= 1.02 ||
    avgAngle <= cfg.fingerFlexedAngleDeg ||
    mcpToTip <= palmLength * 0.45;

  if (clearlyExtended && !clearlyFlexed) {
    state = "extended";
  } else if (clearlyFlexed) {
    state = "flexed";
  }

  return {
    state,
    pipAngle: Number(pipAngle.toFixed(1)),
    dipAngle: Number(dipAngle.toFixed(1)),
    avgAngle: Number(avgAngle.toFixed(1)),
    extensionRatio: Number(extensionRatio.toFixed(2))
  };
}

function classifyThumb(lm, palmLength, cfg) {
  const ipAngle = angle3DDeg(lm[LANDMARK.THUMB_MCP], lm[LANDMARK.THUMB_IP], lm[LANDMARK.THUMB_TIP]);
  const dx = lm[LANDMARK.THUMB_TIP].x - lm[LANDMARK.THUMB_MCP].x;
  const dy = lm[LANDMARK.THUMB_TIP].y - lm[LANDMARK.THUMB_MCP].y;
  const reachRatio = Math.hypot(dx, dy) / palmLength;
  const distToIndexMcp = distance2D(lm[LANDMARK.THUMB_TIP], lm[LANDMARK.INDEX_MCP]) / palmLength;
  const distToPinkyMcp = distance2D(lm[LANDMARK.THUMB_TIP], lm[LANDMARK.PINKY_MCP]) / palmLength;

  let state = "mid";
  if (reachRatio >= 0.4 && (ipAngle >= cfg.fingerExtendedAngleDeg - 15 || distToIndexMcp >= 0.45)) {
    state = "extended";
  } else if (reachRatio < 0.34 || distToPinkyMcp < 0.52) {
    state = "flexed";
  }

  const verticalDominant = Math.abs(dy) >= Math.abs(dx) * 0.7;
  const pointingUp =
    state === "extended" &&
    verticalDominant &&
    dy <= -palmLength * 0.25 &&
    lm[LANDMARK.THUMB_TIP].y < lm[LANDMARK.INDEX_MCP].y &&
    distToIndexMcp >= 0.38;

  const pointingDown =
    state === "extended" &&
    verticalDominant &&
    dy >= palmLength * 0.25 &&
    lm[LANDMARK.THUMB_TIP].y > lm[LANDMARK.INDEX_MCP].y &&
    distToIndexMcp >= 0.38;

  return {
    state,
    ipAngle: Number(ipAngle.toFixed(1)),
    reachRatio: Number(reachRatio.toFixed(2)),
    distToIndexMcp: Number(distToIndexMcp.toFixed(2)),
    pointingUp,
    pointingDown
  };
}

export function analyzeSingleHand(landmarks, handedness = "Unknown", handednessScore = 0, config = createDefaultGestureConfig()) {
  if (!Array.isArray(landmarks) || landmarks.length !== 21) {
    return null;
  }

  for (const pt of landmarks) {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
      return null;
    }
  }

  const wrist = landmarks[LANDMARK.WRIST];
  const middleMcp = landmarks[LANDMARK.MIDDLE_MCP];
  const vx = middleMcp.x - wrist.x;
  const vy = middleMcp.y - wrist.y;
  const palmLength = Math.hypot(vx, vy);

  if (palmLength < 0.02) {
    return null;
  }

  // Vector 0 -> 9 (inclinación general de la palma: 0° arriba, -90° izq, +90° der)
  const tiltAngleDeg = (Math.atan2(vx, -vy) * 180) / Math.PI;

  // Vector 5 -> 8 (dirección del dedo índice para Recto Izq/Der)
  const idxDx = landmarks[LANDMARK.INDEX_TIP].x - landmarks[LANDMARK.INDEX_MCP].x;
  const idxDy = landmarks[LANDMARK.INDEX_TIP].y - landmarks[LANDMARK.INDEX_MCP].y;
  const indexAngleDeg = (Math.atan2(idxDx, -idxDy) * 180) / Math.PI;

  // Vector promedio de índice + medio (para Diagonal Izq/Der con 2 dedos)
  const twoBaseX = (landmarks[LANDMARK.INDEX_MCP].x + landmarks[LANDMARK.MIDDLE_MCP].x) / 2;
  const twoBaseY = (landmarks[LANDMARK.INDEX_MCP].y + landmarks[LANDMARK.MIDDLE_MCP].y) / 2;
  const twoTipX = (landmarks[LANDMARK.INDEX_TIP].x + landmarks[LANDMARK.MIDDLE_TIP].x) / 2;
  const twoTipY = (landmarks[LANDMARK.INDEX_TIP].y + landmarks[LANDMARK.MIDDLE_TIP].y) / 2;
  const twoFingerAngleDeg = (Math.atan2(twoTipX - twoBaseX, -(twoTipY - twoBaseY)) * 180) / Math.PI;

  const pinchDistance = distance2D(landmarks[LANDMARK.THUMB_TIP], landmarks[LANDMARK.INDEX_TIP]);
  const pinchRatio = pinchDistance / palmLength;

  const fingers = {
    thumb: classifyThumb(landmarks, palmLength, config),
    index: classifyFinger(landmarks, 5, 6, 7, 8, palmLength, config),
    middle: classifyFinger(landmarks, 9, 10, 11, 12, palmLength, config),
    ring: classifyFinger(landmarks, 13, 14, 15, 16, palmLength, config),
    pinky: classifyFinger(landmarks, 17, 18, 19, 20, palmLength, config)
  };

  const mainFour = [fingers.index, fingers.middle, fingers.ring, fingers.pinky];
  const extendedCount = mainFour.filter(f => f.state === "extended").length;
  const flexedCount = mainFour.filter(f => f.state === "flexed").length;
  const midCount = mainFour.filter(f => f.state === "mid").length;

  const fourCurled = extendedCount === 0 && flexedCount >= 3;
  const isThumbUp = fourCurled && fingers.thumb.pointingUp;
  const isThumbDown = fourCurled && fingers.thumb.pointingDown;
  const isFist = fourCurled && !isThumbUp && !isThumbDown;
  const isOpenPalm = extendedCount >= 3 && !isFist && !isThumbUp && !isThumbDown;

  return {
    handedness,
    handednessScore: Number(clamp(handednessScore || 0, 0, 1).toFixed(3)),
    wrist: { x: wrist.x, y: wrist.y },
    middleMcp: { x: middleMcp.x, y: middleMcp.y },
    palmVector: { dx: Number(vx.toFixed(4)), dy: Number(vy.toFixed(4)) },
    palmLength: Number(palmLength.toFixed(4)),
    tiltAngleDeg: Number(tiltAngleDeg.toFixed(1)),
    indexAngleDeg: Number(indexAngleDeg.toFixed(1)),
    twoFingerAngleDeg: Number(twoFingerAngleDeg.toFixed(1)),
    pinchRatio: Number(pinchRatio.toFixed(3)),
    fingers,
    extendedCount,
    flexedCount,
    midCount,
    isThumbUp,
    isThumbDown,
    isFist,
    isOpenForTilt: isOpenPalm
  };
}

export function createNeutralCalibration(leftHandAnalysis, nowMs = Date.now()) {
  if (!leftHandAnalysis) {
    return null;
  }
  return Object.freeze({
    calibrated: true,
    wristX: Number(leftHandAnalysis.wrist.x.toFixed(4)),
    wristY: Number(leftHandAnalysis.wrist.y.toFixed(4)),
    tiltAngleDeg: Number(leftHandAnalysis.tiltAngleDeg.toFixed(1)),
    palmLength: Number(leftHandAnalysis.palmLength.toFixed(4)),
    timestamp: nowMs
  });
}

function evaluateLeftHand(left, cfg, calibration, previousSymbol) {
  if (!left) {
    return { symbol: "NONE", heuristicScore: 0, detail: "Sin mano izquierda" };
  }

  // 1. Pulgar abajo -> RETROCEDER (C)
  if (left.isThumbDown) {
    return {
      symbol: "MOVE_BACKWARD",
      heuristicScore: 0.94,
      detail: `Pulgar izquierdo abajo (alcance ${left.fingers.thumb.reachRatio.toFixed(2)})`
    };
  }

  // 2. Puño izquierdo cerrado -> Reposo / DETENER natural
  if (left.isFist) {
    return { symbol: "NEUTRAL", heuristicScore: 0.94, detail: "Puño izquierdo cerrado (reposo / detener)" };
  }

  const baseAngle = calibration?.calibrated ? calibration.tiltAngleDeg : 0;

  const iExt = left.fingers.index.state === "extended";
  const mExt = left.fingers.middle.state === "extended";
  const mFlex = left.fingers.middle.state === "flexed";
  const rFlex = left.fingers.ring.state === "flexed";
  const pFlex = left.fingers.pinky.state === "flexed";

  // 3. 1 dedo izquierdo (índice) apuntando izquierda/derecha -> RECTO IZQUIERDA (G) / RECTO DERECHA (I)
  if (iExt && mFlex && rFlex && pFlex) {
    const idxDelta = normalizeAngleDelta(left.indexAngleDeg - baseAngle);
    const pointThreshold =
      previousSymbol === "STRAFE_LEFT" || previousSymbol === "STRAFE_RIGHT"
        ? cfg.pointAngleExitDeg
        : cfg.pointAngleEnterDeg;

    if (idxDelta <= -pointThreshold) {
      const strength = Math.abs(idxDelta) / Math.max(pointThreshold, 1);
      const score = clamp(0.72 + (strength - 1) * 0.22, 0.72, 0.98);
      return {
        symbol: "STRAFE_LEFT",
        heuristicScore: Number(score.toFixed(2)),
        detail: `Índice izquierdo hacia izquierda (${idxDelta.toFixed(1)}°, umbral -${pointThreshold}°)`
      };
    }
    if (idxDelta >= pointThreshold) {
      const strength = Math.abs(idxDelta) / Math.max(pointThreshold, 1);
      const score = clamp(0.72 + (strength - 1) * 0.22, 0.72, 0.98);
      return {
        symbol: "STRAFE_RIGHT",
        heuristicScore: Number(score.toFixed(2)),
        detail: `Índice izquierdo hacia derecha (+${idxDelta.toFixed(1)}°, umbral +${pointThreshold}°)`
      };
    }
    return {
      symbol: "NEUTRAL",
      heuristicScore: 0.85,
      detail: `1 dedo izquierdo al centro (${idxDelta.toFixed(1)}°): apunta izq. o der.`
    };
  }

  // 4. 2 dedos izquierdos (V) inclinados -> DIAGONAL IZQUIERDA (D) / DIAGONAL DERECHA (F)
  if (iExt && mExt && rFlex && pFlex) {
    const twoDelta = normalizeAngleDelta(left.twoFingerAngleDeg - baseAngle);
    const diagThreshold =
      previousSymbol === "DIAG_LEFT" || previousSymbol === "DIAG_RIGHT"
        ? cfg.diagAngleExitDeg
        : cfg.diagAngleEnterDeg;

    if (twoDelta <= -diagThreshold) {
      const strength = Math.abs(twoDelta) / Math.max(diagThreshold, 1);
      const score = clamp(0.72 + (strength - 1) * 0.22, 0.72, 0.98);
      return {
        symbol: "DIAG_LEFT",
        heuristicScore: Number(score.toFixed(2)),
        detail: `2 dedos izq. inclinados a la izquierda (${twoDelta.toFixed(1)}°, umbral -${diagThreshold}°)`
      };
    }
    if (twoDelta >= diagThreshold) {
      const strength = Math.abs(twoDelta) / Math.max(diagThreshold, 1);
      const score = clamp(0.72 + (strength - 1) * 0.22, 0.72, 0.98);
      return {
        symbol: "DIAG_RIGHT",
        heuristicScore: Number(score.toFixed(2)),
        detail: `2 dedos izq. inclinados a la derecha (+${twoDelta.toFixed(1)}°, umbral +${diagThreshold}°)`
      };
    }
    return {
      symbol: "NEUTRAL",
      heuristicScore: 0.85,
      detail: `2 dedos izquierdos al centro (${twoDelta.toFixed(1)}°): inclina izq. o der.`
    };
  }

  // 5. Palma abierta (>= 3 dedos extendidos) -> AVANZAR (B), GIRO IZQ (M), GIRO DER (N)
  if (!left.isOpenForTilt) {
    return { symbol: "AMBIGUOUS", heuristicScore: 0.35, detail: "Postura izquierda intermedia (palma, 1/2 dedos o puño)" };
  }

  const deltaAngle = normalizeAngleDelta(left.tiltAngleDeg - baseAngle);

  // Respaldo: palma invertida hacia abajo (> 135°) -> RETROCEDER
  if (Math.abs(deltaAngle) >= 135) {
    const score = clamp(0.78 + ((Math.abs(deltaAngle) - 135) / 45) * 0.2, 0.78, 0.98);
    return {
      symbol: "MOVE_BACKWARD",
      heuristicScore: Number(score.toFixed(2)),
      detail: `Palma invertida (${deltaAngle.toFixed(1)}°)`
    };
  }

  const angleThreshold =
    previousSymbol === "TURN_LEFT" || previousSymbol === "TURN_RIGHT"
      ? cfg.tiltAngleExitDeg
      : cfg.tiltAngleEnterDeg;

  if (deltaAngle <= -angleThreshold) {
    const strength = Math.abs(deltaAngle) / Math.max(angleThreshold, 1);
    const score = clamp(0.66 + (strength - 1) * 0.26, 0.66, 0.98);
    return {
      symbol: "TURN_LEFT",
      heuristicScore: Number(score.toFixed(2)),
      detail: `Palma inclinada izquierda ${deltaAngle.toFixed(1)}° (umbral -${angleThreshold}°)`
    };
  }

  if (deltaAngle >= angleThreshold) {
    const strength = Math.abs(deltaAngle) / Math.max(angleThreshold, 1);
    const score = clamp(0.66 + (strength - 1) * 0.26, 0.66, 0.98);
    return {
      symbol: "TURN_RIGHT",
      heuristicScore: Number(score.toFixed(2)),
      detail: `Palma inclinada derecha +${deltaAngle.toFixed(1)}° (umbral +${angleThreshold}°)`
    };
  }

  const centerMargin = 1 - Math.abs(deltaAngle) / Math.max(angleThreshold, 1);
  const score = clamp(0.75 + centerMargin * 0.22, 0.75, 0.97);
  return {
    symbol: "MOVE_FORWARD",
    heuristicScore: Number(score.toFixed(2)),
    detail: `Palma abierta arriba (θ=${deltaAngle.toFixed(1)}°, centro ±${angleThreshold}°)`
  };
}

function evaluateRightHand(right, cfg, previousSymbol) {
  if (!right) {
    return { symbol: "NONE", heuristicScore: 0, detail: "Sin mano derecha" };
  }

  // 1. Pulgar arriba -> GIRO 360 (L)
  if (right.isThumbUp) {
    return {
      symbol: "MECH_SPIN_360",
      heuristicScore: 0.94,
      detail: `Pulgar derecho arriba (alcance ${right.fingers.thumb.reachRatio.toFixed(2)})`
    };
  }

  // 2. Puño derecho cerrado -> reposo
  if (right.isFist) {
    return { symbol: "NEUTRAL", heuristicScore: 0.92, detail: "Puño derecho cerrado (reposo)" };
  }

  const pinchLimit = previousSymbol === "MECH_LIGHTS" ? cfg.pinchExitRatio : cfg.pinchEnterRatio;
  const nonPinchExtended =
    (right.fingers.middle.state === "extended" ? 1 : 0) +
    (right.fingers.ring.state === "extended" ? 1 : 0) +
    (right.fingers.pinky.state === "extended" ? 1 : 0);

  // 3. Pinza / OK pulgar-índice (4-8) -> CONTROL / LUCES (E)
  if (right.pinchRatio <= pinchLimit && nonPinchExtended >= 1) {
    const margin = (pinchLimit - right.pinchRatio) / Math.max(pinchLimit, 0.05);
    const score = clamp(0.72 + margin * 0.26, 0.72, 0.99);
    return {
      symbol: "MECH_LIGHTS",
      heuristicScore: Number(score.toFixed(2)),
      detail: `Pinza / OK 4-8 = ${right.pinchRatio.toFixed(2)} (umbral ≤ ${pinchLimit.toFixed(2)})`
    };
  }

  const iExt = right.fingers.index.state === "extended";
  const mExt = right.fingers.middle.state === "extended";
  const rExt = right.fingers.ring.state === "extended";
  const pExt = right.fingers.pinky.state === "extended";

  const mFlex = right.fingers.middle.state === "flexed";
  const rFlex = right.fingers.ring.state === "flexed";
  const pFlex = right.fingers.pinky.state === "flexed";

  // 4. 1 dedo (índice) -> ENDEREZAR / JOROBAR (H)
  if (iExt && mFlex && rFlex && pFlex) {
    return { symbol: "MECH_POSTURE", heuristicScore: 0.93, detail: "1 dedo derecho extendido (índice)" };
  }

  // 5. 2 dedos (V) -> MUSICA (K)
  if (iExt && mExt && rFlex && pFlex) {
    return { symbol: "MECH_MUSIC", heuristicScore: 0.93, detail: "2 dedos derechos extendidos (V)" };
  }

  // 6. Palma derecha abierta (4 dedos extendidos) -> DEMO (J)
  if (iExt && mExt && rExt && pExt) {
    return { symbol: "MECH_DEMO", heuristicScore: 0.94, detail: "Palma derecha abierta -> DEMO" };
  }

  if (right.midCount > 0 || right.extendedCount > 0) {
    return { symbol: "AMBIGUOUS", heuristicScore: 0.35, detail: "Postura derecha intermedia o no asignada" };
  }

  return { symbol: "NEUTRAL", heuristicScore: 0.88, detail: "Mano derecha en reposo" };
}

/**
 * Evalúa las manos detectadas en un fotograma (función pura).
 */
export function evaluateHands(hands, options = {}) {
  const cfg = createDefaultGestureConfig(options.config);
  const calibration = options.calibration || null;
  const previousSymbol = options.previousSymbol || null;

  if (!Array.isArray(hands) || hands.length === 0) {
    return {
      symbol: "NO_HANDS",
      activeHand: null,
      immediateStop: false,
      heuristicScore: 0,
      handednessScore: 0,
      reason: "Sin manos visibles en cámara",
      left: null,
      right: null,
      leftEval: null,
      rightEval: null
    };
  }

  let left = null;
  let right = null;

  for (const item of hands) {
    const analysis = analyzeSingleHand(item.landmarks, item.handedness, item.handednessScore, cfg);
    if (!analysis) continue;
    if (analysis.handedness === "Left" && (!left || analysis.handednessScore > left.handednessScore)) {
      left = analysis;
    } else if (analysis.handedness === "Right" && (!right || analysis.handednessScore > right.handednessScore)) {
      right = analysis;
    }
  }

  if (!left && !right) {
    return {
      symbol: "AMBIGUOUS",
      activeHand: null,
      immediateStop: false,
      heuristicScore: 0,
      handednessScore: 0,
      reason: "Landmarks inválidos o lateralidad desconocida",
      left: null,
      right: null,
      leftEval: null,
      rightEval: null
    };
  }

  // Prioridad máxima: ambos puños cerrados -> DETENER inmediato
  if (left?.isFist && right?.isFist) {
    return {
      symbol: "STOP_BOTH_FISTS",
      activeHand: "Both",
      immediateStop: true,
      heuristicScore: 0.99,
      handednessScore: Number(((left.handednessScore + right.handednessScore) / 2).toFixed(3)),
      reason: "Ambos puños cerrados: DETENER inmediato",
      left,
      right,
      leftEval: { symbol: "FIST", heuristicScore: 0.99, detail: "Puño izquierdo" },
      rightEval: { symbol: "FIST", heuristicScore: 0.99, detail: "Puño derecho" }
    };
  }

  const leftEval = evaluateLeftHand(left, cfg, calibration, previousSymbol);
  const rightEval = evaluateRightHand(right, cfg, previousSymbol);

  const leftCommand =
    leftEval.symbol !== "NONE" && leftEval.symbol !== "NEUTRAL" && leftEval.symbol !== "AMBIGUOUS"
      ? leftEval
      : null;
  const rightCommand =
    rightEval.symbol !== "NONE" && rightEval.symbol !== "NEUTRAL" && rightEval.symbol !== "AMBIGUOUS"
      ? rightEval
      : null;

  // Conflicto simultáneo entre ambas manos -> STOP inmediato
  if (leftCommand && rightCommand) {
    return {
      symbol: "CONFLICT",
      activeHand: "Both",
      immediateStop: true,
      heuristicScore: 0,
      handednessScore: Number((((left?.handednessScore || 0) + (right?.handednessScore || 0)) / 2).toFixed(3)),
      reason: `Conflicto simultáneo (${leftCommand.symbol} + ${rightCommand.symbol}) → DETENER`,
      left,
      right,
      leftEval,
      rightEval
    };
  }

  if (leftCommand && rightEval.symbol !== "AMBIGUOUS") {
    return {
      symbol: leftCommand.symbol,
      activeHand: "Left",
      immediateStop: false,
      heuristicScore: leftCommand.heuristicScore,
      handednessScore: left.handednessScore,
      reason: leftCommand.detail,
      left,
      right,
      leftEval,
      rightEval
    };
  }

  if (rightCommand && leftEval.symbol !== "AMBIGUOUS") {
    return {
      symbol: rightCommand.symbol,
      activeHand: "Right",
      immediateStop: false,
      heuristicScore: rightCommand.heuristicScore,
      handednessScore: right.handednessScore,
      reason: rightCommand.detail,
      left,
      right,
      leftEval,
      rightEval
    };
  }

  if (leftEval.symbol === "AMBIGUOUS" || rightEval.symbol === "AMBIGUOUS") {
    const activeScore = leftEval.symbol === "AMBIGUOUS" ? left?.handednessScore || 0 : right?.handednessScore || 0;
    return {
      symbol: "AMBIGUOUS",
      activeHand: leftEval.symbol === "AMBIGUOUS" ? "Left" : "Right",
      immediateStop: false,
      heuristicScore: 0.35,
      handednessScore: activeScore,
      reason: leftEval.symbol === "AMBIGUOUS" ? leftEval.detail : rightEval.detail,
      left,
      right,
      leftEval,
      rightEval
    };
  }

  const avgHandedness =
    left && right
      ? (left.handednessScore + right.handednessScore) / 2
      : (left?.handednessScore || right?.handednessScore || 0);

  return {
    symbol: "NEUTRAL",
    activeHand: left && right ? "Both" : (left ? "Left" : "Right"),
    immediateStop: false,
    heuristicScore: 0.92,
    handednessScore: Number(avgHandedness.toFixed(3)),
    reason: left ? leftEval.detail : rightEval.detail,
    left,
    right,
    leftEval,
    rightEval
  };
}
