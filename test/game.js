import {Chess} from 'chess.js';

// Anonymised Lichess export. The API omits the starting score; use the
// legacy +15 cp baseline only in this replay, never to fill a live position.
export const moves=(
  'c4 d5 cxd5 Qxd5 Nc3 Qd8 g3 Nc6 Bg2 e5 Nf3 Bd6 d3 Nf6 O-O O-O Bd2 Bg4 e4 Bxf3 '+
  'Qxf3 Qd7 a3 Rae8 Rfe1 g5 h3 g4 hxg4 Nxg4 Bh3 Nd4 Qd1 Nxf2 Bxd7 Nxd1 Bxe8 Rxe8 '+
  'Rexd1 Nf3+ Kf2 Nxd2 Rxd2 a6 Rg1 b5 b4 a5 Nd5 Re6 bxa5 Bxa3 a6 c6 Ne3 Re8 Ra2 '+
  'Bc5 a7 Bxe3+ Kxe3 Ra8 g4 b4 d4 exd4+ Kxd4 b3 Ra3 b2 e5 f6 exf6 Kf7 g5 Kg6 Kc5 '+
  'Rd8 a8=Q Rxa8 Rxa8 h6 gxh6+ Kxh6 Kxc6 Kh5 Rh8#'
).split(' ');
const scores=[
  15,11,63,56,46,55,73,27,48,47,60,27,55,18,26,20,18,-2,21,-82,-6,-3,13,-1,26,0,
  720,224,723,200,193,256,639,125,566,560,522,0,636,657,724,697,685,691,697,607,
  699,623,748,707,753,709,724,633,749,709,731,713,756,758,871,842,824,845,899,896,
  922,882,938,906,979,913,958,979,955,950,1253,1147,'#9','#8','#8','#7','#6','#5','#1','#5','#1','#0'
];
const advice={
  19:[6,'h2h3'],20:[6,'c6d4'],26:[4,'c6d4'],27:[4,'f3f6'],28:[4,'d6e7'],29:[4,'f3f6'],
  32:[4,'h7h5'],33:[4,'f3g4'],34:[4,'h7h5'],37:[4,'e1d1'],38:[4,'d4f3'],78:[6,'g6f5']
};
export function serverGame(){
  return replay(moves,scores,advice);
}

// Lichess browser computer analysis. Unlike a server export, this has a
// root score and a PV (space-separated UCI) even on unannotated positions.
export function browserGame(){
  const sans=(
    'c4 e5 Nc3 Nc6 g3 Bc5 Bg2 d6 Nf3 Bd7 O-O h6 d3 Qe7 Bd2 O-O-O e4 g5 Re1 g4 '+
    'Nxe5 Nxe5 Be3 h5 Bxc5 dxc5 Nd5 Qe6 a3 c6 Nc3 h4 gxh4 Rxh4 b4 Nf6 bxc5 Nh5 '+
    'Re3 Nf3+ Bxf3 gxf3 Qxf3 Rg4+ Kf1 Nf4 Nd5 Qh6 Qxg4 Bxg4 Nxf4 Qxh2 Ne2 Rh8 '+
    'Rg3 Qh1+ Rg1 Bh3+ Ke1 Qf3 Rd1 Bg4 Rd2 Qh3 Ng3 Qh2 Rh1 Qxh1+ Nxh1 Rxh1#'
  ).split(' ');
  const values=[20,9,10,7,14,11,24,21,39,23,55,50,114,34,134,46,559,103,283,93,170,-274,34,-435,
    110,-524,-519,-454,-436,-628,-573,-764,-761,-875,-882,-907,-829,-926,-837,-998,-973,-1023,
    -991,-1056,-833,-795,-725,-972,-736,-1175,-1085,-1056,-1017,-1006,-863,-858,-841,-1152,
    -858,-862,-850,-986,-999,-1072,-850,-902,-905,'#-4','#-3','#-1','#0'];
  const best=(
    'd2d4 e7e5 g2g3 g8f6 g2g3 g7g6 f1g2 g8f6 e2e3 c8f5 e1h1 g8f6 e2e3 g8f6 c3d5 g8f6 '+
    'c3d5 g8f6 c3d5 g8f6 c3d5 e7e5 c3d5 c5e3 c3d5 d6c5 c3d5 e7g5 b2b4 h5h4 d1d2 h5h4 '+
    'c3a4 h8h4 e1e3 e5f3 d1a4 e5f3 d1a4 e5f3 g1f1 g4f3 e3f3 e6e5 g1f1 e6e5 c3e2 c6d5 '+
    'd5f4 d7g4 d5f4 h6f4 f4e2 g4h3 e3g3 h2h5 e2g1 h1f3 f1e1 h1f3 g1g3 h3g4 e1d2 h8h1 '+
    'g1g3 h3h2 g1f1 h2h1 g3f1 h8h1'
  ).split(' ');
  const marks={12:6,13:6,14:6,15:6,16:4,17:4,18:2,19:4,20:6,21:4,22:4,23:4,24:4,25:4,29:6,31:6,67:2};
  const advice=Object.fromEntries(Object.entries(marks).map(([i,id])=>[i,[id,best[i-1]]]));
  const game=replay(sans,values,advice);
  best.forEach((move,i)=>{game[i].assessment.lines=[{moves:[move]}]});
  return game;
}

function replay(moves,scores,advice){
  const c=new Chess();
  return scores.map((score,ply)=>{
    const move=ply?c.move(moves[ply-1]):null;
    const [mark,best]=advice[ply]??[];
    const value=typeof score==='string'?{mate:Number(score.slice(1))}:{cp:score};
    return {ply,fen:c.fen(),id:ply.toString(36).padStart(2,'0'),uci:move?.lan,san:move?.san,
      mark,assessment:{source:'server',...value,best}};
  });
}
