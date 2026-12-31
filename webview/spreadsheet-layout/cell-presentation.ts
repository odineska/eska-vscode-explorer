import type { JSX } from "@solidjs/web";
import type { Cell, FormatPatch, SheetGeometry } from "../../src/spreadsheet-layout-model";
const px=(n:number)=>n+"px";
export const rgb=(v:unknown)=>typeof v==="string"&&/^#[a-f0-9]{6}$/i.test(v)?v:undefined;
export function colorStyle(g:SheetGeometry,row:number,column:number,cell:Cell|undefined,patch?:FormatPatch,formatIndex?:number): JSX.CSSProperties {
  const base=g.style(row,column,cell,formatIndex),f=patch&&base?{...base,...patch}:base,font=f?.font!==null&&f?.font!==undefined?g.layout.fonts[f.font]:undefined;
  const line=(value:number|null|undefined)=>{
    if(value===undefined||value===null)return undefined;
    const style=g.layout.lines[value];if(!style||style.style==="None"||style.width===0)return undefined;
    const kind=style.style==="Dotted"?"dotted":style.style==="Dashed"?"dashed":style.style==="Double"?"double":"solid";
    const width=Math.max(1,Math.min(8,(style.width??1)*g.zoom));
    return px(width)+" "+kind+" "+(rgb(f?.borderColor)??"#444");
  };
  const decorations=font?.decorations??[];
  return {"background-color":rgb(f?.backColor)??"white",color:rgb(f?.textColor)??"#222",
    "font-family":font?.name?font.name+", Arial, sans-serif":"Arial, sans-serif",
    "font-size":px((font?.height??9)*4/3*g.zoom),"font-weight":decorations.includes("bold")?"700":"400",
    "font-style":decorations.includes("italic")?"italic":"normal","text-decoration":[decorations.includes("underline")?"underline":"",decorations.includes("strikeout")?"line-through":""].join(" ").trim()||"none",
    "justify-content":f?.horizontalAlignment==="Center"?"center":f?.horizontalAlignment==="Right"?"flex-end":"flex-start",
    "align-items":f?.verticalAlignment==="Top"?"flex-start":f?.verticalAlignment==="Bottom"?"flex-end":"center",
    "text-align":f?.horizontalAlignment==="Center"?"center":f?.horizontalAlignment==="Right"?"right":"left",
    "white-space":f?.textPlacement==="Wrap"?"pre-wrap":"pre","padding-left":px(Math.max(2,(f?.indent??0)*2*g.zoom)),
    "border-left":line(f?.leftBorder??f?.border),"border-right":line(f?.rightBorder??f?.border),
    "border-top":line(f?.topBorder??f?.border),"border-bottom":line(f?.bottomBorder??f?.border)};
}
