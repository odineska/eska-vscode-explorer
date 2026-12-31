import {isRecord} from "./protocol.js";
export type DiagnosticLocation={row:number;column:number;columnsId:string|null};
export type DiagnosticCode="missingFormat"|"missingFont"|"missingLine"|"unknownColumnSet"|"duplicateColumnSet"|"duplicateNamedItem"|"invalidArea"|"duplicateDrawingId"|"missingPicture"|"invalidParameter"|"overlappingMerge"|"coveredCellContent"|"incompleteProjection"|"danglingDrawingName"|"malformedArea";
export type Diagnostic={code:DiagnosticCode;severity:"error"|"warning";location:DiagnosticLocation|null;subject:Record<string,unknown>};
export type DiagnosticPage={snapshot:string;view:"diagnostics";offset:number;nextOffset:number|null;total:number;items:Diagnostic[];errors:number;warnings:number;complete:boolean;projectionOnly:true};
const codes=new Set<DiagnosticCode>(["missingFormat","missingFont","missingLine","unknownColumnSet","duplicateColumnSet","duplicateNamedItem","invalidArea","duplicateDrawingId","missingPicture","invalidParameter","overlappingMerge","coveredCellContent","incompleteProjection","danglingDrawingName","malformedArea"]);
const int=(v:unknown,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=max;
function location(v:unknown):v is DiagnosticLocation|null{return v===null||isRecord(v)&&int(v.row,99999)&&int(v.column,4095)&&(v.columnsId===null||typeof v.columnsId==="string"&&v.columnsId.length<=128);}
export function isDiagnosticPage(value:unknown,snapshot:string,offset:number):value is DiagnosticPage{
 if(!isRecord(value)||value.snapshot!==snapshot||value.view!=="diagnostics"||value.offset!==offset||!int(value.total)||!int(value.errors)||!int(value.warnings)||value.errors+value.warnings!==value.total||
  typeof value.complete!=="boolean"||value.projectionOnly!==true||!Array.isArray(value.items)||value.items.length>64||value.nextOffset!==null&&(!int(value.nextOffset)||value.nextOffset!==offset+value.items.length||value.nextOffset>=value.total))return false;
 return value.items.every(item=>isRecord(item)&&codes.has(item.code as DiagnosticCode)&&(item.severity==="error"||item.severity==="warning")&&location(item.location)&&isRecord(item.subject));
}
