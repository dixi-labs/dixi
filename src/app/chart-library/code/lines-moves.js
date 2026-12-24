// [store, margin last year, growth last year, margin this year, growth this year], made-up data
const moves = [
  ['Harbor', 18.2, 2.1, 20.4, 4.8],
  ['Old Town', 22.5, 6.3, 21.1, 3.2],
  ['Riverside', 15.8, -1.4, 18.9, 2.6],
  ['Airport', 25.1, 8.2, 26.3, 9.4],
  ['Lakeside', 19.4, 3.8, 17.2, -0.9],
  ['Station', 21.0, 0.6, 23.8, 5.9],
  ['Hillview', 16.9, 4.4, 16.1, 1.1]
];
const better = (m) => m[4] > m[2];

option = {
  title: { text: 'Margin and growth, last year to this year', left: 'center' },
  tooltip: {},
  grid: { left: 60, right: 40, top: 60, bottom: 50 },
  xAxis: { name: 'Margin %', nameLocation: 'middle', nameGap: 28, scale: true },
  yAxis: { name: 'Growth %', scale: true },
  series: [
    {
      type: 'lines',
      coordinateSystem: 'cartesian2d',
      symbol: ['none', 'arrow'],
      symbolSize: 10,
      tooltip: { formatter: (p) => p.name },
      data: moves.map((m) => ({
        name: m[0],
        coords: [[m[1], m[2]], [m[3], m[4]]],
        lineStyle: { width: 2.5, opacity: 0.9, color: better(m) ? '#1f9d63' : '#FF6A3D' }
      }))
    },
    {
      type: 'scatter',
      symbolSize: 9,
      itemStyle: { color: '#8a94ad' },
      label: { show: true, position: 'left', formatter: '{b}' },
      data: moves.map((m) => ({ name: m[0], value: [m[1], m[2]] }))
    }
  ]
};
