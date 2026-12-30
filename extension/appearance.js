export function hexColor(value){
  const hex=typeof value==='string'?value.trim().replace(/^#/,''):'';
  return /^[a-f\d]{6}$/i.test(hex)?`#${hex.toLowerCase()}`:null;
}

export function palette(colors){
  return {
    background:hexColor(colors?.background)??'#202227',
    accent:hexColor(colors?.accent)??'#426ec8'
  };
}

function textColor(hex){
  const [red,green,blue]=hex.slice(1).match(/../g).map(pair=>{
    const s=parseInt(pair,16)/255;
    return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4;
  });
  return 0.2126*red+0.7152*green+0.0722*blue>0.179?'#000000':'#ffffff';
}

export function applyTheme(element,theme,colors){
  element.dataset.theme=theme==='custom'?'custom':'dark';
  const {background,accent}=palette(colors);
  const text=textColor(background);
  element.style.setProperty('--custom-background',background);
  element.style.setProperty('--custom-accent',accent);
  element.style.setProperty('--custom-text',text);
  element.style.setProperty('--custom-shade',text==='#ffffff'?'#000000':'#ffffff');
  element.style.setProperty('--custom-accent-text',textColor(accent));
}
