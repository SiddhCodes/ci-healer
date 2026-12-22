import { motion, useReducedMotion } from "framer-motion";
import type { IconType } from "react-icons";
import {
  SiDocker,
  SiGithub,
  SiGithubactions,
  SiGooglegemini,
  SiMongodb,
  SiRedis,
  SiTypescript,
  SiVitest,
} from "react-icons/si";
import { BrandMark } from "../ui/BrandLogo";

interface BrandTile {
  x: number;
  y: number;
  title: string;
  color: string;
  Icon: IconType;
  delay: number;
}

interface TraceBeam {
  d: string;
  color: string;
  duration: number;
  delay: number;
  repeatDelay: number;
  dashArray?: string;
}

const LEFT_TILES: BrandTile[] = [
  {
    x: 97,
    y: 36,
    title: "GitHub Actions",
    color: "#2088FF",
    Icon: SiGithubactions,
    delay: 0,
  },
  {
    x: 32,
    y: 140,
    title: "Test Runner",
    color: "#6E9F18",
    Icon: SiVitest,
    delay: 0.04,
  },
  {
    x: 168,
    y: 196,
    title: "TypeScript",
    color: "#3178C6",
    Icon: SiTypescript,
    delay: 0.08,
  },
  {
    x: 97,
    y: 244,
    title: "Docker",
    color: "#2496ED",
    Icon: SiDocker,
    delay: 0.12,
  },
];

const RIGHT_TILES: BrandTile[] = [
  {
    x: 843,
    y: 36,
    title: "GitHub Draft PR",
    color: "#111111",
    Icon: SiGithub,
    delay: 0.14,
  },
  {
    x: 908,
    y: 140,
    title: "Gemini 2.5 Flash",
    color: "#4285F4",
    Icon: SiGooglegemini,
    delay: 0.18,
  },
  {
    x: 772,
    y: 196,
    title: "Redis / BullMQ",
    color: "#DC382D",
    Icon: SiRedis,
    delay: 0.22,
  },
  {
    x: 843,
    y: 244,
    title: "MongoDB",
    color: "#47A248",
    Icon: SiMongodb,
    delay: 0.26,
  },
];

const LEFT_BASE_PATHS = [
  "M 97 36 H 470 V 140",
  "M 97 36 V 244",
  "M 32 140 H 470",
  "M 168 140 V 196",
];

const RIGHT_BASE_PATHS = [
  "M 470 140 V 36 H 843",
  "M 843 36 V 244",
  "M 470 140 H 908",
  "M 772 140 V 196",
];

// Beams on the left travel inward toward center (470, 140); beams on the right travel outward.
const TRAVELING_BEAMS: TraceBeam[] = [
  {
    d: "M 97 36 H 470 V 140",
    color: "#EF4444",
    duration: 2.1,
    delay: 0,
    repeatDelay: 0.5,
  },
  {
    d: "M 32 140 H 470",
    color: "#EF4444",
    duration: 2.0,
    delay: 0.65,
    repeatDelay: 0.6,
  },
  {
    d: "M 97 244 V 36",
    color: "#EF4444",
    duration: 1.5,
    delay: 0.3,
    repeatDelay: 1.1,
    dashArray: "22 100",
  },
  {
    d: "M 168 196 V 140",
    color: "#EF4444",
    duration: 0.9,
    delay: 0.9,
    repeatDelay: 1.7,
    dashArray: "34 100",
  },
  {
    d: "M 470 140 V 36 H 843",
    color: "#22C55E",
    duration: 2.1,
    delay: 1.05,
    repeatDelay: 0.5,
  },
  {
    d: "M 470 140 H 908",
    color: "#22C55E",
    duration: 2.0,
    delay: 1.4,
    repeatDelay: 0.6,
  },
  {
    d: "M 843 36 V 244",
    color: "#22C55E",
    duration: 1.5,
    delay: 1.7,
    repeatDelay: 1.1,
    dashArray: "22 100",
  },
  {
    d: "M 772 140 V 196",
    color: "#22C55E",
    duration: 0.9,
    delay: 1.9,
    repeatDelay: 1.7,
    dashArray: "34 100",
  },
];

const LEFT_TICKS = [
  "M 195 32 V 40",
  "M 405 32 V 40",
  "M 225 136 V 144",
  "M 365 136 V 144",
  "M 93 190 H 101",
];

const RIGHT_TICKS = [
  "M 535 32 V 40",
  "M 745 32 V 40",
  "M 575 136 V 144",
  "M 715 136 V 144",
  "M 839 190 H 847",
];

function posStyle(x: number, y: number) {
  return {
    left: `${(x / 940) * 100}%`,
    top: `${(y / 280) * 100}%`,
    transform: "translate(-50%, -50%)",
  };
}

export function CircuitDiagram() {
  const prefersReducedMotion = useReducedMotion();
  const tiles = [...LEFT_TILES, ...RIGHT_TILES];

  return (
    <div
      className="relative mx-auto mt-10 w-full max-w-[940px] aspect-[940/280] select-none"
      aria-label="CI-Healer circuit diagram: failing CI inputs flow into the core engine and output guardrail-checked Draft PRs"
    >
      <svg
        viewBox="0 0 940 280"
        className="h-full w-full"
        fill="none"
        aria-hidden="true"
      >
        {/* Left Red Intake Base Traces */}
        <g
          stroke="#FCA5A5"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {LEFT_BASE_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>

        {/* Right Green Output Base Traces */}
        <g
          stroke="#86EFAC"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {RIGHT_BASE_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>

        {/* Static Perpendicular Tick Marks */}
        <g stroke="#FCA5A5" strokeWidth={1} opacity={0.5}>
          {LEFT_TICKS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
        <g stroke="#86EFAC" strokeWidth={1} opacity={0.5}>
          {RIGHT_TICKS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>

        {/* Animated Red (Fail) & Green (Pass) Traveling Beams */}
        {!prefersReducedMotion
          ? TRAVELING_BEAMS.map((beam) => {
              const dash = beam.dashArray ?? "16 100";
              const dashWidth = Number(dash.split(" ")[0]);
              return (
                <motion.path
                  key={`${beam.color}-${beam.d}`}
                  d={beam.d}
                  pathLength={100}
                  stroke={beam.color}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={dash}
                  initial={{ strokeDashoffset: dashWidth }}
                  animate={{ strokeDashoffset: -100 }}
                  transition={{
                    duration: beam.duration,
                    delay: beam.delay,
                    repeatDelay: beam.repeatDelay,
                    repeat: Infinity,
                    ease: "linear",
                  }}
                />
              );
            })
          : null}
      </svg>

      {/* 8 Brand Tiles (z-10 static wrapper prevents Framer scale from overriding translate) */}
      {tiles.map(({ x, y, title, color, Icon, delay }) => (
        <div
          key={title}
          style={posStyle(x, y)}
          title={title}
          className="absolute z-10"
        >
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3, delay }}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#E8E8E4] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_12px_rgba(20,20,60,0.06)] sm:h-10 sm:w-10 md:h-[44px] md:w-[44px]"
          >
            <Icon style={{ color }} className="h-4 w-4 sm:h-5 sm:w-5" />
          </motion.div>
        </div>
      ))}

      {/* Center Blue Node at (470, 140) */}
      <div style={posStyle(470, 140)} className="absolute z-20">
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.35 }}
        >
          <motion.div
            title="CI-Healer Core"
            className="rounded-2xl shadow-[0_8px_24px_rgba(91,108,255,0.35)]"
            animate={
              prefersReducedMotion
                ? undefined
                : {
                    boxShadow: [
                      "0 8px 24px rgba(91, 108, 255, 0.35), 0 0 0 0 rgba(91, 108, 255, 0.22)",
                      "0 12px 30px rgba(91, 108, 255, 0.45), 0 0 0 10px rgba(91, 108, 255, 0)",
                      "0 8px 24px rgba(91, 108, 255, 0.35), 0 0 0 0 rgba(91, 108, 255, 0.22)",
                    ],
                  }
            }
            transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
          >
            <BrandMark
              size="custom"
              className="h-12 w-12 rounded-2xl sm:h-14 sm:w-14 md:h-[64px] md:w-[64px]"
              iconClassName="h-5 w-5 sm:h-6 sm:w-6 md:h-7 md:w-7"
            />
          </motion.div>
        </motion.div>
      </div>

      {/* Top Bus Status Pills (z-10) */}
      <div style={posStyle(300, 36)} className="absolute z-10">
        <span className="inline-flex items-center whitespace-nowrap rounded-full border border-[#FECACA] bg-white px-2 py-0.5 text-[9px] font-medium text-[#DC2626] sm:px-2.5 sm:text-[11px]">
          CI Failed
        </span>
      </div>

      <div style={posStyle(640, 36)} className="absolute z-10">
        <span className="inline-flex items-center whitespace-nowrap rounded-full border border-[#BBF7D0] bg-white px-2 py-0.5 text-[9px] font-medium text-[#15803D] sm:px-2.5 sm:text-[11px]">
          Guardrail-Checked PR
        </span>
      </div>

      {/* Captions */}
      <div
        style={posStyle(290, 184)}
        className="absolute z-10 whitespace-nowrap text-[9px] text-[#6B6B6B] sm:text-[11px]"
      >
        Failing logs &amp; stack traces
      </div>

      <div
        style={posStyle(650, 184)}
        className="absolute z-10 whitespace-nowrap text-[9px] text-[#6B6B6B] sm:text-[11px]"
      >
        Source-only guardrail-checked fix
      </div>
    </div>
  );
}
