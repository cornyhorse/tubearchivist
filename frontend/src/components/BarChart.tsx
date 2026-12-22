import { ReactNode } from 'react';

export type Bar = {
  key: string;
  label: ReactNode;
  value: number;
  /** the value as people read it, e.g. "1.2 TB" */
  text: string;
  /** more about it, shown on hover and to screen readers */
  detail?: string;
};

type BarChartProps = {
  /** names the chart for screen readers */
  caption: string;
  /** what each bar is, e.g. Channel */
  labelHeader: string;
  valueHeader: string;
  bars: Bar[];
};

/**
 * One series as horizontal bars. It is a real table, so the names and values
 * read the same with or without the bars.
 */
const BarChart = ({ caption, labelHeader, valueHeader, bars }: BarChartProps) => {
  const max = Math.max(...bars.map(bar => bar.value), 0);
  return (
    <table className="bar-chart">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{labelHeader}</th>
          <th scope="col">{valueHeader}</th>
        </tr>
      </thead>
      <tbody>
        {bars.map(bar => (
          <tr key={bar.key} title={bar.detail}>
            <th scope="row">{bar.label}</th>
            <td>
              <span className="bar-track" aria-hidden="true">
                <span
                  className="bar-fill"
                  style={{ width: max > 0 ? `${(bar.value / max) * 100}%` : 0 }}
                />
              </span>
              <span className="bar-value">{bar.text}</span>
              {bar.detail && <span className="sr-only">, {bar.detail}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export default BarChart;
