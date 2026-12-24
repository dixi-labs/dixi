const places = {
  Warehouse: [50, 46],
  Harbor: [12, 78],
  'Old Town': [30, 88],
  Riverside: [72, 84],
  Airport: [92, 62],
  Lakeside: [86, 22],
  Station: [58, 12],
  Hillview: [22, 18],
  Market: [8, 44]
};
const trucks = { Harbor: 14, 'Old Town': 9, Riverside: 18, Airport: 6, Lakeside: 11, Station: 21, Hillview: 7, Market: 12 };
const stores = Object.keys(trucks);

option = {
  title: { text: 'Deliveries per day', subtext: 'Harbor Lane Market, made-up data', left: 'center' },
  tooltip: { formatter: (p) => p.name + ': ' + p.data.trucks + ' trucks a day' },
  grid: { left: 20, right: 20, top: 70, bottom: 20 },
  xAxis: { min: 0, max: 100, show: false },
  yAxis: { min: 0, max: 100, show: false },
  series: [
    {
      type: 'lines',
      coordinateSystem: 'cartesian2d',
      effect: { show: true, period: 4, trailLength: 0.2, symbol: 'arrow', symbolSize: 7 },
      data: stores.map((s) => ({
        name: s,
        trucks: trucks[s],
        coords: [places.Warehouse, places[s]],
        lineStyle: { width: trucks[s] / 3, opacity: 0.45, curveness: 0.25 }
      }))
    },
    {
      type: 'scatter',
      label: { show: true, position: 'bottom', formatter: '{b}' },
      data: stores.map((s) => ({ name: s, trucks: trucks[s], value: places[s], symbolSize: 8 + trucks[s] }))
    },
    {
      type: 'scatter',
      symbol: 'roundRect',
      symbolSize: 34,
      silent: true,
      label: { show: true, position: 'bottom', fontWeight: 'bold', formatter: '{b}' },
      data: [{ name: 'Warehouse', value: places.Warehouse }]
    }
  ]
};
