import * as React from "react";

export type MembershipBadgeVariant = "star" | "round" | "squircle" | "burst" | "word" | "stacked";

export interface MembershipBadgeProps extends Omit<React.SVGProps<SVGSVGElement>, "children"> {
  variant?: MembershipBadgeVariant;
  size?: number;
  tilt?: number;
  decorative?: boolean;
  label?: string;
}

// Change this palette in one place when the membership sticker identity evolves.
const PALETTE = {
  blue: "#638DFF",
  black: "#111111",
  white: "#FFFFFF",
  cream: "#FFF7DB",
  yellow: "#FFE45E",
  coral: "#FF7A66",
  mint: "#6EE7B7",
  inkSoft: "#2D2D2D",
} as const;

const OUTLINE = 12;
const SHADOW_OFFSET = 6;

const DEFAULT_TILT: Record<MembershipBadgeVariant, number> = {
  star: -10,
  round: -6,
  squircle: 5,
  burst: 7,
  word: -7,
  stacked: 0,
};

const VIEWBOX: Record<MembershipBadgeVariant, string> = {
  star: "-100 -100 200 200",
  round: "-100 -100 200 200",
  squircle: "-100 -100 200 200",
  burst: "-100 -100 200 200",
  word: "-150 -70 300 140",
  stacked: "-120 -120 240 240",
};

function starPath(outer: number, inner: number, points = 5, rotation = -Math.PI / 2) {
  const step = Math.PI / points;
  const pointsList: string[] = [];

  for (let index = 0; index < points * 2; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = rotation + index * step;
    pointsList.push(`${(Math.cos(angle) * radius).toFixed(2)},${(Math.sin(angle) * radius).toFixed(2)}`);
  }

  return `M${pointsList.join(" L")} Z`;
}

function burstPath(petals = 12, outerRadius = 78, innerRadius = 63) {
  const pointsList: string[] = [];
  const total = petals * 2;

  for (let index = 0; index < total; index += 1) {
    const radius = index % 2 === 0 ? outerRadius : innerRadius;
    const angle = (index / total) * Math.PI * 2 - Math.PI / 2;
    pointsList.push(`${(Math.cos(angle) * radius).toFixed(2)},${(Math.sin(angle) * radius).toFixed(2)}`);
  }

  return `M${pointsList.join(" L")} Z`;
}

function PencilMark({ transform }: { transform?: string }) {
  return (
    <g
      fill="none"
      stroke={PALETTE.black}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={5}
      transform={transform}
    >
      <path d="M-24 18L16 -22" />
      <path d="M16 -22L28 -10" />
      <path d="M-24 18L-30 30L-18 24" />
      <path d="M-8 18H26" opacity={0.45} />
    </g>
  );
}

function NoteMark({ transform }: { transform?: string }) {
  return (
    <g transform={transform}>
      <rect
        fill={PALETTE.white}
        height={64}
        rx={12}
        stroke={PALETTE.black}
        strokeWidth={4}
        width={52}
        x={-26}
        y={-32}
      />
      <path d="M-12 -14H12M-12 0H14M-12 14H4" stroke={PALETTE.blue} strokeLinecap="round" strokeWidth={5} />
      <path d="M14 -32V-14H26" fill="none" stroke={PALETTE.black} strokeLinejoin="round" strokeWidth={4} />
    </g>
  );
}

function Sparkles() {
  return (
    <g fill={PALETTE.yellow} stroke={PALETTE.black} strokeLinecap="round" strokeLinejoin="round" strokeWidth={3}>
      <path d="M42 -52L48 -39L61 -34L48 -29L42 -16L36 -29L23 -34L36 -39Z" />
      <path d="M-54 34L-49 44L-39 49L-49 54L-54 64L-59 54L-69 49L-59 44Z" />
    </g>
  );
}

export function MembershipBadge({
  variant = "star",
  size = 64,
  tilt,
  decorative = false,
  label = "メンバー限定",
  style,
  ...rest
}: MembershipBadgeProps) {
  const reactId = React.useId();
  const uid = `membership-badge-${reactId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const filterId = `${uid}-shadow`;
  const filterUrl = `url(#${filterId})`;
  const finalTilt = tilt ?? DEFAULT_TILT[variant];
  const a11y = decorative
    ? { "aria-hidden": true as const, role: "presentation" as const }
    : { role: "img" as const, "aria-label": label };

  return (
    <svg
      height={size}
      viewBox={VIEWBOX[variant]}
      width={size}
      style={{
        display: "inline-block",
        overflow: "visible",
        transform: `rotate(${finalTilt}deg)`,
        verticalAlign: "middle",
        ...style,
      }}
      {...a11y}
      {...rest}
    >
      <defs>
        <filter id={filterId} height="220%" width="220%" x="-60%" y="-60%">
          <feGaussianBlur in="SourceAlpha" stdDeviation="3" />
          <feOffset dx="2" dy={SHADOW_OFFSET} />
          <feComponentTransfer>
            <feFuncA slope="0.35" type="linear" />
          </feComponentTransfer>
          <feMerge>
            <feMergeNode />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {variant === "star" && <StarBody filterUrl={filterUrl} />}
      {variant === "round" && <RoundBody filterUrl={filterUrl} />}
      {variant === "squircle" && <SquircleBody filterUrl={filterUrl} />}
      {variant === "burst" && <BurstBody filterUrl={filterUrl} />}
      {variant === "word" && <WordBody filterUrl={filterUrl} />}
      {variant === "stacked" && <StackedBody filterId={filterId} />}
    </svg>
  );
}

function StarBody({ filterUrl }: { filterUrl: string }) {
  const path = starPath(78, 34);
  return (
    <g filter={filterUrl}>
      <path d={path} fill={PALETTE.white} stroke={PALETTE.white} strokeLinejoin="round" strokeWidth={OUTLINE * 2} />
      <path d={path} fill={PALETTE.blue} stroke={PALETTE.black} strokeLinejoin="round" strokeWidth={4} />
      <text
        fill={PALETTE.white}
        fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif"
        fontSize={58}
        fontWeight={900}
        textAnchor="middle"
        x={0}
        y={20}
      >
        M
      </text>
      <Sparkles />
    </g>
  );
}

function RoundBody({ filterUrl }: { filterUrl: string }) {
  return (
    <g filter={filterUrl}>
      <circle cx={0} cy={0} fill={PALETTE.white} r={80} stroke={PALETTE.white} strokeWidth={OUTLINE * 2} />
      <circle cx={0} cy={0} fill={PALETTE.cream} r={80} stroke={PALETTE.black} strokeWidth={4} />
      <circle cx={0} cy={0} fill={PALETTE.blue} opacity={0.14} r={58} />
      <NoteMark transform="translate(0 0) rotate(-6)" />
      <text
        fill={PALETTE.black}
        fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif"
        fontSize={18}
        fontWeight={900}
        letterSpacing={2}
        textAnchor="middle"
        x={0}
        y={62}
      >
        BLOG
      </text>
    </g>
  );
}

function SquircleBody({ filterUrl }: { filterUrl: string }) {
  return (
    <g filter={filterUrl}>
      <rect
        fill={PALETTE.white}
        height={156}
        rx={42}
        stroke={PALETTE.white}
        strokeWidth={OUTLINE * 2}
        width={156}
        x={-78}
        y={-78}
      />
      <rect
        fill={PALETTE.mint}
        height={156}
        rx={42}
        stroke={PALETTE.black}
        strokeWidth={4}
        width={156}
        x={-78}
        y={-78}
      />
      <rect
        fill={PALETTE.white}
        height={76}
        rx={20}
        stroke={PALETTE.black}
        strokeWidth={4}
        width={116}
        x={-58}
        y={-38}
      />
      <text
        fill={PALETTE.black}
        fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif"
        fontSize={24}
        fontWeight={900}
        textAnchor="middle"
        x={0}
        y={-5}
      >
        dan-dev
      </text>
      <path d="M-38 22H38" stroke={PALETTE.blue} strokeLinecap="round" strokeWidth={7} />
    </g>
  );
}

function BurstBody({ filterUrl }: { filterUrl: string }) {
  const path = burstPath();
  return (
    <g filter={filterUrl}>
      <path d={path} fill={PALETTE.white} stroke={PALETTE.white} strokeLinejoin="round" strokeWidth={OUTLINE * 2} />
      <path d={path} fill={PALETTE.yellow} stroke={PALETTE.black} strokeLinejoin="round" strokeWidth={4} />
      <circle cx={0} cy={0} fill={PALETTE.white} r={48} stroke={PALETTE.black} strokeWidth={4} />
      <PencilMark transform="translate(0 0) rotate(10)" />
    </g>
  );
}

function WordBody({ filterUrl }: { filterUrl: string }) {
  return (
    <g filter={filterUrl}>
      <rect
        fill={PALETTE.white}
        height={100}
        rx={50}
        stroke={PALETTE.white}
        strokeWidth={OUTLINE * 2}
        width={260}
        x={-130}
        y={-50}
      />
      <rect
        fill={PALETTE.black}
        height={100}
        rx={50}
        stroke={PALETTE.black}
        strokeWidth={4}
        width={260}
        x={-130}
        y={-50}
      />
      <circle cx={-88} cy={0} fill={PALETTE.blue} r={32} stroke={PALETTE.white} strokeWidth={5} />
      <path d={starPath(24, 11)} fill={PALETTE.white} transform="translate(-88 0)" />
      <text
        fill={PALETTE.white}
        fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif"
        fontSize={36}
        fontWeight={900}
        letterSpacing={2}
        textAnchor="middle"
        x={42}
        y={12}
      >
        MEMBER
      </text>
    </g>
  );
}

function StackedBody({ filterId }: { filterId: string }) {
  const filterUrl = `url(#${filterId})`;
  return (
    <>
      <g filter={filterUrl} transform="translate(4 48) rotate(8)">
        <rect
          fill={PALETTE.white}
          height={50}
          rx={25}
          stroke={PALETTE.white}
          strokeWidth={OUTLINE * 2}
          width={136}
          x={-68}
          y={-25}
        />
        <rect
          fill={PALETTE.black}
          height={50}
          rx={25}
          stroke={PALETTE.black}
          strokeWidth={4}
          width={136}
          x={-68}
          y={-25}
        />
        <text
          fill={PALETTE.white}
          fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif"
          fontSize={24}
          fontWeight={900}
          letterSpacing={2}
          textAnchor="middle"
          x={0}
          y={9}
        >
          BLOG
        </text>
      </g>
      <g filter={filterUrl} transform="translate(34 -26) rotate(9)">
        <rect
          fill={PALETTE.white}
          height={98}
          rx={24}
          stroke={PALETTE.white}
          strokeWidth={OUTLINE * 2}
          width={82}
          x={-41}
          y={-49}
        />
        <rect
          fill={PALETTE.cream}
          height={98}
          rx={24}
          stroke={PALETTE.black}
          strokeWidth={4}
          width={82}
          x={-41}
          y={-49}
        />
        <NoteMark transform="scale(0.82)" />
      </g>
      <g filter={filterUrl} transform="translate(-40 -24) rotate(-14)">
        <path
          d={starPath(58, 26)}
          fill={PALETTE.white}
          stroke={PALETTE.white}
          strokeLinejoin="round"
          strokeWidth={OUTLINE * 2}
        />
        <path d={starPath(58, 26)} fill={PALETTE.blue} stroke={PALETTE.black} strokeLinejoin="round" strokeWidth={4} />
        <text
          fill={PALETTE.white}
          fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif"
          fontSize={42}
          fontWeight={900}
          textAnchor="middle"
          x={0}
          y={15}
        ></text>
      </g>
      <g filter={filterUrl} transform="translate(-42 54) rotate(-10)">
        <rect
          fill={PALETTE.white}
          height={30}
          rx={15}
          stroke={PALETTE.white}
          strokeWidth={10}
          width={86}
          x={-43}
          y={-15}
        />
        <rect
          fill={PALETTE.yellow}
          height={30}
          rx={15}
          stroke={PALETTE.black}
          strokeWidth={4}
          width={86}
          x={-43}
          y={-15}
        />
        <text
          fill={PALETTE.black}
          fontFamily="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif"
          fontSize={16}
          fontWeight={900}
          letterSpacing={1}
          textAnchor="middle"
          x={0}
          y={6}
        >
          dan-dev
        </text>
      </g>
    </>
  );
}
