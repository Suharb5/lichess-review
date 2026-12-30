chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
// Clear credentials and connection settings left by earlier local builds.
chrome.storage.local.remove(['key','provider','baseUrl','model','route','maxTokens']);
chrome.action.onClicked.addListener(()=>chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((msg,sender,send)=>{
  if(sender.origin!=='https://lichess.org')return;
  const task=msg.type==='appearance'
    ?chrome.storage.local.get(['theme','themeColors','customIcons'])
    :msg.type==='options'?chrome.runtime.openOptionsPage().then(()=>({})):null;
  if(!task)return;
  task.then(send,e=>send({error:e.message}));
  return true;
});
