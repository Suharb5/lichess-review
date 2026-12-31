import {applyTheme,hexColor,palette} from './appearance.js';

const $=id=>document.getElementById(id);
async function appearance(){
  const {icons,labels}=await (await fetch('badges.json')).json();
  const {theme,themeColors,customIcons={}}=await chrome.storage.local.get(['theme','themeColors','customIcons']);
  const activeIcons=Object.keys(labels);
  const feedback=$('feedback');
  const colors=palette(themeColors);
  $('theme').value=theme==='custom'?'custom':'dark';
  $('theme-colors').hidden=$('theme').value!=='custom';
  applyTheme(document.body,$('theme').value,colors);
  let selected;
  for(const [name,label] of Object.entries(labels)){
    const btn=document.createElement('button'),img=new Image();
    btn.id='icon-'+name;
    btn.title=`Заменить: ${label}`;
    btn.append(img,label);
    btn.onclick=()=>{selected=name;$('one').click()};
    $('grid').append(btn);
    const li=document.createElement('li'),code=document.createElement('code');
    code.textContent=name+'.png';
    li.append(code,' — '+label);
    $('names').append(li);
  }
  function preview(){
    for(const name of activeIcons){
      const btn=$('icon-'+name);
      btn.querySelector('img').src=customIcons[name]||icons[name];
      btn.classList.toggle('custom',!!customIcons[name]);
    }
    $('reset').disabled=!activeIcons.some(name=>customIcons[name]);
  }
  preview();
  async function save(change){
    await chrome.storage.local.set(change);
    for(const tab of await chrome.tabs.query({})){
      if(tab.id!=null)chrome.tabs.sendMessage(tab.id,{type:'appearanceChanged'}).catch(()=>{});
    }
  }
  $('theme').onchange=async()=>{
    const theme=$('theme').value;
    $('theme-colors').hidden=theme!=='custom';
    applyTheme(document.body,theme,colors);
    await save({theme});
    feedback.textContent='Тема сохранена.';
  };
  for(const name of Object.keys(colors)){
    const picker=$(`${name}-color`),text=$(`${name}-hex`);
    picker.value=text.value=colors[name];
    async function saveColor(value){
      const color=hexColor(value);
      if(!color){
        text.value=colors[name];
        feedback.textContent='Введите HEX из шести цифр и букв A–F, например #202227.';
        return;
      }
      picker.value=text.value=colors[name]=color;
      applyTheme(document.body,$('theme').value,colors);
      await save({themeColors:{...colors}});
      feedback.textContent='Цвет сохранён.';
    }
    picker.onchange=()=>saveColor(picker.value);
    text.onchange=()=>saveColor(text.value);
    text.onkeydown=event=>{if(event.key==='Enter')text.blur()};
  }
  $('reset').onclick=async()=>{
    if(!confirm('Удалить все загруженные значки и вернуть стандартные?'))return;
    await save({customIcons:{}});
    for(const name of Object.keys(customIcons))delete customIcons[name];
    preview();feedback.textContent='Стандартные значки восстановлены.';
  };
  $('upload').onclick=()=>$('pack').click();
  async function raster(file){
    if(!['image/png','image/webp','image/jpeg'].includes(file.type)||file.size>2*1024*1024)
      throw Error(`${file.name}: выберите PNG, JPG или WebP до 2 МБ.`);
    const image=await createImageBitmap(file).catch(()=>{throw Error(`Не удалось открыть ${file.name}.`)});
    try{
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=128;
      const ctx=canvas.getContext('2d');
      ctx.imageSmoothingQuality='high';
      const scale=128/Math.max(image.width,image.height);
      const w=image.width*scale,h=image.height*scale;
      ctx.drawImage(image,(128-w)/2,(128-h)/2,w,h);
      return canvas.toDataURL('image/png');
    }finally{image.close()}
  }
  $('one').onchange=$('pack').onchange=async event=>{
    const input=event.target,files=[...input.files],single=input.id==='one'?selected:null;
    input.value='';
    if(!files.length)return;
    const pending={},ignored=[];
    $('appearance').inert=true;
    try{
      for(const file of files){
        const name=single||file.name.toLowerCase().replace(/\.[^.]+$/,'');
        if(!Object.hasOwn(labels,name)){ignored.push(file.name);continue}
        if(pending[name])throw Error(`Два файла для «${labels[name]}». Оставьте один.`);
        pending[name]=await raster(file);
      }
      const count=Object.keys(pending).length;
      if(!count)throw Error('Имена файлов не распознаны. Сверьтесь со списком или нажмите на нужный значок.');
      await save({customIcons:{...customIcons,...pending}});
      Object.assign(customIcons,pending);
      preview();
      feedback.textContent=`Значков загружено: ${count}.`+(ignored.length?` Пропущено: ${ignored.join(', ')}.`:'');
    }catch(e){feedback.textContent=e.message}
    finally{$('appearance').inert=false}
  };
}
appearance().catch(e=>{$('feedback').textContent=e.message});
