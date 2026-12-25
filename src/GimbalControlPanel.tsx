import {
  Immutable,
  MessageEvent,
  PanelExtensionContext,
  SettingsTreeAction,
  Topic,
} from "@foxglove/extension";
import { CSSProperties, ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

type GimbalConfig = {
  prefix: string;
  attitudeTopic: string;
  commandTopic: string;
  pitchMin: number;
  pitchMax: number;
  yawMin: number;
  yawMax: number;
  stepDeg: number;
};

type AttitudeState = {
  roll: number;
  pitch: number;
  yaw: number;
};

type Vector3Like = {
  x?: number;
  y?: number;
  z?: number;
};

type Vector3StampedLike = {
  vector?: Vector3Like;
};

const DEFAULT_CONFIG: GimbalConfig = {
  prefix: "",
  attitudeTopic: "",
  commandTopic: "",
  pitchMin: -135,
  pitchMax: 45,
  yawMin: -160,
  yawMax: 160,
  stepDeg: 10,
};

const ATTITUDE_SUFFIX = "/gimbal/attitude";

const VECTOR3_SCHEMA = "geometry_msgs/msg/Vector3";
const VECTOR3_DATATYPES = new Map([
  [
    VECTOR3_SCHEMA,
    {
      name: VECTOR3_SCHEMA,
      definitions: [
        { name: "x", type: "float64", isArray: false, isComplex: false },
        { name: "y", type: "float64", isArray: false, isComplex: false },
        { name: "z", type: "float64", isArray: false, isComplex: false },
      ],
    },
  ],
]);

function clamp(value: number, min: number, max: number): number {
  if (min > max) {
    return value;
  }
  return Math.min(max, Math.max(min, value));
}

function normalizePrefix(raw: string): string {
  const trimmed = raw
    .trim()
    .replace(/\/+$/, "")
    .replace(/[^A-Za-z0-9_/]/g, "_");
  if (trimmed.length === 0) {
    return "";
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function parseInitialConfig(raw: unknown): GimbalConfig {
  if (typeof raw !== "object" || raw == null) {
    return { ...DEFAULT_CONFIG };
  }
  const obj = raw as Partial<Record<keyof GimbalConfig, unknown>>;
  return {
    prefix: typeof obj.prefix === "string" ? obj.prefix : DEFAULT_CONFIG.prefix,
    attitudeTopic: typeof obj.attitudeTopic === "string" ? obj.attitudeTopic : DEFAULT_CONFIG.attitudeTopic,
    commandTopic: typeof obj.commandTopic === "string" ? obj.commandTopic : DEFAULT_CONFIG.commandTopic,
    pitchMin: typeof obj.pitchMin === "number" && Number.isFinite(obj.pitchMin) ? obj.pitchMin : DEFAULT_CONFIG.pitchMin,
    pitchMax: typeof obj.pitchMax === "number" && Number.isFinite(obj.pitchMax) ? obj.pitchMax : DEFAULT_CONFIG.pitchMax,
    yawMin: typeof obj.yawMin === "number" && Number.isFinite(obj.yawMin) ? obj.yawMin : DEFAULT_CONFIG.yawMin,
    yawMax: typeof obj.yawMax === "number" && Number.isFinite(obj.yawMax) ? obj.yawMax : DEFAULT_CONFIG.yawMax,
    stepDeg: typeof obj.stepDeg === "number" && Number.isFinite(obj.stepDeg) && obj.stepDeg > 0 ? obj.stepDeg : DEFAULT_CONFIG.stepDeg,
  };
}

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  radius: number,
  startAngleDeg: number,
  endAngleDeg: number,
  sweepFlag: 0 | 1,
): string {
  const start = polarToCartesian(cx, cy, radius, startAngleDeg);
  const end = polarToCartesian(cx, cy, radius, endAngleDeg);
  const delta = Math.abs(endAngleDeg - startAngleDeg);
  const largeArcFlag = delta > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArcFlag} ${sweepFlag} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function PitchGauge({
  min,
  max,
  actual,
  target,
}: {
  min: number;
  max: number;
  actual?: number;
  target: number;
}): ReactElement {
  const cx = 84;
  const cy = 84;
  const r = 62;

  const clampedTarget = clamp(target, min, max);
  const clampedActual = actual != null ? clamp(actual, min, max) : undefined;

  // Pitch: 0 deg points right (0 in SVG), +deg tilts up (-deg in SVG), -deg tilts down (+deg in SVG).
  const startSvg = -max;
  const endSvg = -min;
  const trackPath = describeArc(cx, cy, r, startSvg, endSvg, 1);

  const ticks = [min, -90, -45, 0, max].filter(
    (v, idx, arr) => v >= min && v <= max && arr.indexOf(v) === idx,
  );

  const targetTip = polarToCartesian(cx, cy, r - 6, -clampedTarget);
  const actualTip = clampedActual != null ? polarToCartesian(cx, cy, r - 10, -clampedActual) : undefined;

  return (
    <div style={styles.gaugeCard}>
      <div style={styles.gaugeHeader}>
        <span style={styles.gaugeTitle}>Pitch</span>
        <span style={styles.gaugeValue}>
          {actual != null ? `${actual.toFixed(1)}°` : "--"}
          <span style={styles.gaugeTargetText}> / {clampedTarget.toFixed(0)}°</span>
        </span>
      </div>
      <svg viewBox="0 0 168 168" style={styles.gaugeSvg}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#22222b" strokeWidth={5} />
        <path d={trackPath} fill="none" stroke="#2c2c36" strokeWidth={5} strokeLinecap="round" />

        {ticks.map((deg) => {
          const outer = polarToCartesian(cx, cy, r + 3, -deg);
          const inner = polarToCartesian(cx, cy, r - 5, -deg);
          const labelPos = polarToCartesian(cx, cy, r - 17, -deg);
          return (
            <g key={deg}>
              <line
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke={deg === 0 ? "#6e6e7d" : "#434352"}
                strokeWidth={deg === 0 ? 1.5 : 1}
              />
              <text
                x={labelPos.x}
                y={labelPos.y}
                fill="#8e8e98"
                fontSize={8.5}
                fontFamily="ui-monospace, monospace"
                textAnchor="middle"
                dominantBaseline="central"
              >
                {deg}°
              </text>
            </g>
          );
        })}

        <line
          x1={cx}
          y1={cy}
          x2={targetTip.x}
          y2={targetTip.y}
          stroke="#8b7cf6"
          strokeWidth={1.75}
          strokeDasharray="3 2.5"
          strokeLinecap="round"
        />
        <circle cx={targetTip.x} cy={targetTip.y} r={2.5} fill="#8b7cf6" />

        {actualTip != null && (
          <>
            <line
              x1={cx}
              y1={cy}
              x2={actualTip.x}
              y2={actualTip.y}
              stroke="#e4e4e7"
              strokeWidth={2}
              strokeLinecap="round"
            />
            <circle cx={actualTip.x} cy={actualTip.y} r={2.5} fill="#e4e4e7" />
          </>
        )}

        <circle cx={cx} cy={cy} r={3} fill="#1b1b22" stroke="#8e8e98" strokeWidth={1.5} />
      </svg>
    </div>
  );
}

function YawGauge({
  min,
  max,
  actual,
  target,
}: {
  min: number;
  max: number;
  actual?: number;
  target: number;
}): ReactElement {
  const cx = 84;
  const cy = 84;
  const r = 62;

  const clampedTarget = clamp(target, min, max);
  const clampedActual = actual != null ? clamp(actual, min, max) : undefined;

  // Yaw: 0 deg points up (-90 in SVG), negative is left (CCW), positive is right (CW).
  const startSvg = min - 90;
  const endSvg = max - 90;
  const trackPath = describeArc(cx, cy, r, startSvg, endSvg, 1);

  const ticks = [min, -90, -45, 0, 45, 90, max].filter(
    (v, idx, arr) => v >= min && v <= max && arr.indexOf(v) === idx,
  );

  const targetTip = polarToCartesian(cx, cy, r - 6, clampedTarget - 90);
  const actualTip = clampedActual != null ? polarToCartesian(cx, cy, r - 10, clampedActual - 90) : undefined;

  return (
    <div style={styles.gaugeCard}>
      <div style={styles.gaugeHeader}>
        <span style={styles.gaugeTitle}>Yaw</span>
        <span style={styles.gaugeValue}>
          {actual != null ? `${actual.toFixed(1)}°` : "--"}
          <span style={styles.gaugeTargetText}> / {clampedTarget.toFixed(0)}°</span>
        </span>
      </div>
      <svg viewBox="0 0 168 168" style={styles.gaugeSvg}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#22222b" strokeWidth={5} />
        <path d={trackPath} fill="none" stroke="#2c2c36" strokeWidth={5} strokeLinecap="round" />

        {ticks.map((deg) => {
          const outer = polarToCartesian(cx, cy, r + 3, deg - 90);
          const inner = polarToCartesian(cx, cy, r - 5, deg - 90);
          const labelPos = polarToCartesian(cx, cy, r - 17, deg - 90);
          return (
            <g key={deg}>
              <line
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke={deg === 0 ? "#6e6e7d" : "#434352"}
                strokeWidth={deg === 0 ? 1.5 : 1}
              />
              <text
                x={labelPos.x}
                y={labelPos.y}
                fill="#8e8e98"
                fontSize={8.5}
                fontFamily="ui-monospace, monospace"
                textAnchor="middle"
                dominantBaseline="central"
              >
                {deg}°
              </text>
            </g>
          );
        })}

        <line
          x1={cx}
          y1={cy}
          x2={targetTip.x}
          y2={targetTip.y}
          stroke="#8b7cf6"
          strokeWidth={1.75}
          strokeDasharray="3 2.5"
          strokeLinecap="round"
        />
        <circle cx={targetTip.x} cy={targetTip.y} r={2.5} fill="#8b7cf6" />

        {actualTip != null && (
          <>
            <line
              x1={cx}
              y1={cy}
              x2={actualTip.x}
              y2={actualTip.y}
              stroke="#e4e4e7"
              strokeWidth={2}
              strokeLinecap="round"
            />
            <circle cx={actualTip.x} cy={actualTip.y} r={2.5} fill="#e4e4e7" />
          </>
        )}

        <circle cx={cx} cy={cy} r={3} fill="#1b1b22" stroke="#8e8e98" strokeWidth={1.5} />
      </svg>
    </div>
  );
}

function GimbalControlPanel({ context }: { context: PanelExtensionContext }): ReactElement {
  const [config, setConfig] = useState<GimbalConfig>(() => parseInitialConfig(context.initialState));
  const [topics, setTopics] = useState<Immutable<Topic[]> | undefined>();
  const [messages, setMessages] = useState<Immutable<MessageEvent[]> | undefined>();
  const [renderDone, setRenderDone] = useState<(() => void) | undefined>();

  const [attitude, setAttitude] = useState<AttitudeState | undefined>();
  const [targetPitch, setTargetPitch] = useState<number>(0);
  const [targetYaw, setTargetYaw] = useState<number>(0);
  const [publishReady, setPublishReady] = useState<boolean>(false);

  const advertisedTopicRef = useRef<string | undefined>(undefined);

  const attitudeCandidates = useMemo(() => {
    if (!topics) {
      return [];
    }
    return topics
      .filter(
        (t) =>
          t.schemaName === "geometry_msgs/msg/Vector3Stamped" ||
          t.schemaName === "geometry_msgs/Vector3Stamped" ||
          t.name.endsWith(ATTITUDE_SUFFIX),
      )
      .map((t) => t.name);
  }, [topics]);

  const detectedPrefixes = useMemo(() => {
    const names = (topics ?? []).map((t) => t.name).filter((name) => name.endsWith(ATTITUDE_SUFFIX));
    return Array.from(new Set(names)).map((name) => name.slice(0, -ATTITUDE_SUFFIX.length));
  }, [topics]);

  const effectivePrefix = useMemo(() => {
    if (config.prefix.trim().length > 0) {
      return normalizePrefix(config.prefix);
    }
    const attitudeTopic = config.attitudeTopic.trim();
    if (attitudeTopic.length > 0) {
      return attitudeTopic.endsWith(ATTITUDE_SUFFIX)
        ? attitudeTopic.slice(0, -ATTITUDE_SUFFIX.length)
        : undefined;
    }
    return detectedPrefixes.length === 1 ? detectedPrefixes[0] : undefined;
  }, [config.attitudeTopic, config.prefix, detectedPrefixes]);

  const resolvedAttitudeTopic = useMemo(() => {
    const configured = config.attitudeTopic.trim();
    if (configured.length > 0) {
      return configured;
    }
    return effectivePrefix != undefined ? `${effectivePrefix}${ATTITUDE_SUFFIX}` : "";
  }, [config.attitudeTopic, effectivePrefix]);

  const resolvedCommandTopic = useMemo(() => {
    const configured = config.commandTopic.trim();
    if (configured.length > 0) {
      return configured;
    }
    return effectivePrefix != undefined ? `${effectivePrefix}/gimbal/command` : "";
  }, [config.commandTopic, effectivePrefix]);

  const addressedVehicle =
    resolvedCommandTopic.length > 0
      ? resolvedCommandTopic.replace(/\/gimbal\/command$/, "") || "/"
      : "no vehicle";
  const severalVehicles = detectedPrefixes.length > 1 && resolvedAttitudeTopic.length === 0;

  // Persist config changes
  useEffect(() => {
    context.saveState(config);
  }, [config, context]);

  // Register panel settings editor
  const handleSettingsAction = useCallback((action: SettingsTreeAction) => {
    if (action.action !== "update") {
      return;
    }
    const { path, value } = action.payload;
    const key = path[1];
    if (!key) {
      return;
    }

    setConfig((prev) => {
      if (key === "prefix" || key === "attitudeTopic" || key === "commandTopic") {
        return { ...prev, [key]: typeof value === "string" ? value : "" };
      }
      if (
        (key === "pitchMin" ||
          key === "pitchMax" ||
          key === "yawMin" ||
          key === "yawMax" ||
          key === "stepDeg") &&
        typeof value === "number" &&
        Number.isFinite(value)
      ) {
        if (key === "stepDeg" && value <= 0) {
          return prev;
        }
        return { ...prev, [key]: value };
      }
      return prev;
    });
  }, []);

  useEffect(() => {
    context.updatePanelSettingsEditor({
      actionHandler: handleSettingsAction,
      nodes: {
        topics: {
          label: "Topics",
          fields: {
            prefix: {
              label: "Prefix",
              input: "string",
              value: config.prefix,
              placeholder: effectivePrefix ? `${effectivePrefix} (auto)` : "Auto-detect",
            },
            attitudeTopic: {
              label: "Attitude Topic",
              input: "autocomplete",
              value: config.attitudeTopic,
              items: attitudeCandidates,
              placeholder: "Auto (*/gimbal/attitude)",
            },
            commandTopic: {
              label: "Command Topic",
              input: "string",
              value: config.commandTopic,
              placeholder: "Auto (<prefix>/gimbal/command)",
            },
          },
        },
        limits: {
          label: "Limits & Step",
          fields: {
            pitchMin: {
              label: "Pitch Min (deg)",
              input: "number",
              value: config.pitchMin,
              step: 5,
            },
            pitchMax: {
              label: "Pitch Max (deg)",
              input: "number",
              value: config.pitchMax,
              step: 5,
            },
            yawMin: {
              label: "Yaw Min (deg)",
              input: "number",
              value: config.yawMin,
              step: 5,
            },
            yawMax: {
              label: "Yaw Max (deg)",
              input: "number",
              value: config.yawMax,
              step: 5,
            },
            stepDeg: {
              label: "D-Pad Step (deg)",
              input: "number",
              value: config.stepDeg,
              min: 1,
              max: 90,
              step: 1,
            },
          },
        },
      },
    });
  }, [attitudeCandidates, config, context, effectivePrefix, handleSettingsAction]);

  // Setup Foxglove render lifecycle
  useLayoutEffect(() => {
    context.onRender = (renderState, done) => {
      setRenderDone(() => done);
      if (renderState.topics) {
        setTopics(renderState.topics);
      }
      if (renderState.currentFrame) {
        setMessages(renderState.currentFrame);
      }
    };

    context.watch("topics");
    context.watch("currentFrame");
  }, [context]);

  useEffect(() => {
    renderDone?.();
  }, [renderDone]);

  // Subscribe to attitude topic
  useEffect(() => {
    if (resolvedAttitudeTopic.length > 0) {
      context.subscribe([{ topic: resolvedAttitudeTopic }]);
    } else {
      context.subscribe([]);
    }
    setAttitude(undefined);
  }, [context, resolvedAttitudeTopic]);

  // Parse incoming attitude messages
  useEffect(() => {
    if (!messages || messages.length === 0 || resolvedAttitudeTopic.length === 0) {
      return;
    }
    for (let i = messages.length - 1; i >= 0; i--) {
      const event = messages[i];
      if (event?.topic !== resolvedAttitudeTopic) {
        continue;
      }
      const msg = event.message as Vector3StampedLike | undefined;
      const vec = msg?.vector;
      if (
        vec &&
        typeof vec.x === "number" &&
        typeof vec.y === "number" &&
        typeof vec.z === "number"
      ) {
        setAttitude({ roll: vec.x, pitch: vec.y, yaw: vec.z });
      }
      break;
    }
  }, [messages, resolvedAttitudeTopic]);

  // Advertise command topic safely when supported by the active data source
  useEffect(() => {
    const supportsPublish =
      typeof context.advertise === "function" && typeof context.publish === "function";

    if (!supportsPublish || resolvedCommandTopic.length === 0) {
      setPublishReady(false);
      advertisedTopicRef.current = undefined;
      return undefined;
    }

    let advertised = false;
    try {
      context.advertise?.(resolvedCommandTopic, VECTOR3_SCHEMA, {
        datatypes: VECTOR3_DATATYPES,
      });
      advertised = true;
      advertisedTopicRef.current = resolvedCommandTopic;
      setPublishReady(true);
    } catch {
      advertisedTopicRef.current = undefined;
      setPublishReady(false);
    }

    return () => {
      if (advertised) {
        try {
          context.unadvertise?.(resolvedCommandTopic);
        } catch {
          // Ignore unadvertise failures during teardown or disconnect
        }
      }
      if (advertisedTopicRef.current === resolvedCommandTopic) {
        advertisedTopicRef.current = undefined;
      }
      setPublishReady(false);
    };
  }, [context, resolvedCommandTopic]);

  useEffect(() => {
    setTargetPitch(0);
    setTargetYaw(0);
  }, [resolvedCommandTopic]);

  // Keep targets within configured limits when limits or the vehicle change
  useEffect(() => {
    setTargetPitch((prev) => clamp(prev, config.pitchMin, config.pitchMax));
    setTargetYaw((prev) => clamp(prev, config.yawMin, config.yawMax));
  }, [config.pitchMin, config.pitchMax, config.yawMin, config.yawMax, resolvedCommandTopic]);

  const sendCommand = useCallback(
    (nextPitch: number, nextYaw: number) => {
      const p = clamp(nextPitch, config.pitchMin, config.pitchMax);
      const y = clamp(nextYaw, config.yawMin, config.yawMax);
      setTargetPitch(p);
      setTargetYaw(y);

      const topic = advertisedTopicRef.current;
      if (!publishReady || !topic || typeof context.publish !== "function") {
        return;
      }
      try {
        context.publish(topic, { x: 0, y: p, z: y });
      } catch {
        setPublishReady(false);
      }
    },
    [config.pitchMax, config.pitchMin, config.yawMax, config.yawMin, context, publishReady],
  );

  const presets = useMemo(
    () => [
      { label: "Center 0°/0°", pitch: 0, yaw: 0 },
      { label: "Forward -15°", pitch: -15, yaw: 0 },
      { label: "Look Down -90°", pitch: -90, yaw: 0 },
      { label: "Left -45°", pitch: targetPitch, yaw: -45 },
      { label: "Right +45°", pitch: targetPitch, yaw: 45 },
    ],
    [targetPitch],
  );

  return (
    <div style={styles.container}>
      <style>{PANEL_CSS}</style>
      <div style={styles.header}>
        <div style={styles.titleGroup}>
          <span style={styles.title}>Gimbal Control</span>
          <span style={styles.statusBadge}>
            <span
              style={{
                ...styles.statusDot,
                backgroundColor: publishReady ? "#4ade80" : "#6e6e7d",
              }}
            />
            {publishReady ? "Publish" : "Read-Only"}
          </span>
          <span style={styles.vehicle}>{addressedVehicle}</span>
        </div>
        <div style={styles.telemetryStrip}>
          <span>
            <span style={styles.telemetryKey}>R </span>
            {attitude ? `${attitude.roll.toFixed(1)}°` : "--"}
          </span>
          <span>
            <span style={styles.telemetryKey}>P </span>
            {attitude ? `${attitude.pitch.toFixed(1)}°` : "--"}
          </span>
          <span>
            <span style={styles.telemetryKey}>Y </span>
            {attitude ? `${attitude.yaw.toFixed(1)}°` : "--"}
          </span>
        </div>
      </div>

      <div style={styles.topicBar}>
        <span style={styles.topicItem} title={resolvedAttitudeTopic || "Unresolved"}>
          Att: {resolvedAttitudeTopic || "waiting..."}
        </span>
        <span style={styles.topicItem} title={resolvedCommandTopic || "Unresolved"}>
          Cmd: {resolvedCommandTopic || "none"}
        </span>
      </div>

      {(severalVehicles || resolvedCommandTopic.length === 0) && (
        <div style={styles.notice}>
          {severalVehicles
            ? `Several vehicles: ${detectedPrefixes.join(", ")}.`
            : "No vehicle selected."}{" "}
          Set Prefix in the panel settings.
        </div>
      )}

      <div style={styles.gaugesRow}>
        <PitchGauge
          min={config.pitchMin}
          max={config.pitchMax}
          actual={attitude?.pitch}
          target={targetPitch}
        />
        <YawGauge
          min={config.yawMin}
          max={config.yawMax}
          actual={attitude?.yaw}
          target={targetYaw}
        />
      </div>

      <div style={styles.legendRow}>
        <span style={styles.legendItem}>
          <span style={{ ...styles.legendDot, backgroundColor: "#e4e4e7" }} /> Actual
        </span>
        <span style={styles.legendItem}>
          <span style={{ ...styles.legendDot, backgroundColor: "#8b7cf6" }} /> Target
        </span>
      </div>

      <div style={styles.controlsGrid}>
        <div style={styles.dpadSection}>
          <div style={styles.sectionLabel}>Step ±{config.stepDeg}°</div>
          <div style={styles.dpadGrid}>
            <div />
            <button
              type="button"
              className="fg-gimbal-btn"
              style={styles.dpadButton}
              onClick={() => {
                sendCommand(targetPitch + config.stepDeg, targetYaw);
              }}
              title={`Pitch +${config.stepDeg}°`}
            >
              ▲
            </button>
            <div />
            <button
              type="button"
              className="fg-gimbal-btn"
              style={styles.dpadButton}
              onClick={() => {
                sendCommand(targetPitch, targetYaw - config.stepDeg);
              }}
              title={`Yaw -${config.stepDeg}°`}
            >
              ◀
            </button>
            <button
              type="button"
              className="fg-gimbal-btn"
              style={styles.dpadCenterButton}
              onClick={() => {
                sendCommand(0, 0);
              }}
              title="Center 0°/0°"
            >
              ●
            </button>
            <button
              type="button"
              className="fg-gimbal-btn"
              style={styles.dpadButton}
              onClick={() => {
                sendCommand(targetPitch, targetYaw + config.stepDeg);
              }}
              title={`Yaw +${config.stepDeg}°`}
            >
              ▶
            </button>
            <div />
            <button
              type="button"
              className="fg-gimbal-btn"
              style={styles.dpadButton}
              onClick={() => {
                sendCommand(targetPitch - config.stepDeg, targetYaw);
              }}
              title={`Pitch -${config.stepDeg}°`}
            >
              ▼
            </button>
            <div />
          </div>
        </div>

        <div style={styles.slidersSection}>
          <div style={styles.sliderGroup}>
            <div style={styles.sliderHeader}>
              <span>Pitch Target</span>
              <span style={styles.sliderValue}>{targetPitch.toFixed(0)}°</span>
            </div>
            <input
              type="range"
              className="fg-gimbal-slider"
              min={config.pitchMin}
              max={config.pitchMax}
              step={1}
              value={targetPitch}
              onChange={(e) => {
                sendCommand(Number(e.target.value), targetYaw);
              }}
              style={styles.slider}
            />
            <div style={styles.sliderBounds}>
              <span>{config.pitchMin}°</span>
              <span>{config.pitchMax}°</span>
            </div>
          </div>

          <div style={styles.sliderGroup}>
            <div style={styles.sliderHeader}>
              <span>Yaw Target</span>
              <span style={styles.sliderValue}>{targetYaw.toFixed(0)}°</span>
            </div>
            <input
              type="range"
              className="fg-gimbal-slider"
              min={config.yawMin}
              max={config.yawMax}
              step={1}
              value={targetYaw}
              onChange={(e) => {
                sendCommand(targetPitch, Number(e.target.value));
              }}
              style={styles.slider}
            />
            <div style={styles.sliderBounds}>
              <span>{config.yawMin}°</span>
              <span>{config.yawMax}°</span>
            </div>
          </div>
        </div>
      </div>

      <div style={styles.presetsSection}>
        <div style={styles.sectionLabel}>Presets</div>
        <div style={styles.presetsRow}>
          {presets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="fg-gimbal-btn"
              style={styles.presetButton}
              onClick={() => {
                sendCommand(preset.pitch, preset.yaw);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const PANEL_CSS = `
.fg-gimbal-btn {
  transition: background-color 80ms ease;
}
.fg-gimbal-btn:hover {
  background-color: #2e2e39 !important;
}
.fg-gimbal-btn:active {
  background-color: #363643 !important;
}
.fg-gimbal-slider {
  -webkit-appearance: none;
  appearance: none;
  height: 4px;
  background: #2c2c36;
  border-radius: 2px;
  outline: none;
}
.fg-gimbal-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 11px;
  height: 11px;
  border-radius: 2px;
  background: #8b7cf6;
  border: 1px solid #2d2d36;
  cursor: pointer;
}
.fg-gimbal-slider::-moz-range-thumb {
  width: 11px;
  height: 11px;
  border-radius: 2px;
  background: #8b7cf6;
  border: 1px solid #2d2d36;
  cursor: pointer;
}
`;

const styles: Record<string, CSSProperties> = {
  container: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    padding: 10,
    height: "100%",
    boxSizing: "border-box",
    backgroundColor: "#121217",
    color: "#e4e4e7",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: 11,
    overflow: "auto",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  titleGroup: {
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  title: {
    fontSize: 12,
    fontWeight: 600,
    color: "#e4e4e7",
  },
  vehicle: {
    fontFamily: "ui-monospace, monospace",
    fontSize: 11,
    color: "#e4e4e7",
  },
  notice: {
    color: "#f59e0b",
  },
  statusBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    padding: "2px 6px",
    borderRadius: 3,
    fontSize: 10,
    fontWeight: 500,
    backgroundColor: "#1b1b22",
    color: "#8e8e98",
    border: "1px solid #2d2d36",
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: "50%",
    display: "inline-block",
  },
  telemetryStrip: {
    display: "flex",
    gap: 10,
    fontFamily: "ui-monospace, monospace",
    fontVariantNumeric: "tabular-nums",
    fontSize: 12,
    color: "#e4e4e7",
  },
  telemetryKey: {
    color: "#8e8e98",
    fontSize: 10,
  },
  topicBar: {
    display: "flex",
    justifyContent: "space-between",
    gap: 8,
    padding: "4px 7px",
    borderRadius: 3,
    backgroundColor: "#1b1b22",
    border: "1px solid #2d2d36",
    fontFamily: "ui-monospace, monospace",
    fontSize: 10,
    color: "#8e8e98",
    flexWrap: "wrap",
  },
  topicItem: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  gaugesRow: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
    gap: 8,
  },
  gaugeCard: {
    backgroundColor: "#1b1b22",
    border: "1px solid #2d2d36",
    borderRadius: 4,
    padding: 8,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
  },
  gaugeHeader: {
    width: "100%",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    marginBottom: 4,
  },
  gaugeTitle: {
    fontSize: 10,
    fontWeight: 500,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: "#8e8e98",
  },
  gaugeValue: {
    fontFamily: "ui-monospace, monospace",
    fontVariantNumeric: "tabular-nums",
    fontSize: 12,
    fontWeight: 500,
    color: "#e4e4e7",
  },
  gaugeTargetText: {
    color: "#8b7cf6",
    fontWeight: 400,
  },
  gaugeSvg: {
    width: "100%",
    maxWidth: 160,
    height: "auto",
    display: "block",
  },
  legendRow: {
    display: "flex",
    justifyContent: "center",
    gap: 14,
    fontSize: 10,
    color: "#8e8e98",
  },
  legendItem: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: "50%",
    display: "inline-block",
  },
  controlsGrid: {
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    gap: 12,
    alignItems: "center",
    backgroundColor: "#1b1b22",
    border: "1px solid #2d2d36",
    borderRadius: 4,
    padding: "8px 10px",
  },
  dpadSection: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 5,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: 500,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: "#8e8e98",
  },
  dpadGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(3, 28px)",
    gridTemplateRows: "repeat(3, 28px)",
    gap: 3,
  },
  dpadButton: {
    backgroundColor: "#24242d",
    color: "#e4e4e7",
    border: "1px solid #2d2d36",
    borderRadius: 3,
    cursor: "pointer",
    fontSize: 10,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  },
  dpadCenterButton: {
    backgroundColor: "#24242d",
    color: "#8b7cf6",
    border: "1px solid #2d2d36",
    borderRadius: 3,
    cursor: "pointer",
    fontSize: 9,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  },
  slidersSection: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    minWidth: 140,
  },
  sliderGroup: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  sliderHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    fontSize: 11,
    color: "#8e8e98",
  },
  sliderValue: {
    fontFamily: "ui-monospace, monospace",
    fontVariantNumeric: "tabular-nums",
    fontSize: 12,
    color: "#e4e4e7",
    fontWeight: 500,
  },
  slider: {
    width: "100%",
    margin: "2px 0",
    cursor: "pointer",
  },
  sliderBounds: {
    display: "flex",
    justifyContent: "space-between",
    fontSize: 10,
    color: "#8e8e98",
    fontFamily: "ui-monospace, monospace",
    fontVariantNumeric: "tabular-nums",
  },
  presetsSection: {
    display: "flex",
    flexDirection: "column",
    gap: 5,
  },
  presetsRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: 4,
  },
  presetButton: {
    backgroundColor: "#24242d",
    color: "#e4e4e7",
    border: "1px solid #2d2d36",
    borderRadius: 3,
    padding: "4px 8px",
    fontSize: 11,
    fontWeight: 400,
    cursor: "pointer",
  },
};

export function initGimbalControlPanel(context: PanelExtensionContext): () => void {
  const root = createRoot(context.panelElement);
  root.render(<GimbalControlPanel context={context} />);

  return () => {
    root.unmount();
  };
}
