// Standalone vector symbols for distributable builds. No fonts or external assets.
const bang=x=>`M${x} 7v10 M${x} 23v.15`;
const question=x=>`M${x-4} 10q0-4 4-4c5 0 5 5 2 7l-2 2v2 M${x} 23v.15`;
const shapes={
  brilliant:['#119793',bang(12)+bang(20)],
  great:['#347ac2',bang(16)],
  book:['#905c35','M16 23Q12 20 6 21V7q6-1 10 2 4-3 10-2v14q-6-1-10 2V9'],
  best:['#468635','M16 5l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z'],
  excellent:['#558e40','M5 15l5 5 9-11 M14 19l3 3L27 10'],
  good:['#668457','M7 15l6 6L25 9'],
  tricky:['#686e78',bang(10)+question(21)],
  forced:['#51657b','M7 15h13 M15 9l6 6-6 6 M25 7v16'],
  inaccuracy:['#c48911',question(12)+bang(22)],
  mistake:['#da6726',question(16)],
  miss:['#b63863','M9 9L23 23 M23 9L9 23'],
  blunder:['#ce3549',question(10)+question(22)]
};
export function vectorBadge(name){
  const [color,path]=shapes[name];
  const width=['great','mistake','brilliant'].includes(name)?4:3;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 32 32"><rect x="1" y="1" width="30" height="30" rx="8" fill="${color}" stroke="#ffffff99"/><path d="${path}" fill="${name==='best'?'white':'none'}" stroke="#fff" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return 'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64');
}
