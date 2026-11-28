"use client";

import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface TemperatureChartDatum {
  id: string;
  range: string;
  count: number;
}

const UP_COLOR = "#ef4444";
const DOWN_COLOR = "#22c55e";
const FLAT_COLOR = "#9ca3af";

function getBarColor(label: string): string {
  if (label.startsWith("-") || label === "≤-20%") return DOWN_COLOR;
  if (label === "0%") return FLAT_COLOR;
  return UP_COLOR;
}

export default function TemperatureChart({ data }: { data: TemperatureChartDatum[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      {/* 容器尺寸为 0 时 Recharts 会报 width(-1)/height(-1)；
          minWidth=0 让它安静下来，真正的尺寸由外层容器保证 */}
      <BarChart data={data} margin={{ top: 2, right: 2, left: -20, bottom: 0 }}>
        <XAxis dataKey="id" hide />
        <YAxis
          tick={{ fontSize: 10, fill: "#9ca3af" }}
          axisLine={false}
          tickLine={false}
          width={35}
        />
        <Tooltip
          contentStyle={{
            fontSize: 12,
            borderRadius: 6,
            border: "1px solid #e5e7eb",
            padding: "4px 8px",
          }}
          labelFormatter={() => ""}
          formatter={() => ""}
          content={(props) => {
            const payload = props?.payload?.[0]?.payload as TemperatureChartDatum | undefined;
            return payload ? (
              <div style={{ fontSize: 12, background: "white", border: "1px solid #e5e7eb", borderRadius: 6, padding: "4px 8px" }}>
                {`${payload.range}: ${payload.count} 只`}
              </div>
            ) : null;
          }}
        />
        <Bar dataKey="count" radius={[2, 2, 0, 0]}>
          {data.map((entry, i) => (
            <Cell key={i} fill={getBarColor(entry.range)} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
