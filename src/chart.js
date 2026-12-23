import { formatNumber, formatVnTime } from './format.js';

/**
 * Build a QuickChart.io dark hacker-themed coin chart PNG URL from price history points.
 * Each point: { time: ISO string, value: number }
 */
export function buildCoinChartUrl({ title, points, unit = 'oo' }) {
  if (!Array.isArray(points) || points.length < 2) {
    return null;
  }

  const sliced = points.slice(-32);
  const values = sliced.map(p => Math.round(p.value));
  const labels = sliced.map((p, idx) => {
    // Show ~6 evenly spaced labels so X-axis stays clean
    const step = Math.max(1, Math.floor(sliced.length / 5));
    if (idx === 0 || idx === sliced.length - 1 || idx % step === 0) {
      return formatVnTime(p.time);
    }
    return '';
  });

  const firstV = values[0];
  const lastV = values[values.length - 1];
  const maxV = Math.max(...values);
  const minV = Math.min(...values);
  const isUp = lastV >= firstV;
  const lineColor = isUp ? '#00ff9c' : '#ff4d6d';
  const fillColor = isUp ? 'rgba(0, 255, 156, 0.16)' : 'rgba(255, 77, 109, 0.16)';
  const diffPct = firstV > 0 ? (((lastV - firstV) / firstV) * 100).toFixed(2) : '0.00';
  const sign = Number(diffPct) >= 0 ? '+' : '';

  const chartConfig = {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          data: values,
          borderColor: lineColor,
          backgroundColor: fillColor,
          borderWidth: 2.5,
          fill: true,
          tension: 0.25,
          pointRadius: values.map((_, i) => (i === values.length - 1 ? 4 : 0)),
          pointBackgroundColor: lineColor
        }
      ]
    },
    options: {
      layout: { padding: { top: 14, right: 16, bottom: 10, left: 10 } },
      plugins: {
        legend: { display: false },
        title: {
          display: true,
          text: `${title}   |   ${formatNumber(lastV)} ${unit} (${sign}${diffPct}%)   |   H: ${formatNumber(maxV)}  L: ${formatNumber(minV)}`,
          color: '#e6f4f1',
          font: { family: 'monospace', size: 13, weight: 'bold' },
          padding: { bottom: 12 }
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(20, 50, 61, 0.55)' },
          ticks: {
            color: '#6f8f99',
            font: { family: 'monospace', size: 10 },
            maxRotation: 0,
            autoSkip: false
          }
        },
        y: {
          position: 'right',
          grid: { color: 'rgba(20, 50, 61, 0.55)' },
          ticks: {
            color: '#94a3b8',
            font: { family: 'monospace', size: 10 }
          }
        }
      }
    }
  };

  return (
    'https://quickchart.io/chart?w=720&h=360&devicePixelRatio=2&bkg=%2304090c&v=4&c=' +
    encodeURIComponent(JSON.stringify(chartConfig))
  );
}
