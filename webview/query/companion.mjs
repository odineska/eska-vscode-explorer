import { displayRange, syntaxText, revealMark } from '../../resources/query/text.mjs';
import { previewWindowFocus } from '../forms/window-focus.mjs';
import { iconElement } from '../ui/icons.mjs';

/** Read-only native companion: only the owner panel changes query text. */
export function startCompanion(api,root){
  let model,scopeMode='operator',highlight;
  root.classList.add('query-companion');
  const element=(tag,className)=>{const n=document.createElement(tag);n.className=className;return n;};
  const toolbar=element('header','workspace-text-scope companion-toolbar'),operator=element('button',''),pack=element('button',''),dock=element('button','companion-dock'),notice=element('p','error'),pre=element('pre','companion-text');
  const spacer=element('span','workspace-grow');pre.tabIndex=0;notice.hidden=true;
  dock.append(iconElement('dock'));toolbar.append(operator,pack,spacer,dock);root.append(toolbar,notice,pre);
  const paint=()=>{
    if(!model)return;
    const text=model.text??'',scope=scopeMode==='operator'?displayRange(text,model.scope):undefined,base=scope?.start??0,end=scope?.end??text.length;
    const range=highlight&&highlight.end>base&&highlight.start<end?{start:Math.max(0,highlight.start-base),end:Math.min(end-base,highlight.end-base)}:undefined;
    syntaxText(pre,text.slice(base,end),range);
    revealMark(pre);
    operator.setAttribute('aria-pressed',String(scopeMode==='operator'));pack.setAttribute('aria-pressed',String(scopeMode==='package'));
  };
  operator.addEventListener('click',()=>{scopeMode='operator';paint();});pack.addEventListener('click',()=>{scopeMode='package';paint();});
  dock.addEventListener('click',()=>api.postMessage({type:'dock'}));
  previewWindowFocus(value=>api.postMessage(value));
  window.addEventListener('message',event=>{
    const data=event.data;
    if(data?.type==='previewModel'){
      if(data.text===undefined&&data.revision!==model?.revision){api.postMessage({type:'ready'});return;}
      model={...model,...data};highlight=data.location;const l=data.labels;
      operator.textContent=l.statement+' '+(data.statement+1);pack.textContent=l.package;dock.title=l.dock;dock.setAttribute('aria-label',l.dock);pre.setAttribute('aria-label',l.text);
      notice.textContent=l.paused;notice.hidden=!data.paused;root.setAttribute('aria-busy','false');paint();
    }else if(data?.type==='previewHighlight'&&model?.revision===data.revision){highlight=displayRange(model.text,data.range);paint();}
  });
  api.postMessage({type:'ready'});
}
