var datas = [
  ////////////////////////////////////////
  [
    { name: 'Poetry', value: 5.6 },
    { name: 'Classics', value: 1 },
    { name: 'Ancient history', value: 0.8 },
    { name: 'Art history', value: 0.5 },
    { name: 'Psychology', value: 0.5 },
    { name: 'Other', value: 3.8 }
  ],
  // ////////////////////////////////////////
  [
    { name: 'Science fiction', value: 3.8 },
    { name: 'Product design', value: 2.3 },
    { name: 'Essays', value: 2.2 },
    { name: 'Modern history', value: 1.3 },
    { name: 'Project work', value: 1.2 },
    { name: 'Other', value: 5.7 }
  ],

  ////////////////////////////////////////
  [
    { name: 'Mystery', value: 3.5 },
    { name: 'Investing', value: 2.8 },
    { name: 'Short histories', value: 1.7 },
    { name: 'Memoir', value: 1.4 },
    { name: 'Psychology', value: 0.5 },
    { name: 'Other', value: 3.8 }
  ]
];

option = {
  title: {
    text: 'Reading time by subject',
    left: 'center',
    textStyle: {
      color: '#999',
      fontWeight: 'normal',
      fontSize: 14
    }
  },
  series: datas.map(function (data, idx) {
    var top = idx * 33.3;
    return {
      type: 'pie',
      radius: [20, 60],
      top: top + '%',
      height: '33.33%',
      left: 'center',
      width: 400,
      itemStyle: {
        borderColor: '#fff',
        borderWidth: 1
      },
      label: {
        alignTo: 'edge',
        formatter: '{name|{b}}\n{time|{c} hours}',
        minMargin: 5,
        edgeDistance: 10,
        lineHeight: 15,
        rich: {
          time: {
            fontSize: 10,
            color: '#999'
          }
        }
      },
      labelLine: {
        length: 15,
        length2: 0,
        maxSurfaceAngle: 80
      },
      labelLayout: function (params) {
        const isLeft = params.labelRect.x < myChart.getWidth() / 2;
        const points = params.labelLinePoints;
        // Update the end point.
        points[2][0] = isLeft
          ? params.labelRect.x
          : params.labelRect.x + params.labelRect.width;

        return {
          labelLinePoints: points
        };
      },
      data: data
    };
  })
};
