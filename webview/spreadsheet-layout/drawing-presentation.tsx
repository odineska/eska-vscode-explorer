import { createMemo, Show } from "solid-js";
import type { Drawing, SheetGeometry } from "../../src/spreadsheet-layout-model";
import type { ChangeKind } from "../../src/spreadsheet-comparison-model";
import { rgb } from "./cell-presentation";
const LABEL=44,HEADER=28,px=(n:number)=>n+"px";
type Translate=(ru:string,en:string)=>string;
export function drawingLabel(d:Drawing,locale:string,t:Translate){
  return d.parameter?`<${d.parameter}>`:d.texts[locale]??d.value??d.detailParameter??(d.kind==="Picture"?t("Картинка","Picture"):d.kind);
}
/** One native geometry/presentation path for editing and read-only comparison. */
export function DrawingShape(props:{geometry:SheetGeometry;drawing:Drawing;locale:string;translate:Translate;source?:string|undefined;change?:ChangeKind|undefined;selected?:boolean|undefined}){
  const d=()=>props.drawing,g=()=>props.geometry,rect=createMemo(()=>g().drawingRect(d()));
  const f=createMemo(()=>g().format(d().format)),source=()=>props.source;
  const label=()=>drawingLabel(d(),props.locale,props.translate);
  const tag=()=>props.change?" diff-drawing-"+props.change+(props.selected?" diff-drawing-selected":""):"";
  const lineStyle=()=>{
    const format=f(),i=format?.drawingBorder??format?.border,line=i!==null&&i!==undefined?g().layout.lines[i]:undefined;
    return {"border-top":px(Math.max(1,(line?.width??1)*g().zoom))+" "+(line?.style==="Dotted"?"dotted":line?.style==="Dashed"?"dashed":"solid")+" "+(rgb(format?.borderColor)??"#4c4c4c")};
  };
  return <Show when={d().kind!=="Line"} fallback={<div class={"drawing-line"+tag()} data-drawing={d().id} data-change={props.change} style={{left:px(LABEL+rect().x),top:px(HEADER+rect().y),width:px(Math.hypot(rect().endX-rect().x,rect().endY-rect().y)),transform:`rotate(${Math.atan2(rect().endY-rect().y,rect().endX-rect().x)}rad)`,...lineStyle()}}/>}>
    <div class={"drawing"+(source()?" image-ready":d().kind==="Text"?" drawing-text":" drawing-placeholder")+(d().parameter?" drawing-parameter":"")+tag()} data-drawing={d().id} data-kind={d().kind} data-change={props.change} title={label()} style={{left:px(LABEL+rect().left),top:px(HEADER+rect().top),width:px(Math.max(2,rect().width)),height:px(Math.max(2,rect().height)),
      ...(d().kind==="Text"?{ "justify-content":f()?.horizontalAlignment==="Right"?"flex-end":f()?.horizontalAlignment==="Center"?"center":"flex-start",
        "align-items":f()?.verticalAlignment==="Top"?"flex-start":f()?.verticalAlignment==="Bottom"?"flex-end":"center",
        "border-bottom":f()?.drawingHaveBottomBorder?"1px solid #444":undefined,"border-top":f()?.drawingHaveTopBorder?"1px solid #444":undefined,"border-left":f()?.drawingHaveLeftBorder?"1px solid #444":undefined,"border-right":f()?.drawingHaveRightBorder?"1px solid #444":undefined}:{})}}>
      <Show when={source()} fallback={<span>{label()}</span>}><img class="drawing-image" alt={label()} src={source()} style={{"object-fit":d().pictureSize==="Stretch"?"fill":d().pictureSize==="RealSize"?"none":"contain"}}/></Show>
    </div>
  </Show>;
}
