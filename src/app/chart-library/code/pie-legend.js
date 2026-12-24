const data = genData(50);

option = {
  title: {
    text: 'People with the same name',
    subtext: 'Made-up names',
    left: 'center'
  },
  tooltip: {
    trigger: 'item',
    formatter: '{a} <br/>{b} : {c} ({d}%)'
  },
  legend: {
    type: 'scroll',
    orient: 'vertical',
    right: 10,
    top: 20,
    bottom: 20,
    data: data.legendData
  },
  series: [
    {
      name: 'Name',
      type: 'pie',
      radius: '55%',
      center: ['40%', '50%'],
      data: data.seriesData,
      emphasis: {
        itemStyle: {
          shadowBlur: 10,
          shadowOffsetX: 0,
          shadowColor: 'rgba(0, 0, 0, 0.5)'
        }
      }
    }
  ]
};

function genData(count) {
  // prettier-ignore
  const nameList = [
    'ba', 'da', 'fa', 'ga', 'ha', 'ka', 'la', 'ma', 'na', 'pa', 'ra', 'sa', 'ta', 'va', 'za', 'bra', 'dra', 'tra', 'sta', 'sha', 'be', 'de', 'fe', 'ge', 'he', 'ke', 'le', 'me', 'ne', 'pe', 're', 'se', 'te', 've', 'ze', 'bre', 'dre', 'tre', 'ste', 'she', 'bi', 'di', 'fi', 'gi', 'hi', 'ki', 'li', 'mi', 'ni', 'pi', 'ri', 'si', 'ti', 'vi', 'zi', 'bri', 'dri', 'tri', 'sti', 'shi', 'bo', 'do', 'fo', 'go', 'ho', 'ko', 'lo', 'mo', 'no', 'po', 'ro', 'so', 'to', 'vo', 'zo', 'bro', 'dro', 'tro', 'sto', 'sho', 'bu', 'du', 'fu', 'gu', 'hu', 'ku', 'lu', 'mu', 'nu', 'pu', 'ru', 'su', 'tu', 'vu', 'zu', 'bru', 'dru', 'tru', 'stu', 'shu', 'ba', 'da', 'fa', 'ga', 'ha', 'ka', 'la', 'ma', 'na', 'pa', 'ra', 'sa', 'ta', 'va', 'za', 'bra', 'dra', 'tra', 'sta', 'sha', 'be', 'de', 'fe', 'ge', 'he', 'ke', 'le', 'me', 'ne', 'pe', 're', 'se', 'te', 've', 'ze', 'bre', 'dre', 'tre', 'ste', 'she'
  ];
  const legendData = [];
  const seriesData = [];
  for (var i = 0; i < count; i++) {
    var name =
      Math.random() > 0.65
        ? makeWord(4, 1) + ' ' + makeWord(3, 0)
        : makeWord(2, 1);
    legendData.push(name);
    seriesData.push({
      name: name,
      value: Math.round(Math.random() * 100000)
    });
  }

  return {
    legendData: legendData,
    seriesData: seriesData
  };

  function makeWord(max, min) {
    const nameLen = Math.ceil(Math.random() * max + min);
    const name = [];
    for (var i = 0; i < nameLen; i++) {
      name.push(nameList[Math.round(Math.random() * nameList.length - 1)]);
    }
    return name.join('');
  }
}
