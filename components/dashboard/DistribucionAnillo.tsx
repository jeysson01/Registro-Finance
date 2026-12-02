"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Card } from "@/components/ui/card";
import { distribucionDelIngreso } from "@/lib/calc";
import {
  CATEGORIA_COLOR,
  COLOR_INGRESO_ADICIONAL,
  COLOR_SALDO_DISPONIBLE,
  INGRESO_ADICIONAL_ANILLO,
  SALDO_DISPONIBLE,
  type Categoria,
} from "@/lib/types";
import { formatSoles } from "@/lib/utils";

export function DistribucionAnillo({
  ingreso,
  ingresosAdicionales,
  gastosFijos,
  porCategoria,
}: {
  ingreso: number;
  ingresosAdicionales: number;
  gastosFijos: number;
  porCategoria: Record<Categoria, number>;
}) {
  const dist = distribucionDelIngreso({ ingreso, gastosFijos, ingresosAdicionales, porCategoria });
  const segmentos = [
    ...dist.segmentos.map((item) => ({
      name: item.nombre,
      value: item.monto,
      color: item.nombre === INGRESO_ADICIONAL_ANILLO ? COLOR_INGRESO_ADICIONAL : CATEGORIA_COLOR[item.nombre],
    })),
    { name: SALDO_DISPONIBLE, value: dist.saldo, color: COLOR_SALDO_DISPONIBLE },
  ];
  const gastado = dist.segmentos.reduce((sum, item) => sum + item.monto, 0);
  const vacio = ingreso <= 0 && gastado <= 0;
  const data = vacio
    ? [{ name: SALDO_DISPONIBLE, value: 1, color: COLOR_SALDO_DISPONIBLE }]
    : segmentos.filter((item) => item.value > 0);
  const base = ingreso > 0 ? ingreso : gastado;

  return (
    <Card accent="success">
      <h3 className="text-base font-semibold">Distribución del ingreso</h3>
      <p className="mt-1 text-sm text-muted">
        Los ingresos del mes son el 100 % del anillo. El tramo amarillo claro es el ingreso adicional y crece con el botón «Ingreso adicional». El saldo disponible es lo que aún no se gastó.
      </p>
      <div className="mt-4 flex flex-col items-center gap-6 sm:flex-row">
        <div className="h-56 w-56 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius={68}
                outerRadius={96}
                stroke="#fff"
                strokeWidth={2}
                isAnimationActive
                animationDuration={500}
              >
                {data.map((item) => (
                  <Cell key={item.name} fill={item.color} />
                ))}
              </Pie>
              <Tooltip
                formatter={(value, name) => [
                  formatSoles(vacio ? 0 : Number(value)),
                  name,
                ]}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <ul className="w-full space-y-2 text-sm">
          {segmentos.map((item) => {
            const pct = vacio
              ? item.name === SALDO_DISPONIBLE
                ? 100
                : 0
              : base > 0
                ? (item.value / base) * 100
                : 0;
            return (
              <li key={item.name} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                  <span className="truncate">{item.name}</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted">
                  {formatSoles(item.value)} · {pct.toFixed(0)}%
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
